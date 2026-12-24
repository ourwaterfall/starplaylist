/**
 * The opening intro (the "Cadence" splash drawn by index.html): how long it stays, when it may be
 * skipped, and when it leaves. Pure timing, no DOM, so it is tested on its own.
 *
 * The intro is painted by index.html from the first byte (outside #root, so React's first render
 * can't wipe it) and the controller (introController.ts) takes it over once the app script runs.
 * It leaves at the later of:
 *   - the end of its minimum display time (or the moment the person taps it, after skipAfterMs), and
 *   - the moment the app says it is ready (or maxWaitMs, so a hung start never hides the app).
 *
 * The clock starts when the page is first visible, not when it loads: a preview iframe or a tab
 * opened in the background would otherwise play the whole intro where nobody sees it.
 */

/** The person's choice, kept on this device. Default: full. */
export type IntroSetting = 'full' | 'short' | 'off';
/** What actually plays: the setting, with reduced motion folded in. */
export type IntroMode = 'full' | 'short' | 'reduced' | 'off';

/** localStorage key; index.html reads the same key before the app script loads. */
export const INTRO_STORAGE_KEY = 'cadence:intro';

export interface IntroPlan {
  mode: IntroMode;
  /** How long the intro stays up before it may leave on its own (ms from the start). */
  minVisibleMs: number;
  /** Length of the exit (fade) once it leaves. */
  exitMs: number;
  /** Taps before this (ms from the start) are ignored. */
  skipAfterMs: number;
  /** Leave by this time even if the app never says it is ready (ms from the start). */
  maxWaitMs: number;
}

export const INTRO_PLANS: Record<IntroMode, IntroPlan> = {
  // the whole sequence: star, wave, name, tagline, then a 0.5 s exit (about 3.1 s in all)
  full: { mode: 'full', minVisibleMs: 2600, exitMs: 520, skipAfterMs: 800, maxWaitMs: 12000 },
  // the same sequence at double speed
  short: { mode: 'short', minVisibleMs: 1300, exitMs: 380, skipAfterMs: 500, maxWaitMs: 12000 },
  // reduced motion: no movement, the mark fades in and out
  reduced: { mode: 'reduced', minVisibleMs: 1000, exitMs: 300, skipAfterMs: 400, maxWaitMs: 12000 },
  // off: a plain dark loading screen that leaves the moment the app is ready
  off: { mode: 'off', minVisibleMs: 0, exitMs: 160, skipAfterMs: 0, maxWaitMs: 12000 },
};

export function normalizeIntroSetting(raw: unknown): IntroSetting {
  return raw === 'short' || raw === 'off' ? raw : 'full';
}

interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

function storage(s?: StorageLike | null): StorageLike | null {
  if (s) return s;
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // sandboxed iframe / private mode
  }
}

export function readIntroSetting(s?: StorageLike | null): IntroSetting {
  try {
    return normalizeIntroSetting(storage(s)?.getItem(INTRO_STORAGE_KEY));
  } catch {
    return 'full';
  }
}

export function writeIntroSetting(value: IntroSetting, s?: StorageLike | null): void {
  try {
    storage(s)?.setItem(INTRO_STORAGE_KEY, normalizeIntroSetting(value));
  } catch {
    // not saved: the default plays next time
  }
}

/** The plan for this launch. Reduced motion never plays the moving version. */
export function resolveIntroPlan(setting: IntroSetting, reducedMotion: boolean): IntroPlan {
  if (setting === 'off') return INTRO_PLANS.off;
  if (reducedMotion) return INTRO_PLANS.reduced;
  return setting === 'short' ? INTRO_PLANS.short : INTRO_PLANS.full;
}

/** May a tap at `now` skip the intro? (Never before the clock has started.) */
export function canSkipIntro(plan: IntroPlan, startedAt: number | null, now: number): boolean {
  if (startedAt == null) return false;
  return now - startedAt >= plan.skipAfterMs;
}

export interface IntroClock {
  /** When the page was first visible (the intro's own clock), or null while still hidden. */
  startedAt: number | null;
  /** When the app said it was ready, or null. */
  readyAt: number | null;
  /** When an accepted tap asked to skip, or null. */
  skippedAt: number | null;
}

/**
 * When the exit should begin, in the same time base as the clock, or null when it can't be known
 * yet (the page hasn't been shown). Recompute whenever the clock changes.
 */
export function introExitAt(plan: IntroPlan, clock: IntroClock): number | null {
  const { startedAt, readyAt, skippedAt } = clock;
  if (startedAt == null) return null;
  // the intro has had its time (or was tapped away)
  const shown = skippedAt != null ? Math.min(skippedAt, startedAt + plan.minVisibleMs) : startedAt + plan.minVisibleMs;
  // the app is there to show (or we gave up waiting for it)
  const cap = startedAt + plan.maxWaitMs;
  const ready = readyAt != null ? Math.min(Math.max(readyAt, startedAt), cap) : cap;
  return Math.max(shown, ready);
}

/** When the intro is fully gone (exit finished). */
export function introGoneAt(plan: IntroPlan, clock: IntroClock): number | null {
  const at = introExitAt(plan, clock);
  return at == null ? null : at + plan.exitMs;
}
