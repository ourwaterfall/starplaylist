import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  base64ToBytes,
  buildShazamSamples,
  bytesToBase64,
  crc32,
  decodeSignature,
  encodeSignatureUri,
  generateSignature,
  sampleOffsets,
  shazamSamplePlan,
  signatureCrcOk,
  toMono16k,
  SIG_DATA_URI_PREFIX,
} from './shazamSignature.ts';

const here = path.dirname(fileURLToPath(import.meta.url));

/** The same deterministic synthetic signal the fixture was made from (random tones + a little noise). */
function synth(): Int16Array {
  const n = 16000 * 10;
  const out = new Int16Array(n);
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
  let freqs = [440, 660, 990];
  for (let i = 0; i < n; i++) {
    if (i % 4000 === 0) freqs = [200 + rnd() * 600, 600 + rnd() * 1200, 1500 + rnd() * 3500];
    const t = i / 16000;
    let v = 0;
    for (const f of freqs) v += Math.sin(2 * Math.PI * f * t);
    v = (v / 3) * 0.6 + (rnd() - 0.5) * 0.05;
    out[i] = Math.round(v * 20000);
  }
  return out;
}

test('crc32 and base64 match the standard vectors', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253]);
  assert.equal(bytesToBase64(bytes), Buffer.from(bytes).toString('base64'));
  assert.deepEqual([...base64ToBytes(Buffer.from(bytes).toString('base64'))], [...bytes]);
});

test('signature matches shazamio-core (Rust) on the same audio: same header, same peaks within rounding', () => {
  const refUri = fs.readFileSync(path.join(here, '__fixtures__', 'shazamio-core-synthetic.sig.txt'), 'utf8').trim();
  assert.ok(signatureCrcOk(refUri), 'reference fixture CRC');
  const ref = decodeSignature(refUri);
  const mine = generateSignature(synth());
  const uri = encodeSignatureUri(mine);
  assert.ok(uri.startsWith(SIG_DATA_URI_PREFIX));
  assert.ok(signatureCrcOk(uri));
  assert.equal(mine.numberSamples, ref.numberSamples);
  assert.equal(mine.sampleRateHz, 16000);
  let total = 0;
  let near = 0;
  for (const band of [0, 1, 2, 3] as const) {
    const a = mine.bands.get(band) || [];
    const r = ref.bands.get(band) || [];
    // peak counts per band agree closely (f32 vs f64 rounding can flip a borderline peak)
    assert.ok(Math.abs(a.length - r.length) <= Math.max(2, r.length * 0.03), `band ${band}: ${a.length} vs ${r.length}`);
    for (const p of r) {
      total++;
      if (a.some((q) => Math.abs(q.fftPassNumber - p.fftPassNumber) <= 1 && Math.abs(q.correctedPeakFrequencyBin - p.correctedPeakFrequencyBin) <= 4 && Math.abs(q.peakMagnitude - p.peakMagnitude) <= 64)) near++;
    }
  }
  assert.ok(total > 50, `reference has peaks (${total})`);
  assert.ok(near / total >= 0.95, `${near}/${total} reference peaks reproduced`);
});

test('encode → decode round-trips every peak', () => {
  const sig = generateSignature(synth().subarray(0, 16000 * 6));
  const back = decodeSignature(encodeSignatureUri(sig));
  assert.equal(back.numberSamples, sig.numberSamples);
  for (const [band, peaks] of sig.bands) assert.deepEqual(back.bands.get(band), peaks);
});

test('toMono16k: mixes to mono, resamples, and a speed correction changes the length', () => {
  const rate = 44100;
  const l = new Float32Array(rate * 2).fill(0.5);
  const r = new Float32Array(rate * 2).fill(-0.5);
  const mono = toMono16k([l, r], rate);
  assert.ok(Math.abs(mono.length - 32000) <= 1);
  assert.ok(Math.abs(mono[100]) < 1e-6);
  // undoing a 1.25× speed-up stretches 2 s of upload into 2.5 s
  const slowed = toMono16k([l], rate, { speed: 1.25 });
  assert.ok(Math.abs(slowed.length - 40000) <= 2);
  const clip = toMono16k([l], rate, { startSec: 0.5, durationSec: 1, speed: 1.25 });
  assert.ok(Math.abs(clip.length - 16000) <= 2, String(clip.length));
});

test('sample plan: a few points across the song, then the sped-up / slowed guesses', () => {
  assert.deepEqual(sampleOffsets(8), [0]);
  const offs = sampleOffsets(200, 3, 12);
  assert.equal(offs.length, 3);
  assert.ok(offs[0] > 20 && offs[2] < 188);
  const plan = shazamSamplePlan(200);
  assert.deepEqual(plan.slice(0, 3).map((p) => p.speed), [1, 1, 1]);
  assert.ok(plan.slice(3).some((p) => p.speed > 1) && plan.slice(3).some((p) => p.speed < 1));
});

test('buildShazamSamples skips silence and returns valid signatures', () => {
  const rate = 16000;
  const silent = new Float32Array(rate * 30);
  assert.equal(buildShazamSamples([silent], rate).length, 0);
  const music = Float32Array.from(synth(), (v) => v / 32768);
  const s = buildShazamSamples([music], rate, { points: 1, speeds: [] });
  assert.equal(s.length, 1);
  assert.ok(signatureCrcOk(s[0].uri));
  assert.ok(s[0].samplems >= 9000 && s[0].samplems <= 12000);
});
