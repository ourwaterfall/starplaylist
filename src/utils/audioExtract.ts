import { MAX_WAVEFORM_PEAKS } from './lyrics';
import { loadMediabunny } from './moduleLoad';
import { describeDecodeFailure } from './uploadMedia';

export interface AudioEnergyHints {
  firstActiveSec: number;
  lastActiveSec: number;
  silenceGaps: Array<{ start: number; end: number }>;
  energyOnsets: number[];
  vocalPhrases?: Array<{ start: number; end: number }>;
  onsetResolutionMs?: number;
}

export interface DecodedMediaInfo {
  durationSec: number;
  sampleRate: number;
  waveformPeaks: number[];
  extractedWavBlob: Blob;
  playbackWavBlob: Blob;
  audioBuffer: AudioBuffer;
  energyHints: AudioEnergyHints;
}

function writeString(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function encodeMonoWav(samples: Float32Array, sampleRate: number): Blob {
  const bytesPerSample = 2;
  const dataLength = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true); // 16-bit
  writeString(view, 36, 'data');
  view.setUint32(40, dataLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Renders a compact mono PCM WAV for a specific `[startSec, endSec]` window of
 * a decoded AudioBuffer so long tracks can be uploaded in small, reliable chunks.
 */
export async function encodeAudioSliceToWav(
  decoded: AudioBuffer,
  startSec: number,
  endSec: number,
  targetRate = 12000
): Promise<Blob> {
  const safeStart = Math.max(0, Math.min(decoded.duration - 0.1, startSec));
  const safeEnd = Math.max(safeStart + 0.1, Math.min(decoded.duration, endSec));
  const sliceDur = safeEnd - safeStart;
  const safeRate = Math.max(8000, Math.min(16000, Math.round(targetRate)));
  const frameCount = Math.max(1, Math.ceil(sliceDur * safeRate));

  const offline = new OfflineAudioContext(1, frameCount, safeRate);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start(0, safeStart, sliceDur);
  const rendered = await offline.startRendering();
  return encodeMonoWav(rendered.getChannelData(0), safeRate);
}

function encodeStereoOrMonoWav(buffer: AudioBuffer): Blob {
  const channels = Math.min(2, Math.max(1, buffer.numberOfChannels));
  const sampleRate = buffer.sampleRate;
  const frameCount = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const dataLength = frameCount * blockAlign;
  const out = new ArrayBuffer(44 + dataLength);
  const view = new DataView(out);

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, 'data');
  view.setUint32(40, dataLength, true);

  const chData: Float32Array[] = [];
  for (let c = 0; c < channels; c++) chData.push(buffer.getChannelData(c));

  let offset = 44;
  for (let i = 0; i < frameCount; i++) {
    for (let c = 0; c < channels; c++) {
      const s = Math.max(-1, Math.min(1, chData[c][i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([out], { type: 'audio/wav' });
}

/**
 * Fallback decoder for stored blobs that HTMLAudioElement refuses to play directly
 * (for example rare codecs or mismatched container headers). Re-renders to PCM WAV
 * bounded safely under ~24 MB.
 */
export async function decodeBlobToPlayableWav(
  blob: Blob,
  maxBytesLimit = 24 * 1024 * 1024
): Promise<Blob> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await decodeMediaFile(blob, ctx);
    const durationSec = Math.max(0.1, decoded.duration);
    const maxBytes = Math.max(512 * 1024, maxBytesLimit - 44);
    const stereoMaxRate = Math.floor(maxBytes / (durationSec * 4));
    const monoMaxRate = Math.floor(maxBytes / (durationSec * 2));
    const desiredRate = Math.min(44100, Math.max(16000, decoded.sampleRate || 44100));
    const channels = decoded.numberOfChannels > 1 && stereoMaxRate >= 22050 ? 2 : 1;
    const targetRate =
      channels === 2
        ? Math.max(16000, Math.min(desiredRate, stereoMaxRate))
        : Math.max(8000, Math.min(desiredRate, monoMaxRate));

    if (
      decoded.numberOfChannels === channels &&
      Math.abs(decoded.sampleRate - targetRate) < 100
    ) {
      return encodeStereoOrMonoWav(decoded);
    }

    const frameCount = Math.max(1, Math.ceil(durationSec * targetRate));
    const offline = new OfflineAudioContext(channels, frameCount, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    return encodeStereoOrMonoWav(rendered);
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

export function extractWaveformPeaks(buffer: AudioBuffer, peakCount = 180): number[] {
  const safeCount = Math.min(MAX_WAVEFORM_PEAKS, Math.max(40, peakCount));
  const channel0 = buffer.getChannelData(0);
  const channel1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const blockSize = Math.max(1, Math.floor(channel0.length / safeCount));
  const peaks: number[] = [];
  let globalMax = 0.001;

  for (let i = 0; i < safeCount; i++) {
    const start = i * blockSize;
    let sumSq = 0;
    let maxVal = 0;
    const end = Math.min(channel0.length, start + blockSize);
    for (let j = start; j < end; j++) {
      const sample = channel1 ? (channel0[j] + channel1[j]) * 0.5 : channel0[j];
      const abs = Math.abs(sample);
      if (abs > maxVal) maxVal = abs;
      sumSq += sample * sample;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    const combined = maxVal * 0.45 + rms * 0.55;
    peaks.push(combined);
    if (combined > globalMax) globalMax = combined;
  }

  return peaks.map((p) => Number(Math.min(1, Math.max(0.04, p / globalMax)).toFixed(3)));
}

/**
 * Decodes any browser-supported audio OR video file, extracts its audio track,
 * computes normalized waveform peaks, and renders a compact mono WAV (16kHz, or
 * 12kHz/8kHz for long tracks so uploads stay comfortably under server limits).
 */
/** decodeAudioData in both its promise and (older WebView) callback forms. */
function decodeWithContext(ctx: BaseAudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise<AudioBuffer>((resolve, reject) => {
    let settled = false;
    const ok = (b: AudioBuffer) => {
      if (!settled) {
        settled = true;
        resolve(b);
      }
    };
    const fail = (e: unknown) => {
      if (!settled) {
        settled = true;
        reject(e instanceof Error ? e : new Error(String(e || 'Unable to decode audio data')));
      }
    };
    try {
      const p = ctx.decodeAudioData(data, ok, fail);
      if (p && typeof (p as Promise<AudioBuffer>).then === 'function') (p as Promise<AudioBuffer>).then(ok, fail);
    } catch (e) {
      fail(e);
    }
  });
}

/**
 * Fallback decoder (mediabunny + WebCodecs) for files Web Audio refuses: many phone videos
 * (.mp4/.mov/.3gp with AAC), some .m4a/.webm/.mkv. Mixed to mono to keep memory down on phones.
 */
async function decodeWithMediabunny(file: Blob, ctx: BaseAudioContext): Promise<AudioBuffer | null> {
  let mb: typeof import('mediabunny');
  try {
    mb = await loadMediabunny();
  } catch {
    return null;
  }
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error('This file has no audio track.');
    if (!(await track.canDecode())) return null;
    const sink = new mb.AudioSampleSink(track);
    const parts: Float32Array[] = [];
    let total = 0;
    let rate = 0;
    for await (const sample of sink.samples()) {
      try {
        rate = rate || sample.sampleRate;
        const frames = sample.numberOfFrames;
        const chans = Math.max(1, Math.min(2, sample.numberOfChannels));
        const mono = new Float32Array(frames);
        const plane = new Float32Array(frames);
        for (let c = 0; c < chans; c++) {
          sample.copyTo(plane, { planeIndex: c, format: 'f32-planar' });
          for (let i = 0; i < frames; i++) mono[i] += plane[i] / chans;
        }
        parts.push(mono);
        total += frames;
      } finally {
        sample.close();
      }
    }
    if (!total || !rate) return null;
    const out = ctx.createBuffer(1, total, rate);
    const ch = out.getChannelData(0);
    let off = 0;
    for (const p of parts) {
      ch.set(p, off);
      off += p.length;
    }
    return out;
  } finally {
    input.dispose();
  }
}

/**
 * Decode any audio or video file the browser can handle into an AudioBuffer: Web Audio first, then
 * mediabunny/WebCodecs. Throws an Error with a clear, user-facing message when neither can.
 */
export async function decodeMediaFile(file: File | Blob, ctx: BaseAudioContext): Promise<AudioBuffer> {
  const meta = { name: (file as File).name || '', type: file.type || '' };
  let firstErr: unknown = null;
  try {
    // decodeAudioData detaches the buffer it is given; nothing else reads it, so no extra copy (a
    // second copy of a big video ran phones out of memory).
    const bytes = await file.arrayBuffer();
    const decoded = await decodeWithContext(ctx, bytes);
    if (decoded && decoded.length > 0 && decoded.duration > 0) return decoded;
    firstErr = new Error('The decoded audio was empty.');
  } catch (err) {
    firstErr = err;
  }
  try {
    const viaMb = await decodeWithMediabunny(file, ctx);
    if (viaMb && viaMb.duration > 0) return viaMb;
  } catch (err) {
    if (err instanceof Error && /no audio track/i.test(err.message)) firstErr = err;
  }
  throw new Error(describeDecodeFailure(firstErr, meta));
}

export async function extractAudioAndWaveform(
  file: File,
  onProgress?: (pct: number, label: string) => void
): Promise<DecodedMediaInfo> {
  onProgress?.(12, 'Reading media file');
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) throw new Error('This browser cannot decode audio (no Web Audio). Open the app in Chrome.');
  const ctx = new AudioCtx();
  try {
    onProgress?.(35, 'Decoding audio track');
    const decoded = await decodeMediaFile(file, ctx);

    onProgress?.(60, 'Analyzing waveform peaks');
    const waveformPeaks = extractWaveformPeaks(decoded, 180);

    onProgress?.(68, 'Detecting vocal & beat onsets');
    const energyHints = analyzeAudioEnergyHints(decoded);

    // Choose sample rate so extracted WAV stays under ~20MB even for long songs
    const durationSec = decoded.duration;
    let targetRate = 16000;
    if (durationSec > 600) targetRate = 8000;
    else if (durationSec > 360) targetRate = 12000;

    onProgress?.(78, 'Preparing audio for AI transcription');
    const frameCount = Math.max(1, Math.ceil(durationSec * targetRate));
    const offline = new OfflineAudioContext(1, frameCount, targetRate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();

    const monoData = rendered.getChannelData(0);
    const extractedWavBlob = encodeMonoWav(monoData, targetRate);

    // Also render a crisp high-clarity playback WAV for video imports (up to 44.1kHz, bounded <= ~22MB)
    let playbackWavBlob = extractedWavBlob;
    const desiredPlaybackRate = Math.min(44100, Math.max(targetRate, decoded.sampleRate || 44100));
    const maxSafeRate = Math.floor((22 * 1024 * 1024 - 44) / Math.max(1, durationSec * 2));
    const playbackRate = Math.max(targetRate, Math.min(desiredPlaybackRate, maxSafeRate));
    if (playbackRate > targetRate + 2000) {
      const pbFrames = Math.max(1, Math.ceil(durationSec * playbackRate));
      const pbOffline = new OfflineAudioContext(1, pbFrames, playbackRate);
      const pbSrc = pbOffline.createBufferSource();
      pbSrc.buffer = decoded;
      pbSrc.connect(pbOffline.destination);
      pbSrc.start(0);
      const pbRendered = await pbOffline.startRendering();
      playbackWavBlob = encodeMonoWav(pbRendered.getChannelData(0), playbackRate);
    }

    onProgress?.(100, 'Audio ready');
    return {
      durationSec,
      sampleRate: targetRate,
      waveformPeaks,
      extractedWavBlob,
      playbackWavBlob,
      audioBuffer: decoded,
      energyHints,
    };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

export function analyzeAudioEnergyHints(buffer: AudioBuffer): AudioEnergyHints {
  const sr = buffer.sampleRate;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const durationSec = buffer.duration;
  const frameSec = 0.025; // 25ms (40 Hz) analysis window for tighter vocal onsets
  const frameSamples = Math.max(1, Math.floor(sr * frameSec));
  const frameCount = Math.floor(ch0.length / frameSamples);

  // Lightweight 1-pole band-pass (~280 Hz high-pass + ~3.4 kHz low-pass) to isolate vocal energy
  const hpCut = 280;
  const lpCut = 3400;
  const dt = 1 / Math.max(1, sr);
  const hpRc = 1 / (2 * Math.PI * hpCut);
  const hpAlpha = hpRc / (hpRc + dt);
  const lpRc = 1 / (2 * Math.PI * lpCut);
  const lpAlpha = dt / (lpRc + dt);

  let prevRaw = 0;
  let prevHp = 0;
  let prevLp = 0;

  const fullRms: number[] = [];
  const vocalRms: number[] = [];
  let maxFullRms = 0.0001;
  let maxVocalRms = 0.0001;

  for (let i = 0; i < frameCount; i++) {
    const start = i * frameSamples;
    const end = Math.min(ch0.length, start + frameSamples);
    let sumFullSq = 0;
    let sumVocalSq = 0;
    for (let j = start; j < end; j++) {
      const s = ch1 ? (ch0[j] + ch1[j]) * 0.5 : ch0[j];
      sumFullSq += s * s;

      // High-pass removes kick/sub-bass rumble; low-pass removes hi-hat fizz
      const hp = hpAlpha * (prevHp + s - prevRaw);
      prevRaw = s;
      prevHp = hp;
      const lp = prevLp + lpAlpha * (hp - prevLp);
      prevLp = lp;
      sumVocalSq += lp * lp;
    }
    const count = Math.max(1, end - start);
    const fRms = Math.sqrt(sumFullSq / count);
    const vRms = Math.sqrt(sumVocalSq / count);
    fullRms.push(fRms);
    vocalRms.push(vRms);
    if (fRms > maxFullRms) maxFullRms = fRms;
    if (vRms > maxVocalRms) maxVocalRms = vRms;
  }

  // Adaptive threshold based on vocal-band noise floor
  const sortedVocal = [...vocalRms].sort((a, b) => a - b);
  const floorVocal = sortedVocal[Math.floor(sortedVocal.length * 0.15)] || 0;
  const fullSilenceThreshold = maxFullRms * 0.085;
  const vocalActiveThreshold = Math.max(maxVocalRms * 0.14, floorVocal * 2.2);

  let firstActiveSec = 0;
  let lastActiveSec = durationSec;
  for (let i = 0; i < fullRms.length; i++) {
    if (fullRms[i] > fullSilenceThreshold) {
      firstActiveSec = Number((i * frameSec).toFixed(3));
      break;
    }
  }
  for (let i = fullRms.length - 1; i >= 0; i--) {
    if (fullRms[i] > fullSilenceThreshold) {
      lastActiveSec = Number(Math.min(durationSec, (i + 1) * frameSec).toFixed(3));
      break;
    }
  }

  // Extract contiguous vocal-band phrases (merge micro-pauses < 0.25s, drop bursts < 0.15s)
  const rawPhrases: Array<{ start: number; end: number }> = [];
  let pStart = -1;
  for (let i = 0; i < vocalRms.length; i++) {
    const isActive = vocalRms[i] >= vocalActiveThreshold;
    if (isActive && pStart === -1) {
      pStart = i;
    } else if (!isActive && pStart !== -1) {
      rawPhrases.push({
        start: Number((pStart * frameSec).toFixed(3)),
        end: Number((i * frameSec).toFixed(3)),
      });
      pStart = -1;
    }
  }
  if (pStart !== -1) {
    rawPhrases.push({
      start: Number((pStart * frameSec).toFixed(3)),
      end: Number(Math.min(durationSec, vocalRms.length * frameSec).toFixed(3)),
    });
  }

  const mergedPhrases: Array<{ start: number; end: number }> = [];
  for (const seg of rawPhrases) {
    const prev = mergedPhrases[mergedPhrases.length - 1];
    if (prev && seg.start - prev.end < 0.25) {
      prev.end = seg.end;
    } else {
      mergedPhrases.push({ ...seg });
    }
  }
  const vocalPhrases = mergedPhrases
    .filter((seg) => seg.end - seg.start >= 0.15)
    .slice(0, 1500);

  // Detect quiet/instrumental breaks >= 0.6s
  const silenceGaps: Array<{ start: number; end: number }> = [];
  let gapStart = -1;
  for (let i = 0; i < fullRms.length; i++) {
    if (fullRms[i] <= fullSilenceThreshold * 1.15) {
      if (gapStart === -1) gapStart = i;
    } else if (gapStart !== -1) {
      const dur = (i - gapStart) * frameSec;
      if (dur >= 0.6) {
        silenceGaps.push({
          start: Number((gapStart * frameSec).toFixed(2)),
          end: Number((i * frameSec).toFixed(2)),
        });
      }
      gapStart = -1;
    }
  }

  // Detect sharp upward vocal-band transitions (syllable/word attack candidates)
  const rawOnsets: Array<{ t: number; strength: number }> = [];
  for (let i = 3; i < vocalRms.length; i++) {
    const prevAvg = (vocalRms[i - 1] + vocalRms[i - 2] + vocalRms[i - 3]) / 3;
    const vocalFlux = vocalRms[i] - prevAvg;
    const fullFlux = fullRms[i] - (fullRms[i - 1] + fullRms[i - 2]) * 0.5;
    // Weight vocal-band attack heavily, blend small full-band percussive cue
    const combinedFlux = vocalFlux * 0.8 + Math.max(0, fullFlux) * 0.2;
    if (
      combinedFlux > maxVocalRms * 0.11 &&
      vocalRms[i] > vocalActiveThreshold * 0.85
    ) {
      rawOnsets.push({
        t: Number((i * frameSec).toFixed(3)),
        strength: combinedFlux,
      });
    }
  }

  // Keep strongest peaks spaced at least 0.18s apart, capped to 3500 markers (25x boost)
  rawOnsets.sort((a, b) => b.strength - a.strength);
  const kept: number[] = [];
  for (const cand of rawOnsets) {
    if (kept.length >= 3500) break;
    if (kept.every((existing) => Math.abs(existing - cand.t) >= 0.18)) {
      kept.push(cand.t);
    }
  }
  kept.sort((a, b) => a - b);

  return {
    firstActiveSec,
    lastActiveSec,
    silenceGaps: silenceGaps.slice(0, 700),
    energyOnsets: kept,
    vocalPhrases,
    onsetResolutionMs: 25,
  };
}

export function generateDeterministicPeaks(seed = 42, count = 180): number[] {
  const safeCount = Math.min(MAX_WAVEFORM_PEAKS, count);
  const peaks: number[] = [];
  for (let i = 0; i < safeCount; i++) {
    const t = i / safeCount;
    // Shape like a real pop song: gentle intro, rising verse, fuller chorus, bridge, soft outro
    let envelope = 0.35;
    if (t < 0.08) envelope = 0.22 + t * 2.5;
    else if (t < 0.28) envelope = 0.48 + Math.sin((t - 0.08) * Math.PI * 5) * 0.14;
    else if (t < 0.5) envelope = 0.85 + Math.sin(t * 28) * 0.12;
    else if (t < 0.68) envelope = 0.54 + Math.cos(t * 22) * 0.13;
    else if (t < 0.88) envelope = 0.92 + Math.sin(t * 36) * 0.08;
    else envelope = Math.max(0.12, (1 - t) * 7.2);

    const wave = Math.abs(Math.sin(i * 0.73 + seed) * 0.6 + Math.cos(i * 1.41 + seed * 0.5) * 0.4);
    const val = Math.min(1, Math.max(0.06, envelope * (0.55 + wave * 0.48)));
    peaks.push(Number(val.toFixed(3)));
  }
  return peaks;
}

/**
 * Generates a gentle ambient synthesized WAV for the built-in demo track
 * so Play, Seek, Visualizer, and WebM Video Export all produce real audio!
 */
export async function generateDemoAmbientWav(durationSec = 42): Promise<Blob> {
  const sampleRate = 22050;
  const totalSamples = Math.floor(durationSec * sampleRate);
  const samples = new Float32Array(totalSamples);

  // Warm lush Rhodes-like chord progression (Cmaj9 -> Am9 -> Fmaj9 -> G6)
  const chords = [
    [130.81, 196.0, 246.94, 293.66, 329.63],
    [110.0, 164.81, 196.0, 246.94, 329.63],
    [87.31, 130.81, 174.61, 220.0, 261.63],
    [98.0, 146.83, 196.0, 246.94, 329.63],
  ];
  const barDuration = 3.5;

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const chordIdx = Math.floor(t / barDuration) % chords.length;
    const localT = t % barDuration;
    const chord = chords[chordIdx];

    // Smooth pad envelope per chord
    const attack = Math.min(1, localT / 0.35);
    const release = Math.min(1, (barDuration - localT) / 0.5);
    const chordEnv = attack * release;

    // Gentle pulse kick/bass on beat (approx 86 BPM => ~0.697s)
    const beatT = t % 0.7;
    const pulse = Math.exp(-beatT * 7.5) * (t > 2.5 && t < durationSec - 4 ? 0.22 : 0.08);
    const subBass = Math.sin(2 * Math.PI * (chord[0] * 0.5) * t) * (0.28 + pulse * 0.55);

    let pad = 0;
    for (let c = 0; c < chord.length; c++) {
      const freq = chord[c];
      const shimmer = 1 + Math.sin(t * (0.3 + c * 0.11)) * 0.0025;
      pad += Math.sin(2 * Math.PI * freq * shimmer * t) * (c === 0 ? 0.24 : 0.13);
    }

    // Master fade in/out
    const fadeIn = Math.min(1, t / 1.8);
    const fadeOut = Math.min(1, (durationSec - t) / 3.0);
    const sample = (pad * chordEnv * 0.45 + subBass * 0.3) * fadeIn * fadeOut;
    samples[i] = Math.max(-0.92, Math.min(0.92, sample));
  }

  return encodeMonoWav(samples, sampleRate);
}
