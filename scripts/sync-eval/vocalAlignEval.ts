/**
 * Offline evaluation of the audio alignment pass on synthetic songs (no Gemini key, no
 * copyrighted audio). For each song and each kind of bad prior timing, compares line-start error
 * of the app pipeline WITHOUT audio alignment (before) and WITH it (after).
 *
 *   npx tsx scripts/sync-eval/vocalAlignEval.ts [--songs 6] [--json out.json] [--wav dir]
 */
import fs from 'node:fs';
import path from 'node:path';
import { synthSong, corruptPriors, type PriorScenario, type SynthSong } from '../../src/utils/__fixtures__/synthSong.ts';
import { analyzeVocalActivity, VOCAL_TUNING } from '../../src/utils/vocalAlign.ts';
import { finalizeSyncedLines } from '../../src/utils/syncPipeline.ts';

const arg = (name: string, dflt: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const songCount = Number(arg('--songs', '7'));
const jsonOut = arg('--json', '');
const wavDir = arg('--wav', '');
Object.assign(VOCAL_TUNING, JSON.parse(arg('--tuning', '{}')));

const SCENARIOS: PriorScenario[] = ['exact', 'drift5', 'drift10', 'drift15', 'offset+3', 'offset-3', 'drift10_offset-3', 'missing30', 'jitter1s', 'shuffled', 'even', 'random', 'none'];

function songConfigs(n: number) {
  const out = [] as Array<{ name: string; song: SynthSong }>;
  const presets = [
    { name: 'pop-loud', o: { seed: 11, lineCount: 18, introSec: 14, vocalGain: 1 } },
    { name: 'buried-vocal', o: { seed: 22, lineCount: 18, introSec: 10, vocalGain: 0.5 } },
    { name: 'fast-tight', o: { seed: 33, lineCount: 24, introSec: 8, syllableSec: [0.12, 0.22] as [number, number], tightGapRate: 0.5 } },
    { name: 'ballad-break', o: { seed: 44, lineCount: 14, introSec: 20, syllableSec: [0.3, 0.7] as [number, number], breakSec: 16, bpm: 72 } },
    { name: 'long-intro', o: { seed: 55, lineCount: 16, introSec: 32, vocalGain: 0.7 } },
    { name: 'lead-synth', o: { seed: 77, lineCount: 18, introSec: 16, vocalGain: 0.8, leadInstrument: true, breakSec: 10 } },
    { name: 'fast-buried', o: { seed: 66, lineCount: 22, introSec: 6, vocalGain: 0.45, syllableSec: [0.14, 0.26] as [number, number], tightGapRate: 0.35 } },
  ];
  for (let i = 0; i < Math.min(n, presets.length); i++) out.push({ name: presets[i].name, song: synthSong(presets[i].o) });
  return out;
}

function writeWav(file: string, l: Float32Array, r: Float32Array, sr: number) {
  const n = l.length;
  const buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 4, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(l[i] * 20000))), 44 + i * 4);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(r[i] * 20000))), 46 + i * 4);
  }
  fs.writeFileSync(file, buf);
}

export function rawLinesFromPriors(song: SynthSong, priors: number[]) {
  return song.lines.map((l, i) => {
    const s = priors[i];
    const nextS = priors.slice(i + 1).find(Number.isFinite);
    const e = Number.isFinite(s) ? (Number.isFinite(nextS as number) && (nextS as number) > s ? Math.min(s + (l.end - l.start), nextS as number) : s + (l.end - l.start)) : NaN;
    return { text: l.text, start: Number.isFinite(s) ? s : undefined, end: Number.isFinite(e) ? e : undefined };
  });
}

function errors(pred: Array<{ start: number }>, truth: number[]) {
  const e = truth.map((t, i) => Math.abs((pred[i]?.start ?? Infinity) - t));
  const mean = e.reduce((s, v) => s + Math.min(v, 30), 0) / e.length;
  const within = e.filter((v) => v <= 0.3).length / e.length;
  const sorted = e.slice().sort((a, b) => a - b);
  return { mean, within, median: sorted[Math.floor(sorted.length / 2)], count: pred.length };
}

function wordErr(pred: Array<{ words?: Array<{ start: number }> }>, song: SynthSong) {
  const e: number[] = [];
  song.lines.forEach((l, i) => l.words.forEach((w, k) => e.push(Math.min(30, Math.abs((pred[i]?.words?.[k]?.start ?? Infinity) - w.start)))));
  return e.reduce((a, v) => a + v, 0) / Math.max(1, e.length);
}

const songs = songConfigs(songCount);
const rows: Array<Record<string, unknown>> = [];
const agg: Record<string, { b: number[]; a: number[]; bw: number[]; aw: number[]; wb: number[]; wa: number[] }> = {};
for (const { name, song } of songs) {
  if (wavDir) {
    fs.mkdirSync(wavDir, { recursive: true });
    writeWav(path.join(wavDir, `${name}.wav`), song.left, song.right, song.sampleRate);
    fs.writeFileSync(path.join(wavDir, `${name}.truth.json`), JSON.stringify(song.lines, null, 1));
  }
  const t0 = performance.now();
  const vocal = analyzeVocalActivity([song.left, song.right], song.sampleRate);
  const anaMs = performance.now() - t0;
  const truth = song.lines.map((l) => l.start);
  for (const sc of SCENARIOS) {
    const priors = corruptPriors(truth, sc, 7 + name.length);
    const raw = rawLinesFromPriors(song, priors);
    const before = finalizeSyncedLines({ rawLines: raw, durationSec: song.durationSec, revealLeadMs: 0 });
    const t1 = performance.now();
    const after = finalizeSyncedLines({ rawLines: raw, durationSec: song.durationSec, revealLeadMs: 0, vocal });
    const alignMs = performance.now() - t1;
    const eb = errors(before.lines, truth);
    const ea = errors(after.lines, truth);
    rows.push({ song: name, scenario: sc, before: eb, after: ea, applied: after.report.audioAlign?.applied, fit: after.report.audioAlign?.priorFit, debug: after.report.audioAlign?.debug, analysisMs: Math.round(anaMs), alignMs: Math.round(alignMs) });
    agg[sc] ||= { b: [], a: [], bw: [], aw: [], wb: [], wa: [] };
    agg[sc].wb.push(wordErr(before.lines, song));
    agg[sc].wa.push(wordErr(after.lines, song));
    agg[sc].b.push(eb.mean);
    agg[sc].a.push(ea.mean);
    agg[sc].bw.push(eb.within);
    agg[sc].aw.push(ea.within);
    if (after.lines.length !== song.lines.length) console.error(`!! ${name}/${sc}: ${after.lines.length} lines out of ${song.lines.length}`);
  }
  console.log(`${name}: ${song.lines.length} lines, ${song.durationSec.toFixed(1)} s, ${vocal.units.length} units, voiced ${vocal.voicedSec.toFixed(1)} s, analysis ${Math.round(anaMs)} ms`);
}
const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
console.log('\nscenario            | before mean | before <=0.3s | after mean | after <=0.3s | words before | words after');
for (const sc of SCENARIOS) {
  const g = agg[sc];
  console.log(
    `${sc.padEnd(19)} | ${avg(g.b).toFixed(2).padStart(9)} s | ${(avg(g.bw) * 100).toFixed(0).padStart(11)} % | ${avg(g.a).toFixed(2).padStart(8)} s | ${(avg(g.aw) * 100).toFixed(0).padStart(10)} % | ${avg(g.wb).toFixed(2).padStart(10)} s | ${avg(g.wa).toFixed(2).padStart(9)} s`
  );
}
if (process.argv.includes('--detail')) {
  for (const r of rows) {
    const b = r.before as ReturnType<typeof errors>;
    const a = r.after as ReturnType<typeof errors>;
    console.log(`${String(r.song).padEnd(14)} ${String(r.scenario).padEnd(18)} before ${b.mean.toFixed(2)} (${(b.within * 100).toFixed(0)}%) after ${a.mean.toFixed(2)} (${(a.within * 100).toFixed(0)}%) med ${a.median.toFixed(2)} applied=${r.applied} dbg=${JSON.stringify(r.debug, (k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v))} fit=${r.fit ? JSON.stringify(r.fit) : '-'}`);
  }
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(rows, null, 1));
