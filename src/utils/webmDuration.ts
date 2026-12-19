/**
 * Writes the missing Duration into a WebM made by MediaRecorder.
 *
 * MediaRecorder streams its WebM, so it never goes back to write the Segment > Info > Duration
 * element. Without it, ffprobe reports duration=N/A and many Android players show a wrong length
 * (often ~2 s) or stop early. This patches only the file's header: the Info element is rebuilt with
 * a Duration (float64, in TimecodeScale units) and everything after it is reused unchanged.
 *
 * Only used by the MediaRecorder fallback; the WebCodecs path writes complete files itself.
 */

const ID_EBML = 0x1a45dfa3;
const ID_SEGMENT = 0x18538067;
const ID_INFO = 0x1549a966;
const ID_SEEKHEAD = 0x114d9b74;
const ID_TIMECODE_SCALE = 0x2ad7b1;
const ID_DURATION = 0x4489;

interface Vint {
  value: number;
  length: number;
  unknown: boolean;
}

function readId(buf: Uint8Array, pos: number): Vint | null {
  if (pos >= buf.length) return null;
  const first = buf[pos];
  let len = 1;
  let mask = 0x80;
  while (len <= 4 && !(first & mask)) {
    mask >>= 1;
    len++;
  }
  if (len > 4 || pos + len > buf.length) return null;
  let value = 0;
  for (let i = 0; i < len; i++) value = value * 256 + buf[pos + i];
  return { value, length: len, unknown: false };
}

function readSize(buf: Uint8Array, pos: number): Vint | null {
  if (pos >= buf.length) return null;
  const first = buf[pos];
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && !(first & mask)) {
    mask >>= 1;
    len++;
  }
  if (len > 8 || pos + len > buf.length) return null;
  let value = first & (mask - 1);
  let allOnes = value === mask - 1;
  for (let i = 1; i < len; i++) {
    const b = buf[pos + i];
    if (b !== 0xff) allOnes = false;
    value = value * 256 + b;
  }
  return { value, length: len, unknown: allOnes };
}

/** EBML size vint of exactly `width` bytes (null when the value does not fit). */
export function encodeSize(value: number, width?: number): Uint8Array | null {
  let len = width ?? 1;
  if (width === undefined) {
    while (len < 8 && value >= 2 ** (7 * len) - 1) len++;
  }
  if (value >= 2 ** (7 * len) - 1) return null;
  const out = new Uint8Array(len);
  let v = value;
  for (let i = len - 1; i >= 0; i--) {
    out[i] = v % 256;
    v = Math.floor(v / 256);
  }
  out[0] |= 0x80 >> (len - 1);
  return out;
}

function idBytes(id: number): Uint8Array {
  const bytes: number[] = [];
  let v = id;
  while (v > 0) {
    bytes.unshift(v & 0xff);
    v = Math.floor(v / 256);
  }
  return Uint8Array.from(bytes);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function durationElement(durationUnits: number): Uint8Array {
  const out = new Uint8Array(2 + 1 + 8);
  out[0] = 0x44;
  out[1] = 0x89;
  out[2] = 0x88; // size 8
  new DataView(out.buffer).setFloat64(3, durationUnits, false);
  return out;
}

export interface WebmDurationPatch {
  /** Replacement for bytes [0, consumed) of the original file. */
  head: Uint8Array;
  consumed: number;
}

/** Reads the Duration (seconds) from a WebM header, or null when it has none. */
export function readWebmDurationSec(buf: Uint8Array): number | null {
  const loc = locateInfo(buf);
  if (!loc) return null;
  let scale = 1_000_000;
  let dur: number | null = null;
  for (let p = loc.dataStart; p < loc.dataEnd; ) {
    const id = readId(buf, p);
    if (!id) break;
    const size = readSize(buf, p + id.length);
    if (!size) break;
    const data = p + id.length + size.length;
    if (id.value === ID_TIMECODE_SCALE) {
      let v = 0;
      for (let i = 0; i < size.value; i++) v = v * 256 + buf[data + i];
      scale = v;
    } else if (id.value === ID_DURATION) {
      const dv = new DataView(buf.buffer, buf.byteOffset + data, size.value);
      dur = size.value === 4 ? dv.getFloat32(0, false) : dv.getFloat64(0, false);
    }
    p = data + size.value;
  }
  return dur === null ? null : (dur * scale) / 1e9;
}

interface InfoLocation {
  segmentSizePos: number;
  segmentSize: Vint;
  infoStart: number;
  dataStart: number;
  dataEnd: number;
  hasSeekHead: boolean;
}

function locateInfo(buf: Uint8Array): InfoLocation | null {
  const ebml = readId(buf, 0);
  if (!ebml || ebml.value !== ID_EBML) return null;
  const ebmlSize = readSize(buf, ebml.length);
  if (!ebmlSize || ebmlSize.unknown) return null;
  let p = ebml.length + ebmlSize.length + ebmlSize.value;
  const seg = readId(buf, p);
  if (!seg || seg.value !== ID_SEGMENT) return null;
  const segmentSizePos = p + seg.length;
  const segSize = readSize(buf, segmentSizePos);
  if (!segSize) return null;
  p = segmentSizePos + segSize.length;
  let hasSeekHead = false;
  while (p < buf.length) {
    const id = readId(buf, p);
    if (!id) return null;
    const size = readSize(buf, p + id.length);
    if (!size || size.unknown) return null; // reached a Cluster (or something streaming) before Info
    const dataStart = p + id.length + size.length;
    if (id.value === ID_SEEKHEAD) hasSeekHead = true;
    if (id.value === ID_INFO) {
      if (dataStart + size.value > buf.length) return null;
      return { segmentSizePos, segmentSize: segSize, infoStart: p, dataStart, dataEnd: dataStart + size.value, hasSeekHead };
    }
    p = dataStart + size.value;
  }
  return null;
}

/**
 * Builds a header with Duration set to `durationSec`. Returns null when the bytes are not a WebM
 * header we can safely patch (the caller then keeps the original file).
 */
export function patchWebmDuration(buf: Uint8Array, durationSec: number): WebmDurationPatch | null {
  if (!(durationSec > 0) || !Number.isFinite(durationSec)) return null;
  const loc = locateInfo(buf);
  if (!loc) return null;

  let scale = 1_000_000;
  const kept: Uint8Array[] = [];
  for (let p = loc.dataStart; p < loc.dataEnd; ) {
    const id = readId(buf, p);
    if (!id) return null;
    const size = readSize(buf, p + id.length);
    if (!size || size.unknown) return null;
    const end = p + id.length + size.length + size.value;
    if (end > loc.dataEnd) return null;
    if (id.value === ID_TIMECODE_SCALE) {
      let v = 0;
      for (let i = 0; i < size.value; i++) v = v * 256 + buf[p + id.length + size.length + i];
      if (v > 0) scale = v;
    }
    if (id.value !== ID_DURATION) kept.push(buf.subarray(p, end));
    p = end;
  }

  const units = (durationSec * 1e9) / scale;
  const infoData = concat([...kept, durationElement(units)]);
  const oldInfoLen = loc.dataEnd - loc.infoStart;
  const infoSize = encodeSize(infoData.length);
  if (!infoSize) return null;
  const newInfo = concat([idBytes(ID_INFO), infoSize, infoData]);
  const delta = newInfo.length - oldInfoLen;

  // Something after Info is addressed by byte offset (SeekHead); only a same-size rewrite is safe
  // then. MediaRecorder never writes a SeekHead, so this only guards foreign files.
  if (loc.hasSeekHead && delta !== 0) return null;

  let segSizeBytes = buf.subarray(loc.segmentSizePos, loc.segmentSizePos + loc.segmentSize.length);
  if (!loc.segmentSize.unknown && delta !== 0) {
    const enc = encodeSize(loc.segmentSize.value + delta, loc.segmentSize.length);
    if (!enc) return null;
    segSizeBytes = enc;
  }
  const head = concat([
    buf.subarray(0, loc.segmentSizePos),
    segSizeBytes,
    buf.subarray(loc.segmentSizePos + loc.segmentSize.length, loc.infoStart),
    newInfo,
  ]);
  return { head, consumed: loc.dataEnd };
}

/** Blob version: reads only the first 256 KB, keeps the rest of the file as a Blob slice. */
export async function fixWebmDuration(blob: Blob, durationSec: number): Promise<Blob> {
  try {
    const headBuf = new Uint8Array(await blob.slice(0, Math.min(blob.size, 256 * 1024)).arrayBuffer());
    const patch = patchWebmDuration(headBuf, durationSec);
    if (!patch) return blob;
    return new Blob([patch.head as BlobPart, blob.slice(patch.consumed)], { type: blob.type || 'video/webm' });
  } catch {
    return blob;
  }
}
