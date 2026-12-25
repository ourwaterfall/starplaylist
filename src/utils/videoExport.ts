/**
 * Lyric-video export.
 *
 * Main path (Chrome / Edge / Android Chrome / Safari 16.4+ / Firefox 130+): offline, faster than
 * realtime. Every frame is drawn with renderLyricFrame at its exact time t = i / fps, handed to a
 * WebCodecs VideoEncoder (hardware H.264 first), and muxed with the full-length audio into an MP4
 * by mediabunny. Nothing waits on wall-clock time, so:
 *  - the file is exactly as long as the audio (never "~2 s" or cut off),
 *  - it runs as fast as the phone can draw + encode (not 1x realtime),
 *  - it does not use timers, so a backgrounded tab is not throttled to 1 frame / second.
 *
 * Fallback (no WebCodecs encoder): realtime MediaRecorder capture, ended by the audio's own `ended`
 * event, waiting for the final chunk, with the missing WebM Duration patched in afterwards.
 */
import { loadAacEncoder, loadMediabunny } from './moduleLoad';
import { ourplaylistFontLoads } from './ourplaylistShared';
import { prepareThunder2Export } from './thunder2Export';
import { prepareThunder1Export } from './thunder1Export';
import { renderLyricFrame } from './canvasRenderer';
import { ensureBeats, styleNeedsBeats } from './beatStore';
import { pinVocalOnsetsForExport } from './vocalOnsetStore';
import { getSyllableTimingSettings } from './syllableTiming';
import { preloadThunder1 } from './thunder1Lazy';
import { vibeyV1FontLoads } from './vibeyV1Style';
import { rincvzV1FontLoads } from './rincvzV1Style';
import { sirErokV1FontLoads } from './sirErokV1Style';
import { rainLyricsV1FontLoads } from './rainLyricsV1Style';
import { ilhamV5FontLoads } from './ilhamV5Style';
import { typographyEditV1FontLoads } from './typographyEditV1Style';
import { typographyEditV2FontLoads } from './typographyEditV2Style';
import { typographyEditV3FontLoads } from './typographyEditV3Style';
import { typographyEditV4FontLoads } from './typographyEditV4Style';
import { typographyEditV5FontLoads } from './typographyEditV5Style';
import { preloadRiriPlayer } from './ririPlayer';
import { ririSettings } from './ririStyle';
import { styleUsesVideoBackdrop } from './ilhamStyle';
import type { LyricProject } from '../types/studio';
import type { PreparedPhoto } from './photoBackdrop';
import {
  buildExportPlan,
  clampVideoBitrate,
  encoderCandidates,
  exportProgress,
  frameTimeSec,
  frameTimestampUs,
  videoBitrate,
  type EncoderCandidate,
  type ExportFps,
  type ExportPlan,
  type ExportResolution,
  scaledDims,
  smallerExportSizes,
} from './exportPlan';
import { ChunkedBlobBuilder } from './chunkedBlob';
import { fixWebmDuration } from './webmDuration';
import { bgAt, ourDisplayLines, ourplaylistSettings, type OurBgSegment, type OurClip } from './ourplaylistStyle';
import { ourSchedule } from './ourplaylistRenderer';
import { createExportClipFrames, registry as ourRegistry, type Drawable, type ExportClipFrames } from './ourplaylistMedia';

export interface ExportProgressInfo {
  phase: 'preparing' | 'rendering' | 'finishing';
  framesDone: number;
  totalFrames: number;
  pct: number;
  /** Seconds of video rendered so far. */
  mediaSec: number;
  durationSec: number;
  elapsedSec: number;
  etaSec: number | null;
  /** How many times faster than realtime (2 = a 3-minute song takes 1.5 minutes). */
  speed: number;
}

export interface VideoExportOptions {
  project: LyricProject;
  width: number;
  height: number;
  resolution: ExportResolution;
  fps: ExportFps;
  /** Optional export quality percentage (10–100, default 75). */
  qualityPct?: number;
  /** Optional explicit target video bitrate in bits per second. */
  videoBitrate?: number;
  /** The project's media file (audio, or the video whose sound is the track). */
  mediaBlob: Blob | null;
  /** Video drawn as the background (ilham v1 / video backdrop styles). */
  backdropVideoBlob?: Blob | null;
  backdropPhotos?: PreparedPhoto[] | null;
  signal?: AbortSignal;
  onProgress?: (p: ExportProgressInfo) => void;
  /** Testing / emergency switch: skip WebCodecs and use the realtime MediaRecorder path. */
  forceRealtime?: boolean;
  /**
   * Called after every frame (offline path). The export queue uses it to give the editor room while
   * the user is touching the screen, so a background render never makes the app feel stuck.
   */
  pace?: () => Promise<void> | void;
  /** Beat times of the song (Smart auto invert), worked out before the first frame (same cache as the preview). */
  beats?: number[] | null;
}

export interface VideoExportResult {
  blob: Blob;
  mimeType: string;
  ext: 'mp4' | 'webm';
  durationSec: number;
  frames: number;
  path: 'webcodecs' | 'realtime';
  videoEncoder: string;
  hardwareRequested: boolean;
  audioCodec: string | null;
  elapsedSec: number;
  speed: number;
  frameErrors: number;
  /** Earlier attempts that failed before this one worked (shown in the job's details / console). */
  fallbackNotes?: string[];
}

const abortError = () => new DOMException('Export cancelled', 'AbortError');

/** A step that never finished (a hung hardware encoder, a muxer or worker that stopped answering). */
export class ExportStallError extends Error {
  constructor(step: string) {
    super(`The ${step} stopped responding.`);
    this.name = 'ExportStallError';
  }
}

/**
 * Resolves / rejects like `p`, but rejects with ExportStallError after `ms`. Android hardware
 * encoders can stop emitting output (and 'dequeue' events) without ever calling their error
 * callback; without a bound the render sat at the same percentage forever.
 */
export function withTimeout<T>(p: Promise<T>, ms: number, step: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new ExportStallError(step)), ms);
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

function isAbort(err: unknown): boolean {
  return (err as Error)?.name === 'AbortError';
}

function errText(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message);
  return String(err);
}

/** Yields to the event loop without timers (MessageChannel tasks are not throttled in background tabs). */
let yieldChannel: MessageChannel | null = null;
const yieldQueue: Array<() => void> = [];
function yieldToEventLoop(): Promise<void> {
  if (typeof MessageChannel === 'undefined') return Promise.resolve();
  if (!yieldChannel) {
    yieldChannel = new MessageChannel();
    yieldChannel.port1.onmessage = () => yieldQueue.shift()?.();
  }
  return new Promise((resolve) => {
    yieldQueue.push(resolve);
    yieldChannel!.port2.postMessage(0);
  });
}

/**
 * kenn v1 / natlusmd v1 are flat two-colour frames with hard full-frame cuts every word or phrase,
 * fine rain specks / blurred echoes and a light grain: at the default rate the encoder smears the
 * cuts and bands the flats, so they get 40 % more bits (still within the clamp).
 */
function styleBoostedBitrate(animationStyle: string | undefined, resolution: Parameters<typeof videoBitrate>[0], fps: number, qualityPct?: number): number | undefined {
  if (animationStyle !== 'kenn-v1' && animationStyle !== 'natlusmd-v1' && animationStyle !== 'evxlyrics-v1' && animationStyle !== 'thunderclouds-v2' && animationStyle !== 'thunderclouds-v1' && animationStyle !== 'vibey-v1' && animationStyle !== 'rincvz-v1' && animationStyle !== 'sir-erok-v1' && animationStyle !== 'rain-lyrics-v1' && animationStyle !== 'ilham-v5' && !String(animationStyle).startsWith('typography-edit-v')) return undefined;
  return clampVideoBitrate(videoBitrate(resolution, fps, qualityPct) * 1.4);
}

async function loadExportFonts(project: LyricProject) {
  if (typeof document === 'undefined' || !document.fonts?.load) return;
  // A font file that never arrives (bad connection) must not hold the export forever: 12 s cap,
  // after which the fallback faces draw (the preview would show the same fallback).
  await withTimeout(loadExportFontsInner(project), 12_000, 'font loader').catch((err) => {
    console.warn('[export] fonts still loading, continuing with what is ready', err);
  });
}

async function loadExportFontsInner(project: LyricProject) {
  // Same condensed face as the live preview, so the export matches it frame for frame.
  await Promise.allSettled([
    document.fonts.load('400 48px "Liberation Sans Narrow"'),
    document.fonts.load('700 48px "Liberation Sans Narrow"'),
    // thunderclouds v2
    document.fonts.load('400 96px "Thunder Script"'),
    document.fonts.load('700 32px "Thunder Serif"'),
    // thunderclouds v1: Arial Narrow fallback (Liberation Sans Narrow) + handwritten handle, and its lazily loaded renderer
    ...(project.style.animationStyle === 'thunderclouds-v1'
      ? [
          document.fonts.load('400 64px "Liberation Sans Narrow"'),
          document.fonts.load('700 64px "Liberation Sans Narrow"'),
          document.fonts.load('400 64px "Thunder1 Hand"'),
          preloadThunder1(),
        ]
      : []),
    // ilham v1 glow / ilham v2 faces
    document.fonts.load('700 48px "Playfair Display"'),
    document.fonts.load('400 48px "Berkshire Swash"'),
    // kenn v1: Onest (small lines, watermark) + League Gothic (giant words)
    document.fonts.load('800 48px "Onest"'),
    document.fonts.load('700 48px "Onest"'),
    document.fonts.load('400 48px "Onest"'),
    document.fonts.load('400 96px "League Gothic"'),
    document.fonts.load('400 96px "Allison"'),
    // ourplaylist v2: condensed lines and ultra-condensed big words
    document.fonts.load('800 48px "Op2 Lines"'),
    document.fonts.load('400 96px "Op2 Big"'),
    // ourplaylist v1 / v2: the chosen big-word face and the Coolvetica Rg / Onest lines
    ...ourplaylistFontLoads(project.style).map((f) => document.fonts.load(f)),
    // vibey v1: its big / script / line / stack / fade faces (and an uploaded script face)
    ...vibeyV1FontLoads(project.style).map((f) => document.fonts.load(f)),
    // rincvz v1: its line / giant-word faces (uploaded ones included)
    ...rincvzV1FontLoads(project.style).map((f) => document.fonts.load(f)),
    // sir.erok v1 / rain lyrics v1: their faces (uploaded ones included)
    ...sirErokV1FontLoads(project.style).map((f) => document.fonts.load(f)),
    ...rainLyricsV1FontLoads(project.style).map((f) => document.fonts.load(f)),
    // ilham v5: its lyric face (an uploaded one included) and the handle
    ...ilhamV5FontLoads(project.style).map((f) => document.fonts.load(f)),
    // typography edit v1-v5: their faces (an uploaded one included)
    ...typographyEditV1FontLoads(project.style).map((f) => document.fonts.load(f)),
    ...typographyEditV2FontLoads(project.style).map((f) => document.fonts.load(f)),
    ...typographyEditV3FontLoads(project.style).map((f) => document.fonts.load(f)),
    ...typographyEditV4FontLoads(project.style).map((f) => document.fonts.load(f)),
    ...typographyEditV5FontLoads(project.style).map((f) => document.fonts.load(f)),
    // primo v1 (CD case): handwritten watermark
    document.fonts.load('400 62px "Primo Hand"'),
    ...(project.style.customFontFamily ? [document.fonts.load(`400 48px "${project.style.customFontFamily}"`)] : []),

    // riri v1: the chosen CD player's photo layers must be decoded before the first frame
    ...(project.style.animationStyle === 'riri-v1' ? [preloadRiriPlayer(ririSettings(project.style).player)] : []),
  ]);
}

/** Makes a canvas look like a playing <video> to the renderer (it checks readyState / videoWidth). */
function asVideoLike(canvas: HTMLCanvasElement | OffscreenCanvas): HTMLVideoElement {
  const c = canvas as unknown as Record<string, unknown>;
  if (c.__cadenceVideoLike !== true) {
    Object.defineProperties(canvas, {
      __cadenceVideoLike: { value: true, configurable: true },
      readyState: { get: () => 4, configurable: true },
      videoWidth: { get: () => canvas.width, configurable: true },
      videoHeight: { get: () => canvas.height, configurable: true },
    });
  }
  return canvas as unknown as HTMLVideoElement;
}

// ---------------------------------------------------------------------------------------------
// Video backdrop sources
// ---------------------------------------------------------------------------------------------

interface BackdropFrames {
  /** The frame to draw at export time t (seconds); the source loops like the preview's <video loop>. */
  frameAt(t: number): Promise<HTMLVideoElement | null>;
  dispose(): void;
}

/** Decodes the background video by timestamp with mediabunny (WebCodecs), scaled down to what the export needs. */
async function mediabunnyBackdrop(blob: Blob, plan: ExportPlan): Promise<BackdropFrames | null> {
  const mb = await loadMediabunny();
  const input = new mb.Input({ source: new mb.BlobSource(blob), formats: mb.ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) {
      input.dispose();
      return null;
    }
    const vidDur = Math.max(0.04, await track.computeDuration());
    const first = await track.getFirstTimestamp().catch(() => 0);
    const dw = track.displayWidth;
    const dh = track.displayHeight;
    // Cover-fit needs at least max(W/dw, H/dh) of the source; never decode bigger than the source.
    const scale = Math.min(1, Math.max(plan.width / dw, plan.height / dh) * 1.15);
    const sink = new mb.CanvasSink(track, {
      width: Math.max(2, Math.round(dw * scale)),
      height: Math.max(2, Math.round(dh * scale)),
      fit: 'fill',
      poolSize: 3,
    });
    const times = function* () {
      for (let i = 0; i < plan.totalFrames; i++) {
        const t = frameTimeSec(i, plan.fps);
        yield first + (t % vidDur);
      }
    };
    const iter = sink.canvasesAtTimestamps(times());
    let last: HTMLVideoElement | null = null;
    return {
      async frameAt() {
        const r = await iter.next();
        if (!r.done && r.value) last = asVideoLike(r.value.canvas);
        return last;
      },
      dispose() {
        void iter.return?.(undefined);
        input.dispose();
      },
    };
  } catch {
    input.dispose();
    return null;
  }
}

/** Fallback: a hidden <video> seeked to each frame's time (slower, works for anything the browser plays). */
async function seekingBackdrop(blob: Blob): Promise<BackdropFrames | null> {
  const url = URL.createObjectURL(blob);
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.src = url;
  const ok = await new Promise<boolean>((resolve) => {
    v.onloadeddata = () => resolve(true);
    v.onerror = () => resolve(false);
  });
  if (!ok || !(v.duration > 0)) {
    URL.revokeObjectURL(url);
    return null;
  }
  const seekTo = (t: number) =>
    new Promise<void>((resolve) => {
      if (Math.abs(v.currentTime - t) < 0.001) return resolve();
      const done = () => {
        v.removeEventListener('seeked', done);
        resolve();
      };
      v.addEventListener('seeked', done);
      v.currentTime = t;
    });
  return {
    async frameAt(t: number) {
      await seekTo(t % v.duration);
      return v;
    },
    dispose() {
      v.removeAttribute('src');
      v.load();
      URL.revokeObjectURL(url);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// ourplaylist v1: several background clips switching on the lyric timeline
// ---------------------------------------------------------------------------------------------

interface OurExportBg {
  /** Decoded frame of the video clip on screen at export time t; undefined when a photo shows. */
  frameAt(t: number): Promise<Drawable | null | undefined>;
  frames: ExportClipFrames;
}

async function prepareOurplaylistExport(project: LyricProject, plan: ExportPlan): Promise<OurExportBg | null> {
  if (project.style.animationStyle !== 'ourplaylist-v1') return null;
  const s = ourplaylistSettings(project.style);
  if (!s.clips.length) return null;
  await ourRegistry.ready(s.clips); // photos + posters
  const clips: OurClip[] = s.clips.map((c) => ({ ...c, dur: c.dur > 0 ? c.dur : ourRegistry.durationOf(c.id) }));
  const lines = ourDisplayLines(project.lyrics, s);
  const segs: OurBgSegment[] = ourSchedule(lines, { ...s, clips }, plan.durationSec, project.bpm || 0);
  const lyricT = (t: number) => Math.max(0, t - (project.timingOffsetMs || 0) / 1000);
  // clip times of every export frame, grouped by schedule segment (one decoder pass per segment)
  const perSeg = new Map<number, number[]>();
  for (let i = 0; i < plan.totalFrames; i++) {
    const at = bgAt(segs, clips, lyricT(frameTimeSec(i, plan.fps)));
    if (!at || clips[at.clip]?.kind !== 'video') continue;
    let arr = perSeg.get(at.seg);
    if (!arr) perSeg.set(at.seg, (arr = []));
    arr.push(at.clipTime);
  }
  const frames = await createExportClipFrames(plan.width, plan.height, plan.fps, (k) => perSeg.get(k) ?? []);
  return {
    frames,
    async frameAt(t: number) {
      const at = bgAt(segs, clips, lyricT(t));
      if (!at) return undefined;
      const clip = clips[at.clip];
      if (!clip || clip.kind !== 'video') return undefined;
      return frames.frameAt(clip, at.clipTime, at.seg);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Audio sources
// ---------------------------------------------------------------------------------------------

interface AudioFeed {
  durationSec: number;
  /** Adds every audio sample that starts before `untilSec` to the output. */
  pumpUntil(untilSec: number): Promise<void>;
  dispose(): void;
}

type Mediabunny = typeof import('mediabunny');

/** Streams the track's audio straight from the file (low memory: never holds the whole song as PCM). */
async function streamingAudioFeed(mb: Mediabunny, blob: Blob) {
  const input = new mb.Input({ source: new mb.BlobSource(blob), formats: mb.ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !(await track.canDecode())) {
      input.dispose();
      return null;
    }
    const durationSec = await track.computeDuration();
    if (!(durationSec > 0)) {
      input.dispose();
      return null;
    }
    // Make sure the first sample really decodes before committing to this path.
    const sink = new mb.AudioSampleSink(track);
    const iter = sink.samples();
    const firstResult = await iter.next();
    if (firstResult.done) {
      input.dispose();
      return null;
    }
    return { input, iter, first: firstResult.value, durationSec };
  } catch {
    input.dispose();
    return null;
  }
}

/** Decodes the whole file with Web Audio at 48 kHz (handles anything the browser can play). */
async function decodeWithWebAudio(blob: Blob, sampleRate: number): Promise<AudioBuffer | null> {
  try {
    const W = window as unknown as { OfflineAudioContext?: typeof OfflineAudioContext; webkitOfflineAudioContext?: typeof OfflineAudioContext };
    const Ctx = W.OfflineAudioContext || W.webkitOfflineAudioContext;
    if (!Ctx) return null;
    const ctx = new Ctx(2, 1, sampleRate);
    const data = await blob.arrayBuffer();
    return await new Promise<AudioBuffer>((resolve, reject) => {
      const p = ctx.decodeAudioData(data, resolve, reject);
      if (p && typeof (p as Promise<AudioBuffer>).then === 'function') (p as Promise<AudioBuffer>).then(resolve, reject);
    });
  } catch {
    return null;
  }
}

let aacFallbackRegistered = false;

/** AAC (native, else the WASM add-on loaded only when needed) for MP4; Opus for WebM or as a last resort. */
async function pickAudioCodec(mb: Mediabunny, container: 'mp4' | 'webm', bitrate: number, sampleRate: number, avoidAac = false) {
  const opts = { numberOfChannels: 2, sampleRate, bitrate };
  if (container === 'mp4' && !avoidAac) {
    if (await mb.canEncodeAudio('aac', opts).catch(() => false)) return 'aac' as const;
    if (!aacFallbackRegistered) {
      try {
        const { registerAacEncoder } = await loadAacEncoder();
        registerAacEncoder();
        aacFallbackRegistered = true;
      } catch {
        // add-on failed to load (offline?) — fall through to Opus
      }
    }
    if (aacFallbackRegistered && (await mb.canEncodeAudio('aac', opts).catch(() => false))) return 'aac' as const;
  }
  if (await mb.canEncodeAudio('opus', opts).catch(() => false)) return 'opus' as const;
  return null;
}

// ---------------------------------------------------------------------------------------------
// Video encoder selection
// ---------------------------------------------------------------------------------------------

function encoderConfig(c: EncoderCandidate, plan: ExportPlan): VideoEncoderConfig {
  return {
    codec: c.codec,
    width: plan.width,
    height: plan.height,
    bitrate: plan.videoBitrate,
    framerate: plan.fps,
    hardwareAcceleration: c.hardwareAcceleration,
    latencyMode: 'quality',
    bitrateMode: 'variable',
    ...(c.family === 'avc' ? { avc: { format: 'avc' as const } } : {}),
  };
}

/** Configures + encodes one frame to prove the config really works on this device (isConfigSupported can lie). */
async function smokeTest(config: VideoEncoderConfig): Promise<boolean> {
  let got = false;
  let failed = false;
  const enc = new VideoEncoder({
    output: () => {
      got = true;
    },
    error: () => {
      failed = true;
    },
  });
  try {
    enc.configure(config);
    const c = document.createElement('canvas');
    c.width = config.width;
    c.height = config.height;
    const cx = c.getContext('2d');
    if (cx) {
      cx.fillStyle = '#000';
      cx.fillRect(0, 0, c.width, c.height);
    }
    const f = new VideoFrame(c, { timestamp: 0, duration: 33_333 });
    enc.encode(f, { keyFrame: true });
    f.close();
    let guard = 0;
    await Promise.race([
      enc.flush(),
      new Promise<void>((resolve) => {
        guard = window.setTimeout(resolve, 6000);
      }),
    ]);
    window.clearTimeout(guard);
    return got && !failed;
  } catch {
    return false;
  } finally {
    try {
      if (enc.state !== 'closed') enc.close();
    } catch {
      // ignore
    }
  }
}

/** Identity of an encoder choice (codec + hardware preference), for skipping one that failed mid-render. */
export function candidateKey(c: EncoderCandidate): string {
  return `${c.codec}|${c.hardwareAcceleration}`;
}

async function pickVideoEncoder(plan: ExportPlan, skip: ReadonlySet<string> = new Set()): Promise<{ cand: EncoderCandidate; config: VideoEncoderConfig } | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  for (const cand of encoderCandidates(plan.width, plan.height, plan.fps)) {
    if (skip.has(candidateKey(cand))) continue;
    // a hardware H.264 encoder that died mid-render: do not try the same profile family in hardware again
    if (cand.hardwareAcceleration === 'prefer-hardware' && skip.has('hw-avc')) continue;
    const config = encoderConfig(cand, plan);
    try {
      const support = await withTimeout(VideoEncoder.isConfigSupported(config), 8000, 'encoder check');
      if (!support.supported) continue;
    } catch {
      continue;
    }
    if (await smokeTest(config)) return { cand, config };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Main entry
// ---------------------------------------------------------------------------------------------

export async function exportLyricVideo(opts: VideoExportOptions): Promise<VideoExportResult> {
  // 'Follow vocals' syllable timing: the same cached vocal onsets the preview snaps to, fixed for the
  // whole render (identical syllable steps in preview and export)
  // (usually already cached by the preview; else worked out in a worker while 'preparing' shows)
  if (getSyllableTimingSettings().mode === 'vocals') {
    opts.onProgress?.({ phase: 'preparing', framesDone: 0, totalFrames: 0, pct: 0, mediaSec: 0, durationSec: opts.project.durationSec, elapsedSec: 0, etaSec: null, speed: 0 });
  }
  const release = getSyllableTimingSettings().mode === 'vocals' ? await pinVocalOnsetsForExport(opts.mediaBlob) : null;
  try {
    return await exportLyricVideoPinned(opts);
  } finally {
    release?.();
  }
}

async function exportLyricVideoPinned(opts: VideoExportOptions): Promise<VideoExportResult> {
  const startMs = performance.now();
  opts.onProgress?.({
    phase: 'preparing',
    framesDone: 0,
    totalFrames: 0,
    pct: 0,
    mediaSec: 0,
    durationSec: opts.project.durationSec,
    elapsedSec: 0,
    etaSec: null,
    speed: 0,
  });
  await loadExportFonts(opts.project);
  if (opts.signal?.aborted) throw abortError();
  // Smart auto invert: the song's beats, from the same per-file cache as the preview (identical times)
  if (opts.beats === undefined) opts = { ...opts, beats: styleNeedsBeats(opts.project.style) ? ((await ensureBeats(opts.mediaBlob).catch(() => null))?.beats ?? null) : null };

  // Fast path with fallbacks: a device whose hardware encoder (or AAC worker, or muxer) fails or
  // stalls mid-render gets the next encoder, then the realtime recorder, instead of a failed job.
  const notes: string[] = [];
  if (!opts.forceRealtime && typeof VideoEncoder !== 'undefined') {
    const attempt: WebCodecsAttempt = { skip: new Set(), avoidAac: false, picked: null, audio: null };
    for (let n = 0; n < 3; n++) {
      attempt.picked = null;
      attempt.audio = null;
      try {
        const result = await exportWithWebCodecs(opts, startMs, attempt);
        if (!result) break; // no WebCodecs encoder works here at all
        if (result.blob.size < 1024) throw new Error(`The finished file was empty (${result.blob.size} bytes).`);
        return notes.length ? { ...result, fallbackNotes: notes } : result;
      } catch (err) {
        if (isAbort(err) || opts.signal?.aborted) throw abortError();
        const msg = errText(err);
        // (read through a cast: TypeScript thinks the reset above still holds after the await)
        const failed = attempt.picked as EncoderCandidate | null;
        const failedAudio = attempt.audio as string | null;
        const where = failed ? `${failed.label}${failedAudio ? ` + ${failedAudio}` : ''}` : 'setup';
        notes.push(`${where}: ${msg}`);
        console.warn(`[export] attempt ${n + 1} failed (${where}), trying a fallback`, err);
        if (!failed) break;
        const audioish = /audio|aac|opus|worker|sample/i.test(msg);
        if (audioish && failedAudio === 'aac' && !attempt.avoidAac) attempt.avoidAac = true;
        else {
          attempt.skip.add(candidateKey(failed));
          if (failed.hardwareAcceleration === 'prefer-hardware' && failed.family === 'avc') attempt.skip.add('hw-avc');
        }
      }
    }
    // Every encoder failed at the size asked for: try the fast path again at 720p, then 480p,
    // before the (slow) realtime recorder, so a phone that can't encode 1080p still gets a video.
    if (notes.length && !opts.signal?.aborted) {
      for (const size of smallerExportSizes(opts.width, opts.height)) {
        const small: VideoExportOptions = { ...opts, width: size.width, height: size.height };
        const attempt: WebCodecsAttempt = { skip: new Set(), avoidAac: /audio|aac|opus|worker|sample/i.test(notes.join(' ')), picked: null, audio: null };
        try {
          const result = await exportWithWebCodecs(small, startMs, attempt);
          if (!result) break;
          if (result.blob.size < 1024) throw new Error(`The finished file was empty (${result.blob.size} bytes).`);
          notes.push(`made at ${size.width}x${size.height} instead`);
          return { ...result, fallbackNotes: notes };
        } catch (err) {
          if (isAbort(err) || opts.signal?.aborted) throw abortError();
          notes.push(`${size.width}x${size.height}: ${errText(err)}`);
          console.warn(`[export] ${size.width}x${size.height} attempt failed, trying a smaller size`, err);
        }
      }
    }
  }
  if (opts.signal?.aborted) throw abortError();
  try {
    // after fast-path failures the recorder runs at no more than 720p (less memory, steadier timing)
    const rtSize = notes.length ? scaledDims(opts.width, opts.height, 1280) : { width: opts.width, height: opts.height };
    const r = await exportRealtime(notes.length ? { ...opts, ...rtSize } : opts, startMs);
    if (r.blob.size < 1024) throw new Error('The recorder produced an empty file.');
    return notes.length ? { ...r, fallbackNotes: notes } : r;
  } catch (err) {
    if (isAbort(err) || opts.signal?.aborted) throw abortError();
    if (!notes.length) throw err;
    // say what went wrong on every path, not only the last one
    throw new Error(`${errText(err)} (earlier: ${notes.join('; ')})`);
  }
}

interface WebCodecsAttempt {
  /** Encoder choices that already failed on this device in this export. */
  skip: Set<string>;
  /** The AAC encoder failed: use Opus in the MP4 instead. */
  avoidAac: boolean;
  /** Filled in by the attempt so a failure can be pinned on it. */
  picked: EncoderCandidate | null;
  audio: string | null;
}

/** Longest a single encoder / muxer step may take before the attempt counts as stalled. */
const STEP_TIMEOUT_MS = 20_000;
const FINISH_TIMEOUT_MS = 90_000;

async function exportWithWebCodecs(opts: VideoExportOptions, startMs: number, attempt: WebCodecsAttempt): Promise<VideoExportResult | null> {
  const { project, signal } = opts;
  const mb = await loadMediabunny();

  // 1) Audio: its full length decides the video length.
  const sampleRate = 48_000;
  let streamed: Awaited<ReturnType<typeof streamingAudioFeed>> = null;
  let pcm: AudioBuffer | null = null;
  if (opts.mediaBlob) {
    streamed = await streamingAudioFeed(mb, opts.mediaBlob);
    if (!streamed) pcm = await decodeWithWebAudio(opts.mediaBlob, sampleRate);
  }
  if (signal?.aborted) {
    streamed?.input.dispose();
    throw abortError();
  }
  const audioDurationSec = streamed?.durationSec ?? pcm?.duration ?? null;

  const plan = buildExportPlan({
    audioDurationSec,
    projectDurationSec: project.durationSec,
    fps: opts.fps,
    width: opts.width,
    height: opts.height,
    resolution: opts.resolution,
    qualityPct: opts.qualityPct,
    videoBitrateBps: opts.videoBitrate ?? styleBoostedBitrate(project.style.animationStyle, opts.resolution, opts.fps, opts.qualityPct),
  });

  // 2) Video encoder: hardware H.264 → any H.264 → VP9 → VP8.
  const picked = await pickVideoEncoder(plan, attempt.skip);
  if (!picked) {
    streamed?.input.dispose();
    return null;
  }
  const { cand, config } = picked;
  attempt.picked = cand;
  const hasAudio = Boolean(streamed || pcm);
  const audioCodec = hasAudio ? await pickAudioCodec(mb, cand.container, plan.audioBitrate, sampleRate, attempt.avoidAac) : null;
  attempt.audio = audioCodec;

  // 3) Output: MP4 (H.264) or WebM (VP9/VP8), written in chunks into Blob parts.
  const sinkBuilder = new ChunkedBlobBuilder();
  const output = new mb.Output({
    format: cand.container === 'mp4' ? new mb.Mp4OutputFormat({ fastStart: false }) : new mb.WebMOutputFormat(),
    target: new mb.StreamTarget(sinkBuilder.writable(), { chunked: true, chunkSize: 4 * 1024 * 1024 }),
  });
  const videoSource = new mb.EncodedVideoPacketSource(cand.family);
  output.addVideoTrack(videoSource, { frameRate: plan.fps });

  let audioFeed: AudioFeed | null = null;
  if (audioCodec && streamed) {
    const src = new mb.AudioSampleSource({
      codec: audioCodec,
      bitrate: plan.audioBitrate,
      transform: { sampleRate, numberOfChannels: 2 },
    });
    output.addAudioTrack(src);
    const s = streamed;
    let pending: import('mediabunny').AudioSample | null = s.first;
    audioFeed = {
      durationSec: s.durationSec,
      async pumpUntil(untilSec) {
        while (pending && pending.timestamp < untilSec) {
          const cur: import('mediabunny').AudioSample = pending;
          await src.add(cur);
          cur.close();
          const r = await s.iter.next();
          pending = r.done ? null : r.value;
        }
        if (!pending) src.close();
      },
      dispose() {
        pending?.close();
        void s.iter.return?.(undefined);
        s.input.dispose();
      },
    };
  } else if (audioCodec && pcm) {
    const src = new mb.AudioBufferSource({ codec: audioCodec, bitrate: plan.audioBitrate });
    output.addAudioTrack(src);
    const buf = pcm;
    let nextFrame = 0;
    const chunk = buf.sampleRate; // 1 s slices
    audioFeed = {
      durationSec: buf.duration,
      async pumpUntil(untilSec) {
        const until = Math.min(buf.length, Math.ceil(untilSec * buf.sampleRate));
        while (nextFrame < until) {
          const len = Math.min(chunk, buf.length - nextFrame);
          const slice = new AudioBuffer({ length: len, numberOfChannels: buf.numberOfChannels, sampleRate: buf.sampleRate });
          for (let ch = 0; ch < buf.numberOfChannels; ch++) {
            slice.copyToChannel(buf.getChannelData(ch).subarray(nextFrame, nextFrame + len), ch);
          }
          await src.add(slice);
          nextFrame += len;
        }
        if (nextFrame >= buf.length) src.close();
      },
      dispose() {
        // PCM is garbage-collected
      },
    };
  } else if (streamed) {
    streamed.input.dispose();
  }

  // 4) Background video (if this style draws one).
  let backdrop: BackdropFrames | null = null;
  const ourBg = (await prepareOurplaylistExport(project, plan)) ?? (await prepareThunder2Export(project, plan)) ?? (await prepareThunder1Export(project, plan));
  if (opts.backdropVideoBlob && styleUsesVideoBackdrop(project.style) && !ourBg) {
    backdrop = (await mediabunnyBackdrop(opts.backdropVideoBlob, plan)) ?? (await seekingBackdrop(opts.backdropVideoBlob));
  }

  // 5) Encoder → muxer, in decode order, with muxer backpressure.
  let fatal: Error | null = null;
  let muxChain: Promise<void> = Promise.resolve();
  let muxPending = 0;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const packet = mb.EncodedPacket.fromEncodedChunk(chunk);
      muxPending++;
      muxChain = muxChain
        .then(() => videoSource.add(packet, meta))
        .catch((e) => {
          fatal ??= e instanceof Error ? e : new Error(String(e));
        })
        .finally(() => {
          muxPending--;
        });
    },
    error: (e) => {
      fatal ??= e instanceof Error ? e : new Error(String(e));
    },
  });
  encoder.configure(config);

  const canvas = document.createElement('canvas');
  canvas.width = plan.width;
  canvas.height = plan.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Could not create the export canvas.');

  const cleanup = async (cancelOutput: boolean) => {
    try {
      if (encoder.state !== 'closed') encoder.close();
    } catch {
      // ignore
    }
    backdrop?.dispose();
    ourBg?.frames.dispose();
    audioFeed?.dispose();
    if (cancelOutput) await output.cancel().catch(() => undefined);
  };

  try {
    await withTimeout(output.start(), STEP_TIMEOUT_MS, 'video writer');
  } catch (err) {
    await cleanup(true);
    throw err;
  }

  const photos = opts.backdropPhotos ?? null;
  let frameErrors = 0;
  let consecutiveErrors = 0;
  let lastProgressMs = 0;
  // Waits for the encoder to take a frame off its queue. Polls too, because a 'dequeue' event that
  // fired before the listener was attached (or never fires on a stalled hardware encoder) used to
  // leave the render waiting forever.
  const waitDequeue = () =>
    new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      if ('ondequeue' in encoder) encoder.addEventListener('dequeue', finish, { once: true });
      setTimeout(finish, 25);
    });
  let lastEncoderMoveMs = performance.now();
  let lastQueueSize = 0;

  try {
    for (let i = 0; i < plan.totalFrames; i++) {
      if (signal?.aborted) throw abortError();
      if (fatal) throw fatal;
      const t = frameTimeSec(i, plan.fps);

      if (audioFeed && i % plan.fps === 0) await withTimeout(audioFeed.pumpUntil(t + 1.5), STEP_TIMEOUT_MS, 'audio encoder');
      const bgVideo = backdrop ? await withTimeout(backdrop.frameAt(t), STEP_TIMEOUT_MS, 'background video decoder') : null;
      const ourClipFrame = ourBg ? await withTimeout(ourBg.frameAt(t), STEP_TIMEOUT_MS, 'background clip decoder') : undefined;

      const draw = () =>
        renderLyricFrame({
          ctx,
          width: plan.width,
          height: plan.height,
          currentTimeSec: t,
          durationSec: plan.durationSec,
          title: project.title,
          artist: project.artist,
          bpm: project.bpm,
          lyrics: project.lyrics,
          style: project.style,
          timingOffsetMs: project.timingOffsetMs,
          waveformPeaks: project.waveformPeaks,
          beats: opts.beats ?? null,
          fps: plan.fps,
          previewScale: 1,
          fastSample: false,
          renderQuality: 'export',
          backdropVideo: bgVideo,
          backdropPhotos: photos,
          ourClipFrame,
        });
      try {
        draw();
        consecutiveErrors = 0;
      } catch (err) {
        // One bad frame must not end the export (the old loop died here while the recorder kept
        // running). Reset the context state the renderer left half-saved, retry once.
        frameErrors++;
        consecutiveErrors++;
        if (frameErrors === 1) console.warn('[export] frame render error at', t.toFixed(3), err);
        canvas.width = plan.width;
        try {
          draw();
        } catch {
          // leave this frame as drawn
        }
        if (consecutiveErrors > 60) throw new Error('The renderer keeps failing on this project, so the export stopped.');
      }

      // dev harness only (stripped from production builds): kill the first encoder mid-render
      if (import.meta.env?.MODE === 'harness' && i === 10 && !attempt.skip.size && (globalThis as { __cadenceExportFault?: string }).__cadenceExportFault === 'die') encoder.close();
      const frame = new VideoFrame(canvas, { timestamp: frameTimestampUs(i, plan.fps), duration: plan.frameDurationUs });
      encoder.encode(frame, { keyFrame: i % plan.keyframeEvery === 0 });
      frame.close();

      lastQueueSize = Number.POSITIVE_INFINITY;
      while (encoder.encodeQueueSize > 3 && !fatal) {
        if (encoder.encodeQueueSize < lastQueueSize) lastEncoderMoveMs = performance.now();
        lastQueueSize = encoder.encodeQueueSize;
        if (encoder.state === 'closed') throw fatal ?? new Error('The video encoder closed unexpectedly.');
        if (performance.now() - lastEncoderMoveMs > STEP_TIMEOUT_MS) throw new ExportStallError('video encoder');
        if (signal?.aborted) throw abortError();
        await waitDequeue();
      }
      lastEncoderMoveMs = performance.now();
      if (muxPending > 24) await withTimeout(muxChain, STEP_TIMEOUT_MS, 'video writer');
      // Let the UI paint / Cancel register; MessageChannel is not timer-throttled in background.
      await yieldToEventLoop();
      if (opts.pace) await opts.pace();

      const now = performance.now();
      if (opts.onProgress && (now - lastProgressMs > 200 || i === plan.totalFrames - 1)) {
        lastProgressMs = now;
        const elapsedSec = (now - startMs) / 1000;
        const p = exportProgress(i + 1, plan.totalFrames, plan.fps, elapsedSec);
        opts.onProgress({ phase: 'rendering', framesDone: i + 1, totalFrames: plan.totalFrames, durationSec: plan.durationSec, elapsedSec, ...p });
      }
    }

    opts.onProgress?.({
      phase: 'finishing',
      framesDone: plan.totalFrames,
      totalFrames: plan.totalFrames,
      pct: 100,
      mediaSec: plan.durationSec,
      durationSec: plan.durationSec,
      elapsedSec: (performance.now() - startMs) / 1000,
      etaSec: 0,
      speed: 0,
    });
    await withTimeout(encoder.flush(), FINISH_TIMEOUT_MS, 'video encoder');
    await withTimeout(muxChain, FINISH_TIMEOUT_MS, 'video writer');
    if (fatal) throw fatal;
    if (audioFeed) await withTimeout(audioFeed.pumpUntil(Number.POSITIVE_INFINITY), FINISH_TIMEOUT_MS, 'audio encoder');
    videoSource.close();
    await withTimeout(output.finalize(), FINISH_TIMEOUT_MS, 'video writer');
  } catch (err) {
    await cleanup(true);
    throw err;
  }
  await cleanup(false);

  const mimeType = cand.container === 'mp4' ? 'video/mp4' : 'video/webm';
  const blob = sinkBuilder.toBlob(mimeType);
  const elapsedSec = (performance.now() - startMs) / 1000;
  return {
    blob,
    mimeType,
    ext: cand.container,
    durationSec: plan.durationSec,
    frames: plan.totalFrames,
    path: 'webcodecs',
    videoEncoder: `${cand.label} · ${cand.codec}`,
    hardwareRequested: cand.hardwareAcceleration === 'prefer-hardware',
    audioCodec,
    elapsedSec,
    speed: elapsedSec > 0 ? plan.durationSec / elapsedSec : 0,
    frameErrors,
  };
}

// ---------------------------------------------------------------------------------------------
// Realtime fallback (MediaRecorder)
// ---------------------------------------------------------------------------------------------

function pickRecorderMime(): { mimeType: string; ext: 'mp4' | 'webm' } {
  if (typeof MediaRecorder === 'undefined') return { mimeType: '', ext: 'webm' };
  // H.264 MP4 first (Safari, newer Chrome; full duration header), then VP8 (cheapest to encode in software), then VP9.
  const order = [
    'video/mp4;codecs=avc1.42E01F,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01F,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm',
    'video/mp4',
  ];
  const found = order.find((m) => MediaRecorder.isTypeSupported(m)) || '';
  return { mimeType: found, ext: found.startsWith('video/mp4') ? 'mp4' : 'webm' };
}

async function exportRealtime(opts: VideoExportOptions, startMs: number): Promise<VideoExportResult> {
  const { project, signal } = opts;
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('This browser cannot export video. Please use Chrome on Android, or Chrome / Edge / Safari on a computer.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = opts.width;
  canvas.height = opts.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Could not create the export canvas.');

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioCtx = new AudioCtx();
  if (audioCtx.state === 'suspended') await withTimeout(audioCtx.resume(), 1500, 'audio').catch(() => undefined);
  // Android Chrome keeps a new AudioContext paused until the page has had a tap (e.g. a queued
  // export resumed right after ourstarplaylist reopened). Its clock then never moves and the recording
  // used to wait forever: wait for the next tap instead, and give up with a clear message.
  if ((audioCtx.state as string) !== 'running' && opts.mediaBlob) {
    const resumed = await new Promise<boolean>((resolve) => {
      const tryResume = () => void audioCtx.resume().then(() => audioCtx.state === 'running' && finish(true), () => undefined);
      const evs = ['pointerdown', 'keydown', 'touchend'] as const;
      const timer = setTimeout(() => finish(false), 45_000);
      const onAbort = () => finish(false);
      function finish(ok: boolean) {
        clearTimeout(timer);
        evs.forEach((e) => window.removeEventListener(e, tryResume, true));
        signal?.removeEventListener('abort', onAbort);
        resolve(ok);
      }
      evs.forEach((e) => window.addEventListener(e, tryResume, true));
      signal?.addEventListener('abort', onAbort, { once: true });
      tryResume();
    });
    if (signal?.aborted) {
      await audioCtx.close().catch(() => undefined);
      throw abortError();
    }
    if (!resumed) {
      await audioCtx.close().catch(() => undefined);
      throw new Error('The browser kept the sound paused (ourstarplaylist needs one tap on the screen first). Tap anywhere, then Retry.');
    }
  }
  let decoded: AudioBuffer | null = null;
  if (opts.mediaBlob) {
    try {
      decoded = await audioCtx.decodeAudioData(await opts.mediaBlob.arrayBuffer());
    } catch {
      decoded = null;
    }
  }
  const durationSec = Math.max(1, decoded?.duration || project.durationSec || 1);
  const fps = opts.fps;

  const stream = canvas.captureStream(fps);
  const videoTrack = stream.getVideoTracks()[0] as (MediaStreamTrack & { requestFrame?: () => void }) | undefined;
  let source: AudioBufferSourceNode | null = null;
  if (decoded) {
    const dest = audioCtx.createMediaStreamDestination();
    source = audioCtx.createBufferSource();
    source.buffer = decoded;
    source.connect(dest);
    dest.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));
  }

  // Background video for video-backdrop styles: a hidden <video> played in step with the audio.
  let bgVideo: HTMLVideoElement | null = null;
  let bgUrl = '';
  if (opts.backdropVideoBlob && styleUsesVideoBackdrop(project.style)) {
    bgUrl = URL.createObjectURL(opts.backdropVideoBlob);
    bgVideo = document.createElement('video');
    bgVideo.muted = true;
    bgVideo.loop = true;
    bgVideo.playsInline = true;
    bgVideo.src = bgUrl;
    await new Promise<void>((resolve) => {
      bgVideo!.onloadeddata = () => resolve();
      bgVideo!.onerror = () => resolve();
    });
  }

  const { mimeType, ext } = pickRecorderMime();
  const chunks: Blob[] = [];
  const recorderBitrate =
    opts.videoBitrate !== undefined && Number.isFinite(opts.videoBitrate) && opts.videoBitrate > 0
      ? clampVideoBitrate(opts.videoBitrate)
      : (styleBoostedBitrate(project.style.animationStyle, opts.resolution, fps, opts.qualityPct) ?? videoBitrate(opts.resolution, fps, opts.qualityPct));
  const recorder = new MediaRecorder(stream, {
    ...(mimeType ? { mimeType } : {}),
    videoBitsPerSecond: recorderBitrate,
    audioBitsPerSecond: 160_000,
  });
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = (ev) => reject((ev as unknown as { error?: Error }).error ?? new Error('The video recorder failed.'));
  });

  let audioEnded = !source;
  const endedP = new Promise<void>((resolve) => {
    if (source) {
      source.onended = () => {
        audioEnded = true;
        resolve();
      };
    } else resolve();
  });

  let frameErrors = 0;
  let finished = false;
  const startCtx = audioCtx.currentTime + 0.05;
  const startWall = performance.now() + 50;
  const now = () => (source ? audioCtx.currentTime - startCtx : (performance.now() - startWall) / 1000);
  const renderAt = (t: number) => {
    try {
      renderLyricFrame({
        ctx,
        width: opts.width,
        height: opts.height,
        currentTimeSec: t,
        durationSec,
        title: project.title,
        artist: project.artist,
        bpm: project.bpm,
        lyrics: project.lyrics,
        style: project.style,
        timingOffsetMs: project.timingOffsetMs,
        waveformPeaks: project.waveformPeaks,
        beats: opts.beats ?? null,
        fps,
        previewScale: 1,
        fastSample: false,
        renderQuality: 'export',
        backdropVideo: bgVideo,
        backdropPhotos: opts.backdropPhotos ?? null,
      });
    } catch (err) {
      frameErrors++;
      if (frameErrors === 1) console.warn('[export] frame render error at', t.toFixed(3), err);
      canvas.width = opts.width;
    }
    videoTrack?.requestFrame?.();
  };

  renderAt(0);
  recorder.start(1000);
  source?.start(startCtx);
  if (bgVideo) {
    bgVideo.currentTime = 0;
    void bgVideo.play().catch(() => undefined);
  }

  let lastProgressMs = 0;
  const tick = () => {
    if (finished) return;
    const t = Math.min(durationSec, Math.max(0, now()));
    renderAt(t);
    const n = performance.now();
    if (opts.onProgress && n - lastProgressMs > 250) {
      lastProgressMs = n;
      const elapsedSec = (n - startMs) / 1000;
      const done = Math.round(t * fps);
      const total = Math.round(durationSec * fps);
      opts.onProgress({ phase: 'rendering', framesDone: done, totalFrames: total, durationSec, elapsedSec, ...exportProgress(done, total, fps, elapsedSec) });
    }
    if (!audioEnded && !(source === null && t >= durationSec)) schedule();
  };
  // Realtime capture can't outrun the clock; rAF while visible, a timer when hidden (rAF stops there).
  const schedule = () => {
    if (document.visibilityState === 'visible') requestAnimationFrame(tick);
    else window.setTimeout(tick, 1000 / fps);
  };
  schedule();

  const cancelP = new Promise<'cancel'>((resolve) => {
    if (signal?.aborted) resolve('cancel');
    signal?.addEventListener('abort', () => resolve('cancel'), { once: true });
  });
  const noAudioEnd = source
    ? null
    : new Promise<void>((resolve) => {
        const check = () => (now() >= durationSec ? resolve() : window.setTimeout(check, 100));
        check();
      });
  const outcome = await Promise.race([endedP.then(() => noAudioEnd ?? undefined).then(() => 'done' as const), cancelP, stopped.then(
    () => 'stopped' as const,
    () => 'stopped' as const
  )]);

  // The audio has ended: draw the last frame, then stop and wait for the final chunk (onstop fires after it).
  finished = true;
  if (outcome === 'done') {
    renderAt(durationSec);
    await new Promise<void>((resolve) => window.setTimeout(resolve, 1000 / fps + 50));
  }
  try {
    source?.stop();
  } catch {
    // already ended
  }
  if (recorder.state !== 'inactive') {
    try {
      recorder.requestData();
    } catch {
      // ignore
    }
    recorder.stop();
  }
  await stopped.catch(() => undefined);
  stream.getTracks().forEach((tr) => tr.stop());
  bgVideo?.pause();
  if (bgUrl) URL.revokeObjectURL(bgUrl);
  await audioCtx.close().catch(() => undefined);
  if (outcome === 'cancel' || signal?.aborted) throw abortError();

  let blob = new Blob(chunks, { type: mimeType || `video/${ext}` });
  if (ext === 'webm') blob = await fixWebmDuration(blob, durationSec);
  const elapsedSec = (performance.now() - startMs) / 1000;
  return {
    blob,
    mimeType: blob.type,
    ext,
    durationSec,
    frames: Math.round(durationSec * fps),
    path: 'realtime',
    videoEncoder: `MediaRecorder ${mimeType || 'default'}`,
    hardwareRequested: false,
    audioCodec: decoded ? 'recorder' : null,
    elapsedSec,
    speed: elapsedSec > 0 ? durationSec / elapsedSec : 0,
    frameErrors,
  };
}
