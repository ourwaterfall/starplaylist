/**
 * WAV (PCM 16-bit, the app's STT windows) → MP3 on the server, for sources that only take MP3
 * (the Nemotron karaoke demo answers "Please upload a valid MP3 recording." to WAV). Pure JS
 * (@breezystack/lamejs, ~470 KB, no native code), so the publish size stays small.
 */
import { Mp3Encoder } from '@breezystack/lamejs';

export interface PcmAudio {
  sampleRate: number;
  channels: number;
  /** Interleaved 16-bit samples. */
  samples: Int16Array;
}

/** Reads a RIFF/WAVE file with 16-bit PCM (or 32-bit float) data; null when it is not one. */
export function parseWav(buf: Uint8Array): PcmAudio | null {
  if (buf.length < 44) return null;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const tag = (o: number) => String.fromCharCode(buf[o], buf[o + 1], buf[o + 2], buf[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let off = 12;
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null;
  while (off + 8 <= buf.length) {
    const id = tag(off);
    const size = dv.getUint32(off + 4, true);
    const body = off + 8;
    if (id === 'fmt ') {
      fmt = { format: dv.getUint16(body, true), channels: dv.getUint16(body + 2, true), rate: dv.getUint32(body + 4, true), bits: dv.getUint16(body + 14, true) };
    } else if (id === 'data' && fmt) {
      const end = Math.min(buf.length, body + size);
      if (fmt.format === 1 && fmt.bits === 16) {
        const n = Math.floor((end - body) / 2);
        const samples = new Int16Array(n);
        for (let i = 0; i < n; i++) samples[i] = dv.getInt16(body + i * 2, true);
        return { sampleRate: fmt.rate, channels: fmt.channels, samples };
      }
      if (fmt.format === 3 && fmt.bits === 32) {
        const n = Math.floor((end - body) / 4);
        const samples = new Int16Array(n);
        for (let i = 0; i < n; i++) samples[i] = Math.max(-32768, Math.min(32767, Math.round(dv.getFloat32(body + i * 4, true) * 32767)));
        return { sampleRate: fmt.rate, channels: fmt.channels, samples };
      }
      return null;
    }
    off = body + size + (size % 2);
  }
  return null;
}

/** MP3 bytes for PCM audio (mono or stereo; other channel counts are mixed to mono). */
export function encodeMp3(pcm: PcmAudio, kbps = 96): Uint8Array {
  let { channels, samples } = pcm;
  if (channels > 2) {
    const frames = Math.floor(samples.length / channels);
    const mono = new Int16Array(frames);
    for (let f = 0; f < frames; f++) {
      let s = 0;
      for (let c = 0; c < channels; c++) s += samples[f * channels + c];
      mono[f] = Math.round(s / channels);
    }
    samples = mono;
    channels = 1;
  }
  const enc = new Mp3Encoder(channels, pcm.sampleRate, kbps);
  const frames = Math.floor(samples.length / channels);
  let left = samples;
  let right: Int16Array | undefined;
  if (channels === 2) {
    left = new Int16Array(frames);
    right = new Int16Array(frames);
    for (let f = 0; f < frames; f++) {
      left[f] = samples[f * 2];
      right[f] = samples[f * 2 + 1];
    }
  }
  const parts: Uint8Array[] = [];
  const block = 1152 * 8;
  for (let i = 0; i < frames; i += block) {
    const out = right ? enc.encodeBuffer(left.subarray(i, i + block), right.subarray(i, i + block)) : enc.encodeBuffer(left.subarray(i, i + block));
    if (out.length) parts.push(new Uint8Array(out));
  }
  const tail = enc.flush();
  if (tail.length) parts.push(new Uint8Array(tail));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const mp3 = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    mp3.set(p, o);
    o += p.length;
  }
  return mp3;
}

/** "ID3" or an MPEG frame sync at the start = already MP3. */
export function looksLikeMp3(buf: Uint8Array): boolean {
  return (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
}

/** MP3 for an uploaded window (WAV is encoded; MP3 passes through); null when it is neither. */
export function toMp3(buf: Uint8Array): Uint8Array | null {
  if (looksLikeMp3(buf)) return buf;
  const pcm = parseWav(buf);
  return pcm ? encodeMp3(pcm) : null;
}
