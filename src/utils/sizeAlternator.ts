/**
 * Text size alternator (2026-12-29): the text goes small, then bigger, then small, then bigger... on
 * every typed word, exactly like ilham v5's "small then big" (ilhamV5Style.ts, measured on the
 * reference 1000033619: the whole block alternates between its size and 1.19x on every step, the
 * first word of a line big, the new size reached ~1 frame after the step, ease-out cubic).
 *
 * The maths lives here so ilham v5 and the "Text size alternator" effect of ourplaylist v2 and
 * Primo v2 share it (ilham v5 calls alternateStepScale / alternateScaleAt with its own settings and
 * draws exactly what it drew before; see sizeAlternator.test.ts).
 *
 * Everything is a function of the lyric clock (step times + t), so the preview and the export draw
 * the same frame. Saved per style: `style.sizeAlt` (Primo v2) / `style.ourplaylist2.sizeAlt`.
 *
 * v2 (2026-12-29, the user: "it should use the regular size of the lyrics and then only have big words
 * then to normal size, remove the small size words"): the effect has TWO sizes only, normal and big.
 * Normal is ALWAYS exactly the style's own lyric size (multiplier 1, never shrunk to make room for the
 * big size); only the big steps grow, and when the big size would not fit the frame just the big steps
 * are capped (sizeAltFitted), so a long line keeps its regular size. The old 'Small size' setting is
 * gone: v1 saves keep the same big-to-normal ratio (big / small). Apply to gains 'Both'.
 */

/** The alternating pattern: the two sizes (1 = the style's own size) and which one comes first. */
export interface AlternatePattern {
  small: number;
  big: number;
  startBig: boolean;
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const easeOutCubic = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);

/** Resting size after step k (k counts from 0; before the first step = the small size). */
export function alternateStepScale(p: AlternatePattern, k: number): number {
  if (k < 0) return p.small;
  const big = p.startBig ? k % 2 === 0 : k % 2 === 1;
  return big ? p.big : p.small;
}

/**
 * Size at `dt` s after step k landed: from the previous step's size to this one's over `sec`
 * (ease-out cubic, ilham v5's exact curve). `pop` (0-1, 0 = ilham v5) overshoots past the new size
 * and settles, over a longer time (sec x (1 + 3 pop), at least 0.08 s).
 */
export function alternateScaleAt(p: AlternatePattern & { sec: number; pop?: number }, k: number, dt: number): number {
  const cur = alternateStepScale(p, k);
  if (k <= 0) return cur;
  const prev = alternateStepScale(p, k - 1);
  const pop = p.pop ?? 0;
  if (pop > 0) {
    const sec = Math.max(0.08, p.sec * (1 + 3 * pop));
    if (dt >= sec) return cur;
    const u = clamp01(dt / sec);
    // ease-out with a bump past 1 that settles back by u = 1
    const e = easeOutCubic(u) + 1.6 * pop * Math.sin(Math.PI * u) * (1 - u);
    return prev + (cur - prev) * e;
  }
  if (p.sec <= 0 || dt >= p.sec) return cur;
  return prev + (cur - prev) * easeOutCubic(dt / p.sec);
}

// ---- the effect's settings (ourplaylist v2 / Primo v2) ---------------------------------------------------

export type SizeAltRestart = 'line' | 'never';
export type SizeAltEvery = 'step' | 'word';
/**
 * Which words it runs on (2026-12-29 user: "it should either be normal words or big words"):
 * 'normal' = the normal-size lyric lines / verse rows only, 'big' = the big-word screens only. The
 * other layer keeps its own size untouched. v2: 'both' = every screen.
 */
export type SizeAltTarget = 'normal' | 'big' | 'both';

export interface SizeAltSettings {
  v: number;
  on: boolean;
  /** Apply to: the normal words, the big words, or both. */
  target: SizeAltTarget;
  /** The big size, % of the style's own text size (ilham v5: 119). The normal size is always 100 %. */
  big: number;
  /** The first word of each line / screen is big (ilham v5) or normal ('small' = normal; the v1 name is kept for saves). */
  start: 'big' | 'small';
  /** The pattern starts again on each line / screen (ilham v5) or carries on through the video. */
  restart: SizeAltRestart;
  /** Switch on every typed step (each word and each syllable step of a word typed in parts: ilham v5) or only on new words. */
  every: SizeAltEvery;
  /** Time to reach the new size, s (ilham v5: 0.03, the frame after the step). */
  sec: number;
  /** Pop: overshoot past the new size and settle, % (ilham v5: 0). */
  pop: number;
}

export const SIZE_ALT_VERSION = 2;

/** Defaults = ilham v5's look. Off until switched on. */
export const SIZE_ALT_DEFAULTS: SizeAltSettings = {
  v: SIZE_ALT_VERSION,
  on: false,
  target: 'normal',
  big: 119,
  start: 'big',
  restart: 'line',
  every: 'step',
  sec: 0.03,
  pop: 0,
};

export const SIZE_ALT_RANGES = {
  big: [101, 200, 1],
  sec: [0, 0.3, 0.01],
  pop: [0, 100, 1],
} as const;

const num = (v: unknown, d: number, r: readonly [number, number, number]) => {
  const x = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(x) ? Math.max(r[0], Math.min(r[1], x)) : d;
};
const oneOf = <T extends string>(v: unknown, opts: readonly T[], d: T): T => (opts.includes(v as T) ? (v as T) : d);

/** Normalised settings from a save (missing / bad values take the defaults). */
export function sizeAltSettings(raw: unknown): SizeAltSettings {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const D = SIZE_ALT_DEFAULTS;
  // v1 had a 'Small size' (50-150 %) the normal steps took: v2 keeps the same big-to-normal ratio
  // (big / small), with the normal steps at the style's own size
  const v1Small = (typeof r.v !== 'number' || r.v < 2) && typeof r.small === 'number' && Number.isFinite(r.small) && r.small > 0 ? Math.max(50, Math.min(150, r.small)) : 100;
  const bigRaw = typeof r.big === 'number' && Number.isFinite(r.big) && v1Small !== 100 ? Math.round((Math.max(50, Math.min(200, r.big)) / v1Small) * 100) : r.big;
  return {
    v: SIZE_ALT_VERSION,
    on: typeof r.on === 'boolean' ? r.on : D.on,
    target: oneOf(r.target, ['normal', 'big', 'both'] as const, D.target),
    big: num(bigRaw, D.big, SIZE_ALT_RANGES.big),
    start: oneOf(r.start, ['big', 'small'] as const, D.start),
    restart: oneOf(r.restart, ['line', 'never'] as const, D.restart),
    every: oneOf(r.every, ['step', 'word'] as const, D.every),
    sec: num(r.sec, D.sec, SIZE_ALT_RANGES.sec),
    pop: num(r.pop, D.pop, SIZE_ALT_RANGES.pop),
  };
}

/** A short key of what changes the drawing (for caches). */
export function sizeAltKey(s: SizeAltSettings): string {
  return s.on ? [s.target, s.big, s.start, s.restart, s.every, s.sec, s.pop].join(',') : 'off';
}

const patternOf = (s: SizeAltSettings) => ({ small: 1, big: s.big / 100, startBig: s.start === 'big', sec: s.sec, pop: s.pop / 100 });

type SizeAltProbe = (layer: 'normal' | 'big', applied: boolean) => void;
let probe: SizeAltProbe | null = null;
/** Dev / tests: told each time a renderer sizes a layer while the effect is on (applied = it is the chosen layer). */
export function setSizeAltProbe(fn: SizeAltProbe | null): void {
  probe = fn;
}

/** True when the effect runs on this layer (`big` = a big-word screen, else a normal line / verse row). */
export function sizeAltOnLayer(s: SizeAltSettings | null | undefined, big: boolean): boolean {
  if (!s?.on) return false;
  const yes = s.target === 'both' || (s.target === 'big') === big;
  if (probe) probe(big ? 'big' : 'normal', yes);
  return yes;
}

/** The big size (what the layout must leave room for; the normal size is always 1). */
export function sizeAltMax(s: SizeAltSettings): number {
  return s.on ? Math.max(1, s.big / 100) : 1;
}

/**
 * The biggest the big steps may get on this text: the big size, capped so the text (natW x natH at the
 * style's own, already fitted size) stays within maxW x maxH - never below 1 (the normal size is never
 * shrunk). Computed from the whole line / word, so it is the same for every frame of the line.
 */
export function sizeAltBigCap(s: SizeAltSettings, natW: number, maxW: number, natH = 0, maxH = Infinity): number {
  const B = sizeAltMax(s);
  let cap = B;
  if (natW > 0 && maxW > 0) cap = Math.min(cap, maxW / natW);
  if (natH > 0 && maxH > 0 && Number.isFinite(maxH)) cap = Math.min(cap, maxH / natH);
  return Math.max(1, cap);
}

/**
 * A raw multiplier (sizeAltScale: 1 = normal, big / 100 = big) fitted to this text: the normal size stays
 * exactly 1, the big steps are scaled down only as far as the frame needs (a straight map 1 -> 1,
 * big -> sizeAltBigCap, so the eased change between them stays smooth). Never below 1.
 */
export function sizeAltFitted(s: SizeAltSettings, raw: number, natW: number, maxW: number, natH = 0, maxH = Infinity): number {
  if (!s.on || !(raw > 1)) return 1;
  const B = sizeAltMax(s);
  if (B <= 1) return 1;
  const k = (sizeAltBigCap(s, natW, maxW, natH, maxH) - 1) / (B - 1);
  return 1 + (raw - 1) * k;
}

/** Index of the last step landed at t (-1 = none yet) and how long ago, in sorted step times. */
export function sizeAltPhase(times: readonly number[], t: number): { k: number; dt: number } {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (times[m] <= t + 1e-9) lo = m + 1;
    else hi = m;
  }
  const k = lo - 1;
  return { k, dt: k >= 0 ? t - times[k] : 0 };
}

/**
 * The step times that switch the size, from (time, word) steps in reveal order: every step, or only
 * the first step of each word ('word'). Non-decreasing; steps at the same instant count once.
 */
export function sizeAltStepTimes(steps: ReadonlyArray<{ t: number; w: number }>, every: SizeAltEvery): number[] {
  const out: number[] = [];
  let lastW = Number.NaN;
  for (const st of steps) {
    if (!Number.isFinite(st.t)) continue;
    if (every === 'word' && st.w === lastW) continue;
    lastW = st.w;
    const t = out.length ? Math.max(out[out.length - 1], st.t) : st.t;
    if (out.length && Math.abs(t - out[out.length - 1]) < 1e-6) continue;
    out.push(t);
  }
  return out;
}

/**
 * The size multiplier at t (1 = the style's own size, before the fit shrink): `lineTimes` = this
 * line / screen's switch times, `songTimes` = the whole video's (used when the pattern carries on).
 */
export function sizeAltScale(s: SizeAltSettings, lineTimes: readonly number[], songTimes: readonly number[] | null, t: number): number {
  if (!s.on) return 1;
  const p = patternOf(s);
  // v2: never below the normal size (a Pop overshoot on the way back down would dip under it)
  if (s.restart === 'never' && songTimes) {
    const { k, dt } = sizeAltPhase(songTimes, t);
    return Math.max(1, alternateScaleAt(p, k, dt));
  }
  const { k, dt } = sizeAltPhase(lineTimes, t);
  return Math.max(1, alternateScaleAt(p, k, dt));
}

/**
 * v2: the size multiplier at t with a big-size cap PER STEP of the line (`capFor(j)` = the most the big
 * size may be at the line's step j, >= 1; e.g. the frame width over the words shown at that step), so
 * the first words of a long line still grow to the full big size and only the late, wide steps are
 * held in the frame. The normal steps are exactly 1. The change from one step's size to the next eases
 * exactly like sizeAltScale (same curve, same Pop), from the previous step's capped size.
 */
export function sizeAltScaleCapped(s: SizeAltSettings, lineTimes: readonly number[], songTimes: readonly number[] | null, t: number, capFor: (j: number) => number): number {
  if (!s.on) return 1;
  const B = sizeAltMax(s);
  if (B <= 1) return 1;
  const p = patternOf(s);
  const times = s.restart === 'never' && songTimes ? songTimes : lineTimes;
  const { k, dt } = sizeAltPhase(times, t);
  const j = sizeAltPhase(lineTimes, t).k;
  const cur = alternateStepScale(p, k);
  const fit = (raw: number, jj: number) => (raw <= 1 ? 1 : 1 + (raw - 1) * ((Math.max(1, Math.min(B, capFor(Math.max(0, jj)))) - 1) / (B - 1)));
  const b = fit(cur, j);
  if (k <= 0) return Math.max(1, b);
  const prev = alternateStepScale(p, k - 1);
  const a = fit(prev, j - 1);
  const raw = alternateScaleAt(p, k, dt);
  const e = cur === prev ? 1 : (raw - prev) / (cur - prev);
  return Math.max(1, a + (b - a) * e);
}

/** The size the line / screen rests at once its last step has landed. */
export function sizeAltFinalScale(s: SizeAltSettings, lineTimes: readonly number[], songTimes: readonly number[] | null): number {
  if (!s.on || !lineTimes.length) return 1;
  return sizeAltScale(s, lineTimes, songTimes, lineTimes[lineTimes.length - 1] + 10);
}

// ---- controls (the gear + Advanced; ourplaylist v2's panel and Primo v2's effect picker) --------------------

export interface SizeAltCtl {
  field: keyof SizeAltSettings;
  label: string;
  t: 'slider' | 'seg';
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  digits?: number;
  options?: Array<[string, string]>;
  adv?: boolean;
}

const rng = (r: readonly [number, number, number]) => ({ min: r[0], max: r[1], step: r[2] });

export const SIZE_ALT_CTLS: SizeAltCtl[] = [
  {
    field: 'target',
    label: 'Apply to',
    t: 'seg',
    options: [
      ['normal', 'Normal words'],
      ['big', 'Big words'],
      ['both', 'Both'],
    ],
  },
  { field: 'big', label: 'Big size', t: 'slider', ...rng(SIZE_ALT_RANGES.big), unit: '%' },
  {
    field: 'start',
    label: 'Pattern starts',
    t: 'seg',
    options: [
      ['big', 'Big first'],
      ['small', 'Normal first'],
    ],
    adv: true,
  },
  {
    field: 'restart',
    label: 'Restart pattern',
    t: 'seg',
    options: [
      ['line', 'Each line / screen'],
      ['never', 'Never (carries on)'],
    ],
    adv: true,
  },
  {
    field: 'every',
    label: 'Switch size on',
    t: 'seg',
    options: [
      ['step', 'Every typed step'],
      ['word', 'Every word'],
    ],
    adv: true,
  },
  { field: 'sec', label: 'Size change time', t: 'slider', ...rng(SIZE_ALT_RANGES.sec), unit: 's', digits: 2, adv: true },
  { field: 'pop', label: 'Pop (overshoot)', t: 'slider', ...rng(SIZE_ALT_RANGES.pop), unit: '%', adv: true },
];

export const SIZE_ALT_HINT = 'Like ilham v5: the text goes big, then back to its normal size, then big again as each word is typed. Normal = your regular lyric size (never smaller). Apply to: the normal words, the big words, or both.';
export const SIZE_ALT_NOTE = 'Defaults match ilham v5 (big first, 119 %, a new size the frame after each word, starting again on every line). Only the big steps grow; a line too wide to grow fully keeps its regular size and grows as far as the frame allows. Preview = export.';

/** The whole settings with one control changed (normalised). */
export function sizeAltWith(s: SizeAltSettings, field: keyof SizeAltSettings, v: unknown): SizeAltSettings {
  return sizeAltSettings({ ...s, [field]: v });
}

/** Back to the defaults, keeping on / off and Apply to. */
export function sizeAltReset(s: SizeAltSettings): SizeAltSettings {
  return sizeAltSettings({ ...SIZE_ALT_DEFAULTS, on: s.on, target: s.target });
}
