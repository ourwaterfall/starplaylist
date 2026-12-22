/**
 * Line-start / word-start error of the sync pipeline on one real clip (Dec 2026).
 *
 *   npx tsx scripts/sync-eval/clipSyncEval.ts <data dir> [--json out.json]
 *
 * The data dir is NOT committed (lyrics and audio are copyrighted). It holds:
 *   audio16k.wav          the clip, 16 kHz mono (ffmpeg -i clip.mp4 -vn -ac 1 -ar 16000 audio16k.wav)
 *   before_lines.json     { durationSec, lines }: what the app showed (read off the user's recording)
 *   lrclib.json           { syncedLyrics, plainLyrics } of the song
 *   sung.json             { lines: string[] }: the official lines actually sung in the clip, in order
 *   whisper_<model>.json  faster-whisper word timestamps [{w, s, e, p}] (CPU int8)
 *   (no before_lines.json: the import is simulated from --import <model>'s words, grouped at pauses)
 *   --baseline <checkout> also runs that checkout's deepSyncLines (e.g. a worktree of origin/main)
 *   gt model:             --gt medium (default): the model whose words, aligned onto the sung lines,
 *                         are the ground truth. It is never fed to the pipeline.
 *   candidates:           --cands distil:groq-whisper-plain,small:whisperx (model:source pairs)
 *
 * Scenarios (each the real app function):
 *   improve-noref   Improve sync / deep sync with the clip's transcripts, no official lyrics found
 *   improve-lrclib  the same with LRCLIB (synced + plain) as the reference
 *   import-lrclib   import finalize (finalizeSyncedLines) of the shown lines with LRCLIB synced
 *   energy-only     no transcript, no timed source: the sung lines placed on the audio alone
 */
import fs from 'node:fs';
import path from 'node:path';
import { analyzeVocalOnsets } from '../../src/utils/audioRefine';
import { deepSyncLines } from '../../src/utils/deepSync';
import { alignTokenSequences } from '../../src/utils/lyricReconcile';
import { finalizeSyncedLines } from '../../src/utils/syncPipeline';
import { tokenizeLine } from '../../src/utils/syncCore';
import { forceAlignLyrics, placeLinesOnVoice, spreadLinesEvenly } from '../../src/utils/lyricAlign';
import { forceAlignReferences } from '../../src/utils/deepSync';

type W = { text: string; start: number; end: number };
type L = { text: string; start: number; end: number; words: W[] };

const args = process.argv.slice(2);
const dir = args[0];
if (!dir) {
  console.error('usage: clipSyncEval.ts <data dir> [--json out.json] [--gt medium] [--cands distil:groq-whisper-plain,small:whisperx]');
  process.exit(1);
}
const opt = (k: string, d: string) => {
  const i = args.indexOf(k);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));

export function readWav(file: string): { samples: Float32Array; sampleRate: number } {
  const b = fs.readFileSync(file);
  let p = 12;
  let sr = 16000;
  let ch = 1;
  let bits = 16;
  while (p + 8 <= b.length) {
    const id = b.toString('ascii', p, p + 4);
    const size = b.readUInt32LE(p + 4);
    if (id === 'fmt ') {
      ch = b.readUInt16LE(p + 10);
      sr = b.readUInt32LE(p + 12);
      bits = b.readUInt16LE(p + 22);
    } else if (id === 'data') {
      const n = Math.floor(size / (bits / 8) / ch);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let c = 0; c < ch; c++) s += b.readInt16LE(p + 8 + (i * ch + c) * 2) / 32768;
        out[i] = s / ch;
      }
      return { samples: out, sampleRate: sr };
    }
    p += 8 + size + (size % 2);
  }
  throw new Error('no data chunk');
}

const whisper = (m: string): W[] =>
  (read(`whisper_${m}.json`) as Array<{ w: string; s: number; e: number }>).map((x) => ({ text: x.w, start: x.s, end: x.e }));

const linesFromWords = (ws: W[]): L[] => {
  const out: L[] = [];
  let cur: W[] = [];
  const flush = () => {
    if (cur.length) out.push({ text: cur.map((w) => w.text).join(' '), start: cur[0].start, end: cur[cur.length - 1].end, words: cur });
    cur = [];
  };
  for (const w of ws) {
    if (cur.length && (w.start - cur[cur.length - 1].end > 0.6 || cur.length >= 8)) flush();
    cur.push({ ...w });
  }
  flush();
  return out;
};
const wavPath = path.join(dir, 'audio16k.wav');
const before: { durationSec: number; lines: L[] } = fs.existsSync(path.join(dir, 'before_lines.json'))
  ? read('before_lines.json')
  : { durationSec: fs.statSync(wavPath).size / 32000, lines: linesFromWords(whisper(opt('--import', 'small'))) };
const dur = before.durationSec;
const lrclib = read('lrclib.json');
const sung = read('sung.json') as { lines: string[] };

// ground truth: the GT model's words aligned onto the sung words (only words it heard)
const sungToks: Array<{ text: string; line: number }> = [];
sung.lines.forEach((l, li) => tokenizeLine(l).forEach((t) => sungToks.push({ text: t, line: li })));
const gtWords = whisper(opt('--gt', 'medium'));
const gtTime: Array<number | null> = sungToks.map(() => null);
{
  const { ops } = alignTokenSequences(gtWords.map((w) => w.text), sungToks.map((t) => t.text), undefined, { fuzzy: true });
  for (const o of ops) if (o.a >= 0 && o.r >= 0 && (o.sim ?? 0) > 0 && gtTime[o.r] === null) gtTime[o.r] = gtWords[o.a].start;
}

/** A sung line never shown counts as this much error in lineScoreMs. */
const MISSING_LINE_MS = 2000;

interface Score {
  linesShown: number;
  lineStartMaeMs: number;
  lineStartWithin200: number;
  lineErrorsMs: Array<number | null>;
  wordsShown: number;
  wordMaeMs: number;
  wordWithin200: number;
  /** Lines whose words flash by: shown at a pace above 6 words/s over 3+ words. */
  rushedLines: number;
  /** Seconds of the sung clip showing a line that is not sung there (no word of it matches). */
  wrongTextSec: number;
  /** Mean |error| over all sung lines, a line not shown counting as MISSING_LINE_MS. */
  lineScoreMs: number;
}

export function scoreLines(lines: L[]): Score {
  const out = lines.flatMap((l, li) => l.words.map((w) => ({ ...w, line: li })));
  const { ops } = alignTokenSequences(out.map((w) => w.text), sungToks.map((t) => t.text), undefined, { fuzzy: true });
  const shownAt: Array<number | null> = sungToks.map(() => null);
  const matchedOut = new Set<number>();
  for (const o of ops) if (o.a >= 0 && o.r >= 0 && (o.sim ?? 0) > 0.5 && shownAt[o.r] === null) {
    shownAt[o.r] = out[o.a].start;
    matchedOut.add(o.a);
  }
  const wordErr: number[] = [];
  sungToks.forEach((_, r) => {
    if (gtTime[r] !== null && shownAt[r] !== null) wordErr.push(Math.abs(shownAt[r]! - gtTime[r]!));
  });
  // a sung line counts as shown when half its words are on screen; its start error is the first
  // word the GT timed and the output showed, against the GT time of the line's first sung word
  const lineErrorsMs: Array<number | null> = sung.lines.map((_, li) => {
    const idx = sungToks.map((t, r) => (t.line === li ? r : -1)).filter((r) => r >= 0);
    if (idx.filter((r) => shownAt[r] !== null).length < Math.ceil(idx.length / 2)) return null;
    const g = idx.find((k) => gtTime[k] !== null);
    const r = idx.find((k) => shownAt[k] !== null);
    if (g === undefined || r === undefined) return null;
    // the moment the line appears vs the moment its singing starts
    const shown = Math.min(...idx.filter((k) => shownAt[k] !== null).map((k) => shownAt[k]!));
    return Math.round((shown - gtTime[g]!) * 1000);
  });
  const le = lineErrorsMs.filter((x): x is number => x !== null).map(Math.abs);
  let rushed = 0;
  for (const l of lines) {
    if (l.words.length < 3) continue;
    const span = l.words[l.words.length - 1].start - l.words[0].start;
    if ((l.words.length - 1) / Math.max(0.01, span) > 6) rushed++;
  }
  // time inside the sung clip where the screen shows a line none of whose words is sung there
  let wrong = 0;
  let k = 0;
  lines.forEach((l) => {
    const ids = l.words.map(() => k++);
    if (ids.filter((i) => matchedOut.has(i)).length < Math.ceil(ids.length / 2)) wrong += Math.max(0, Math.min(l.end, dur) - l.start);
  });
  const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN);
  return {
    linesShown: le.length,
    lineStartMaeMs: Math.round(mean(le)),
    lineStartWithin200: Math.round((100 * le.filter((x) => x <= 200).length) / Math.max(1, sung.lines.length)),
    lineErrorsMs,
    wordsShown: shownAt.filter((x) => x !== null).length,
    wordMaeMs: Math.round(1000 * mean(wordErr)),
    wordWithin200: Math.round((100 * wordErr.filter((x) => x <= 0.2).length) / Math.max(1, gtTime.filter((x) => x !== null).length)),
    rushedLines: rushed,
    wrongTextSec: Math.round(wrong * 10) / 10,
    lineScoreMs: Math.round(lineErrorsMs.reduce<number>((a, x) => a + (x === null ? MISSING_LINE_MS : Math.abs(x)), 0) / Math.max(1, sung.lines.length)),
  };
}

const cands = opt('--cands', 'distil:groq-whisper-plain,small:whisperx')
  .split(',')
  .map((p) => p.split(':'))
  .map(([m, source]) => ({ source, words: whisper(m) }));

const wav = readWav(wavPath);
const analysis = analyzeVocalOnsets(wav.samples, wav.sampleRate);
const strip = (ls: Array<{ text: string; start: number; end: number; words: W[] }>): L[] =>
  ls.map((l) => ({ text: l.text, start: l.start, end: l.end, words: l.words.map((w) => ({ text: w.text, start: w.start, end: w.end })) }));

const onsets = analysis.onsets.map((o) => ({ t: o.t, strength: o.strength, silenceBefore: o.silenceBefore }));
const results: Record<string, { score: Score; lines: L[] }> = {};
const run = (name: string, f: () => L[]) => {
  try {
    const lines = f();
    results[name] = { score: scoreLines(lines), lines };
  } catch (err) {
    console.error(name, 'failed:', err);
  }
};
run(fs.existsSync(path.join(dir, 'before_lines.json')) ? 'app-before (recording)' : `import (AI = ${opt('--import', 'small')} words)`, () => before.lines);
const baselineRoot = opt('--baseline', '');
if (baselineRoot) {
  const base = await import(path.resolve(baselineRoot, 'src/utils/deepSync.ts'));
  run('baseline improve-noref', () => strip(base.deepSyncLines({ lines: before.lines, candidates: cands, durationSec: dur, reference: null, onsets }).lines));
  run('baseline improve-lrclib', () => strip(base.deepSyncLines({ lines: before.lines, candidates: cands, durationSec: dur, reference: { lrclib }, onsets }).lines));
}
run('improve-noref', () => strip(deepSyncLines({ lines: before.lines, candidates: cands, durationSec: dur, reference: null, onsets, analysis } as Parameters<typeof deepSyncLines>[0]).lines as L[]));
run('improve-lrclib', () =>
  strip(deepSyncLines({ lines: before.lines, candidates: cands, durationSec: dur, reference: { lrclib }, onsets, analysis } as Parameters<typeof deepSyncLines>[0]).lines as L[])
);
run('forced alignment only (LRCLIB synced)', () => forceAlignLyrics(forceAlignReferences({ lrclib })[0], cands, dur)?.lines ?? []);
run('import-lrclib (shown lines + LRCLIB synced)', () => strip(finalizeSyncedLines({ rawLines: before.lines, durationSec: dur, lrclib, analysis }).lines as unknown as L[]));
run('plain text spread evenly (old fallback)', () => strip(spreadLinesEvenly(sung.lines, dur)));
run('energy-only (no transcript)', () => strip(placeLinesOnVoice(sung.lines, analysis, dur).lines));
run('app-before + rushed lines relaxed on the voice', () => strip(deepSyncLines({ lines: before.lines, candidates: [], durationSec: dur, analysis } as Parameters<typeof deepSyncLines>[0]).lines as L[]));

const pad = (s: string, n: number) => (s + ' '.repeat(n)).slice(0, n);
console.log(`GT: ${opt('--gt', 'medium')} words on ${sung.lines.length} sung lines (${gtTime.filter((x) => x !== null).length}/${sungToks.length} words timed); candidates: ${cands.map((c) => c.source).join(', ')}`);
console.log(pad('scenario', 46), 'lines  lineMAE  <=200ms  words  wordMAE  <=200ms  rushed  wrongText  lineScore');
for (const [k, v] of Object.entries(results)) {
  const s = v.score;
  console.log(
    pad(k, 46),
    pad(`${s.linesShown}/${sung.lines.length}`, 6),
    pad(`${s.lineStartMaeMs}ms`, 8),
    pad(`${s.lineStartWithin200}%`, 8),
    pad(`${s.wordsShown}/${sungToks.length}`, 6),
    pad(`${s.wordMaeMs}ms`, 8),
    pad(`${s.wordWithin200}%`, 8),
    pad(String(s.rushedLines), 7),
    pad(`${s.wrongTextSec}s`, 10),
    `${s.lineScoreMs}ms`
  );
  console.log(' '.repeat(47), 'line errors (ms):', s.lineErrorsMs.map((x) => (x === null ? '-' : x)).join(' '));
}
const jsonOut = opt('--json', '');
if (jsonOut) {
  fs.writeFileSync(
    jsonOut,
    JSON.stringify(
      {
        durationSec: dur,
        sung: sung.lines,
        gt: sungToks.map((t, r) => ({ ...t, t: gtTime[r] })),
        energy: Array.from(analysis.energy).filter((_, i) => i % 2 === 0),
        energyHopSec: analysis.hopSec * 2,
        activeThreshold: analysis.activeThreshold,
        results,
      },
      null,
      0
    )
  );
}
