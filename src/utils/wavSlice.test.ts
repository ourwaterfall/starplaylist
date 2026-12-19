import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWavHeader, sliceWav } from './wavSlice.ts';

function makeWav(samples: number[], sr = 16000): Uint8Array {
  const out = new Uint8Array(44 + samples.length * 2);
  const v = new DataView(out.buffer);
  const w = (o: number, s: string) => [...s].forEach((c, i) => (out[o + i] = c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => v.setInt16(44 + i * 2, s, true));
  return out;
}

test('parseWavHeader reads PCM WAV and rejects other data', () => {
  const info = parseWavHeader(makeWav(new Array(16000).fill(0)));
  assert.equal(info?.sampleRate, 16000);
  assert.equal(info?.durationSec, 1);
  assert.equal(parseWavHeader(new Uint8Array(100)), null);
});

test('sliceWav cuts exact sample ranges with a valid header', () => {
  const src = makeWav(Array.from({ length: 16000 * 3 }, (_, i) => i % 30000));
  const cut = sliceWav(src, 1, 2);
  const info = parseWavHeader(cut)!;
  assert.equal(info.durationSec, 1);
  const v = new DataView(cut.buffer);
  assert.equal(v.getInt16(44, true), 16000 % 30000);
  const tail = sliceWav(src, 2.5, 99);
  assert.equal(parseWavHeader(tail)!.durationSec, 0.5);
});
