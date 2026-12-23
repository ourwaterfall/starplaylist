/**
 * ourplaylist v1: background clips (several videos and photos) stored locally and drawn by time.
 *
 *  - Upload: each file is saved in the local asset store (IndexedDB), never in Firestore. Videos with
 *    a long edge over 1280 px are re-encoded once to 1280 px H.264 without audio (mediabunny /
 *    WebCodecs) so a budget phone can decode them smoothly; photos are scaled to 1600 px JPEG. When
 *    the re-encode is not possible the original file is kept.
 *  - Preview: at most 3 hidden <video> elements exist at once (the clip on screen, the next one
 *    pre-seeked, and one spare); the others are released. Each element follows the timeline (plays
 *    while the preview plays, seeks when paused or drifting). Until a clip has a frame, its poster
 *    (first frame, captured on load) is drawn, so a switch never shows a black frame.
 *  - Export: frames are decoded by timestamp with mediabunny for the clip on screen only (one
 *    decoder at a time), scaled to what the export needs (see videoExport.ts).
 */
import { loadMediabunny } from './moduleLoad';
import { createAssetId, deleteAsset, loadAsset, saveAsset } from './assetStore';
import { notifyMovingBackdropUpdate } from './movingBackdrop';
import { disposePhoto, preparePhoto, type PreparedPhoto } from './photoBackdrop';
import { clipTargetSize, loopClipTime, type OurClip } from './ourplaylistStyle';

export type Drawable = CanvasImageSource & { width?: number; height?: number; videoWidth?: number; videoHeight?: number };

export const CLIP_MAX_EDGE = 1280;
export const PHOTO_CLIP_MAX_EDGE = 1600;

/** Natural size of anything drawable. */
export function drawableSize(d: Drawable | null | undefined): { w: number; h: number } {
  if (!d) return { w: 0, h: 0 };
  const v = d as HTMLVideoElement;
  if (typeof v.videoWidth === 'number' && v.videoWidth > 0) return { w: v.videoWidth, h: v.videoHeight };
  return { w: Number((d as { width?: number }).width) || 0, h: Number((d as { height?: number }).height) || 0 };
}

export function isVideoFile(f: { type?: string; name?: string }): boolean {
  const t = (f.type || '').toLowerCase();
  return t.startsWith('video/') || /\.(mp4|mov|webm|m4v|mkv|3gp)$/i.test(f.name || '');
}
export function isImageFile(f: { type?: string; name?: string }): boolean {
  const t = (f.type || '').toLowerCase();
  return (t.startsWith('image/') && t !== 'image/gif') || /\.(jpe?g|png|webp|heic|avif)$/i.test(f.name || '');
}

// ---- Upload ------------------------------------------------------------------------------------

async function probeVideo(blob: Blob): Promise<{ w: number; h: number; dur: number } | null> {
  try {
    const mb = await loadMediabunny();
    const input = new mb.Input({ source: new mb.BlobSource(blob), formats: mb.ALL_FORMATS });
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track) return null;
      const dur = await track.computeDuration().catch(() => 0);
      return { w: track.displayWidth, h: track.displayHeight, dur };
    } finally {
      input.dispose();
    }
  } catch {
    return null;
  }
}

function probeWithElement(blob: Blob): Promise<{ w: number; h: number; dur: number } | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'metadata';
    const done = (r: { w: number; h: number; dur: number } | null) => {
      URL.revokeObjectURL(url);
      v.removeAttribute('src');
      resolve(r);
    };
    v.onloadedmetadata = () => done({ w: v.videoWidth, h: v.videoHeight, dur: Number.isFinite(v.duration) ? v.duration : 0 });
    v.onerror = () => done(null);
    v.src = url;
  });
}

/** Re-encodes a video to ≤ 1280 px H.264 MP4 without audio; null when this browser cannot. */
async function downscaleVideo(blob: Blob, w: number, h: number, onProgress?: (p: number) => void): Promise<Blob | null> {
  try {
    const mb = await loadMediabunny();
    const target = clipTargetSize(w, h, CLIP_MAX_EDGE);
    const input = new mb.Input({ source: new mb.BlobSource(blob), formats: mb.ALL_FORMATS });
    const out = new mb.BufferTarget();
    const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }), target: out });
    const conv = await mb.Conversion.init({
      input,
      output,
      video: { width: target.w, height: target.h, fit: 'fill', codec: 'avc', bitrate: mb.QUALITY_MEDIUM, frameRate: 30 },
      audio: { discard: true },
      showWarnings: false,
    });
    if (!conv.isValid) {
      input.dispose();
      return null;
    }
    conv.onProgress = (p) => onProgress?.(p);
    await conv.execute();
    input.dispose();
    return out.buffer ? new Blob([out.buffer], { type: 'video/mp4' }) : null;
  } catch {
    return null;
  }
}

async function downscalePhoto(blob: Blob): Promise<{ blob: Blob; w: number; h: number }> {
  const p = await preparePhoto('probe', blob, PHOTO_CLIP_MAX_EDGE, false);
  try {
    const c = document.createElement('canvas');
    c.width = p.width;
    c.height = p.height;
    c.getContext('2d')!.drawImage(p.sharp, 0, 0);
    const out = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.88));
    c.width = 1;
    c.height = 1;
    return { blob: out ?? blob, w: p.width, h: p.height };
  } finally {
    disposePhoto(p);
  }
}

/** Saves one uploaded file as a background clip. Throws with a readable message when it cannot. */
export async function ingestClipFile(file: File, onProgress?: (p: number) => void): Promise<OurClip> {
  const name = (file.name || 'clip').slice(0, 80);
  if (isVideoFile(file)) {
    const info = (await probeVideo(file)) ?? (await probeWithElement(file));
    if (!info || !(info.w > 0)) throw new Error(`${name}: this video format can't be read on this device.`);
    let blob: Blob = file;
    if (clipTargetSize(info.w, info.h, CLIP_MAX_EDGE).scaled) {
      const small = await downscaleVideo(file, info.w, info.h, onProgress);
      if (small && small.size > 1000) blob = small;
    }
    const id = createAssetId('bgmedia');
    const ok = await saveAsset({ id, kind: 'bgmedia', blob, name, mimeType: blob.type || 'video/mp4', savedAt: Date.now() });
    if (!ok) throw new Error(`${name}: not enough storage space on this device.`);
    return { id, kind: 'video', name, dur: Math.round((info.dur || 0) * 1000) / 1000 };
  }
  if (isImageFile(file)) {
    let out: { blob: Blob };
    try {
      out = await downscalePhoto(file);
    } catch {
      throw new Error(`${name}: this photo format can't be read on this device (try JPEG or PNG).`);
    }
    const id = createAssetId('photo');
    const ok = await saveAsset({ id, kind: 'photo', blob: out.blob, name, mimeType: out.blob.type || 'image/jpeg', savedAt: Date.now() });
    if (!ok) throw new Error(`${name}: not enough storage space on this device.`);
    return { id, kind: 'photo', name, dur: 0 };
  }
  throw new Error(`${name}: only videos and photos can be used as backgrounds.`);
}

export async function deleteClipAsset(id: string): Promise<void> {
  await deleteAsset(id);
  registry.release(id);
}

// ---- Preview registry --------------------------------------------------------------------------

interface ClipEntry {
  id: string;
  kind: 'video' | 'photo';
  state: 'loading' | 'ready' | 'missing';
  url: string;
  photo: PreparedPhoto | null;
  poster: HTMLCanvasElement | null;
  dur: number;
  video: HTMLVideoElement | null;
  lastUsed: number;
}

const MAX_LIVE_VIDEOS = 3;
const POSTER_EDGE = 640;

class ClipRegistry {
  private entries = new Map<string, ClipEntry>();
  private clock = 0;

  /** Starts loading every clip of the list (cheap: blobs → object URLs / prepared photos). */
  sync(clips: OurClip[]): void {
    if (typeof document === 'undefined') return;
    for (const c of clips) this.ensure(c);
  }

  /** Resolves when every clip in the list has loaded (or is known missing). */
  async ready(clips: OurClip[]): Promise<void> {
    this.sync(clips);
    for (let i = 0; i < 200; i++) {
      if (clips.every((c) => this.entries.get(c.id)?.state !== 'loading')) return;
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  status(id: string): ClipEntry['state'] | 'unknown' {
    return this.entries.get(id)?.state ?? 'unknown';
  }

  poster(id: string): HTMLCanvasElement | null {
    const e = this.entries.get(id);
    return e?.poster ?? null;
  }

  photo(id: string): PreparedPhoto | null {
    return this.entries.get(id)?.photo ?? null;
  }

  durationOf(id: string): number {
    return this.entries.get(id)?.dur ?? 0;
  }

  private ensure(c: OurClip): ClipEntry {
    let e = this.entries.get(c.id);
    if (e) return e;
    e = { id: c.id, kind: c.kind, state: 'loading', url: '', photo: null, poster: null, dur: c.dur, video: null, lastUsed: 0 };
    this.entries.set(c.id, e);
    const entry = e;
    void (async () => {
      const a = await loadAsset(c.id);
      if (!a?.blob) {
        entry.state = 'missing';
        notifyMovingBackdropUpdate();
        return;
      }
      if (c.kind === 'photo') {
        try {
          entry.photo = await preparePhoto(c.id, a.blob, CLIP_MAX_EDGE, false);
          entry.state = 'ready';
        } catch {
          entry.state = 'missing';
        }
        notifyMovingBackdropUpdate();
        return;
      }
      entry.url = URL.createObjectURL(a.blob);
      entry.state = 'ready';
      void this.capturePoster(entry);
      notifyMovingBackdropUpdate();
    })();
    return e;
  }

  /** First frame (about 0.1 s in) as a small canvas: drawn until the video element has a frame. */
  private async capturePoster(e: ClipEntry): Promise<void> {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = e.url;
    const ok = await new Promise<boolean>((resolve) => {
      const t = setTimeout(() => resolve(false), 8000);
      v.onloadeddata = () => {
        if (Number.isFinite(v.duration) && v.duration > 0) e.dur = e.dur || v.duration;
        v.currentTime = Math.min(0.1, (v.duration || 1) / 2);
      };
      v.onseeked = () => {
        clearTimeout(t);
        resolve(true);
      };
      v.onerror = () => {
        clearTimeout(t);
        resolve(false);
      };
    });
    if (ok && v.videoWidth > 0) {
      const k = Math.min(1, POSTER_EDGE / Math.max(v.videoWidth, v.videoHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(2, Math.round(v.videoWidth * k));
      c.height = Math.max(2, Math.round(v.videoHeight * k));
      c.getContext('2d')?.drawImage(v, 0, 0, c.width, c.height);
      e.poster = c;
      notifyMovingBackdropUpdate();
    }
    v.removeAttribute('src');
    v.load();
  }

  private liveVideo(e: ClipEntry): HTMLVideoElement | null {
    if (!e.url) return null;
    if (e.video) return e.video;
    const live = [...this.entries.values()].filter((x) => x.video);
    if (live.length >= MAX_LIVE_VIDEOS) {
      live.sort((a, b) => a.lastUsed - b.lastUsed);
      this.dropVideo(live[0]);
    }
    const v = document.createElement('video');
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = e.url;
    v.addEventListener('loadeddata', notifyMovingBackdropUpdate);
    v.addEventListener('seeked', notifyMovingBackdropUpdate);
    v.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(v.duration) && v.duration > 0) e.dur = v.duration;
    });
    e.video = v;
    return v;
  }

  private dropVideo(e: ClipEntry): void {
    const v = e.video;
    if (!v) return;
    e.video = null;
    try {
      v.pause();
      v.removeAttribute('src');
      v.load();
    } catch {
      // ignore
    }
  }

  /**
   * The frame to draw for a clip at `clipTime` (preview). Videos follow the timeline; photos are
   * returned as is. Falls back to the poster until the video has a frame.
   */
  frame(c: OurClip, clipTime: number, playing: boolean): Drawable | null {
    const e = this.ensure(c);
    e.lastUsed = ++this.clock;
    if (e.state !== 'ready') return null;
    if (e.kind === 'photo') return (e.photo?.sharp as Drawable) ?? null;
    const v = this.liveVideo(e);
    if (!v) return e.poster;
    const dur = v.duration > 0 && Number.isFinite(v.duration) ? v.duration : e.dur;
    if (v.readyState >= 1 && dur > 0) {
      const target = loopClipTime(clipTime, dur);
      let drift = Math.abs(v.currentTime - target);
      drift = Math.min(drift, dur - drift);
      if (playing) {
        if (v.paused) void v.play().catch(() => undefined);
        if (drift > 0.3 && !v.seeking) v.currentTime = target;
      } else {
        if (!v.paused) v.pause();
        if (drift > 0.03 && !v.seeking) v.currentTime = target;
      }
    }
    return v.readyState >= 2 && v.videoWidth > 0 ? v : e.poster;
  }

  /** Get the next clip ready (element created, seeked to where it will start, paused). */
  prefetch(c: OurClip, clipTime: number): void {
    const e = this.ensure(c);
    if (e.state !== 'ready' || e.kind !== 'video') return;
    e.lastUsed = ++this.clock;
    const v = this.liveVideo(e);
    if (!v || v.readyState < 1) return;
    const dur = v.duration > 0 && Number.isFinite(v.duration) ? v.duration : e.dur;
    const target = loopClipTime(clipTime, dur);
    if (!v.paused) v.pause();
    if (Math.abs(v.currentTime - target) > 0.1 && !v.seeking) v.currentTime = target;
  }

  /** Pause every clip except `keepId` (the preview stopped or the style changed). */
  pauseAll(keepId = ''): void {
    for (const e of this.entries.values()) if (e.video && e.id !== keepId && !e.video.paused) e.video.pause();
  }

  release(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    this.dropVideo(e);
    if (e.photo) disposePhoto(e.photo);
    if (e.url) URL.revokeObjectURL(e.url);
    this.entries.delete(id);
  }

  /** Free everything not in `keep` (called when the clip list changes). */
  retain(keep: OurClip[]): void {
    const ids = new Set(keep.map((c) => c.id));
    for (const id of [...this.entries.keys()]) if (!ids.has(id)) this.release(id);
  }
}

export const registry = new ClipRegistry();

// ---- Export frames -----------------------------------------------------------------------------

export interface ExportClipFrames {
  /** Frame of `clip` at `clipTime` for export frame index `frame` (calls arrive in frame order). */
  frameAt(clip: OurClip, clipTime: number, segKey: number): Promise<Drawable | null>;
  dispose(): void;
}

/**
 * Export decoding: one mediabunny decoder at a time, for the clip on screen. A new segment opens a
 * fresh timestamp iterator; frames inside a segment come in increasing time order.
 */
export async function createExportClipFrames(width: number, height: number, fps: number, segTimes: (segKey: number) => number[]): Promise<ExportClipFrames> {
  const mb = await loadMediabunny();
  const inputs = new Map<string, { input: InstanceType<typeof mb.Input>; sink: InstanceType<typeof mb.CanvasSink>; first: number } | null>();
  let cur: { key: number; iter: AsyncGenerator<unknown, void, unknown>; last: Drawable | null } | null = null;

  const open = async (clip: OurClip) => {
    if (inputs.has(clip.id)) return inputs.get(clip.id) ?? null;
    const a = await loadAsset(clip.id);
    if (!a?.blob) {
      inputs.set(clip.id, null);
      return null;
    }
    try {
      const input = new mb.Input({ source: new mb.BlobSource(a.blob), formats: mb.ALL_FORMATS });
      const track = await input.getPrimaryVideoTrack();
      if (!track || !(await track.canDecode())) {
        input.dispose();
        inputs.set(clip.id, null);
        return null;
      }
      const dw = track.displayWidth;
      const dh = track.displayHeight;
      const scale = Math.min(1, Math.max(width / dw, height / dh) * 1.1);
      const sink = new mb.CanvasSink(track, {
        width: Math.max(2, Math.round(dw * scale)),
        height: Math.max(2, Math.round(dh * scale)),
        fit: 'fill',
        poolSize: 3,
      });
      const first = await track.getFirstTimestamp().catch(() => 0);
      const rec = { input, sink, first };
      inputs.set(clip.id, rec);
      return rec;
    } catch {
      inputs.set(clip.id, null);
      return null;
    }
  };

  return {
    async frameAt(clip, _clipTime, segKey) {
      if (clip.kind !== 'video') return null;
      if (!cur || cur.key !== segKey) {
        if (cur) void cur.iter.return?.(undefined);
        cur = null;
        const rec = await open(clip);
        if (!rec) return null;
        const times = segTimes(segKey).map((t) => rec.first + t);
        cur = { key: segKey, iter: rec.sink.canvasesAtTimestamps(times) as AsyncGenerator<unknown, void, unknown>, last: null };
      }
      const r = await cur.iter.next();
      const v = r.value as { canvas?: HTMLCanvasElement | OffscreenCanvas } | null | undefined;
      if (!r.done && v?.canvas) cur.last = v.canvas as Drawable;
      return cur.last;
    },
    dispose() {
      if (cur) void cur.iter.return?.(undefined);
      cur = null;
      for (const rec of inputs.values()) rec?.input.dispose();
      inputs.clear();
    },
  };
}
