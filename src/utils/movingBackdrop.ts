/**
 * Moving backgrounds (a video or an animated GIF the user picks) for the ilham glow / flower
 * styles. Both loop on the timeline clock: the frame shown at media time t is the one at
 * t mod duration, in the preview and in the export alike.
 *
 *  - GIF: decoded once with ImageDecoder (WebCodecs) into frames with their own durations, then
 *    looked up synchronously by time, so preview and export draw exactly the same frame. Browsers
 *    without ImageDecoder draw the picture as a still.
 *  - Video, preview: a hidden muted <video loop> kept in step with the timeline (seeks when paused
 *    or when it drifts). Export decodes the same file frame-accurately (videoExport's backdrop path).
 */
import { loadAsset } from './assetStore';

export interface GifFrames {
  frames: Array<{ canvas: HTMLCanvasElement | ImageBitmap; start: number; duration: number }>;
  /** Loop length in seconds. */
  total: number;
  width: number;
  height: number;
}

/** Index of the frame showing at `t` (looping). Pure: used by tests. */
export function loopFrameIndex(starts: number[], total: number, t: number): number {
  if (!starts.length || !(total > 0)) return 0;
  const tt = loopTime(t, total);
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= tt) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Time inside a looping clip of `duration` seconds at timeline time `t`. */
export function loopTime(t: number, duration: number): number {
  if (!(duration > 0) || !Number.isFinite(t)) return 0;
  const r = t % duration;
  return r < 0 ? r + duration : r;
}

export function gifFrameAt(g: GifFrames, t: number): HTMLCanvasElement | ImageBitmap | null {
  if (!g.frames.length) return null;
  return g.frames[loopFrameIndex(g.frames.map((f) => f.start), g.total, t)].canvas;
}

interface ImageDecoderLike {
  tracks: { ready: Promise<void>; selectedTrack: { frameCount: number } | null };
  decode(o: { frameIndex: number }): Promise<{ image: VideoFrame }>;
  close(): void;
}

/** Decodes an animated GIF (or any image) into timed frames, at most `maxSide` px on its long side. */
export async function decodeGif(blob: Blob, maxSide = 1280): Promise<GifFrames | null> {
  const Dec = (globalThis as unknown as { ImageDecoder?: new (o: { data: ReadableStream | BufferSource; type: string }) => ImageDecoderLike }).ImageDecoder;
  if (typeof document === 'undefined') return null;
  if (Dec) {
    try {
      const dec = new Dec({ data: await blob.arrayBuffer(), type: blob.type || 'image/gif' });
      await dec.tracks.ready;
      const count = Math.min(600, dec.tracks.selectedTrack?.frameCount ?? 1);
      const frames: GifFrames['frames'] = [];
      let t = 0;
      let width = 0;
      let height = 0;
      for (let i = 0; i < count; i++) {
        const { image } = await dec.decode({ frameIndex: i });
        const w = image.displayWidth;
        const h = image.displayHeight;
        const k = Math.min(1, maxSide / Math.max(w, h));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(w * k));
        c.height = Math.max(1, Math.round(h * k));
        c.getContext('2d')?.drawImage(image as unknown as CanvasImageSource, 0, 0, c.width, c.height);
        // GIF frame delays under 20 ms are shown at 100 ms by browsers; match that.
        const durUs = image.duration ?? 100000;
        const dur = durUs < 20000 ? 0.1 : durUs / 1e6;
        image.close();
        frames.push({ canvas: c, start: t, duration: dur });
        t += dur;
        width = c.width;
        height = c.height;
      }
      dec.close();
      if (frames.length) return { frames, total: Math.max(0.04, t), width, height };
    } catch {
      // fall through to the still
    }
  }
  try {
    const bmp = await createImageBitmap(blob);
    return { frames: [{ canvas: bmp, start: 0, duration: 1 }], total: 1, width: bmp.width, height: bmp.height };
  } catch {
    return null;
  }
}

// ---- caches (shared by preview and export) ----------------------------------------------------

const gifCache = new Map<string, GifFrames | null | Promise<GifFrames | null>>();
const listeners = new Set<() => void>();

/** Called when a moving background finished loading or a new frame is ready (redraw the preview). */
export function onMovingBackdropUpdate(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
/** Ask the preview to redraw (a background frame became ready). */
export function notifyMovingBackdropUpdate() {
  notify();
}
function notify() {
  for (const cb of listeners) {
    try {
      cb();
    } catch {
      // ignore
    }
  }
}

/** Decoded GIF for an asset id; starts loading on first use and returns null until ready. */
export function gifFramesFor(id: string): GifFrames | null {
  const hit = gifCache.get(id);
  if (hit && !(hit instanceof Promise)) return hit;
  if (hit === null) return null;
  if (!hit) {
    const p = (async () => {
      const a = await loadAsset(id);
      const g = a?.blob ? await decodeGif(a.blob) : null;
      gifCache.set(id, g);
      notify();
      return g;
    })();
    gifCache.set(id, p);
  }
  return null;
}

/** Resolves when the GIF for `id` is decoded (export waits on this before its first frame). */
export async function ensureGifFrames(id: string): Promise<GifFrames | null> {
  gifFramesFor(id);
  const hit = gifCache.get(id);
  return hit instanceof Promise ? hit : (hit ?? null);
}

let preview: { id: string; video: HTMLVideoElement; url: string } | null = null;

/**
 * The preview's moving-background video for `id`, kept in step with the timeline: plays looped
 * while the preview plays, re-syncs when it drifts by more than 0.25 s, and seeks exactly when
 * paused / scrubbing. Returns the element once it has a frame.
 */
export function previewVideoFor(id: string, t: number, playing: boolean): HTMLVideoElement | null {
  if (typeof document === 'undefined') return null;
  if (!preview || preview.id !== id) {
    disposePreviewVideo();
    const v = document.createElement('video');
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.preload = 'auto';
    const entry = { id, video: v, url: '' };
    preview = entry;
    void loadAsset(id).then((a) => {
      if (!a?.blob || preview !== entry) return;
      entry.url = URL.createObjectURL(a.blob);
      v.src = entry.url;
      v.load();
    });
    v.addEventListener('loadeddata', notify);
    v.addEventListener('seeked', notify);
  }
  const v = preview.video;
  if (v.readyState >= 1 && v.duration > 0) {
    const target = loopTime(t, v.duration);
    let drift = Math.abs(v.currentTime - target);
    drift = Math.min(drift, v.duration - drift);
    if (playing) {
      if (v.paused) void v.play().catch(() => undefined);
      if (drift > 0.25) v.currentTime = target;
    } else {
      if (!v.paused) v.pause();
      if (drift > 0.02 && !v.seeking) v.currentTime = target;
    }
  }
  return v.readyState >= 2 && v.videoWidth > 0 ? v : null;
}

export function disposePreviewVideo() {
  if (!preview) return;
  try {
    preview.video.pause();
    preview.video.removeAttribute('src');
    preview.video.load();
  } catch {
    // ignore
  }
  if (preview.url) URL.revokeObjectURL(preview.url);
  preview = null;
}

/** Media types accepted as a moving background. */
export function movingBackdropKind(file: { type?: string; name?: string }): 'video' | 'gif' | null {
  const type = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  if (type === 'image/gif' || name.endsWith('.gif')) return 'gif';
  if (type === 'image/webp' || name.endsWith('.webp') || type === 'image/apng' || name.endsWith('.apng')) return 'gif';
  if (type.startsWith('video/') || /\.(mp4|mov|webm|m4v|mkv)$/.test(name)) return 'video';
  return null;
}
