/**
 * Beats of the project's audio for the 'Smart' auto invert (smartInvert.ts), the instrumental beat
 * invert (beatInvert.ts) and the timeline beat marks, worked out once per audio file and cached by a
 * hash of the file's bytes, in memory and in localStorage, so the preview and the export always use
 * identical beat times.
 *
 * The audio is decoded offline at 22 050 Hz mono (OfflineAudioContext, falling back to other sample
 * rates and the webkit context), then tracked in a Web Worker (beatWorker.ts). If the worker cannot
 * start, errors or times out, the analysis runs on the main thread instead (the samples are kept for
 * that); a failed analysis is not cached, so it is retried. When decoding itself fails the result is
 * null and the styles fall back to the fixed 0.55 s grid.
 */
import type { LyricStyleConfig } from '../types/studio';
import { BEAT_SR, trackBeats, type BeatTrackResult } from './beatTrack';
import { audioKey } from './audioKey';

export { audioKey };
import { ourplaylist2Settings } from './ourplaylist2Style';
import { rincvzV1Settings } from './rincvzV1Style';
import { vibeyV1Settings } from './vibeyV1Style';
import { beatInvertSettings, styleHasBeatInvert } from './beatInvert';

const LS_PREFIX = 'cadence-beats-v1:';
const mem = new Map<string, BeatTrackResult | null>();
const pending = new Map<string, Promise<BeatTrackResult | null>>();
const failed = new Map<string, number>();
const FAIL_COOLDOWN_MS = 4000;

/** Does this style need the song's beats (ourplaylist v2 with Auto invert 'Smart', the default)? */
export function styleNeedsBeats(style: LyricStyleConfig | null | undefined): boolean {
  if (!style) return false;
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
  // ourplaylist v2: Auto invert Smart (the default; the resolved setting, not the raw save: old saves
  // migrate to it without 'invertMode' written in them). Smart also reads the instrumental beat invert.
  if (style.animationStyle === 'ourplaylist-v2') {
    if (ourplaylist2Settings(style).invertMode === 'smart') return true;
    // a save that turned on the v2 beat invert section explicitly still needs the beats
    const raw = (style as { beatInvert?: { v?: number; beatOn?: boolean } }).beatInvert;
    return Boolean(raw && Number(raw.v) >= 2 && raw.beatOn);
  }
  // 2026-12-30 Instrumental beat invert (beatInvert.ts): every other style that inverts flips on the
  // song's beats in its instrumental gaps / shows the gap symbol there / flips on the lyrics
  if (styleHasBeatInvert(style)) {
    const b = beatInvertSettings(style);
    if (b.beatOn || b.symOn || b.lyricMode !== 'off') return true;
  }
  // Sir Erok v2 background on the beat
  if (style.animationStyle === 'sir-erok-v2') {
    const e = (style as { sirErokV2?: { bgFlip?: string } }).sirErokV2;
    if (e && e.bgFlip === 'beat') return true;
  }
  return false;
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

async function decodeAt(blob: Blob, rate: number): Promise<Float32Array> {
  const g = globalThis as unknown as { OfflineAudioContext?: typeof OfflineAudioContext; webkitOfflineAudioContext?: typeof OfflineAudioContext };
  const Ctx = g.OfflineAudioContext || g.webkitOfflineAudioContext;
  if (!Ctx) throw new Error('no OfflineAudioContext');
  const ctx = new Ctx(1, 1, rate);
  const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
  const n = buf.length;
  const out = new Float32Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) out[i] += d[i] / buf.numberOfChannels;
  }
  return out;
}

/** Decode the audio to mono: try the tracker's 22 050 Hz first, then 44 100 / 48 000 (some browsers refuse odd rates). */
async function decodeMono(blob: Blob): Promise<Float32Array> {
  let firstErr: unknown = null;
  for (const rate of [BEAT_SR, 44100, 48000]) {
    try {
      const samples = await decodeAt(blob, rate);
      if (samples.length) return samples;
    } catch (e) {
      if (!firstErr) firstErr = e;
    }
  }
  throw firstErr || new Error('decode failed');
}

let worker: Worker | null | undefined;
let workerFailedAt = 0;
let nextId = 1;
const waiting = new Map<number, (r: BeatTrackResult | null) => void>();
const WORKER_TIMEOUT_MS = 20000;
const WORKER_RETRY_MS = 30000;

function dropWorker(w: Worker | null): void {
  if (w) {
    try {
      w.terminate();
    } catch {
      /* already gone */
    }
  }
  if (worker === w || worker === undefined) {
    worker = null;
    workerFailedAt = Date.now();
  }
  for (const done of waiting.values()) done(null);
  waiting.clear();
}

function getWorker(): Worker | null {
  if (worker !== undefined) {
    if (worker === null && Date.now() - workerFailedAt < WORKER_RETRY_MS) return null;
    if (worker) return worker;
  }
  if (typeof Worker === 'undefined') {
    worker = null;
    workerFailedAt = Date.now();
    return null;
  }
  try {
    const w = new Worker(new URL('./beatWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<{ id: number; beats?: number[]; bpm?: number; error?: string }>) => {
      const done = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      done?.(e.data.beats && e.data.beats.length ? { beats: e.data.beats, bpm: e.data.bpm ?? 0 } : null);
    };
    w.onerror = () => dropWorker(w);
    w.onmessageerror = () => dropWorker(w);
    worker = w;
    return w;
  } catch {
    worker = null;
    workerFailedAt = Date.now();
    return null;
  }
}

function trackMain(samples: Float32Array, sr: number): Promise<BeatTrackResult | null> {
  // on the main thread, after a yield so the UI paints first
  return new Promise((resolve) => setTimeout(() => {
    try {
      resolve(trackBeats(samples, sr));
    } catch {
      resolve(null);
    }
  }, 0));
}

function track(samples: Float32Array, sr: number): Promise<BeatTrackResult | null> {
  const w = getWorker();
  if (!w) return trackMain(samples, sr);
  const id = nextId++;
  return new Promise<BeatTrackResult | null>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (r: BeatTrackResult | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      waiting.delete(id);
      resolve(r);
    };
    timer = setTimeout(() => {
      finish(null);
      dropWorker(w);
    }, WORKER_TIMEOUT_MS);
    waiting.set(id, finish);
    try {
      // send a copy so the original samples stay available for the main-thread fallback
      const copy = samples.slice();
      w.postMessage({ id, samples: copy, sr }, [copy.buffer]);
    } catch {
      finish(null);
      dropWorker(w);
    }
  }).then((r) => (r && r.beats.length ? r : trackMain(samples, sr)));
}

/** The song's beats (cached per file); null when the audio cannot be decoded (retried after a short pause). */
export async function ensureBeats(blob: Blob | null | undefined): Promise<BeatTrackResult | null> {
  if (!blob || !blob.size) return null;
  const key = await audioKey(blob);
  if (mem.has(key)) return mem.get(key)!;
  const ls = readLs(key);
  if (ls && ls.beats.length) {
    mem.set(key, ls);
    return ls;
  }
  let p = pending.get(key);
  if (!p) {
    const f = failed.get(key);
    if (f && Date.now() - f < FAIL_COOLDOWN_MS) return null;
    p = (async () => {
      try {
        const r = await track(await decodeMono(blob), BEAT_SR);
        if (r && r.beats.length) {
          mem.set(key, r);
          writeLs(key, r);
          failed.delete(key);
          return r;
        }
        // no beats found: do not pin the failure, try again later
        failed.set(key, Date.now());
        return null;
      } catch {
        failed.set(key, Date.now());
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
let activeRunning = false;
let activeAttemptAt = 0;
const ACTIVE_RETRY_MS = 6000;
const listeners = new Set<() => void>();

/** The audio now loaded in the editor (beats are only worked out once a style asks for them). */
export function setActiveAudio(blob: Blob | null): void {
  if (blob === activeBlob) return;
  activeBlob = blob;
  activeBeats = null;
  activeRunning = false;
  activeAttemptAt = 0;
  for (const fn of listeners) fn();
}

/** Called when the active song's beats arrive (the preview and the timeline redraw). */
export function onActiveBeats(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Beats of the editor's song for a frame of `style`: null while they are being worked out (the
 * fixed grid shows meanwhile) or when the style does not use them; starts the analysis (and retries
 * it if it failed, until the beats arrive).
 */
export function activeBeatsFor(style: LyricStyleConfig | null | undefined): number[] | null {
  if (!styleNeedsBeats(style) || !activeBlob) return null;
  if (activeBeats && activeBeats.length) return activeBeats;
  if (!activeRunning && Date.now() - activeAttemptAt >= (activeAttemptAt ? ACTIVE_RETRY_MS : 0)) {
    activeRunning = true;
    activeAttemptAt = Date.now();
    const blob = activeBlob;
    void ensureBeats(blob).then((r) => {
      activeRunning = false;
      if (blob !== activeBlob) return;
      activeBeats = r && r.beats.length ? r.beats : null;
      if (activeBeats) for (const fn of listeners) fn();
    });
  }
  return activeBeats;
}
