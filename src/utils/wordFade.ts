/**
 * Shared word fade-in (2026-12-20 request: "every style with fade-in words should fade in smoothly,
 * not pop"). A word's opacity eases from 0 to 1 over WORD_FADE_IN_SEC with a smootherstep curve
 * (zero slope at both ends, so there is no visible "start" or "landing" frame), while it rises a
 * touch and sharpens. Pure functions of the word's age, so preview and export match.
 */

/** Default fade-in length (s). */
export const WORD_FADE_IN_SEC = 0.32;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Smootherstep 0..1 (C2: velocity and acceleration both start and end at zero). */
export function smootherstep(v: number): number {
  const x = clamp01(v);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

export interface WordFadeLook {
  /** 0..1 opacity. */
  alpha: number;
  /** 0..1 remaining rise (multiply by the lift distance, e.g. 0.08 em). */
  rise: number;
  /** 0..1 remaining softness (multiply by a blur radius when the renderer can afford one). */
  blur: number;
}

/** Look of a word `age` seconds after it starts (age < 0: not shown yet). */
export function wordFadeIn(age: number, dur: number = WORD_FADE_IN_SEC): WordFadeLook {
  if (!(age >= 0)) return { alpha: 0, rise: 1, blur: 1 };
  const d = Number.isFinite(dur) && dur > 0.01 ? dur : WORD_FADE_IN_SEC;
  const a = smootherstep(age / d);
  // rise and blur settle a little faster than the opacity, so a word never looks soft once readable
  const m = smootherstep(age / (d * 0.85));
  return { alpha: a, rise: 1 - m, blur: 1 - m };
}

/** Just the opacity (most callers). */
export function wordFadeAlpha(age: number, dur: number = WORD_FADE_IN_SEC): number {
  return wordFadeIn(age, dur).alpha;
}
