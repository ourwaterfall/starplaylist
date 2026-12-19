import test from 'node:test';
import assert from 'node:assert/strict';
import { ChunkedBlobBuilder } from './chunkedBlob';

async function bytesOf(b: ChunkedBlobBuilder) {
  return Array.from(new Uint8Array(await b.toBlob('x').arrayBuffer()));
}

test('appends in order', async () => {
  const b = new ChunkedBlobBuilder();
  b.write(0, Uint8Array.of(1, 2, 3));
  b.write(3, Uint8Array.of(4, 5));
  assert.deepEqual(await bytesOf(b), [1, 2, 3, 4, 5]);
  assert.equal(b.size, 5);
});

test('patches earlier bytes, inside and across parts (mdat size rewrite)', async () => {
  const b = new ChunkedBlobBuilder();
  b.write(0, Uint8Array.of(0, 0, 0, 0, 9, 9));
  b.write(6, new Uint8Array(70 * 1024).fill(7)); // large -> stored as Blob
  b.write(6 + 70 * 1024, Uint8Array.of(8, 8));
  b.write(1, Uint8Array.of(0xaa, 0xbb)); // inside first part
  b.write(5, Uint8Array.of(0xcc, 0xdd)); // straddles parts 1 and 2 (Blob)
  const out = await bytesOf(b);
  assert.equal(out.length, 6 + 70 * 1024 + 2);
  assert.deepEqual(out.slice(0, 8), [0, 0xaa, 0xbb, 0, 9, 0xcc, 0xdd, 7]);
  assert.deepEqual(out.slice(-3), [7, 8, 8]);
});

test('a patch reaching past the end extends the file', async () => {
  const b = new ChunkedBlobBuilder();
  b.write(0, Uint8Array.of(1, 2, 3));
  b.write(2, Uint8Array.of(5, 6, 7));
  assert.deepEqual(await bytesOf(b), [1, 2, 5, 6, 7]);
  assert.equal(b.size, 5);
});

test('copies input so a reused buffer cannot corrupt the file', async () => {
  const b = new ChunkedBlobBuilder();
  const buf = Uint8Array.of(1, 2, 3);
  b.write(0, buf);
  buf.fill(0);
  assert.deepEqual(await bytesOf(b), [1, 2, 3]);
});

test('works as a WritableStream sink', async () => {
  const b = new ChunkedBlobBuilder();
  const w = b.writable().getWriter();
  await w.write({ type: 'write', data: Uint8Array.of(1, 2), position: 0 });
  await w.write({ type: 'write', data: Uint8Array.of(3), position: 2 });
  await w.write({ type: 'write', data: Uint8Array.of(9), position: 0 });
  await w.close();
  assert.deepEqual(await bytesOf(b), [9, 2, 3]);
});
