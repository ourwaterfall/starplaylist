/**
 * Cut a PCM WAV into a sub-range without decoding (used by the server to send long songs to
 * Gemini in overlapping chunks). Self-contained: server.ts imports this file directly.
 */

export interface WavInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  dataOffset: number;
  dataLength: number;
  durationSec: number;
}

/** Parse a RIFF/WAVE PCM header. Returns null for anything that is not plain PCM WAV. */
export function parseWavHeader(buf: Uint8Array): WavInfo | null {
  if (buf.length < 44) return null;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const tag = (o: number) => String.fromCharCode(buf[o], buf[o + 1], buf[o + 2], buf[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let off = 12;
  let fmt: { channels: number; sampleRate: number; bits: number; format: number } | null = null;
  while (off + 8 <= buf.length) {
    const id = tag(off);
    const size = view.getUint32(off + 4, true);
    if (id === 'fmt ') {
      fmt = {
        format: view.getUint16(off + 8, true),
        channels: view.getUint16(off + 10, true),
        sampleRate: view.getUint32(off + 12, true),
        bits: view.getUint16(off + 22, true),
      };
    } else if (id === 'data') {
      if (!fmt || fmt.format !== 1) return null;
      const dataLength = Math.min(size, buf.length - (off + 8));
      const bytesPerSec = fmt.sampleRate * fmt.channels * (fmt.bits / 8);
      return {
        sampleRate: fmt.sampleRate,
        channels: fmt.channels,
        bitsPerSample: fmt.bits,
        dataOffset: off + 8,
        dataLength,
        durationSec: bytesPerSec > 0 ? dataLength / bytesPerSec : 0,
      };
    }
    off += 8 + size + (size % 2);
  }
  return null;
}

/** New WAV file holding [startSec, endSec) of the input. */
export function sliceWav(buf: Uint8Array, startSec: number, endSec: number): Uint8Array {
  const info = parseWavHeader(buf);
  if (!info) throw new Error('Not a PCM WAV file');
  const frameBytes = info.channels * (info.bitsPerSample / 8);
  const totalFrames = Math.floor(info.dataLength / frameBytes);
  const f0 = Math.max(0, Math.min(totalFrames, Math.floor(startSec * info.sampleRate)));
  const f1 = Math.max(f0, Math.min(totalFrames, Math.ceil(endSec * info.sampleRate)));
  const dataLen = (f1 - f0) * frameBytes;
  const out = new Uint8Array(44 + dataLen);
  const v = new DataView(out.buffer);
  const w = (o: number, s: string) => {
    for (let i = 0; i < 4; i++) out[o + i] = s.charCodeAt(i);
  };
  w(0, 'RIFF');
  v.setUint32(4, 36 + dataLen, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, info.channels, true);
  v.setUint32(24, info.sampleRate, true);
  v.setUint32(28, info.sampleRate * frameBytes, true);
  v.setUint16(32, frameBytes, true);
  v.setUint16(34, info.bitsPerSample, true);
  w(36, 'data');
  v.setUint32(40, dataLen, true);
  out.set(buf.subarray(info.dataOffset + f0 * frameBytes, info.dataOffset + f1 * frameBytes), 44);
  return out;
}
