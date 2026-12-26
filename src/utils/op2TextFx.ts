/**
 * ourplaylist v2, v20 (2026-12-26, the user's asks): four type effects on top of the style, drawn by
 * the same code for the live preview and the export (ourplaylist2Renderer.ts). This file is the pure,
 * DOM-free part (settings, which lines / words, timing and easing), unit-tested in op2TextFx.test.ts.
 *
 *  1. Line sweep: a clean, thin light bar sweeps once across a normal line (once it is complete) and /
 *     or a big word (once it is fully shown), eased, timed to fit before the line / word leaves. The
 *     bar and its soft glow are one cached gradient sprite (no blur), drawn anti-aliased at any angle.
 *  2. Text spacing (big words): each big word's letter spacing (tracking) animates smoothly, wide to
 *     normal or normal to wide, over the word's own sung length (a quick word settles fast, a held word
 *     opens up slowly). Sub-pixel glyph positions keep the font's own kerning.
 *  3. Random font (big words): elegant faces (Italianno, Great Vibes, Playfair Display Italic, Cormorant
 *     Garamond Italic, Allura, Parisienne) on the first / last big word of a big screen or every Nth big
 *     word, picked per word deterministically, never the same face twice in a row.
 *  4. Fade in text (normal lines): on every Nth normal line each word fades (and rises a touch) in as
 *     it is revealed.
 *
 * Old saves keep their look: every key reads as off when missing (migrateOp2: saves from before v20
 * get Line sweep and Text spacing off; new projects get both on).
 */

// ---- Settings ----------------------------------------------------------------------------------------

export type Op2SweepTarget = 'normal' | 'big' | 'both';
export const OP2_SWEEP_TARGETS: readonly Op2SweepTarget[] = ['normal', 'big', 'both'];
/** 'shine' = the light runs through the letters (with a faint glow around them); 'line' = a thin line passes over the text. */
export type Op2SweepLook = 'shine' | 'line';
export const OP2_SWEEP_LOOKS: readonly Op2SweepLook[] = ['shine', 'line'];
/**
 * Sweep colour: 'auto' keeps the style's two colours (the bar is the text colour over the background
 * and the background colour through the letters: a light sliver on the dark screens, a light cut
 * through the dark letters on the light ones); 'custom' = sweepColor (e.g. white: a third colour).
 */
export type Op2SweepColorMode = 'auto' | 'custom';
export const OP2_SWEEP_COLOR_MODES: readonly Op2SweepColorMode[] = ['auto', 'custom'];
/** Text spacing direction: 'out' = normal to wide, 'in' = wide to normal, 'alternate' = in / out by turns. */
export type Op2SpacingDir = 'out' | 'in' | 'alternate';
export const OP2_SPACING_DIRS: readonly Op2SpacingDir[] = ['out', 'in', 'alternate'];
export type Op2FontApply = 'first' | 'last' | 'every';
export const OP2_FONT_APPLY: readonly Op2FontApply[] = ['first', 'last', 'every'];
/** 'random' = a random face among the selected ones; 'cycle' = the selected faces in turn. */
export type Op2FontPick = 'random' | 'cycle';
export const OP2_FONT_PICKS: readonly Op2FontPick[] = ['random', 'cycle'];
/** Letter case of a word in an elegant face (script capitals in a row are hard to read). */
export type Op2FontCase = 'lower' | 'title' | 'same';
export const OP2_FONT_CASES: readonly Op2FontCase[] = ['lower', 'title', 'same'];

export interface Op2TextFxSettings {
  /** 1. Line sweep. */
  sweepOn: boolean;
  sweepTarget: Op2SweepTarget;
  /** On every Nth normal line / big word (1 = every one). */
  sweepEvery: number;
  /** Sweep length, ms (shortened to fit a short line / word). */
  sweepMs: number;
  /** Bar thickness, % (100 = 6 % of a normal line's cap height, 4 % of a big word's; at least 1.2 px). */
  sweepWidth: number;
  sweepOpacity: number;
  /** Soft glow, % (0 = just the bar). */
  sweepGlow: number;
  /** Tilt, degrees from upright. */
  sweepAngle: number;
  sweepLook: Op2SweepLook;
  sweepColorMode: Op2SweepColorMode;
  sweepColor: string;
  /** Right to left instead of left to right. */
  sweepReverse: boolean;
  /** 2. Text spacing (big words). */
  spacingOn: boolean;
  spacingDir: Op2SpacingDir;
  /** Intensity, % (100 = 0.3 em of extra tracking at the wide end). */
  spacingIntensity: number;
  /** Pace, % of the word's own length the animation takes (100 = the whole sung word). */
  spacingPace: number;
  /** 3. Random font (big words). */
  fontRandOn: boolean;
  fontRandApply: Op2FontApply;
  /** Every Nth big word (fontRandApply 'every'). */
  fontRandEvery: number;
  /** The faces to pick from (ids of OP2_ELEGANT_FONTS). */
  fontRandList: string[];
  fontRandPick: Op2FontPick;
  fontRandCase: Op2FontCase;
  /** Size, % (100 = as tall as a block big word). */
  fontRandSize: number;
  /** 4. Fade in text (normal lines). */
  fadeOn: boolean;
  /** On every Nth normal line (1 = every line). */
  fadeEvery: number;
  /** Fade length of each word, ms. */
  fadeMs: number;
  /** Rise while fading, % (100 = 12 % of the cap height; 0 = fade only). */
  fadeRise: number;
}

export const OP2_TEXTFX_RANGES = {
  sweepEvery: [1, 6],
  sweepMs: [250, 2000],
  sweepWidth: [25, 300],
  sweepOpacity: [10, 100],
  sweepGlow: [0, 100],
  sweepAngle: [-35, 35],
  spacingIntensity: [0, 100],
  spacingPace: [40, 200],
  fontRandEvery: [1, 6],
  fontRandSize: [60, 140],
  fadeEvery: [1, 5],
  fadeMs: [100, 1500],
  fadeRise: [0, 100],
} as const;

/** The elegant faces (SIL OFL, Latin subsets as woff2 in public/fonts; @font-face in src/index.css). */
export interface Op2ElegantFont {
  id: string;
  label: string;
  /** CSS family (quoted) + fallbacks. */
  stack: string;
  weight: number;
  /** document.fonts.load string. */
  load: string;
  /** Joined script: letter spacing would break the joins, so Text spacing leaves it alone. */
  connected: boolean;
}
const SCRIPT_FALLBACK = '"Snell Roundhand", "Apple Chancery", cursive';
const SERIF_FALLBACK = '"Playfair Display", Georgia, "Times New Roman", serif';
export const OP2_ELEGANT_FONTS: readonly Op2ElegantFont[] = [
  { id: 'italianno', label: 'Italianno', stack: `"Thunder Script", ${SCRIPT_FALLBACK}`, weight: 400, load: '400 96px "Thunder Script"', connected: true },
  { id: 'greatvibes', label: 'Great Vibes', stack: `"Op2 Great Vibes", ${SCRIPT_FALLBACK}`, weight: 400, load: '400 96px "Op2 Great Vibes"', connected: true },
  { id: 'playfair', label: 'Playfair Display Italic', stack: `"Op2 Playfair Italic", ${SERIF_FALLBACK}`, weight: 500, load: '500 96px "Op2 Playfair Italic"', connected: false },
  { id: 'cormorant', label: 'Cormorant Garamond Italic', stack: `"Op2 Cormorant Italic", ${SERIF_FALLBACK}`, weight: 500, load: '500 96px "Op2 Cormorant Italic"', connected: false },
  { id: 'allura', label: 'Allura', stack: `"Op2 Allura", ${SCRIPT_FALLBACK}`, weight: 400, load: '400 96px "Op2 Allura"', connected: true },
  { id: 'parisienne', label: 'Parisienne', stack: `"Op2 Parisienne", ${SCRIPT_FALLBACK}`, weight: 400, load: '400 96px "Op2 Parisienne"', connected: true },
];
export const OP2_ELEGANT_IDS: readonly string[] = OP2_ELEGANT_FONTS.map((f) => f.id);
export const op2ElegantFont = (id: string | null | undefined): Op2ElegantFont | undefined => OP2_ELEGANT_FONTS.find((f) => f.id === id);

export const OP2_TEXTFX_DEFAULTS: Op2TextFxSettings = {
  // on for NEW projects (migrateOp2 turns them off for saves made before v20)
  sweepOn: true,
  sweepTarget: 'both',
  sweepEvery: 3,
  sweepMs: 700,
  sweepWidth: 100,
  sweepOpacity: 85,
  sweepGlow: 45,
  sweepAngle: 14,
  sweepLook: 'shine',
  // the style is exactly two colours (the user's rule since v10): the sweep keeps to them by default
  sweepColorMode: 'auto',
  sweepColor: '#FFFFFF',
  sweepReverse: false,
  spacingOn: true,
  spacingDir: 'out',
  spacingIntensity: 45,
  spacingPace: 100,
  fontRandOn: false,
  fontRandApply: 'every',
  fontRandEvery: 3,
  fontRandList: [...OP2_ELEGANT_IDS],
  fontRandPick: 'random',
  fontRandCase: 'lower',
  fontRandSize: 100,
  fadeOn: false,
  fadeEvery: 1,
  fadeMs: 450,
  fadeRise: 35,
};

/** The keys that are new in v20 and on by default: an older save gets them off (migrateOp2). */
export const OP2_TEXTFX_NEW_ON: ReadonlyArray<'sweepOn' | 'spacingOn'> = ['sweepOn', 'spacingOn'];

function num(v: unknown, lo: number, hi: number, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
}
const int = (v: unknown, r: readonly [number, number], d: number) => Math.round(num(v, r[0], r[1], d));
function bool(v: unknown, d: boolean): boolean {
  return typeof v === 'boolean' ? v : d;
}
function pick<T extends string>(v: unknown, all: readonly T[], d: T): T {
  return typeof v === 'string' && (all as readonly string[]).includes(v) ? (v as T) : d;
}
function hex(v: unknown, d: string): string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : d;
}

/** The face list as saved: known ids, in the list's order, no repeats; empty or missing = the default (all). */
export function sanitizeFontList(v: unknown, d: readonly string[]): string[] {
  if (!Array.isArray(v)) return [...d];
  const set = new Set(v.filter((x): x is string => typeof x === 'string'));
  const out = OP2_ELEGANT_IDS.filter((id) => set.has(id));
  return out.length ? out : [...d];
}

export function sanitizeOp2TextFx(r: Record<string, unknown>, D: Op2TextFxSettings = OP2_TEXTFX_DEFAULTS): Op2TextFxSettings {
  const R = OP2_TEXTFX_RANGES;
  return {
    sweepOn: bool(r.sweepOn, D.sweepOn),
    sweepTarget: pick(r.sweepTarget, OP2_SWEEP_TARGETS, D.sweepTarget),
    sweepEvery: int(r.sweepEvery, R.sweepEvery, D.sweepEvery),
    sweepMs: int(r.sweepMs, R.sweepMs, D.sweepMs),
    sweepWidth: num(r.sweepWidth, R.sweepWidth[0], R.sweepWidth[1], D.sweepWidth),
    sweepOpacity: num(r.sweepOpacity, R.sweepOpacity[0], R.sweepOpacity[1], D.sweepOpacity),
    sweepGlow: num(r.sweepGlow, R.sweepGlow[0], R.sweepGlow[1], D.sweepGlow),
    sweepAngle: num(r.sweepAngle, R.sweepAngle[0], R.sweepAngle[1], D.sweepAngle),
    sweepLook: pick(r.sweepLook, OP2_SWEEP_LOOKS, D.sweepLook),
    sweepColorMode: pick(r.sweepColorMode, OP2_SWEEP_COLOR_MODES, D.sweepColorMode),
    sweepColor: hex(r.sweepColor, D.sweepColor),
    sweepReverse: bool(r.sweepReverse, D.sweepReverse),
    spacingOn: bool(r.spacingOn, D.spacingOn),
    spacingDir: pick(r.spacingDir, OP2_SPACING_DIRS, D.spacingDir),
    spacingIntensity: num(r.spacingIntensity, R.spacingIntensity[0], R.spacingIntensity[1], D.spacingIntensity),
    spacingPace: num(r.spacingPace, R.spacingPace[0], R.spacingPace[1], D.spacingPace),
    fontRandOn: bool(r.fontRandOn, D.fontRandOn),
    fontRandApply: pick(r.fontRandApply, OP2_FONT_APPLY, D.fontRandApply),
    fontRandEvery: int(r.fontRandEvery, R.fontRandEvery, D.fontRandEvery),
    fontRandList: sanitizeFontList(r.fontRandList, D.fontRandList),
    fontRandPick: pick(r.fontRandPick, OP2_FONT_PICKS, D.fontRandPick),
    fontRandCase: pick(r.fontRandCase, OP2_FONT_CASES, D.fontRandCase),
    fontRandSize: num(r.fontRandSize, R.fontRandSize[0], R.fontRandSize[1], D.fontRandSize),
    fadeOn: bool(r.fadeOn, D.fadeOn),
    fadeEvery: int(r.fadeEvery, R.fadeEvery, D.fadeEvery),
    fadeMs: int(r.fadeMs, R.fadeMs, D.fadeMs),
    fadeRise: num(r.fadeRise, R.fadeRise[0], R.fadeRise[1], D.fadeRise),
  };
}

/**
 * v20 migration of a save (raw keys): a save made before v20 (it has keys) gets Line sweep and Text
 * spacing off unless it set them, so it keeps its look. A new project (no keys yet, or saved at v20+)
 * reads the defaults (on).
 */
export function migrateOp2TextFx(r: Record<string, unknown>, rawWasOld: boolean): void {
  if (!rawWasOld) return;
  for (const k of OP2_TEXTFX_NEW_ON) if (r[k] === undefined) r[k] = false;
}

// ---- Easing ------------------------------------------------------------------------------------------

export const clamp01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x);
/** Smooth start and stop (the sweep's travel). */
export const easeInOutCubic = (x: number) => {
  const p = clamp01(x);
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
};
/** Fast start, soft landing (a wide word settling, a word fading in). */
export const easeOutCubic = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
/** Gentle both ends (a word slowly opening up). */
export const easeInOutSine = (x: number) => (1 - Math.cos(Math.PI * clamp01(x))) / 2;
/** 0 -> 1 with zero slope at both ends. */
export const smoothstep = (x: number) => {
  const p = clamp01(x);
  return p * p * (3 - 2 * p);
};

// ---- The lines / words an effect takes ---------------------------------------------------------------

/** The plan as far as these effects read it (Op2Plan / Op2Line, structurally). */
export interface FxLine {
  index: number;
  big: boolean;
  words: string[];
  wordTimes: Array<{ start: number; end: number; sungEnd: number }>;
  steps: Array<{ t: number; w: number; part: string }>;
  bigWordBase: number;
  start: number;
  end: number;
  doneAt: number;
}
export interface FxPlan {
  lines: FxLine[];
}

const ordinalCache = new WeakMap<object, number[]>();
/** Per line: its count among the normal lines (0-based), -1 for a big screen. Cached per plan. */
export function op2NormalOrdinals(plan: FxPlan): number[] {
  const hit = ordinalCache.get(plan);
  if (hit) return hit;
  let n = 0;
  const out = plan.lines.map((l) => (l.big ? -1 : n++));
  ordinalCache.set(plan, out);
  return out;
}
/** The normal ordinal of `line` in `plan` (-1 for a big screen). */
export function op2NormalOrdinal(plan: FxPlan, line: FxLine): number {
  const ords = op2NormalOrdinals(plan);
  const i = plan.lines.indexOf(line);
  return i >= 0 ? ords[i] : -1;
}
/** Every Nth (0-based count k): the 1st, then the (N+1)th, ... (N = 1: every one). */
export const op2EveryNth = (k: number, every: number) => k >= 0 && k % Math.max(1, Math.round(every)) === 0;

/** The time word `w` of a line first shows (its first reveal step), else its start. */
export function op2WordShownAt(line: FxLine, w: number): number {
  for (const st of line.steps) if (st.w === w) return st.t;
  return line.wordTimes[w]?.start ?? line.start;
}
/** The time word `w` is fully shown (its last reveal step). */
export function op2WordDoneAt(line: FxLine, w: number): number {
  let t = -Infinity;
  for (const st of line.steps) if (st.w === w) t = st.t;
  return Number.isFinite(t) ? t : op2WordShownAt(line, w);
}
/** When word `w` leaves the screen (the next word of a big screen replaces it, else the line ends). */
export function op2WordGoneAt(line: FxLine, w: number): number {
  if (line.big && w + 1 < line.words.length) return op2WordShownAt(line, w + 1);
  return line.end;
}

// ---- 1. Line sweep -------------------------------------------------------------------------------------

export interface SweepWindow {
  t0: number;
  t1: number;
}
const SWEEP_MIN_SEC = 0.18;

/**
 * When the sweep crosses a normal line (word = null: once the line is complete) or big word `word`
 * (once it is fully shown), or null when that line / word takes no sweep. It is shortened to fit in
 * the time left on screen (90 %), and when even the shortest sweep does not fit after the text is
 * complete, it runs as late as it still fits.
 */
export function op2SweepWindow(plan: FxPlan, line: FxLine, word: number | null, s: Pick<Op2TextFxSettings, 'sweepOn' | 'sweepTarget' | 'sweepEvery' | 'sweepMs'>): SweepWindow | null {
  if (!s.sweepOn) return null;
  const big = line.big;
  if (big ? s.sweepTarget === 'normal' : s.sweepTarget === 'big') return null;
  let from: number;
  let until: number;
  let earliest: number;
  if (big) {
    if (word === null || word < 0 || word >= line.words.length) return null;
    if (!op2EveryNth(line.bigWordBase + word, s.sweepEvery)) return null;
    from = op2WordDoneAt(line, word);
    until = op2WordGoneAt(line, word);
    earliest = op2WordShownAt(line, word);
  } else {
    if (!op2EveryNth(op2NormalOrdinal(plan, line), s.sweepEvery)) return null;
    from = line.doneAt;
    until = line.end;
    earliest = line.start;
  }
  if (!(until > earliest)) return null;
  const want = s.sweepMs / 1000;
  const room = (until - from) * 0.9;
  if (room >= SWEEP_MIN_SEC) return { t0: from, t1: from + Math.min(want, room) };
  const dur = Math.min(want, Math.max(SWEEP_MIN_SEC, (until - earliest) * 0.9));
  const t1 = until - (until - earliest) * 0.05;
  return { t0: Math.max(earliest, t1 - dur), t1 };
}

/**
 * The sweep at `t`: p = the bar's eased position (0 = just off the start side, 1 = just off the end
 * side), a = its opacity (eases in over the first 15 % and out over the last 15 %). Null outside.
 */
export function op2SweepAt(t: number, win: SweepWindow | null): { p: number; a: number } | null {
  if (!win || !(t >= win.t0) || !(t < win.t1)) return null;
  const x = (t - win.t0) / (win.t1 - win.t0);
  return { p: easeInOutCubic(x), a: smoothstep(x / 0.15) * smoothstep((1 - x) / 0.15) };
}

/** The sweep's colours: over the background and through the letters (see Op2SweepColorMode). */
export function op2SweepColors(s: Pick<Op2TextFxSettings, 'sweepColorMode' | 'sweepColor'>, ink: string, bg: string): { over: string; inside: string } {
  return s.sweepColorMode === 'custom' ? { over: s.sweepColor, inside: s.sweepColor } : { over: ink, inside: bg };
}

/**
 * Bar geometry for a text of cap height `cap`: core thickness and glow reach, px. Proportional to the
 * text (so the preview and a bigger export look the same): 6 % of the cap on a normal line, 4 % on a
 * big word (thin next to huge letters), at least 1.2 px.
 */
export function op2SweepBar(cap: number, s: Pick<Op2TextFxSettings, 'sweepWidth' | 'sweepGlow'>, big = false): { core: number; glow: number; half: number } {
  const core = Math.max(1.2, cap * (big ? 0.04 : 0.06) * (s.sweepWidth / 100));
  const glow = cap * 0.34 * (s.sweepGlow / 100);
  return { core, glow, half: core / 2 + glow };
}

/**
 * The bar's centre x at position p across a box (x0..x1, height h), tilted `angleDeg`: it starts with
 * its whole band (and its tilt) clear of the start edge and ends clear of the end edge.
 */
export function op2SweepX(p: number, x0: number, x1: number, h: number, half: number, angleDeg: number, reverse: boolean): number {
  const lean = Math.abs(Math.tan((angleDeg * Math.PI) / 180)) * (h / 2);
  const a = x0 - half - lean;
  const b = x1 + half + lean;
  const q = reverse ? 1 - p : p;
  return a + (b - a) * q;
}

/**
 * The gradient sprite's alpha profile across the band, u in [-1, 1] (0 = centre): a flat core of
 * half-width `coreFrac` with a one-sample soft edge, plus a Gaussian glow of strength `glow01`.
 * (The renderer bakes this once into a small canvas and stretches it: no blur at draw time.)
 */
export function op2SweepProfile(u: number, coreFrac: number, glow01: number, samples = 128): number {
  const d = Math.abs(u);
  const edge = 2 / samples;
  const core = coreFrac <= 0 ? 0 : clamp01((coreFrac + edge / 2 - d) / edge);
  const sigma = Math.max(1e-3, (1 - coreFrac) * 0.42);
  const g = glow01 > 0 ? 0.55 * glow01 * Math.exp(-Math.pow(Math.max(0, d - coreFrac) / sigma, 2)) * clamp01((1 - d) / 0.08) : 0;
  return Math.max(core, g);
}

// ---- 2. Text spacing (big words) ---------------------------------------------------------------------------

/** Extra tracking at the wide end, em (100 % = 0.3 em). */
export const op2SpacingMaxEm = (s: Pick<Op2TextFxSettings, 'spacingOn' | 'spacingIntensity'>) => (s.spacingOn ? 0.3 * (s.spacingIntensity / 100) : 0);

/** Direction of big word `k` (its count among all big words). */
export const op2SpacingDirOf = (dir: Op2SpacingDir, k: number): 'in' | 'out' => (dir === 'alternate' ? (k % 2 === 0 ? 'out' : 'in') : dir);

/** How long big word `w`'s spacing animation runs, s: the word's sung length x pace, 0.2 - 4 s. */
export function op2SpacingDur(line: FxLine, w: number, pace: number): number {
  const t0 = op2WordShownAt(line, w);
  const wt = line.wordTimes[w];
  const sung = wt ? Math.max(wt.sungEnd, wt.start) - t0 : 0;
  const shown = op2WordGoneAt(line, w) - t0;
  const base = sung > 0.05 ? sung : shown;
  return Math.min(4, Math.max(0.2, base * (pace / 100)));
}

/**
 * Extra letter spacing of big word `w` at `t`, em (0 = the font's own). 'out' opens from 0 to the
 * maximum (gentle both ends: a held word slowly expands), 'in' closes from the maximum to 0 (quick
 * start, soft landing). Before the word shows it reads as the start value, after the animation as
 * the end value.
 */
export function op2SpacingEm(line: FxLine, w: number, t: number, s: Pick<Op2TextFxSettings, 'spacingOn' | 'spacingIntensity' | 'spacingDir' | 'spacingPace'>): number {
  const max = op2SpacingMaxEm(s);
  if (max <= 0 || !line.big) return 0;
  const dir = op2SpacingDirOf(s.spacingDir, line.bigWordBase + w);
  const t0 = op2WordShownAt(line, w);
  const x = (t - t0) / op2SpacingDur(line, w, s.spacingPace);
  return dir === 'out' ? max * easeInOutSine(x) : max * (1 - easeOutCubic(x));
}

/** The widest spacing big word `w` reaches, em (its layout is sized for it, so it never resizes). */
export const op2SpacingPeakEm = (s: Pick<Op2TextFxSettings, 'spacingOn' | 'spacingIntensity'>) => op2SpacingMaxEm(s);

/** Glyph offsets of `chars` with spacing `ls` px after each glyph: x_i = prefixWidth_i * sq + i * ls (keeps kerning). */
export function op2SpacedOffsets(chars: readonly string[], prefixWidth: (prefix: string) => number, sq: number, ls: number): number[] {
  const out: number[] = [];
  let pre = '';
  for (let i = 0; i < chars.length; i++) {
    out.push(prefixWidth(pre) * sq + i * ls);
    pre += chars[i];
  }
  return out;
}

// ---- 3. Random font (big words) ---------------------------------------------------------------------------

/** Deterministic hash -> [0, 1). */
export function fxHash(a: number, b: number, c: number): number {
  let h = (Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul((b | 0) + 0x9e3779b9, 0x85ebca6b) ^ Math.imul((c | 0) + 0x632be5ab, 0xc2b2ae35)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  return h / 4294967296;
}

/** Does big word `w` of big screen `line` take a random face? */
export function op2FontRandApplies(line: FxLine, w: number, s: Pick<Op2TextFxSettings, 'fontRandOn' | 'fontRandApply' | 'fontRandEvery'>): boolean {
  if (!s.fontRandOn || !line.big || w < 0 || w >= line.words.length) return false;
  if (s.fontRandApply === 'first') return w === 0;
  if (s.fontRandApply === 'last') return w === line.words.length - 1;
  return op2EveryNth(line.bigWordBase + w, s.fontRandEvery);
}

const fontCache = new WeakMap<object, { key: string; map: Map<string, string> }>();

/**
 * The face of every big word that takes one, in plan order, as `${line.index}:${w}` -> face id: a
 * hash of the seed and the word's count picks among the selected faces ('random') or they take turns
 * ('cycle'), and a face is never used for two picked words in a row (with two or more selected).
 * Cached per plan and settings, so every frame (preview or export, any seek) gets the same faces.
 */
export function op2FontChoices(plan: FxPlan, s: Pick<Op2TextFxSettings, 'fontRandOn' | 'fontRandApply' | 'fontRandEvery' | 'fontRandList' | 'fontRandPick'>, seed: number): Map<string, string> {
  const key = [s.fontRandOn, s.fontRandApply, s.fontRandEvery, s.fontRandList.join(','), s.fontRandPick, seed].join('|');
  const hit = fontCache.get(plan);
  if (hit && hit.key === key) return hit.map;
  const map = new Map<string, string>();
  const list = s.fontRandList.filter((id) => OP2_ELEGANT_IDS.includes(id));
  if (s.fontRandOn && list.length) {
    let prev = -1;
    let n = 0;
    for (const line of plan.lines) {
      if (!line.big) continue;
      for (let w = 0; w < line.words.length; w++) {
        if (!op2FontRandApplies(line, w, s)) continue;
        let i: number;
        if (list.length === 1) i = 0;
        else if (s.fontRandPick === 'cycle') i = n % list.length;
        else {
          // a random face among the others (never the previous one)
          const r = Math.floor(fxHash(seed, 9173, line.bigWordBase + w) * (prev < 0 ? list.length : list.length - 1));
          i = prev < 0 || r < prev ? r : r + 1;
        }
        map.set(`${line.index}:${w}`, list[i]);
        prev = i;
        n++;
      }
    }
  }
  fontCache.set(plan, { key, map });
  return map;
}

/** A word in an elegant face, in the chosen letter case ('same' = as the big words show it). */
export function op2FontCaseText(word: string, mode: Op2FontCase, asBig: string): string {
  if (mode === 'same') return asBig;
  const lower = word.toLocaleLowerCase();
  if (mode === 'lower') return lower;
  const chars = Array.from(lower);
  return chars.length ? chars[0].toLocaleUpperCase() + chars.slice(1).join('') : lower;
}

// ---- 4. Fade in text (normal lines) ---------------------------------------------------------------------

/** Does normal line `line` fade in? (every Nth normal line) */
export function op2FadeApplies(plan: FxPlan, line: FxLine, s: Pick<Op2TextFxSettings, 'fadeOn' | 'fadeEvery'>): boolean {
  return s.fadeOn && !line.big && op2EveryNth(op2NormalOrdinal(plan, line), s.fadeEvery);
}

/**
 * Word `w`'s fade at `t`: opacity a (eased 0 -> 1 from the moment the word first shows, so a word's
 * later syllables never fade again) and its rise dy (px, upward offset as a fraction of `cap`).
 */
export function op2FadeAt(line: FxLine, w: number, t: number, s: Pick<Op2TextFxSettings, 'fadeMs' | 'fadeRise'>, cap: number): { a: number; dy: number } {
  const x = (t - op2WordShownAt(line, w)) / Math.max(0.05, s.fadeMs / 1000);
  if (x >= 1) return { a: 1, dy: 0 };
  const e = easeOutCubic(x);
  return { a: smoothstep(x), dy: (1 - e) * cap * 0.12 * (s.fadeRise / 100) };
}

// ---- Previews (Style panel rows) ----------------------------------------------------------------------------

/** Settings an effect's preview lays over the saved ones: the effect on, on every line / word. */
export function op2TextFxPreviewPatch(id: 'sweep' | 'spacing' | 'font' | 'fade'): Partial<Op2TextFxSettings> {
  switch (id) {
    case 'sweep':
      return { sweepOn: true, sweepEvery: 1 };
    case 'spacing':
      return { spacingOn: true };
    case 'font':
      return { fontRandOn: true, fontRandApply: 'every', fontRandEvery: 1 };
    case 'fade':
      return { fadeOn: true, fadeEvery: 1 };
  }
}
