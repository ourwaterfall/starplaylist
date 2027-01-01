/**
 * ONE shared timing for every syllable step in every style (2026-12-23: "word finishers and syllable
 * steps must be perfectly synced with each word's own timing and with the sung vocals, in every
 * style, preview = export").
 *
 * A word revealed in steps ("per-" -> "perfect-" -> "perfection", "cour" -> "courtney", "SHA" ->
 * "SHADOW") gets its step times here, and nowhere else:
 *
 *  - every step lives strictly inside the word's sung span [start, end]: the first step at the word's
 *    start (its times already carry the global Reveal lead), the full word no later than end - gap,
 *    so it is on screen for at least one step gap while the word is still sung;
 *  - the internal syllable boundaries follow how the word is sung:
 *      'even'    equal time per syllable (the old behaviour, by syllable count),
 *      'length'  weighted by each syllable's phonetic length (vowel nucleus, consonants, long vowels,
 *                the final syllable held longer; a long held word sings its first syllables at a
 *                natural rate and holds the last one),
 *      'vocals'  (default) 'length', then each internal boundary snaps to the strongest vocal onset
 *                within +-40 % of its slot when the onset is clearly there (vocalOnsets.ts, from the
 *                project's audio, cached per file); without audio it is 'length';
 *  - a global offset (+-150 ms) moves the internal boundaries (never the word's start or past its end);
 *  - a style's minimum step spacing (`minGap`) is met INSIDE the word: steps that do not fit are
 *    dropped (a word sung too fast comes in whole) instead of being pushed late into the next word.
 *
 * Pure for given (texts, start, end, settings, onsets), so the preview and the export, which read the
 * same settings and the same cached onsets, draw identical steps.
 */
import { snapBoundariesToOnsets, type VocalOnsets } from './vocalOnsets';
import { activeVocalOnsetsKey, activeVocalSnap } from './vocalOnsetStore';

export type SyllableTimingMode = 'even' | 'length' | 'vocals';
export const SYLLABLE_TIMING_MODES: readonly SyllableTimingMode[] = ['even', 'length', 'vocals'];

export interface SyllableTimingSettings {
  mode: SyllableTimingMode;
  /** Moves every internal syllable boundary, ms (-150 .. 150). */
  offsetMs: number;
}

export const SYLLABLE_TIMING_DEFAULTS: SyllableTimingSettings = { mode: 'vocals', offsetMs: 0 };
export const SYLLABLE_OFFSET_MAX_MS = 150;

/** Default shortest time a step stays on screen, s (a little over 2 frames at 30 fps). */
export const SYLLABLE_MIN_STEP = 0.07;
/** A word with no end gets this long per step, s (the old fallback). */
export const SYLLABLE_NO_END_STEP = 0.3;
/**
 * Longest time per unit of syllable weight, s (~0.54 s for a plain syllable). A word held longer
 * than its syllables need sings the first ones at this rate and holds the last one.
 */
export const SYLLABLE_MAX_UNIT_SEC = 0.45;

const LS_KEY = 'cadence-syllable-timing-v1';

export function sanitizeSyllableTiming(raw: unknown): SyllableTimingSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<SyllableTimingSettings>;
  const mode = SYLLABLE_TIMING_MODES.includes(r.mode as SyllableTimingMode) ? (r.mode as SyllableTimingMode) : SYLLABLE_TIMING_DEFAULTS.mode;
  const off = Number(r.offsetMs);
  const offsetMs = Number.isFinite(off) ? Math.round(Math.max(-SYLLABLE_OFFSET_MAX_MS, Math.min(SYLLABLE_OFFSET_MAX_MS, off))) : 0;
  return { mode, offsetMs };
}

// ---- the device setting (global, shown under Word finisher), read once and kept in memory ----------

let current: SyllableTimingSettings | null = null;
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

export function getSyllableTimingSettings(): SyllableTimingSettings {
  if (!current) {
    let raw: unknown = null;
    try {
      raw = JSON.parse(storage()?.getItem(LS_KEY) || 'null');
    } catch {
      raw = null;
    }
    current = sanitizeSyllableTiming(raw);
  }
  return current;
}

export function setSyllableTimingSettings(patch: Partial<SyllableTimingSettings>, persist = true): SyllableTimingSettings {
  const next = sanitizeSyllableTiming({ ...getSyllableTimingSettings(), ...patch });
  const changed = !current || next.mode !== current.mode || next.offsetMs !== current.offsetMs;
  current = next;
  if (persist) {
    try {
      storage()?.setItem(LS_KEY, JSON.stringify(next));
    } catch {
      /* storage blocked: the setting lasts for this session */
    }
  }
  if (changed) for (const fn of listeners) fn();
  return next;
}

/** Called when the setting changes (the preview redraws). */
export function onSyllableTimingChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Changes whenever step times can change (setting, offset, the active song's onsets arriving): plan
 * caches that hold syllable step times add it to their keys.
 */
export function syllableTimingKey(): string {
  const s = getSyllableTimingSettings();
  return `${s.mode}|${s.offsetMs}|${s.mode === 'vocals' ? activeVocalOnsetsKey() : '-'}`;
}

// ---- phonetic length of a syllable piece ------------------------------------------------------------

const VOWELS = 'aeiouyàáâãäåæèéêëìíîïòóôõöøùúûüýÿ';
const isVowel = (c: string) => VOWELS.includes(c);
const LONG_VOWELS = /(ee|oo|ea|ai|ay|oa|ou|ow|oi|oy|ie|ei|au|aw|ue|ew)/;

/**
 * Relative sung length of one piece of a word (the letters a step adds: "per", "fect", "ion"): one per
 * vowel nucleus, +0.1 per consonant, +0.15 for a long vowel (a vowel pair, or vowel-consonant-silent e).
 * Pieces without letters weigh a little (punctuation). The weights (and the x1.1 held final syllable,
 * the 0.45 s unit cap) were fitted on the user's reference clips (19 visible syllable steps,
 * work/review17/syl_sync/measure_results.txt).
 */
export function pieceWeight(piece: string): number {
  const w = String(piece).toLowerCase().replace(/[^a-z\u00c0-\u024f]/g, '');
  if (!w) return 0.2;
  let nuclei = 0;
  let cons = 0;
  for (let i = 0; i < w.length; i++) {
    const c = w[i];
    const v = isVowel(c) && !(c === 'y' && i === 0 && w.length > 1);
    if (v) {
      if (i === 0 || !isVowel(w[i - 1])) nuclei++;
    } else cons++;
  }
  // a final silent e ("mise", "tle" keeps its own nucleus)
  if (nuclei > 1 && /[^aeiouy]e$/.test(w) && !/[^aeiouy]le$/.test(w)) nuclei--;
  let weight = Math.max(1, nuclei) + 0.1 * cons;
  if (LONG_VOWELS.test(w) || /[aeiou][^aeiouy]e$/.test(w)) weight += 0.15;
  return weight;
}

/** The letters each step adds: ["per", "perfect", "perfection"] -> ["per", "fect", "ion"]. */
export function stepPieces(texts: string[]): string[] {
  const out: string[] = [];
  let prev = '';
  for (const t of texts) {
    const a = Array.from(prev);
    const b = Array.from(t);
    let p = 0;
    while (p < a.length && p < b.length && a[p] === b[p]) p++;
    out.push(b.slice(p).join(''));
    prev = t;
  }
  return out;
}

/** Weight of each step: phonetic length, the final one held a little longer (x1.1). */
export function stepWeights(texts: string[], mode: SyllableTimingMode, shares?: number[]): number[] {
  const n = texts.length;
  if (mode === 'even') {
    if (shares && shares.length === n && shares.every((s) => s > 0)) return shares.slice();
    return texts.map(() => 1);
  }
  const ws = stepPieces(texts).map(pieceWeight);
  if (n > 1) ws[n - 1] *= 1.1;
  return ws;
}

// ---- step times --------------------------------------------------------------------------------------

export interface SyllableStepOptions {
  /** Shortest time a step stays on screen, s (the style's own spacing). */
  minGap?: number;
  /** Overrides the device setting (tests, measurements). */
  mode?: SyllableTimingMode;
  offsetMs?: number;
  /** Vocal onsets: undefined = the active song's (when mode is 'vocals'), null = none. */
  onsets?: VocalOnsets | null;
  /** With explicit `onsets`: audio time - word time, s (the Reveal lead + detector latency). */
  leadSec?: number;
  /** Syllable count share of each step (wordChunks share) for 'even'. */
  shares?: number[];
}

export interface SyllableSteps {
  /** Indexes of the texts that are shown (always ends with the last one, the full word). */
  idx: number[];
  /** When each shown text starts (same length as idx; the first is the word's start). */
  times: number[];
}

/** Ideal internal boundaries b_1..b_{n-1} (absolute times) for weights `ws` over [start, end]. */
function weightedBoundaries(ws: number[], start: number, end: number, capHeld: boolean): number[] {
  const total = ws.reduce((a, b) => a + b, 0) || 1;
  const dur = Math.max(0, end - start);
  // a long held word: earlier syllables at a natural rate, the last one holds ('even' splits evenly)
  const unit = capHeld ? Math.min(dur / total, SYLLABLE_MAX_UNIT_SEC) : dur / total;
  const out: number[] = [];
  let acc = 0;
  for (let k = 0; k < ws.length - 1; k++) {
    acc += ws[k];
    out.push(start + unit * acc);
  }
  return out;
}

/**
 * Fits steps (times[0] = lo fixed) into [lo, hi] with at least `gap` between them, dropping middle
 * steps when they cannot all fit (never the first or the last). Returns kept positions + times.
 */
export function fitSteps(times: number[], lo: number, hi: number, gap: number): { keep: number[]; times: number[] } {
  const n = times.length;
  if (n === 0) return { keep: [], times: [] };
  const g = Math.max(0, gap);
  const room = Math.max(0, hi - lo);
  const fits = g > 0 ? 1 + Math.floor(room / g + 1e-9) : n;
  if (n === 1 || fits <= 1) return { keep: [n - 1], times: [lo] };
  let keep = Array.from({ length: n }, (_, i) => i);
  let t = times.map((x, i) => (i === 0 ? lo : Math.max(lo, Math.min(hi, x))));
  while (keep.length > fits) {
    // drop the middle step that would show the shortest
    let worst = 1;
    let worstLen = Number.POSITIVE_INFINITY;
    for (let k = 1; k < keep.length - 1; k++) {
      const len = Math.min(t[k] - t[k - 1], t[k + 1] - t[k]);
      if (len < worstLen) {
        worstLen = len;
        worst = k;
      }
    }
    if (keep.length <= 2) break;
    keep = keep.filter((_, k) => k !== worst);
    t = t.filter((_, k) => k !== worst);
  }
  // spacing: forward, then back from hi (feasible because the count fits)
  for (let k = 1; k < t.length; k++) t[k] = Math.max(t[k], t[k - 1] + g);
  t[t.length - 1] = Math.min(t[t.length - 1], hi);
  for (let k = t.length - 2; k >= 1; k--) t[k] = Math.min(t[k], t[k + 1] - g);
  t[0] = lo;
  return { keep, times: t };
}

/**
 * The steps of one word: `texts` are the cumulative texts shown at each step (the last is the full
 * word), [start, end] the word's sung span (end = sung end, not the display hold).
 */
export function syllableSteps(texts: string[], start: number, end: number, opts: SyllableStepOptions = {}): SyllableSteps {
  const n = texts.length;
  if (n === 0 || !Number.isFinite(start)) return { idx: [], times: [] };
  if (n === 1) return { idx: [0], times: [start] };
  const set = getSyllableTimingSettings();
  const mode = opts.mode ?? set.mode;
  const offset = (opts.offsetMs ?? set.offsetMs) / 1000;
  const gap = Math.max(0, opts.minGap ?? SYLLABLE_MIN_STEP);
  const e = Number.isFinite(end) && end > start ? end : start + SYLLABLE_NO_END_STEP * n;
  const ws = stepWeights(texts, mode === 'vocals' ? 'length' : mode, opts.shares);
  // A word whose end is stretched (held through a pause, or running to a far-away next word) still
  // sings its syllables at a natural rate: the syllable slots and the onset snap never reach past
  // that. 2026-12-31: with a stretched end the snap window ran to the word's far end, so "PROB-"
  // showed and "PROBLEMS" arrived seconds later on an unrelated onset (same for "KI-", "ABDUCT-").
  const totalW = ws.reduce((a, b) => a + b, 0) || 1;
  const effE = mode === 'even' ? e : Math.min(e, start + SYLLABLE_MAX_UNIT_SEC * totalW + 0.12);
  let b = weightedBoundaries(ws, start, effE, mode !== 'even');
  if (mode === 'vocals') {
    // explicit onsets (tests, measurements) with their offset; else the song being drawn, calibrated
    // against this project's word starts (null when they do not line up: syllable length stays)
    const snap = opts.onsets !== undefined ? (opts.onsets ? { onsets: opts.onsets, offsetSec: opts.leadSec ?? 0 } : null) : activeVocalSnap();
    if (snap) b = snapBoundariesToOnsets([start, ...b, effE], snap.onsets, snap.offsetSec).slice(1, -1);
  }
  if (offset) b = b.map((x) => x + offset);
  // inside the word: never before its start, the full word no later than end - gap
  const hi = effE - gap;
  for (let k = 0; k < b.length; k++) b[k] = Math.max(start, Math.min(effE, b[k]));
  for (let k = 1; k < b.length; k++) if (b[k] < b[k - 1]) b[k] = b[k - 1];
  const fit = fitSteps([start, ...b], start, hi, gap);
  return { idx: fit.keep, times: fit.times };
}

/** Convenience: start time of each of the `texts` (dropped steps get the time of the step after them). */
export function syllableStepTimesFull(texts: string[], start: number, end: number, opts: SyllableStepOptions = {}): number[] {
  const s = syllableSteps(texts, start, end, opts);
  return texts.map((_, i) => {
    let j = 0;
    while (j < s.idx.length - 1 && s.idx[j] < i) j++;
    return s.times[j] ?? start;
  });
}

/** Index of the step shown at `t` in `s` (-1 before the first). */
export function syllableStepAt(s: SyllableSteps, t: number): number {
  if (!s.times.length || t < s.times[0]) return -1;
  let i = 0;
  while (i + 1 < s.times.length && t >= s.times[i + 1]) i++;
  return i;
}
