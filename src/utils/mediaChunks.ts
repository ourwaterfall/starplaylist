export const CLOUD_MEDIA_CHUNK_BYTES = 450_000;
export const MAX_CLOUD_MEDIA_BYTES = 32 * 1024 * 1024;
export const MAX_CLOUD_MEDIA_CHUNKS = Math.ceil(MAX_CLOUD_MEDIA_BYTES / CLOUD_MEDIA_CHUNK_BYTES);

export interface IndexedMediaChunk {
  index: number;
  bytes: Uint8Array;
}

/**
 * Splits a contiguous byte buffer into fixed-size chunks safely below Firestore's 1 MiB document ceiling.
 */
export function sliceBytesIntoChunks(
  bytes: Uint8Array,
  chunkSize = CLOUD_MEDIA_CHUNK_BYTES
): Uint8Array[] {
  if (!bytes || bytes.byteLength === 0) {
    throw new Error('Audio buffer is empty.');
  }
  const safeSize = Math.max(1024, Math.min(512 * 1024, Math.floor(chunkSize)));
  const out: Uint8Array[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += safeSize) {
    const end = Math.min(bytes.byteLength, offset + safeSize);
    out.push(bytes.subarray(offset, end));
  }
  if (out.length > MAX_CLOUD_MEDIA_CHUNKS) {
    throw new Error(`Audio exceeds maximum cloud chunk count (${MAX_CLOUD_MEDIA_CHUNKS}).`);
  }
  return out;
}

/**
 * Validates chunk completeness and concatenates ordered chunks back into the exact binary payload.
 */
export function reassembleChunks(
  chunks: IndexedMediaChunk[],
  expectedCount?: number
): Uint8Array {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    throw new Error('No cloud audio chunks found.');
  }
  const ordered = [...chunks].sort((a, b) => a.index - b.index);
  const count = expectedCount !== undefined ? expectedCount : ordered.length;
  if (count <= 0 || ordered.length < count) {
    throw new Error(`Incomplete cloud audio: expected ${count} chunks, got ${ordered.length}.`);
  }

  let totalLength = 0;
  for (let i = 0; i < count; i++) {
    const item = ordered[i];
    if (!item || item.index !== i || !(item.bytes instanceof Uint8Array) || item.bytes.byteLength === 0) {
      throw new Error(`Missing or corrupt audio chunk #${i}.`);
    }
    totalLength += item.bytes.byteLength;
  }

  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (let i = 0; i < count; i++) {
    const part = ordered[i].bytes;
    combined.set(part, offset);
    offset += part.byteLength;
  }
  return combined;
}
