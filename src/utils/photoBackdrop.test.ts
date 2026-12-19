import test from 'node:test';
import assert from 'node:assert/strict';
import { fitLongEdge, nightGain, orientedSize, parseImageHeader } from './photoBackdrop';

function jpeg(width: number, height: number, orientation?: number): ArrayBuffer {
  const bytes: number[] = [0xff, 0xd8];
  if (orientation) {
    // APP1 Exif, big-endian TIFF, one IFD entry (0x0112 orientation)
    const tiff = [0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
    const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const len = payload.length + 2;
    bytes.push(0xff, 0xe1, len >> 8, len & 255, ...payload);
  }
  bytes.push(0xff, 0xdb, 0, 4, 0, 0); // a DQT stub
  bytes.push(0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 0, 0, 0);
  while (bytes.length < 64) bytes.push(0);
  return new Uint8Array(bytes).buffer;
}

test('reads JPEG size and EXIF orientation without decoding pixels', () => {
  assert.deepEqual(parseImageHeader(jpeg(4000, 3000)), { width: 4000, height: 3000, orientation: 1, format: 'jpeg' });
  const rotated = parseImageHeader(jpeg(4000, 3000, 6))!;
  assert.equal(rotated.orientation, 6);
  assert.deepEqual(orientedSize(rotated), { w: 3000, h: 4000 });
});

test('reads PNG size; unknown data is null', () => {
  const png = new Uint8Array(32);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(png.buffer).setUint32(16, 8160);
  new DataView(png.buffer).setUint32(20, 6120);
  assert.deepEqual(parseImageHeader(png.buffer), { width: 8160, height: 6120, orientation: 1, format: 'png' });
  assert.equal(parseImageHeader(new Uint8Array(40).buffer), null);
});

test('photos are capped on the long edge and never upscaled', () => {
  assert.deepEqual(fitLongEdge(8160, 6120, 1920), { w: 1920, h: 1440 });
  assert.deepEqual(fitLongEdge(3000, 4000, 1920), { w: 1440, h: 1920 });
  assert.deepEqual(fitLongEdge(800, 600, 1920), { w: 800, h: 600 });
});

test('night grade only darkens bright photos, never below half', () => {
  const px = (v: number) => Array.from({ length: 64 }, (_, i) => (i % 4 === 3 ? 255 : v));
  assert.equal(nightGain(px(20)), 1);
  assert.ok(Math.abs(nightGain(px(104)) - 0.5) < 0.01);
  assert.equal(nightGain(px(250)), 0.5);
});
