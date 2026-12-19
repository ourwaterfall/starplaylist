/**
 * Pure numbers behind a video export: how long it is, how many frames, each frame's timestamp,
 * where keyframes go, the bitrate, and which encoder configs to try in which order.
 *
 * Kept free of DOM / WebCodecs calls so it is unit-tested in Node.
 *
 * The rules that fix the "export is ~2 s / cut off" bugs:
 *  - the video is exactly as long as the audio the user hears (the decoded audio length), falling
 *    back to the project length only when there is no audio;
 *  - frame count is round(duration * fps), and every frame gets an exact timestamp i / fps, so the
 *    file's duration never depends on how fast the phone managed to draw.
 */

export type ExportResolution = '720p' | '1080p';
export type ExportFps = 24 | 30 | 60;
export type VideoCodecFamily = 'avc' | 'vp9' | 'vp8';
export type ContainerKind = 'mp4' | 'webm';

/** Shortest export we ever produce (a project with no audio and no length still renders something). */
export const MIN_EXPORT_SEC = 1;
/** Keyframe spacing in seconds: good seeking in phone players without bloating the file. */
export const KEYFRAME_INTERVAL_SEC = 2;
export const AUDIO_SAMPLE_RATE = 48_000;
export const AUDIO_BITRATE = 160_000;

export interface ExportPlanInput {
  /** Decoded audio length in seconds (null/0 when the project has no audio). */
  audioDurationSec?: number | null;
  /** Project length, used only when there is no usable audio length. */
  projectDurationSec: number;
  fps: number;
  width: number;
  height: number;
  resolution: ExportResolution;
}

export interface ExportPlan {
  durationSec: number;
  fps: number;
  width: number;
  height: number;
  totalFrames: number;
  /** One frame's duration in microseconds (rounded). */
  frameDurationUs: number;
  /** A keyframe every this many frames. */
  keyframeEvery: number;
  videoBitrate: number;
  audioBitrate: number;
  audioSampleRate: number;
}

/** Export length: the full audio when there is audio, else the project length. Never NaN, never < 1 s. */
export function exportDurationSec(audioDurationSec: number | null | undefined, projectDurationSec: number): number {
  const audio = Number(audioDurationSec);
  if (Number.isFinite(audio) && audio > 0) return Math.max(MIN_EXPORT_SEC, audio);
  const proj = Number(projectDurationSec);
  if (Number.isFinite(proj) && proj > 0) return Math.max(MIN_EXPORT_SEC, proj);
  return MIN_EXPORT_SEC;
}

export function frameCount(durationSec: number, fps: number): number {
  return Math.max(1, Math.round(durationSec * fps));
}

/** Presentation timestamp of frame i in microseconds (exact multiple of 1/fps, rounded to whole µs). */
export function frameTimestampUs(i: number, fps: number): number {
  return Math.round((i * 1_000_000) / fps);
}

/** Time (seconds) the renderer draws for frame i. */
export function frameTimeSec(i: number, fps: number): number {
  return i / fps;
}

export function keyframeEvery(fps: number, intervalSec = KEYFRAME_INTERVAL_SEC): number {
  return Math.max(1, Math.round(fps * intervalSec));
}

export function isKeyframe(i: number, fps: number, intervalSec = KEYFRAME_INTERVAL_SEC): boolean {
  return i % keyframeEvery(fps, intervalSec) === 0;
}

/**
 * Target video bitrate: ~10 Mbps for 1080p30, ~5 Mbps for 720p30, scaled by fps
 * (24 fps a bit less, 60 fps 1.5x — doubling fps costs far less than double the bits).
 */
export function videoBitrate(resolution: ExportResolution, fps: number): number {
  const base = resolution === '1080p' ? 10_000_000 : 5_000_000;
  const fpsFactor = fps >= 50 ? 1.5 : fps <= 25 ? 0.85 : 1;
  return Math.round(base * fpsFactor);
}

export function buildExportPlan(input: ExportPlanInput): ExportPlan {
  const fps = Math.max(1, Math.round(input.fps));
  const durationSec = exportDurationSec(input.audioDurationSec, input.projectDurationSec);
  return {
    durationSec,
    fps,
    width: input.width,
    height: input.height,
    totalFrames: frameCount(durationSec, fps),
    frameDurationUs: Math.round(1_000_000 / fps),
    keyframeEvery: keyframeEvery(fps),
    videoBitrate: videoBitrate(input.resolution, fps),
    audioBitrate: AUDIO_BITRATE,
    audioSampleRate: AUDIO_SAMPLE_RATE,
  };
}

/**
 * H.264 level for a frame size and rate (Table A-1 of the spec: max macroblocks/s and frame size).
 * Picking the right level matters on phones: hardware encoders reject a config whose level is too low.
 */
export function avcLevel(width: number, height: number, fps: number): number {
  const mbs = Math.ceil(width / 16) * Math.ceil(height / 16);
  const mbps = mbs * fps;
  const levels: Array<[number, number, number]> = [
    // [level*10, max MB/s, max frame MBs]
    [31, 108_000, 3_600],
    [32, 216_000, 5_120],
    [40, 245_760, 8_192],
    [42, 522_240, 8_704],
    [50, 589_824, 22_080],
    [51, 983_040, 36_864],
    [52, 2_073_600, 36_864],
  ];
  for (const [lvl, maxMbps, maxFs] of levels) {
    if (mbps <= maxMbps && mbs <= maxFs) return lvl;
  }
  return 52;
}

/** avc1.PPCCLL codec string. profile: 0x64 High, 0x4D Main, 0x42 Baseline (constrained). */
export function avcCodecString(profile: 'high' | 'main' | 'baseline', level: number): string {
  const p = profile === 'high' ? '6400' : profile === 'main' ? '4D40' : '42E0';
  return `avc1.${p}${level.toString(16).toUpperCase().padStart(2, '0')}`;
}

export interface EncoderCandidate {
  family: VideoCodecFamily;
  container: ContainerKind;
  codec: string;
  hardwareAcceleration: 'prefer-hardware' | 'no-preference';
  label: string;
}

/**
 * Encoder try-order: hardware H.264 (High → Main → Baseline; phones' hardware encoders usually do
 * Baseline/Main), then any H.264 (software), then VP9, then VP8. H.264 goes in MP4, which every
 * phone gallery, WhatsApp and Instagram plays; VP9/VP8 go in WebM.
 */
export function encoderCandidates(width: number, height: number, fps: number): EncoderCandidate[] {
  const level = avcLevel(width, height, fps);
  const avc = (profile: 'high' | 'main' | 'baseline', hw: EncoderCandidate['hardwareAcceleration']): EncoderCandidate => ({
    family: 'avc',
    container: 'mp4',
    codec: avcCodecString(profile, level),
    hardwareAcceleration: hw,
    label: `H.264 ${profile}${hw === 'prefer-hardware' ? ' (hardware)' : ''}`,
  });
  return [
    avc('high', 'prefer-hardware'),
    avc('main', 'prefer-hardware'),
    avc('baseline', 'prefer-hardware'),
    avc('high', 'no-preference'),
    avc('main', 'no-preference'),
    avc('baseline', 'no-preference'),
    { family: 'vp9', container: 'webm', codec: 'vp09.00.40.08', hardwareAcceleration: 'no-preference', label: 'VP9' },
    { family: 'vp8', container: 'webm', codec: 'vp8', hardwareAcceleration: 'no-preference', label: 'VP8' },
  ];
}

/** Progress maths shown to the user: percent, ETA and how many times faster than realtime. */
export function exportProgress(framesDone: number, totalFrames: number, fps: number, elapsedSec: number) {
  const pct = totalFrames > 0 ? Math.min(100, Math.floor((framesDone / totalFrames) * 100)) : 0;
  const mediaSec = framesDone / fps;
  const speed = elapsedSec > 0.05 ? mediaSec / elapsedSec : 0;
  const remainingSec = (totalFrames - framesDone) / fps;
  const etaSec = speed > 0 ? remainingSec / speed : null;
  return { pct, mediaSec, speed, etaSec };
}
