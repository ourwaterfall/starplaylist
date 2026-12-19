import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeVocalOnsets, applyRevealLead, findEnergyDecay, refineLinesWithAudio, mixToMono } from './audioRefine.ts';
import type { SyncLine } from './syncCore.ts';

const SR = 16000;

/** Synthetic "vocal": harmonic tone bursts (220 Hz + partials) with a fast attack, at known times. */
function synthVoice(durSec: number, notes: Array<{ t: number; len: number }>, noise = 0.002): Float32Array {
  const x = new Float32Array(Math.round(durSec * SR));
  let seed = 12345;
  for (let i = 0; i < x.length; i++) {
    seed = (seed * 16807) % 2147483647;
    x[i] = ((seed / 2147483647) * 2 - 1) * noise;
  }
  for (const n of notes) {
    const f0 = 180 + 40 * Math.sin(n.t);
    const i0 = Math.round(n.t * SR);
    const i1 = Math.min(x.length, Math.round((n.t + n.len) * SR));
    for (let i = i0; i < i1; i++) {
      const tt = (i - i0) / SR;
      const env = Math.min(1, tt / 0.008) * Math.min(1, (n.t + n.len - i / SR) / 0.03);
      let v = 0;
      for (let h = 1; h <= 8; h++) v += Math.sin(2 * Math.PI * f0 * h * tt) / h;
      x[i] += 0.25 * env * v;
    }
  }
  return x;
}

const NOTES = [
  { t: 0.8, len: 0.3 }, { t: 1.25, len: 0.25 }, { t: 1.7, len: 0.5 },
  { t: 3.1, len: 0.2 }, { t: 3.45, len: 0.3 }, { t: 3.95, len: 1.2 },
];
const AUDIO = synthVoice(6.5, NOTES);
const LINE_TEXTS = ['one two three', 'four five sixxxx'];

function linesFrom(starts: number[]): SyncLine[] {
  let k = 0;
  return LINE_TEXTS.map((text) => {
    const tokens = text.split(' ');
    const words = tokens.map((t) => {
      const s = starts[k++];
      return { text: t, start: s, end: s + 0.2 };
    });
    return { text, start: words[0].start, end: words[words.length - 1].end, words };
  });
}

test('analyzeVocalOnsets: finds every synthetic vocal attack within 30 ms', () => {
  const a = analyzeVocalOnsets(AUDIO, SR);
  for (const n of NOTES) {
    const near = a.onsets.filter((o) => Math.abs(o.t - n.t) <= 0.03);
    assert.ok(near.length >= 1, `onset near ${n.t}: ${a.onsets.map((o) => o.t).join(',')}`);
  }
  // The first attack after silence is marked as such.
  const first = a.onsets.find((o) => Math.abs(o.t - 0.8) <= 0.03)!;
  assert.ok(first.silenceBefore > 0.5);
});

test('analyzeVocalOnsets: decimates 48 kHz input and stays fast (3-minute song)', () => {
  const long = new Float32Array(48000 * 180);
  for (let i = 0; i < long.length; i++) long[i] = Math.sin(i * 0.05) * (Math.floor(i / 24000) % 2 ? 0.3 : 0.001);
  const t0 = performance.now();
  const a = analyzeVocalOnsets(long, 48000);
  const ms = performance.now() - t0;
  assert.ok(Math.abs(a.durationSec - 180) < 0.01);
  assert.ok(ms < 4000, `analysis took ${ms.toFixed(0)} ms`);
});

test('findEnergyDecay: end of a held note', () => {
  const a = analyzeVocalOnsets(AUDIO, SR);
  const d = findEnergyDecay(a, 4.0, 6.4);
  assert.ok(d !== null && Math.abs(d - 5.15) < 0.1, `decay ${d}`);
});

test('refineLinesWithAudio: pulls ±80 ms errors back onto the attacks', () => {
  const a = analyzeVocalOnsets(AUDIO, SR);
  const truth = NOTES.map((n) => n.t);
  const jitter = [0.07, -0.08, 0.06, -0.07, 0.08, -0.06];
  const noisy = linesFrom(truth.map((t, i) => t + jitter[i]));
  const before = truth.reduce((s, t, i) => s + Math.abs(noisy.flatMap((l) => l.words)[i].start - t), 0) / truth.length;
  const { lines, stats } = refineLinesWithAudio(noisy, a, { durationSec: 6.5 });
  const after = truth.reduce((s, t, i) => s + Math.abs(lines.flatMap((l) => l.words)[i].start - t), 0) / truth.length;
  assert.ok(after < before / 2, `before ${before.toFixed(3)} after ${after.toFixed(3)}`);
  assert.ok(stats.snapped >= 4);
});

test('refineLinesWithAudio: output is monotonic, non-overlapping, min 60 ms, held note extended', () => {
  const a = analyzeVocalOnsets(AUDIO, SR);
  const { lines } = refineLinesWithAudio(linesFrom(NOTES.map((n) => n.t)), a, { durationSec: 6.5 });
  const ws = lines.flatMap((l) => l.words);
  for (let i = 0; i < ws.length; i++) {
    assert.ok(ws[i].end - ws[i].start >= 0.06 - 1e-6);
    if (i) assert.ok(ws[i].start >= ws[i - 1].end - 1e-9);
  }
  const held = ws[ws.length - 1];
  assert.ok(held.end > 4.9, `held note ends at ${held.end}`);
});

test('refineLinesWithAudio: correct input is left (nearly) alone', () => {
  const a = analyzeVocalOnsets(AUDIO, SR);
  const truth = NOTES.map((n) => n.t);
  const { lines } = refineLinesWithAudio(linesFrom(truth), a, { durationSec: 6.5 });
  lines.flatMap((l) => l.words).forEach((w, i) => assert.ok(Math.abs(w.start - truth[i]) < 0.03, `${w.text} ${w.start} vs ${truth[i]}`));
});

test('refineLinesWithAudio: no onsets nearby -> timing unchanged (no invented moves)', () => {
  const silent = new Float32Array(SR * 6);
  const a = analyzeVocalOnsets(silent, SR);
  const input = linesFrom([0.8, 1.25, 1.7, 3.1, 3.45, 3.95]);
  const { lines } = refineLinesWithAudio(input, a, { durationSec: 6 });
  lines.flatMap((l) => l.words).forEach((w, i) => assert.ok(Math.abs(w.start - input.flatMap((l) => l.words)[i].start) < 1e-6));
});

test('applyRevealLead: shifts earlier by the lead, clamps at 0, reversible by a negative lead', () => {
  const input = linesFrom([0.02, 1.25, 1.7, 3.1, 3.45, 3.95]);
  const led = applyRevealLead(input, 50, 6.5);
  assert.equal(led[0].words[0].start, 0);
  assert.ok(Math.abs(led[1].words[0].start - 3.05) < 1e-6);
  const back = applyRevealLead(led, -50, 6.5);
  assert.ok(Math.abs(back[1].words[0].start - 3.1) < 1e-6);
});

test('mixToMono averages channels', () => {
  const buf = { numberOfChannels: 2, getChannelData: (c: number) => new Float32Array([c ? 1 : 0, c ? 1 : 0]) };
  assert.deepEqual(Array.from(mixToMono(buf)), [0.5, 0.5]);
});
