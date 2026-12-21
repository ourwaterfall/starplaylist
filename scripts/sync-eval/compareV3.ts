/**
 * Old (main @ 472a0b1: finalizeSyncedLines, as the app called it) vs the v3 engine (finalizeSyncV3)
 * on every GT clip and realistic AI-failure scenarios. No Gemini key needed.
 *
 *   npx tsx scripts/sync-eval/compareV3.ts <dir with <clip>.wav> [--json out.json] [--seeds 25]
 *
 * Scenarios (the AI output is simulated from the ground truth; the song's LRC is the clip's real
 * LRCLIB lines when the GT carries them, else the GT lines placed 47.3 s into a "full song" at the
 * clip's edit speed):
 *   clean        AI exact, speed reported right
 *   jitter       ±150 ms word jitter, 8 % words dropped, speed right
 *   dropWords    15 % words + one line dropped, ±150 ms, speed right
 *   wrongHint    AI hears the words right (±150 ms, 8 % dropped) but reports the WRONG speed
 *                (1.0 on a sped-up clip, 1.25 on a 1.0 clip): what the post-PR-94 export shows
 *   tempo        AI times a sped-up clip at the original tempo, reports the speed right
 *   tempoNoHint  AI times a sped-up clip at the original tempo and reports 1.0 (worst case)
 * Metrics (shown word = after the 40 ms reveal lead, like the app):
 *   recall (GT words present), start MAE, % within 50 / 100 ms, early % (shown > 100 ms before
 *   sung: "speeding ahead"), late % (> 100 ms after).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeVocalOnsets, type VocalAnalysis } from '../../src/utils/audioRefine.ts';
import { alignTokenSequences, tokenSimilarity } from '../../src/utils/lyricReconcile.ts';
import { finalizeSyncedLines } from '../../src/utils/syncPipeline.ts';
import { finalizeSyncV3 } from '../../src/utils/syncEngineV3.ts';
import type { LrcEntry, SyncLine } from '../../src/utils/syncCore.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const audioDir = process.argv[2] || '';
const arg = (k: string) => (process.argv.indexOf(k) > 0 ? process.argv[process.argv.indexOf(k) + 1] : '');
const SEEDS = Number(arg('--seeds') || 25);
const LEAD = 40;

interface GtWord { text: string; start: number; reliable: boolean }
interface Gt { clip: string; song: string; lines: Array<{ text: string; words: GtWord[] }>; lrc?: LrcEntry[]; speedVsLrc?: number }

function readWav(file: string): { samples: Float32Array; sampleRate: number } {
  const b = fs.readFileSync(file);
  let off = 12;
  let ch = 1;
  let sr = 16000;
  while (off < b.length - 8) {
    const id = b.toString('ascii', off, off + 4);
    const sz = b.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      ch = b.readUInt16LE(off + 10);
      sr = b.readUInt32LE(off + 12);
    } else if (id === 'data') {
      const n = Math.floor(sz / 2 / ch);
      const o = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let c = 0; c < ch; c++) s += b.readInt16LE(off + 8 + (i * ch + c) * 2) / 32768;
        o[i] = s / ch;
      }
      return { samples: o, sampleRate: sr };
    }
    off += 8 + sz + (sz % 2);
  }
  throw new Error('no data chunk');
}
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

const SCENARIOS = ['clean', 'jitter', 'dropWords', 'wrongHint', 'tempo', 'tempoNoHint'] as const;
type Sc = (typeof SCENARIOS)[number];

function score(gt: Gt, lines: SyncLine[]) {
  const g = gt.lines.flatMap((l) => l.words);
  const o = lines.flatMap((l) => l.words);
  const { ops } = alignTokenSequences(o.map((w) => w.text), g.map((w) => w.text));
  const signed: number[] = [];
  let found = 0;
  for (const op of ops) {
    if (op.a < 0 || op.r < 0) continue;
    if (tokenSimilarity(o[op.a].text, g[op.r].text) <= 0) continue;
    found++;
    if (g[op.r].reliable) signed.push(o[op.a].start - g[op.r].start);
  }
  return { signed, recall: found / Math.max(1, g.length) };
}
const summarize = (signed: number[], recalls: number[]) => {
  const a = signed.map(Math.abs);
  const n = Math.max(1, a.length);
  const pct = (k: number) => Math.round((k / n) * 1000) / 10;
  return {
    recall: Math.round((recalls.reduce((x, y) => x + y, 0) / Math.max(1, recalls.length)) * 1000) / 10,
    maeMs: Math.round((a.reduce((x, y) => x + y, 0) / n) * 1000),
    within50: pct(a.filter((e) => e <= 0.05).length),
    within100: pct(a.filter((e) => e <= 0.1).length),
    early: pct(signed.filter((e) => e < -0.1).length),
    late: pct(signed.filter((e) => e > 0.1).length),
    n: a.length,
  };
};

const gts: Gt[] = fs.readdirSync(here).filter((f) => /^gt_.*\.json$/.test(f)).map((f) => JSON.parse(fs.readFileSync(path.join(here, f), 'utf8')));
const out: Record<string, Record<string, unknown>> = {};
const tot: Record<string, { old: number[]; v3: number[]; oldR: number[]; v3R: number[] }> = {};
const picks: Record<string, Record<string, number>> = {};

for (const gt of gts) {
  const wav = audioDir ? path.join(audioDir, `${gt.clip}.wav`) : '';
  const hasWav = Boolean(wav && fs.existsSync(wav));
  const all = gt.lines.flatMap((l) => l.words);
  const dur = hasWav ? (() => { const w = readWav(wav); return w.samples.length / w.sampleRate; })() : all[all.length - 1].start + 2;
  const analysis: VocalAnalysis | null = hasWav ? (() => { const w = readWav(wav); return analyzeVocalOnsets(w.samples, w.sampleRate); })() : null;
  const realLrc = Boolean(gt.lrc && gt.lrc.length);
  // the clip's speed vs its LRC: Diamonds export is 1.27x; synthetic LRCs are built at 1.25x
  const clipSpeed = realLrc ? (gt.speedVsLrc ?? (/Diamonds/i.test(gt.song) ? 1.27 : 1)) : 1.25;
  const clipRes: Record<string, unknown> = { song: gt.song, audio: hasWav, clipSpeedVsLrc: clipSpeed };
  for (const sc of SCENARIOS) {
    if ((sc === 'tempo' || sc === 'tempoNoHint') && Math.abs(clipSpeed - 1) < 0.02) continue; // nothing to stretch
    const acc = { old: [] as number[], v3: [] as number[], oldR: [] as number[], v3R: [] as number[] };
    for (let seed = 1; seed <= (sc === 'clean' ? 1 : SEEDS); seed++) {
      const r = rng(seed * 977 + sc.length * 31 + gt.clip.length);
      let entries: LrcEntry[];
      if (realLrc) entries = gt.lrc!.map((e) => ({ ...e }));
      else {
        entries = [{ time: 20, text: 'some earlier verse line here' }];
        gt.lines.forEach((ln) => entries.push({ time: 47.3 + ln.words[0].start * clipSpeed + U(r, 0.05), text: ln.text }));
        entries.push({ time: 47.3 + (all[all.length - 1].start + 3) * clipSpeed, text: 'a later line' });
      }
      const lrcText = entries.map((e) => `[${String(Math.floor(e.time / 60)).padStart(2, '0')}:${(e.time % 60).toFixed(2).padStart(5, '0')}] ${e.text}`).join('\n');
      const first = all[0].start;
      const stretch = sc === 'tempo' || sc === 'tempoNoHint' ? clipSpeed : 1;
      const jit = sc === 'clean' ? 0 : 0.15;
      const dropP = sc === 'dropWords' ? 0.15 : sc === 'clean' ? 0 : 0.08;
      const dropLine = sc === 'dropWords' && gt.lines.length > 2 ? 1 + Math.floor(r() * (gt.lines.length - 1)) : -1;
      const raw = gt.lines
        .map((ln, li) => {
          if (li === dropLine) return null;
          const kept = ln.words.filter((_, wi) => wi === 0 || r() > dropP);
          const words = kept.map((w) => ({ text: w.text, start: Math.max(0, first + (w.start - first) * stretch + U(r, jit)), end: 0 }));
          words.sort((a, b) => a.start - b.start);
          words.forEach((w, i) => (w.end = i + 1 < words.length ? Math.max(w.start + 0.05, words[i + 1].start - 0.02) : w.start + 0.35));
          return { text: words.map((w) => w.text).join(' '), start: words[0].start, end: words[words.length - 1].end, words };
        })
        .filter(Boolean);
      const hint = sc === 'wrongHint' || sc === 'tempoNoHint' ? (Math.abs(clipSpeed - 1) < 0.02 ? 1.25 : 1) : clipSpeed;
      const params = { rawLines: raw, durationSec: dur, lrclib: { syncedLyrics: lrcText }, speedHint: hint, analysis, revealLeadMs: LEAD };
      const oldF = finalizeSyncedLines(params);
      const v3 = finalizeSyncV3(params);
      const so = score(gt, oldF.lines as SyncLine[]);
      const sn = score(gt, v3.lines as SyncLine[]);
      acc.old.push(...so.signed);
      acc.v3.push(...sn.signed);
      acc.oldR.push(so.recall);
      acc.v3R.push(sn.recall);
      picks[sc] ??= {};
      const pk = v3.report.v3.candidate.startsWith('speed-') ? 'speed-grid' : v3.report.v3.candidate.startsWith('heard-') ? 'heard' : v3.report.v3.candidate;
      picks[sc][pk] = (picks[sc][pk] ?? 0) + 1;
    }
    clipRes[sc] = { old: summarize(acc.old, acc.oldR), v3: summarize(acc.v3, acc.v3R) };
    tot[sc] ??= { old: [], v3: [], oldR: [], v3R: [] };
    tot[sc].old.push(...acc.old);
    tot[sc].v3.push(...acc.v3);
    tot[sc].oldR.push(...acc.oldR);
    tot[sc].v3R.push(...acc.v3R);
    tot.ALL ??= { old: [], v3: [], oldR: [], v3R: [] };
    tot.ALL.old.push(...acc.old);
    tot.ALL.v3.push(...acc.v3);
    tot.ALL.oldR.push(...acc.oldR);
    tot.ALL.v3R.push(...acc.v3R);
  }
  out[gt.clip] = clipRes;
}
const overall: Record<string, unknown> = {};
for (const [sc, v] of Object.entries(tot)) overall[sc] = { old: summarize(v.old, v.oldR), v3: summarize(v.v3, v.v3R) };
out.overall = overall;
out.v3Picks = picks;

const f = (s: ReturnType<typeof summarize>) => `recall ${String(s.recall).padStart(5)}%  MAE ${String(s.maeMs).padStart(5)} ms  ≤50 ${String(s.within50).padStart(5)}%  ≤100 ${String(s.within100).padStart(5)}%  early ${String(s.early).padStart(5)}%  late ${String(s.late).padStart(5)}%`;
for (const [clip, res] of Object.entries(out)) {
  if (clip === 'v3Picks') continue;
  console.log(`\n=== ${clip}${(res as { song?: string }).song ? ` (${(res as { song?: string }).song})` : ''}`);
  for (const [k, v] of Object.entries(res)) {
    if (v && typeof v === 'object' && 'old' in (v as object)) {
      const o = v as { old: ReturnType<typeof summarize>; v3: ReturnType<typeof summarize> };
      console.log(`${k.padEnd(12)} old ${f(o.old)}\n${''.padEnd(12)} v3  ${f(o.v3)}`);
    }
  }
}
console.log('\nv3 candidate picks per scenario:', JSON.stringify(picks));
if (arg('--json')) fs.writeFileSync(arg('--json'), JSON.stringify(out, null, 1));
