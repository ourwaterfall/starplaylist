import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeMonoWav, vocalFocus } from './vocalFocus';

const SR = 44100;
const rms = (x: Float32Array, a: number, b: number) => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, b - a));
};

test('vocal focus keeps a centred, moving voice and drops a wide sound and a held centre pad', () => {
  const n = SR * 4;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    // centre "voice": 440 Hz bursts 1.0-1.5 s and 2.5-3.0 s
    const voice = (t >= 1 && t < 1.5) || (t >= 2.5 && t < 3) ? 0.4 * Math.sin(2 * Math.PI * 440 * t) : 0;
    // centre pad held the whole time (sustained: should fade)
    const pad = 0.3 * Math.sin(2 * Math.PI * 220 * t);
    // wide noise (different in each channel)
    L[i] = voice + pad + 0.2 * rnd();
    R[i] = voice + pad + 0.2 * rnd();
  }
  const r = vocalFocus([L, R], SR);
  assert.equal(r.sampleRate, 16000);
  assert.ok(Math.abs(r.samples.length - 4 * 16000) <= 2);
  const at = (s: number, e: number) => rms(r.samples, Math.round(s * 16000), Math.round(e * 16000));
  const voiced = (at(1.1, 1.4) + at(2.6, 2.9)) / 2;
  const quiet = (at(0.2, 0.8) + at(1.8, 2.3) + at(3.3, 3.8)) / 3;
  assert.ok(voiced > 4 * quiet, `voice ${voiced.toFixed(3)} vs rest ${quiet.toFixed(3)}`);
  assert.equal(r.stereo, true);
});

test('vocal focus works on mono and on silence', () => {
  const mono = new Float32Array(SR);
  for (let i = 0; i < mono.length; i++) mono[i] = i > SR / 2 ? 0.3 * Math.sin((2 * Math.PI * 300 * i) / SR) : 0;
  const r = vocalFocus([mono], SR);
  assert.equal(r.stereo, false);
  assert.ok(r.samples.length > 15000);
  const s = vocalFocus([new Float32Array(SR), new Float32Array(SR)], SR);
  assert.ok(s.samples.every((v) => v === 0));
});

test('encodeMonoWav writes a 16-bit PCM header', () => {
  const b = encodeMonoWav(new Float32Array([0, 0.5, -0.5]), 16000);
  const v = new DataView(b.buffer);
  assert.equal(String.fromCharCode(...b.slice(0, 4)), 'RIFF');
  assert.equal(v.getUint32(24, true), 16000);
  assert.equal(v.getUint16(34, true), 16);
  assert.equal(b.length, 44 + 6);
});
