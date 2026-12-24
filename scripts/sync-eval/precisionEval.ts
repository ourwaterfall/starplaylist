/**
 * Powerful / Ultra Max precision sync vs the normal sync, on the reference clips with known word
 * times (gt_1000032461/462/475.json + their 16 kHz WAVs).
 *
 *   npx tsx scripts/sync-eval/precisionEval.ts <wav dir> [--seeds 8] [--json out.json]
 *
 * The AI timing (what the normal sync hands over) is simulated on top of the ground truth, as in
 * evaluate.ts (no Gemini key in the sandbox):
 *   clean       - the AI exactly on the ground truth (precision sync must not make it worse)
 *   jitter      - each word +-N(0, 80 ms)
 *   lineOffset  - each line slid U(-250, 250) ms + each word N(0, 50 ms)
 *   geminiLike  - lines U(-150, 150) ms, words N(0, 90 ms), a third of lines evenly spaced
 * Scored on the GT's reliable words: mean / median / p90 |start error| (ms), and runtime.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRECISION_TUNING, runPrecisionSync, type PrecisionLevel, type PrecisionLine } from '../../src/utils/precisionSync.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = process.argv[2];
const argv = (k: string, d: string) => (process.argv.indexOf(k) > 0 ? process.argv[process.argv.indexOf(k) + 1] : d);
const SEEDS = Number(argv('--seeds', '8'));
const jsonOut = argv('--json', '');
const only = argv('--scenario', '');
if (process.argv.indexOf('--tuning') > 0) Object.assign(PRECISION_TUNING, JSON.parse(argv('--tuning', '{}')));
const levels = argv('--levels', 'power,ultra').split(',') as PrecisionLevel[];

interface GtWord { text: string; start: number; reliable: boolean }
interface Gt { clip: string; lines: Array<{ text: string; words: GtWord[] }> }

function readWav(file: string): { samples: Float32Array; sampleRate: number } {
  const buf = fs.readFileSync(file);
  let off = 12;
  let sr = 16000;
  let ch = 1;
  while (off < buf.length - 8) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      ch = buf.readUInt16LE(off + 10);
      sr = buf.readUInt32LE(off + 12);
    } else if (id === 'data') {
      const n = Math.floor(size / 2 / ch);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = buf.readInt16LE(off + 8 + i * 2 * ch) / 32768;
      return { samples: out, sampleRate: sr };
    }
    off += 8 + size + (size % 2);
  }
  throw new Error('no data chunk');
}

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  const u = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const n = () => Math.sqrt(-2 * Math.log(Math.max(1e-12, u()))) * Math.cos(2 * Math.PI * u());
  return { u, n };
}

type Scenario = 'clean' | 'jitter' | 'lineOffset' | 'geminiLike';
const SCENARIOS: Scenario[] = (only ? [only] : ['clean', 'jitter', 'lineOffset', 'geminiLike']) as Scenario[];

function simulate(gt: Gt, sc: Scenario, seed: number): PrecisionLine[] {
  const r = rng(seed * 7919 + sc.length * 31);
  const allStarts = gt.lines.flatMap((l) => l.words.map((w) => w.start));
  return gt.lines.map((l, li) => {
    const lineOff = sc === 'lineOffset' ? (r.u() * 2 - 1) * 0.25 : sc === 'geminiLike' ? (r.u() * 2 - 1) * 0.15 : 0;
    const sd = sc === 'jitter' ? 0.08 : sc === 'lineOffset' ? 0.05 : sc === 'geminiLike' ? 0.09 : 0;
    const even = sc === 'geminiLike' && r.u() < 0.33;
    const s0 = l.words[0].start;
    const lastNext = gt.lines[li + 1]?.words[0]?.start ?? s0 + l.words.length * 0.35;
    const s1 = Math.min(lastNext, l.words[l.words.length - 1].start + 0.3);
    let ws = l.words.map((w, k) => {
      const t = even ? s0 + ((s1 - s0) * k) / l.words.length : w.start;
      return t + lineOff + (sd ? r.n() * sd : 0);
    });
    ws = ws.map((t) => Math.max(0, t));
    for (let k = 1; k < ws.length; k++) if (ws[k] < ws[k - 1] + 0.05) ws[k] = ws[k - 1] + 0.05;
    const words = l.words.map((w, k) => {
      const nxt = ws[k + 1] ?? (allStarts.find((t) => t > w.start + 0.01) ?? ws[k] + 0.4) + lineOff;
      return { text: w.text, start: ws[k], end: Math.max(ws[k] + 0.06, Math.min(ws[k] + 0.6, nxt)) };
    });
    return { text: l.text, start: words[0].start, end: words[words.length - 1].end, words };
  });
}

function errors(gt: Gt, lines: PrecisionLine[]): number[] {
  const out: number[] = [];
  gt.lines.forEach((l, li) => l.words.forEach((w, k) => w.reliable && out.push(Math.abs(lines[li].words[k].start - w.start) * 1000)));
  return out;
}
const stats = (e: number[]) => {
  const s = e.slice().sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))];
  return { n: s.length, mean: s.reduce((a, b) => a + b, 0) / Math.max(1, s.length), median: q(0.5), p90: q(0.9), within50: s.filter((x) => x <= 50).length / Math.max(1, s.length) };
};

const clips = argv('--clips', '1000032461,1000032462,1000032475').split(',');
const wavs = fs.readdirSync(dir).filter((f) => f.endsWith('.wav'));
const results: Record<string, Record<string, { errs: number[]; ms: number[] }>> = {};
const perClip: Record<string, Record<string, Record<string, number[]>>> = {};
for (const sc of SCENARIOS) {
  results[sc] = { normal: { errs: [], ms: [] } };
  for (const lv of levels) results[sc][lv] = { errs: [], ms: [] };
}
for (const clip of clips) {
  const gt = JSON.parse(fs.readFileSync(path.join(here, `gt_${clip}.json`), 'utf8')) as Gt;
  const wav = wavs.find((f) => f.startsWith(clip));
  if (!wav) {
    console.error(`no wav for ${clip}`);
    continue;
  }
  const { samples, sampleRate } = readWav(path.join(dir, wav));
  perClip[clip] = {};
  for (const sc of SCENARIOS) {
    perClip[clip][sc] = { normal: [] };
    const seeds = sc === 'clean' ? 1 : SEEDS;
    for (let seed = 1; seed <= seeds; seed++) {
      const ai = simulate(gt, sc, seed);
      const en = errors(gt, ai);
      results[sc].normal.errs.push(...en);
      results[sc].normal.ms.push(0);
      perClip[clip][sc].normal.push(...en);
      for (const lv of levels) {
        const t = performance.now();
        const r = await runPrecisionSync({ samples, sampleRate, lines: ai, level: lv });
        const ms = performance.now() - t;
        const e = errors(gt, r.lines);
        results[sc][lv].errs.push(...e);
        results[sc][lv].ms.push(ms / (samples.length / sampleRate));
        (perClip[clip][sc][lv] ||= []).push(...e);
      }
    }
  }
}
const fmt = (n: number) => n.toFixed(1).padStart(7);
const out: Record<string, unknown> = {};
console.log(`seeds ${SEEDS}; ms/s audio = runtime per second of audio (node, this sandbox)`);
for (const sc of SCENARIOS) {
  console.log(`\n${sc}`);
  console.log('mode       words   mean ms  median     p90  <=50ms   ms per s audio');
  for (const [m, r] of Object.entries(results[sc])) {
    const s = stats(r.errs);
    const rt = r.ms.reduce((a, b) => a + b, 0) / Math.max(1, r.ms.length);
    console.log(`${m.padEnd(9)} ${String(s.n).padStart(6)} ${fmt(s.mean)} ${fmt(s.median)} ${fmt(s.p90)} ${(s.within50 * 100).toFixed(0).padStart(6)}% ${fmt(rt)}`);
    out[`${sc}.${m}`] = { ...s, msPerSecAudio: rt };
  }
}
console.log('\nper clip (mean ms):');
for (const [clip, scs] of Object.entries(perClip)) {
  for (const [sc, ms] of Object.entries(scs)) console.log(`${clip} ${sc.padEnd(11)} ` + Object.entries(ms).map(([m, e]) => `${m} ${stats(e).mean.toFixed(1)}`).join('  '));
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ results: out }, null, 1));
