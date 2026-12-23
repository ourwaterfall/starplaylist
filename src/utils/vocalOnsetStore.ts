/**
 * Vocal onsets of the project's audio for syllable timing ('Follow vocals', syllableTiming.ts), worked
 * out once per audio file and cached by a hash of its bytes (beatStore.audioKey), in memory and in
 * localStorage, so the preview and the export snap syllables to identical onsets.
 *
 * The analysis starts only when a word actually needs syllable steps with 'Follow vocals' on: the
 * audio is decoded offline at 22 050 Hz mono (OfflineAudioContext), the onset envelope is computed in a
 * Web Worker (vocalOnsetWorker.ts; main thread after a yield without Worker support) and the preview
 * keeps drawing with the syllable-length timing until it lands. Never blocks the UI. When decoding
 * fails the result is null and syllables keep the syllable-length timing.
 */
import { audioKey } from './beatStore';
import type { LyricLine } from '../types/studio';
import { ONSET_SR, vocalCalibration, vocalOnsetEnvelope, type VocalCalibration, type VocalOnsets } from './vocalOnsets';

const LS_PREFIX = 'cadence-vocal-onsets-v1:';
/** Biggest envelope kept in localStorage (bytes; ~40 min of audio). */
const LS_MAX_FRAMES = 480_000;
const mem = new Map<string, VocalOnsets | null>();
const pending = new Map<string, Promise<VocalOnsets | null>>();

function toB64(u: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

function readLs(key: string): VocalOnsets | undefined {
  try {
    const raw = globalThis.localStorage?.getItem(LS_PREFIX + key);
    if (!raw) return undefined;
    const v = JSON.parse(raw) as { e: string; fps: number; t0: number };
    if (typeof v.e !== 'string' || !(v.fps > 0)) return undefined;
    return { env: fromB64(v.e), fps: v.fps, t0: v.t0 };
  } catch {
    return undefined;
  }
}
function writeLs(key: string, r: VocalOnsets): void {
  if (r.env.length > LS_MAX_FRAMES) return;
  try {
    globalThis.localStorage?.setItem(LS_PREFIX + key, JSON.stringify({ e: toB64(r.env), fps: r.fps, t0: r.t0 }));
  } catch {
    /* storage full: memory cache only */
  }
}

async function decodeMono(blob: Blob): Promise<Float32Array> {
  const Ctx = (globalThis as unknown as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext;
  if (!Ctx) throw new Error('no OfflineAudioContext');
  const ctx = new Ctx(1, 1, ONSET_SR);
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
const waiting = new Map<number, (r: VocalOnsets | null) => void>();

function analyse(samples: Float32Array, sr: number): Promise<VocalOnsets | null> {
  if (worker === undefined) {
    try {
      worker = typeof Worker !== 'undefined' ? new Worker(new URL('./vocalOnsetWorker.ts', import.meta.url), { type: 'module' }) : null;
      if (worker) {
        worker.onmessage = (e: MessageEvent<{ id: number; env?: Uint8Array; fps?: number; t0?: number }>) => {
          const done = waiting.get(e.data.id);
          waiting.delete(e.data.id);
          done?.(e.data.env ? { env: e.data.env, fps: e.data.fps ?? 0, t0: e.data.t0 ?? 0 } : null);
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
  return new Promise((resolve) =>
    setTimeout(() => {
      try {
        resolve(vocalOnsetEnvelope(samples, sr));
      } catch {
        resolve(null);
      }
    }, 0)
  );
}

/** The song's vocal onsets (cached per file); null when the audio cannot be decoded. */
export async function ensureVocalOnsets(blob: Blob | null | undefined): Promise<VocalOnsets | null> {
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
        const r = await analyse(await decodeMono(blob), ONSET_SR);
        mem.set(key, r);
        if (r && r.env.length) writeLs(key, r);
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

// ---- the editor's song (and a pinned song while exporting) ------------------------------------------

interface Active {
  blob: Blob | null;
  onsets: VocalOnsets | null;
  started: boolean;
}
let serial = 0;
let active: Active = { blob: null, onsets: null, started: false };
/** While an export renders: its song's onsets (fixed for the whole render). */
let pinned: { onsets: VocalOnsets | null } | null = null;
const listeners = new Set<() => void>();

/** The audio now loaded in the editor (onsets are only worked out once a word needs them). */
export function setActiveVocalAudio(blob: Blob | null): void {
  if (blob === active.blob) return;
  active = { blob, onsets: null, started: false };
  serial++;
}

/** Called when the active song's onsets arrive (the preview redraws). */
export function onActiveVocalOnsets(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Onsets of the song being drawn: the export's pinned song, else the editor's (null while they are
 * worked out, which starts here once; syllables use the syllable-length timing meanwhile).
 */
export function activeVocalOnsets(): VocalOnsets | null {
  if (pinned) return pinned.onsets;
  if (!active.blob) return null;
  if (!active.started) {
    active.started = true;
    const mine = active;
    void ensureVocalOnsets(mine.blob).then((r) => {
      if (mine !== active) return;
      active = { ...active, onsets: r && r.env.length ? r : null };
      serial++;
      for (const fn of listeners) fn();
    });
  }
  return active.onsets;
}

// ---- calibration against the project's own words -------------------------------------------------

let calib: { lyrics: LyricLine[] | null; onsets: VocalOnsets | null; cal: VocalCalibration | null } = { lyrics: null, onsets: null, cal: null };

/**
 * The project's lyrics being drawn (every frame, preview and export: canvasRenderer). Cheap: the
 * word-to-onset calibration is worked out again only when the lyrics or the onsets change.
 */
export function noteVocalLyrics(lyrics: LyricLine[] | null | undefined): void {
  const on = pinned ? pinned.onsets : active.onsets;
  const ls = Array.isArray(lyrics) ? lyrics : null;
  if (calib.lyrics === ls && calib.onsets === on) return;
  const starts: number[] = [];
  if (ls && on) for (const l of ls) for (const w of l?.words ?? []) if (w && Number.isFinite(w.start)) starts.push(w.start);
  const cal = on && starts.length ? vocalCalibration(starts, on) : null;
  const old = calib.cal;
  calib = { lyrics: ls, onsets: on, cal };
  if (!old !== !cal || (old && cal && (old.offset !== cal.offset || old.reliable !== cal.reliable))) serial++;
}

/**
 * What 'Follow vocals' snaps to right now: the onsets and the word-to-onset offset, or null when there
 * are no onsets yet, or they do not line up with this project's word starts (then syllables keep the
 * syllable-length timing).
 */
export function activeVocalSnap(): { onsets: VocalOnsets; offsetSec: number } | null {
  const on = activeVocalOnsets();
  if (!on || calib.onsets !== on || !calib.cal || !calib.cal.reliable) return null;
  return { onsets: on, offsetSec: calib.cal.offset };
}

/** The current calibration (diagnostics). */
export function activeVocalCalibration(): VocalCalibration | null {
  return calib.cal;
}

/** Changes when what syllables snap to changes (onsets arriving, calibration, export pin). */
export function activeVocalOnsetsKey(): string {
  const c = calib.cal;
  return `${serial}:${c && c.reliable ? c.offset : 'off'}`;
}

/**
 * Export: fixes the onsets for the whole render (the same cached onsets the preview uses for this
 * song). Returns the function that releases them.
 */
export async function pinVocalOnsetsForExport(blob: Blob | null | undefined): Promise<() => void> {
  const onsets = await ensureVocalOnsets(blob).catch(() => null);
  const mine = { onsets: onsets && onsets.env.length ? onsets : null };
  pinned = mine;
  serial++;
  return () => {
    if (pinned === mine) {
      pinned = null;
      serial++;
    }
  };
}

/** Tests: fixes the onsets used for drawing (null clears). */
export function setVocalOnsetsForTest(onsets: VocalOnsets | null): void {
  pinned = onsets ? { onsets } : null;
  serial++;
}
