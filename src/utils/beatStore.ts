/**
 * Beats of the project's audio for the 'Smart' auto invert (smartInvert.ts), worked out once per
 * audio file and cached by a hash of the file's bytes, in memory and in localStorage, so the preview
 * and the export always use identical beat times.
 *
 * The audio is decoded offline at 22 050 Hz mono (OfflineAudioContext), then tracked in a Web Worker
 * (beatWorker.ts); without Worker support it runs on the main thread after a yield. When decoding
 * fails the result is null and the styles fall back to the fixed 0.55 s grid.
 */
import type { LyricStyleConfig } from '../types/studio';
import { BEAT_SR, trackBeats, type BeatTrackResult } from './beatTrack';
import { audioKey } from './audioKey';

export { audioKey };
import { ourplaylist2Settings } from './ourplaylist2Style';
import { rincvzV1Settings } from './rincvzV1Style';
import { vibeyV1Settings } from './vibeyV1Style';

const LS_PREFIX = 'cadence-beats-v1:';
const mem = new Map<string, BeatTrackResult | null>();
const pending = new Map<string, Promise<BeatTrackResult | null>>();

/** Does this style need the song's beats (ourplaylist v2 Auto invert 'Smart', the default; ourplaylist v1 black flash on the beat)? */
export function styleNeedsBeats(style: LyricStyleConfig | null | undefined): boolean {
  if (!style) return false;
  if (style.animationStyle === 'ourplaylist-v1') {
    // ourplaylist v1 black flash On beat, or Continuous locked to the beat
    // read the raw save (importing ourplaylistStyle here makes an import cycle); both beat modes are
    // only ever set by the user, so an absent field means no beats are needed
    const o = (style as { ourplaylist?: { blackOn?: unknown; blackWhen?: unknown; blackSync?: unknown } }).ourplaylist;
    if (!o || o.blackOn !== true) return false;
    const when = o.blackWhen ?? 'continuous';
    return when === 'beat' || (when === 'continuous' && o.blackSync === true);
  }
  // rincvz v1: the background keeps cutting on the beat while a line holds
  if (style.animationStyle === 'rincvz-v1') {
    const r = rincvzV1Settings(style);
    return r.holdFlips && r.flip;
  }
  // vibey v1: the Automatic effect director (and the letter stutter) read the beats
  if (style.animationStyle === 'vibey-v1') {
    const v = vibeyV1Settings(style);
    return v.audioCues && (v.director === 'auto' || v.wStutter > 0);
  }
  if (style.animationStyle !== 'ourplaylist-v2') return false;
  // the resolved setting, not the raw save: Smart is the default (v15) and old saves migrate to it
  // without 'invertMode' written in them
  return ourplaylist2Settings(style).invertMode === 'smart';
}


function readLs(key: string): BeatTrackResult | null | undefined {
  try {
    const raw = globalThis.localStorage?.getItem(LS_PREFIX + key);
    if (!raw) return undefined;
    const v = JSON.parse(raw) as { b: number[]; bpm: number };
    return Array.isArray(v.b) ? { beats: v.b.map((x) => x / 1000), bpm: v.bpm } : undefined;
  } catch {
    return undefined;
  }
}
function writeLs(key: string, r: BeatTrackResult): void {
  try {
    globalThis.localStorage?.setItem(LS_PREFIX + key, JSON.stringify({ b: r.beats.map((x) => Math.round(x * 1000)), bpm: Math.round(r.bpm * 10) / 10 }));
  } catch {
    /* storage full: memory cache only */
  }
}

async function decodeMono(blob: Blob): Promise<Float32Array> {
  const Ctx = (globalThis as unknown as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext;
  if (!Ctx) throw new Error('no OfflineAudioContext');
  const ctx = new Ctx(1, 1, BEAT_SR);
  const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
  const n = buf.length;
  const out = new Float32Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) out[i] += d[i] / buf.numberOfChannels;
  }
  return out;
}

let worker: Worker | null | undefined;
let nextId = 1;
const waiting = new Map<number, (r: BeatTrackResult | null) => void>();

function track(samples: Float32Array, sr: number): Promise<BeatTrackResult | null> {
  if (worker === undefined) {
    try {
      worker = typeof Worker !== 'undefined' ? new Worker(new URL('./beatWorker.ts', import.meta.url), { type: 'module' }) : null;
      if (worker) {
        worker.onmessage = (e: MessageEvent<{ id: number; beats?: number[]; bpm?: number; error?: string }>) => {
          const done = waiting.get(e.data.id);
          waiting.delete(e.data.id);
          done?.(e.data.beats ? { beats: e.data.beats, bpm: e.data.bpm ?? 0 } : null);
        };
        worker.onerror = () => {
          for (const done of waiting.values()) done(null);
          waiting.clear();
          worker = null;
        };
      }
    } catch {
      worker = null;
    }
  }
  if (worker) {
    const id = nextId++;
    return new Promise((resolve) => {
      waiting.set(id, resolve);
      worker!.postMessage({ id, samples, sr }, [samples.buffer]);
    });
  }
  // no worker: on the main thread, after a yield so the UI paints first
  return new Promise((resolve) => setTimeout(() => {
    try {
      resolve(trackBeats(samples, sr));
    } catch {
      resolve(null);
    }
  }, 0));
}

/** The song's beats (cached per file); null when the audio cannot be decoded. */
export async function ensureBeats(blob: Blob | null | undefined): Promise<BeatTrackResult | null> {
  if (!blob || !blob.size) return null;
  const key = await audioKey(blob);
  if (mem.has(key)) return mem.get(key)!;
  const ls = readLs(key);
  if (ls) {
    mem.set(key, ls);
    return ls;
  }
  let p = pending.get(key);
  if (!p) {
    p = (async () => {
      try {
        const r = await track(await decodeMono(blob), BEAT_SR);
        mem.set(key, r);
        if (r && r.beats.length) writeLs(key, r);
        return r;
      } catch {
        mem.set(key, null);
        return null;
      } finally {
        pending.delete(key);
      }
    })();
    pending.set(key, p);
  }
  return p;
}

// ---- the preview's song ----------------------------------------------------------------------------

let activeBlob: Blob | null = null;
let activeBeats: number[] | null = null;
let activeStarted = false;
const listeners = new Set<() => void>();

/** The audio now loaded in the editor (beats are only worked out once a style asks for them). */
export function setActiveAudio(blob: Blob | null): void {
  if (blob === activeBlob) return;
  activeBlob = blob;
  activeBeats = null;
  activeStarted = false;
}

/** Called when the active song's beats arrive (the preview redraws). */
export function onActiveBeats(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Beats of the editor's song for a frame of `style`: null while they are being worked out (the
 * fixed grid shows meanwhile) or when the style does not use them; starts the analysis once.
 */
export function activeBeatsFor(style: LyricStyleConfig | null | undefined): number[] | null {
  if (!styleNeedsBeats(style) || !activeBlob) return null;
  if (!activeStarted) {
    activeStarted = true;
    const blob = activeBlob;
    void ensureBeats(blob).then((r) => {
      if (blob !== activeBlob) return;
      activeBeats = r && r.beats.length ? r.beats : null;
      for (const fn of listeners) fn();
    });
  }
  return activeBeats;
}
