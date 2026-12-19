import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeSize, fixWebmDuration, patchWebmDuration, readWebmDurationSec } from './webmDuration';

const cat = (...parts: number[][]) => parts.flat();
const el = (id: number[], data: number[], unknownSize = false) =>
  cat(id, unknownSize ? [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff] : Array.from(encodeSize(data.length)!), data);

/** What Chrome's MediaRecorder writes: EBML header, Segment of unknown size, Info without Duration, Tracks, Cluster. */
function mediaRecorderLikeWebm(opts: { segmentKnown?: boolean; duration4?: number; seekHead?: boolean } = {}) {
  const ebml = el([0x1a, 0x45, 0xdf, 0xa3], cat(el([0x42, 0x82], [...'webm'].map((c) => c.charCodeAt(0)))));
  const infoChildren = cat(
    el([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40]), // TimecodeScale 1,000,000
    el([0x4d, 0x80], [...'Chrome'].map((c) => c.charCodeAt(0))),
    opts.duration4 !== undefined
      ? el([0x44, 0x89], Array.from(new Uint8Array(new Float32Array([opts.duration4]).buffer).reverse()))
      : []
  );
  const info = el([0x15, 0x49, 0xa9, 0x66], infoChildren);
  const tracks = el([0x16, 0x54, 0xae, 0x6b], [0xae, 0x80]);
  const cluster = cat([0x1f, 0x43, 0xb6, 0x75], [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], [0xe7, 0x81, 0x00], new Array(50).fill(7));
  const seekHead = opts.seekHead ? el([0x11, 0x4d, 0x9b, 0x74], [0xec, 0x80]) : [];
  const segBody = cat(seekHead, info, tracks, cluster);
  const segment = opts.segmentKnown
    ? cat([0x18, 0x53, 0x80, 0x67], Array.from(encodeSize(segBody.length, 8)!), segBody)
    : cat([0x18, 0x53, 0x80, 0x67], [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], segBody);
  return { bytes: Uint8Array.from(cat(ebml, segment)), tail: Uint8Array.from(cat(tracks, cluster)) };
}

function apply(buf: Uint8Array, durationSec: number) {
  const patch = patchWebmDuration(buf, durationSec);
  assert.ok(patch, 'patch expected');
  const out = new Uint8Array(patch.head.length + buf.length - patch.consumed);
  out.set(patch.head, 0);
  out.set(buf.subarray(patch.consumed), patch.head.length);
  return out;
}

test('adds Duration to a MediaRecorder-style WebM and keeps everything after Info intact', () => {
  const { bytes, tail } = mediaRecorderLikeWebm();
  assert.equal(readWebmDurationSec(bytes), null);
  const out = apply(bytes, 187.432);
  assert.ok(Math.abs(readWebmDurationSec(out)! - 187.432) < 1e-6);
  assert.deepEqual(out.subarray(out.length - tail.length), tail);
});

test('overwrites an existing (float32) Duration', () => {
  const { bytes } = mediaRecorderLikeWebm({ duration4: 2000 });
  assert.ok(Math.abs(readWebmDurationSec(bytes)! - 2) < 1e-6);
  const out = apply(bytes, 64.5);
  assert.ok(Math.abs(readWebmDurationSec(out)! - 64.5) < 1e-6);
});

test('grows a known Segment size by exactly the bytes added', () => {
  const { bytes } = mediaRecorderLikeWebm({ segmentKnown: true });
  const out = apply(bytes, 10);
  assert.equal(out.length - bytes.length, 11);
  // Segment id at offset after the EBML header; its 8-byte size must still cover the rest of the file.
  const segStart = out.indexOf(0x18);
  const sizeBytes = out.subarray(segStart + 4, segStart + 12);
  let size = sizeBytes[0] & 0x00;
  for (let i = 1; i < 8; i++) size = size * 256 + sizeBytes[i];
  assert.equal(size, out.length - (segStart + 12));
});

test('refuses to shift bytes when a SeekHead addresses offsets', () => {
  const { bytes } = mediaRecorderLikeWebm({ seekHead: true });
  assert.equal(patchWebmDuration(bytes, 10), null);
});

test('rejects non-WebM data and bad durations', () => {
  assert.equal(patchWebmDuration(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]), 10), null);
  const { bytes } = mediaRecorderLikeWebm();
  assert.equal(patchWebmDuration(bytes, 0), null);
  assert.equal(patchWebmDuration(bytes, Number.NaN), null);
});

test('Blob helper patches and leaves unpatchable files untouched', async () => {
  const { bytes } = mediaRecorderLikeWebm();
  const fixed = await fixWebmDuration(new Blob([bytes], { type: 'video/webm' }), 33.3);
  const buf = new Uint8Array(await fixed.arrayBuffer());
  assert.ok(Math.abs(readWebmDurationSec(buf)! - 33.3) < 1e-6);
  assert.equal(fixed.type, 'video/webm');
  const junk = new Blob([new Uint8Array([1, 2, 3])]);
  assert.equal(await fixWebmDuration(junk, 5), junk);
});

test('size vints', () => {
  assert.deepEqual(Array.from(encodeSize(5)!), [0x85]);
  assert.deepEqual(Array.from(encodeSize(200)!), [0x40, 0xc8]);
  assert.deepEqual(Array.from(encodeSize(5, 8)!), [0x01, 0, 0, 0, 0, 0, 0, 5]);
  assert.equal(encodeSize(300, 1), null);
});
