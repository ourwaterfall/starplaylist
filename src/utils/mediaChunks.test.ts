import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOUD_MEDIA_CHUNK_BYTES,
  MAX_CLOUD_MEDIA_CHUNKS,
  reassembleChunks,
  sliceBytesIntoChunks,
} from './mediaChunks';

test('sliceBytesIntoChunks splits payloads accurately and reassembleChunks restores exact bytes', () => {
  const input = new Uint8Array(10_500);
  for (let i = 0; i < input.length; i++) {
    input[i] = (i * 31 + 7) & 0xff;
  }
  const slices = sliceBytesIntoChunks(input, 2048);
  assert.equal(slices.length, 6);

  // Reassemble even when returned out of index order
  const shuffled = slices
    .map((bytes, index) => ({ index, bytes }))
    .reverse();
  const restored = reassembleChunks(shuffled, slices.length);
  assert.deepEqual(restored, input);
});

test('sliceBytesIntoChunks respects default chunk cap under 1 MiB', () => {
  assert.ok(CLOUD_MEDIA_CHUNK_BYTES < 512 * 1024);
  assert.ok(MAX_CLOUD_MEDIA_CHUNKS <= 80);
});

test('reassembleChunks throws clearly on missing chunk indices', () => {
  assert.throws(
    () =>
      reassembleChunks(
        [
          { index: 0, bytes: new Uint8Array([1, 2]) },
          { index: 2, bytes: new Uint8Array([3, 4]) },
        ],
        3
      ),
    /Incomplete cloud audio/
  );
  assert.throws(
    () =>
      reassembleChunks(
        [
          { index: 0, bytes: new Uint8Array([1, 2]) },
          { index: 2, bytes: new Uint8Array([3, 4]) },
        ],
        2
      ),
    /Missing or corrupt audio chunk #1/
  );
});
