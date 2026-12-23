/**
 * 'Smart' auto invert (2026-12-23), shared by any style that inverts its colours on its own: while
 * lyrics are being sung the style inverts on every word / syllable step; whenever no lyrics are
 * playing (before the first line, in instrumental gaps, after the last line) it inverts on the beat
 * of the song instead, switching between the two by itself. Pure: the beats come from beatTrack.ts
 * (cached per audio file by beatStore.ts, so the preview and the export use the same times), or a
 * fixed 0.55 s grid when the audio could not be analysed.
 */

/** Grid used when the song has no beats (no audio, or it could not be decoded): the old fixed interval. */
export const SMART_FALLBACK_BEAT_SEC = 0.55;
/** Singing counts as still going this long after a line's last sung word, s. */
export const SMART_SUNG_TAIL = 0.6;
/** Pauses shorter than this between two sung stretches stay "lyrics playing" (no beat flips mid-verse), s. */
export const SMART_MIN_GAP = 1.2;
export const SMART_BEATS_PER_INVERT: readonly number[] = [1, 2, 4];
export const SMART_BEAT_OFFSET_MS = 100;

export type AutoInvertMode = 'screen' | 'step' | 'smart';
export const AUTO_INVERT_MODES: readonly AutoInvertMode[] = ['screen', 'step', 'smart'];

/** The fixed fallback grid from 0 to `until` s. */
export function fallbackBeatGrid(until: number, step = SMART_FALLBACK_BEAT_SEC): number[] {
  const out: number[] = [];
  const end = Number.isFinite(until) && until > 0 ? until : 0;
  for (let i = 0; i * step < end; i++) out.push(Math.round(i * step * 1e6) / 1e6);
  return out;
}

/** Sung stretches [start, end] (sorted, merged across pauses under SMART_MIN_GAP). */
export function sungWindows(lines: Array<{ start: number; sungEnd: number }>, tail = SMART_SUNG_TAIL, minGap = SMART_MIN_GAP): Array<[number, number]> {
  const w = lines
    .filter((l) => Number.isFinite(l.start) && Number.isFinite(l.sungEnd))
    .map((l) => [l.start, Math.max(l.start, l.sungEnd) + tail] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const x of w) {
    const last = out[out.length - 1];
    if (last && x[0] - last[1] < minGap) last[1] = Math.max(last[1], x[1]);
    else out.push([x[0], x[1]]);
  }
  return out;
}

export interface SmartBeatOptions {
  /** Beat times, s (null / empty = the fallback grid). */
  beats: number[] | null | undefined;
  /** Song length, s (beats past it are dropped; also the fallback grid's end). */
  durationSec: number;
  /** Shift every beat, ms (-100..100). */
  offsetMs?: number;
  /** Invert on every Nth beat (1, 2, 4), counted on the song's own beat index. */
  every?: number;
  /** Times the style already inverts on (its word / syllable steps): a beat this close to one is dropped. */
  stepFlips?: number[];
  /** Closest a beat flip may come to a step flip, s. */
  minGap?: number;
}

/** Beat flips for the gaps between sung stretches (sorted). */
export function smartBeatFlips(windows: Array<[number, number]>, o: SmartBeatOptions): number[] {
  const dur = Number.isFinite(o.durationSec) && o.durationSec > 0 ? o.durationSec : 0;
  const lastEnd = windows.length ? windows[windows.length - 1][1] : 0;
  const grid = o.beats && o.beats.length ? o.beats : fallbackBeatGrid(dur || lastEnd + 10);
  const off = Math.max(-SMART_BEAT_OFFSET_MS, Math.min(SMART_BEAT_OFFSET_MS, o.offsetMs ?? 0)) / 1000;
  const n = SMART_BEATS_PER_INVERT.includes(Math.round(o.every ?? 1)) ? Math.round(o.every ?? 1) : 1;
  const steps = (o.stepFlips ?? []).slice().sort((a, b) => a - b);
  const gap = o.minGap ?? 0.09;
  const out: number[] = [];
  let wi = 0;
  let si = 0;
  for (let i = 0; i < grid.length; i++) {
    if (i % n !== 0) continue;
    const t = grid[i] + off;
    if (!(t >= 0) || (dur > 0 && t >= dur)) continue;
    while (wi < windows.length && windows[wi][1] <= t) wi++;
    if (wi < windows.length && windows[wi][0] <= t + 1e-9) continue; // inside a sung stretch
    while (si < steps.length && steps[si] < t - gap) si++;
    if (si < steps.length && Math.abs(steps[si] - t) < gap) continue;
    if (out.length && t - out[out.length - 1] < gap) continue;
    out.push(t);
  }
  return out;
}
