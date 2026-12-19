/**
 * Offline lyric-sync evaluation (no Gemini key needed).
 *
 *   npx tsx scripts/sync-eval/evaluate.ts <dir with <clip>.wav (16 kHz mono)> [--json out.json]
 *
 * Ground truth (gt_*.json): word start times from forced alignment (MMS_FA) and from the
 * reference videos' on-screen word reveals (human-made). We simulate the kinds of errors Gemini
 * makes (±300 ms jitter, drift, even spacing, ms/seconds mix-ups) and measure the mean absolute
 * word-start error of:
 *   raw  – the noisy AI timing as the app stored it before (normalizeLyricLines only)
 *   old  – the app's previous pipeline (normalizeLyricLines + snapLinesToAudioOnsets)
 *   new  – this branch's default: repairAlignedLines (+ LRCLIB anchors when found), audio snap OFF
 *   snap – new + the experimental vocal-onset snap (refineLinesWithAudio, shipped off by default)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeLyricLines, snapLinesToAudioOnsets } from '../../src/utils/lyrics.ts';
import { analyzeAudioEnergyHints } from '../../src/utils/audioExtract.ts';
import { analyzeVocalOnsets, refineLinesWithAudio } from '../../src/utils/audioRefine.ts';
import { repairAlignedLines, applyLrcAnchors, fitLrcToClip, type LrcEntry, type SyncLine } from '../../src/utils/syncCore.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const audioDir = process.argv[2];
const jsonOut = process.argv.indexOf('--json') > 0 ? process.argv[process.argv.indexOf('--json') + 1] : '';
const tuningArg = process.argv.indexOf('--tuning') > 0 ? JSON.parse(process.argv[process.argv.indexOf('--tuning') + 1]) : undefined;
const quiet = process.argv.includes('--quiet');
if (!audioDir) {
  console.error('usage: evaluate.ts <audio dir> [--json out.json]');
  process.exit(1);
}

interface GtWord { text: string; start: number; end?: number; reliable: boolean }
interface GtLine { text: string; words: GtWord[] }
interface Gt { clip: string; song: string; source: string; lines: GtLine[]; onscreenRevealEvents?: number[] }

function readWav(file: string): { samples: Float32Array; sampleRate: number } {
  const buf = fs.readFileSync(file);
  let off = 12;
  let sampleRate = 16000;
  let channels = 1;
  let bits = 16;
  while (off < buf.length - 8) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      channels = buf.readUInt16LE(off + 10);
      sampleRate = buf.readUInt32LE(off + 12);
      bits = buf.readUInt16LE(off + 22);
    } else if (id === 'data') {
      if (bits !== 16) throw new Error('16-bit PCM only');
      const n = Math.floor(size / 2 / channels);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let c = 0; c < channels; c++) s += buf.readInt16LE(off + 8 + (i * channels + c) * 2) / 32768;
        out[i] = s / channels;
      }
      return { samples: out, sampleRate };
    }
    off += 8 + size + (size % 2);
  }
  throw new Error('no data chunk');
}

// Deterministic RNG.
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1_000_000) / 1_000_000;
  };
}
const U = (r: () => number, a: number) => (r() * 2 - 1) * a;

type Scenario = 'jitter300' | 'drift' | 'even' | 'combined' | 'clean';

function simulate(gt: Gt, scenario: Scenario, seed: number, dur: number) {
  const r = rng(seed * 7919 + scenario.length * 131);
  const lines = gt.lines.map((ln) => {
    const lineFirst = ln.words[0].start;
    const lineLast = ln.words[ln.words.length - 1].start;
    const evenThis = scenario === 'even' || (scenario === 'combined' && r() < 0.34);
    let starts: number[];
    if (scenario === 'clean') starts = ln.words.map((w) => w.start);
    else if (scenario === 'jitter300') starts = ln.words.map((w) => w.start + U(r, 0.3));
    else if (scenario === 'drift') starts = ln.words.map((w) => w.start + 0.04 * w.start + 0.05 + U(r, 0.1));
    else starts = ln.words.map((w) => w.start + 0.025 * w.start + U(r, 0.2));
    if (evenThis) {
      const s0 = lineFirst + (scenario === 'combined' ? 0.025 * lineFirst : 0) + U(r, 0.15);
      const s1 = lineLast + 0.25 + U(r, 0.2);
      const n = ln.words.length;
      starts = ln.words.map((_, i) => s0 + ((s1 - s0) * i) / Math.max(1, n));
    }
    // Model-style word list; ends at the next start (what Gemini usually gives).
    const words = ln.words.map((w, i) => ({
      text: w.text,
      start: Math.max(0, starts[i]),
      end: Math.max(0, i < starts.length - 1 ? starts[i + 1] - 0.02 : starts[i] + 0.35),
    }));
    return { text: ln.text, start: words[0].start, end: words[words.length - 1].end, words };
  });
  void dur;
  return lines;
}

function scoreEnds(gt: Gt, lines: SyncLine[]): number[] {
  const errs: number[] = [];
  gt.lines.forEach((gl, li) => {
    const cand = lines.filter((l) => l.text === gl.text)[gt.lines.slice(0, li).filter((x) => x.text === gl.text).length];
    if (!cand) return;
    gl.words.forEach((gw, i) => {
      if (!gw.reliable || gw.end === undefined || !cand.words[i]) return;
      errs.push(Math.abs(cand.words[i].end - gw.end));
    });
  });
  return errs;
}

function scoreLines(gt: Gt, lines: SyncLine[]): number[] {
  const errs: number[] = [];
  gt.lines.forEach((gl) => {
    // Lines may be reordered by repair; find by text in order.
    const cand = lines.find((l) => l.text === gl.text && !(l as SyncLine & { _used?: boolean })._used) as (SyncLine & { _used?: boolean }) | undefined;
    if (!cand) return;
    cand._used = true;
    gl.words.forEach((gw, i) => {
      if (!gw.reliable || !cand.words[i]) return;
      errs.push(Math.abs(cand.words[i].start - gw.start));
    });
  });
  lines.forEach((l) => delete (l as SyncLine & { _used?: boolean })._used);
  return errs;
}

const stat = (errs: number[]) => {
  const s = [...errs].sort((a, b) => a - b);
  return {
    maeMs: Math.round((s.reduce((a, b) => a + b, 0) / Math.max(1, s.length)) * 1000),
    medianMs: Math.round((s[Math.floor(s.length / 2)] ?? 0) * 1000),
    within100: Math.round((s.filter((e) => e <= 0.1).length / Math.max(1, s.length)) * 100),
    within200: Math.round((s.filter((e) => e <= 0.2).length / Math.max(1, s.length)) * 100),
    n: s.length,
  };
};

const gts: Gt[] = fs.readdirSync(here).filter((f) => /^gt_.*\.json$/.test(f)).map((f) => JSON.parse(fs.readFileSync(path.join(here, f), 'utf8')));
const SEEDS = 25;
const scenarios: Scenario[] = ['clean', 'jitter300', 'drift', 'even', 'combined'];
const results: Record<string, unknown> = {};
const totals: Record<string, Record<string, number[]>> = {};

for (const gt of gts) {
  const wavPath = path.join(audioDir, `${gt.clip}.wav`);
  if (!fs.existsSync(wavPath)) {
    console.warn(`skip ${gt.clip}: no ${wavPath}`);
    continue;
  }
  const { samples, sampleRate } = readWav(wavPath);
  const dur = samples.length / sampleRate;
  const t0 = performance.now();
  const analysis = analyzeVocalOnsets(samples, sampleRate);
  const analysisMs = performance.now() - t0;
  const fakeBuffer = { sampleRate, numberOfChannels: 1, duration: dur, length: samples.length, getChannelData: () => samples } as unknown as AudioBuffer;
  const oldHints = analyzeAudioEnergyHints(fakeBuffer);

  // On-screen cross-check of the forced-alignment ground truth.
  let crossCheck: unknown = undefined;
  if (gt.onscreenRevealEvents) {
    const diffs: number[] = [];
    let matched = 0;
    let total = 0;
    for (const ln of gt.lines) for (const w of ln.words) {
      if (!w.reliable) continue;
      total++;
      let best = Infinity;
      for (const e of gt.onscreenRevealEvents) if (Math.abs(e - w.start) < Math.abs(best)) best = e - w.start;
      if (Math.abs(best) <= 0.15) {
        matched++;
        diffs.push(Math.abs(best));
      }
    }
    crossCheck = { wordsWithOnscreenRevealWithin150ms: `${matched}/${total}`, meanAbsDiffMs: Math.round((diffs.reduce((a, b) => a + b, 0) / Math.max(1, diffs.length)) * 1000) };
  }

  const clipRes: Record<string, unknown> = { song: gt.song, durationSec: Number(dur.toFixed(2)), onsets: analysis.onsets.length, analysisMs: Math.round(analysisMs), gtSource: gt.source, crossCheck };
  for (const sc of scenarios) {
    const acc: Record<string, number[]> = { raw: [], old: [], new: [], snap: [], rawEnd: [], oldEnd: [], newEnd: [], snapEnd: [] };
    for (let seed = 1; seed <= (sc === 'clean' ? 1 : SEEDS); seed++) {
      const noisy = simulate(gt, sc, seed, dur);
      const raw = normalizeLyricLines(noisy, dur);
      acc.raw.push(...scoreLines(gt, raw));
      acc.rawEnd.push(...scoreEnds(gt, raw));
      const old = snapLinesToAudioOnsets(raw, oldHints.energyOnsets, dur, 0.12, oldHints.vocalPhrases);
      acc.old.push(...scoreLines(gt, old));
      acc.oldEnd.push(...scoreEnds(gt, old));
      const rep = repairAlignedLines(noisy, dur);
      acc.new.push(...scoreLines(gt, rep.lines));
      acc.newEnd.push(...scoreEnds(gt, rep.lines));
      const ref = refineLinesWithAudio(rep.lines, analysis, {
        durationSec: dur,
        confidence: rep.lines.map((l) => l.confidence),
        evenlySpaced: rep.lines.map((l) => l.evenlySpaced),
        tuning: tuningArg,
      });
      acc.snap.push(...scoreLines(gt, ref.lines));
      acc.snapEnd.push(...scoreEnds(gt, ref.lines));
    }
    clipRes[sc] = { raw: stat(acc.raw), old: stat(acc.old), new: stat(acc.new), snap: stat(acc.snap) };
    if (acc.rawEnd.length) clipRes[`${sc}_wordEnds`] = { raw: stat(acc.rawEnd), old: stat(acc.oldEnd), new: stat(acc.newEnd), snap: stat(acc.snapEnd) };
    totals[sc] ??= { raw: [], old: [], new: [], snap: [] };
    for (const k of ['raw', 'old', 'new', 'snap']) totals[sc][k].push(...acc[k]);
    if (acc.rawEnd.length) {
      totals[`${sc}_wordEnds`] ??= { raw: [], old: [], new: [], snap: [] };
      totals[`${sc}_wordEnds`].raw.push(...acc.rawEnd);
      totals[`${sc}_wordEnds`].old.push(...acc.oldEnd);
      totals[`${sc}_wordEnds`].new.push(...acc.newEnd);
      totals[`${sc}_wordEnds`].snap.push(...acc.snapEnd);
    }
  }

  // LRCLIB-anchor scenario: human line starts (±50 ms) from a full-song LRC, clip starts 47.3 s
  // into the song; words jittered ±300 ms inside.
  {
    const acc: Record<string, number[]> = { jitterOnly: [], anchored: [], anchoredRefined: [] };
    for (let seed = 1; seed <= SEEDS; seed++) {
      const r = rng(seed * 31 + 7);
      const songOffset = 47.3;
      const entries: LrcEntry[] = [{ time: 20, text: 'some earlier verse line here' }];
      gt.lines.forEach((ln) => entries.push({ time: songOffset + ln.words[0].start + U(r, 0.05), text: ln.text }));
      entries.push({ time: songOffset + dur + 3, text: 'a later line' });
      const noisy = simulate(gt, 'jitter300', seed, dur);
      const rep = repairAlignedLines(noisy, dur);
      acc.jitterOnly.push(...scoreLines(gt, rep.lines));
      const fit = fitLrcToClip(rep.lines, entries);
      const anchored = fit ? applyLrcAnchors(rep.lines, entries, fit, dur) : rep.lines;
      acc.anchored.push(...scoreLines(gt, anchored));
      const ref = refineLinesWithAudio(anchored, analysis, {
        durationSec: dur,
        anchoredLines: anchored.map((_, i) => Boolean(fit && fit.lineToEntry[i] >= 0)),
        tuning: tuningArg,
      });
      acc.anchoredRefined.push(...scoreLines(gt, ref.lines));
    }
    clipRes.lrcAnchors = { jitterOnly: stat(acc.jitterOnly), anchored: stat(acc.anchored), anchoredRefined: stat(acc.anchoredRefined) };
    totals.lrcAnchors ??= { jitterOnly: [], anchored: [], anchoredRefined: [] };
    for (const k of Object.keys(acc)) totals.lrcAnchors[k].push(...acc[k]);
  }
  results[gt.clip] = clipRes;
}

const overall: Record<string, Record<string, ReturnType<typeof stat>>> = {};
for (const [sc, v] of Object.entries(totals)) {
  overall[sc] = {};
  for (const [k, errs] of Object.entries(v)) overall[sc][k] = stat(errs);
}
results.overall = overall;

const fmt = (s: ReturnType<typeof stat>) => `${String(s.maeMs).padStart(4)} ms MAE  ${String(s.within100).padStart(3)}% ≤100ms`;
for (const [clip, res] of Object.entries(results)) {
  if (quiet && clip !== 'overall') continue;
  console.log(`\n=== ${clip}`);
  for (const [k, v] of Object.entries(res as Record<string, unknown>)) {
    if (v && typeof v === 'object' && 'raw' in (v as object)) {
      const o = v as Record<string, ReturnType<typeof stat>>;
      console.log(`${k.padEnd(18)} raw ${fmt(o.raw)} | old ${fmt(o.old)} | new ${fmt(o.new)} | +snap ${fmt(o.snap)}`);
    } else if (v && typeof v === 'object' && 'anchored' in (v as object)) {
      const o = v as Record<string, ReturnType<typeof stat>>;
      console.log(`${k.padEnd(18)} jitter ${fmt(o.jitterOnly)} | +LRC anchors ${fmt(o.anchored)} | +anchors+audio ${fmt(o.anchoredRefined)}`);
    } else if (k !== 'gtSource') console.log(`${k}: ${JSON.stringify(v)}`);
  }
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(results, null, 1));
