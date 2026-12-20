/**
 * "ilham v1 glow" and "ilham v2" lyric styles: pure timing / layout / motion logic.
 *
 * Measured on the reference clips at 30 fps (1280x720):
 *
 * ilham v1 glow (two reference clips, blue and purple versions)
 *  - Didone serif capitals (Playfair Display Bold, ~0.092 H, squeezed to ~92 % width), centred.
 *  - A phrase is split into two rows of balanced length: the top row white, the bottom row in the
 *    accent colour (blue #2F7BFF / purple #A64DFF) with a strong colour glow that tints the frame.
 *    Short phrases ("SO WEAK") stay on one row.
 *  - Text expand in three beats: the letters ease open over the first ~1.2 s of a phrase (the
 *    reference covers ~85 % of its spread in about that time), hold still, then spread out quickly
 *    (accelerating, ~0.35 s) just before the phrase leaves. Layout is a closed-form function of
 *    time (no per-frame re-layout), drawn at sub-pixel positions.
 *  - Words land with the colour fade (measured frame by frame): a top-row word lands in the accent
 *    colour and turns white in ~0.2 s; a bottom-row word lands deep and saturated, is full colour
 *    after ~0.1 s and keeps warming for ~0.4 s.
 *  - The block can float (Float / sway slider, 0 = still is the default since 2026-12-20; 50 =
 *    the reference): a vertical bob (period 0.835 s, ±9.7 px at 720p), a sideways drift
 *    (1.001 s, ±4.7 px) and a pendulum sway (2.002 s, ±0.68°), measured by tracking the white row
 *    frame by frame on the media clock (see V1_FLOAT).
 *  - Phrase exit: the text and its glow fade over `fadeOut` seconds (reference ≈ 0.3 s, 0 = cut).
 *  - Soft light blobs and fine specks drift inside the letters of the colour row.
 *  - Fractal Ridges (fractalRidges.ts): the same flowing hairlines as ilham v2 (and plain ilham
 *    v1), ILHAM_RIDGES, through all the lyrics, auto-contrast coloured, adjustable line width. The old transient "glass seams" are
 *    off by default (they read as flashes).
 *  - A phrase leaves ~0.2 s before the next one starts. Frame fades in from black at the start.
 *
 * ilham v2 (stacked style, see ilhamV2.ts): no flower. The lyrics stand completely still by default
 *    (2026-12-20); the Bounce slider adds a smooth bob with side-to-side sway, tilt and roll
 *    (v2BouncePose), and Text expand / Zoom / Warp add their own motion, all 0 by default.
 *
 * Everything is a deterministic function of the media time so preview and export match.
 */
import type { IlhamFxSettings, LyricLine, LyricStyleConfig } from '../types/studio';

import { wordFadeAlpha, wordFadeIn } from './wordFade';
import { ILHAM_V2_PALETTE, ilhamV2Zoom, ilhamV2ZoomK } from './ilhamV2';
import { FRACTAL_RIDGES_DEFAULTS, isLegacyFractalRidges, normalizeFractalRidges, type FractalRidgesSettings } from './fractalRidges';

export type { IlhamFxSettings } from '../types/studio';

/** Reference phrase exit: text + glow gone ~0.3 s after they start to dim (frames 392–401). */
export const V1_FADE_OUT_DEFAULT = 0.3;
/** Fade-out control range (seconds). */
export const FX_FADE_OUT_MAX = 0.8;

/**
 * The ilham Fractal Ridges (ilham v1, ilham v1 glow and ilham v2 all use exactly these): thin, mostly
 * vertical hairlines flowing through the lyrics (the v2 references' "cracks"). Auto-contrast blend:
 * each line is a dark shade of its letter's colour on light / bright letters and a near-white tint
 * on dark ones, so they stay visible on white, coloured and black text alike. Line width 1 = the
 * original hairline.
 */
export const ILHAM_RIDGES: FractalRidgesSettings = {
  ...FRACTAL_RIDGES_DEFAULTS,
  enabled: true,
  blend: 'contrast',
  opacity: 100,
  color1: '#000000',
  color2: '#FFFFFF',
  // denser (scale 2.6, was 1.2) single-octave lines: every crest reaches full strength, so the
  // lines read as crisp hairlines across each word instead of a faint grey shading
  scale: 2.6,
  stretchX: 0.35,
  stretchY: 1.8,
  intensity: 0.12,
  octaves: 1,
  contrast: 38,
  driftX: 3,
  driftY: -6,
  evolutionSpeed: 1.1,
  angle: 84,
  width: 1,
  // Ridge colour: 'auto' = contrast with each letter; a hex colour = that colour (see fractalRidges.ts)
  lineColor: 'auto',
};
/** Kept name: ilham v2's ridges are the shared ilham ridges. */
export const ILHAM_V2_RIDGES = ILHAM_RIDGES;

/** ilham v2's ridges as shipped before 2026-12-20 (difference blend, no width): migrated when untouched. */
const OLD_ILHAM_V2_RIDGES: Omit<FractalRidgesSettings, 'width'> = (() => {
  const { width: _w, ...rest } = { ...ILHAM_RIDGES, blend: 'difference' as const, scale: 1.2, octaves: 2 };
  void _w;
  return rest;
})();


export const ILHAM_V1_GLOW_DEFAULTS: IlhamFxSettings = {
  textColor: '#FFFFFF',
  accentColor: '#2F7BFF',
  glow: 70,
  glowSize: 50,
  expand: 60,
  speed: 100,
  ridges: 0,
  particles: 35,
  // still lyrics by default (2026-12-20): the measured float / sway stays on the slider (50 = ref)
  float: 0,
  fadeOut: V1_FADE_OUT_DEFAULT,
  bgDim: 30,
  bgDesat: 0,
  palette: false,
  invertEvery: 0,
  warp: 0,
  zoom: 0,
  hud: 0,
  bounce: 0,
  fractal: ILHAM_RIDGES,
  bgMediaId: '',
  bgMediaKind: '',
  bgMediaName: '',
  textColors: [...ILHAM_V2_PALETTE],
  colorOrder: 'order',
  bgColor: '',
  bgMotion: 50,
  motionRev: 2,
};

export const ILHAM_V2_DEFAULTS: IlhamFxSettings = {
  ...ILHAM_V1_GLOW_DEFAULTS,
  accentColor: '#2F5BFF',
  glow: 55,
  glowSize: 40,
  expand: 0,
  ridges: 0,
  particles: 0,
  float: 0,
  fadeOut: 0.35,
  bgDim: 30,
  bgDesat: 0,
  fractal: { ...FRACTAL_RIDGES_DEFAULTS, enabled: false },
};

/**
 * riri v2 (see ririV2.ts): white front text, accent = the big background copy's steel blue, Fractal
 * Ridges flow through the big letters, own navy light-pool background (bgDim darkens it).
 */
export const RIRI_V2_RIDGES: FractalRidgesSettings = {
  ...FRACTAL_RIDGES_DEFAULTS,
  blend: 'add',
  opacity: 75,
  color1: '#000000',
  color2: '#9DBDD6',
  scale: 0.55,
  stretchX: 0.5,
  stretchY: 1.2,
  intensity: 0.45,
  octaves: 3,
  contrast: 42,
  driftX: 5,
  driftY: -1.5,
  evolutionSpeed: 0.5,
  angle: 58,
};

export const RIRI_V2_DEFAULTS: IlhamFxSettings = {
  ...ILHAM_V1_GLOW_DEFAULTS,
  textColor: '#FFFFFF',
  accentColor: '#4E7396',
  glow: 40,
  glowSize: 40,
  expand: 50,
  ridges: 0,
  particles: 0,
  float: 0,
  fadeOut: 0.25,
  bgDim: 0,
  fractal: RIRI_V2_RIDGES,
};

/**
 * ilham v2 (rebuilt from the 2026-12-20 reference clips, see ilhamV2.ts): the riri v2 stack (white
 * front text over a huge copy) with a per-phrase colour palette, HUD + particles background, zoom,
 * wave warp and white flash phrases. accentColor is used when the palette is off.
 */
export const ILHAM_V2_NEW_DEFAULTS: IlhamFxSettings = {
  ...ILHAM_V1_GLOW_DEFAULTS,
  textColor: '#FFFFFF',
  accentColor: '#FF2B2B',
  glow: 75,
  glowSize: 50,
  // the lyrics stand completely still by default (2026-12-20 request): no letter-spacing expand,
  // bounce / sway / tilt / roll, zoom, seam tears or wave warp. Every control stays on its slider.
  expand: 0,
  ridges: 0,
  particles: 0,
  float: 0,
  fadeOut: V1_FADE_OUT_DEFAULT,
  bounce: 0,
  bgDim: 0,
  palette: true,
  invertEvery: 6,
  warp: 0,
  zoom: 0,
  hud: 60,
  fractal: ILHAM_V2_RIDGES,
};

export const RIRI_V2_BIG_SWATCHES: ReadonlyArray<{ label: string; color: string }> = [
  { label: 'Steel blue', color: '#4E7396' },
  { label: 'Ice', color: '#7F9FB8' },
  { label: 'Deep blue', color: '#2F5C9E' },
  { label: 'Violet', color: '#6E5A9E' },
  { label: 'Rose', color: '#9E5A78' },
  { label: 'Silver', color: '#8A8F99' },
];

export const ILHAM_FX_ACCENT_SWATCHES: ReadonlyArray<{ label: string; color: string }> = [
  { label: 'Blue', color: '#2F7BFF' },
  { label: 'Purple', color: '#A64DFF' },
  { label: 'Pink', color: '#FF4FA3' },
  { label: 'Red', color: '#FF3B3B' },
  { label: 'Gold', color: '#FFB238' },
  { label: 'Green', color: '#2FE08A' },
  { label: 'Cyan', color: '#2FD6FF' },
  { label: 'White', color: '#F2F2F2' },
];

const HEX6 = /^#[0-9a-fA-F]{6}$/;
const clampN = (v: unknown, lo: number, hi: number, d: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.max(lo, Math.min(hi, n));
};

/** Fade-out seconds clamped to 0..0.8 (non-numbers fall back to `d`), rounded to 0.01 s. */
export function clampFadeOut(v: unknown, d: number = V1_FADE_OUT_DEFAULT): number {
  return Math.round(clampN(v, 0, FX_FADE_OUT_MAX, d) * 100) / 100;
}

/**
 * Before the ridges were unified (2026-12-20), ilham v1 glow (and plain ilham v1's unused copy, and
 * ilham v2 after its ridge Reset) stored the old diagonal "add" streaks (FRACTAL_RIDGES_DEFAULTS), and
 * ilham v2 its difference-blend hairlines. A saved set that still equals either was never tuned by the
 * user, so it moves to the shared ilham ridges (keeping only on/off and a line width). Any other saved
 * values are the user's own and are kept.
 */
export function isOldV1RidgeDefaults(raw: unknown, styleId: unknown): boolean {
  if (styleId !== 'ilham-v1' && styleId !== 'ilham-v1-glow' && styleId !== 'ilham-v2') return false;
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as Record<string, unknown>;
  const same = (d: Record<string, unknown>) => Object.keys(d).every((k) => k === 'enabled' || k === 'width' || r[k] === undefined || r[k] === d[k]);
  return same(FRACTAL_RIDGES_DEFAULTS as unknown as Record<string, unknown>) || same(OLD_ILHAM_V2_RIDGES as unknown as Record<string, unknown>);
}

/** The Fractal Ridges defaults of a style (ilham v1, ilham v1 glow and ilham v2 share one set). */
export function ridgeDefaultsFor(styleId: unknown): FractalRidgesSettings {
  return styleId === 'riri-v2' ? RIRI_V2_RIDGES : styleId === 'ilham-v1' || styleId === 'ilham-v1-glow' || styleId === 'ilham-v2' ? ILHAM_RIDGES : FRACTAL_RIDGES_DEFAULTS;
}

/** Styles drawn by ilhamFxRenderer. */
export function isIlhamFxStyle(id: unknown): id is 'ilham-v1-glow' | 'ilham-v2' | 'riri-v2' {
  return id === 'ilham-v1-glow' || id === 'ilham-v2' || id === 'riri-v2';
}

export function ilhamFxSettings(style: Pick<LyricStyleConfig, 'animationStyle' | 'ilhamFx'> | null | undefined): IlhamFxSettings {
  const d =
    style?.animationStyle === 'riri-v2' ? RIRI_V2_DEFAULTS : style?.animationStyle === 'ilham-v2' ? ILHAM_V2_NEW_DEFAULTS : ILHAM_V1_GLOW_DEFAULTS;
  let r = (style?.ilhamFx ?? {}) as Partial<IlhamFxSettings>;
  if (style?.animationStyle === 'ilham-v2') {
    // Settings saved by the old flower ilham v2 (no HUD key) belong to a different style: start fresh,
    // keeping only a moving background the user picked.
    if (r.hud === undefined) r = { bgMediaId: r.bgMediaId, bgMediaKind: r.bgMediaKind, bgMediaName: r.bgMediaName };
    // The first rebuild saved its ridges switched off; the ridges are part of the look now.
    const fr = r.fractal as Partial<FractalRidgesSettings> | undefined;
    if (fr && fr.enabled === false && fr.blend !== 'difference' && fr.blend !== 'contrast') r = { ...r, fractal: undefined };
  }
  r = migrateStillMotion(r, style?.animationStyle);
  const hex = (v: unknown, def: string) => (typeof v === 'string' && HEX6.test(v.trim()) ? v.trim().toUpperCase() : def);
  return {
    textColor: hex(r.textColor, d.textColor),
    accentColor: hex(r.accentColor, d.accentColor),
    glow: clampN(r.glow, 0, 100, d.glow),
    glowSize: clampN(r.glowSize, 0, 100, d.glowSize),
    expand: clampN(r.expand, 0, 100, d.expand),
    speed: clampN(r.speed, 50, 200, d.speed),
    ridges: clampN(r.ridges, 0, 100, d.ridges),
    particles: clampN(r.particles, 0, 100, d.particles),
    float: clampN(r.float, 0, 100, d.float),
    fadeOut: clampFadeOut(r.fadeOut, d.fadeOut),
    bgDim: clampN(r.bgDim, 0, 100, d.bgDim),
    bgDesat: clampN(r.bgDesat, 0, 100, d.bgDesat),
    palette: typeof r.palette === 'boolean' ? r.palette : d.palette,
    invertEvery: Math.round(clampN(r.invertEvery, 0, 12, d.invertEvery)),
    warp: clampN(r.warp, 0, 100, d.warp),
    zoom: clampN(r.zoom, 0, 100, d.zoom),
    hud: clampN(r.hud, 0, 100, d.hud),
    bounce: clampN(r.bounce, 0, 100, d.bounce),
    fractal: !r.fractal
      ? d.fractal
      : isLegacyFractalRidges(r.fractal) || isOldV1RidgeDefaults(r.fractal, style?.animationStyle)
        ? normalizeFractalRidges({ ...d.fractal, enabled: typeof r.fractal.enabled === 'boolean' ? r.fractal.enabled : d.fractal.enabled, width: (r.fractal as Partial<FractalRidgesSettings>).width ?? d.fractal.width })
        : normalizeFractalRidges({ ...d.fractal, ...r.fractal }),
    bgMediaId: typeof r.bgMediaId === 'string' ? r.bgMediaId.slice(0, 80) : '',
    bgMediaKind: r.bgMediaKind === 'video' || r.bgMediaKind === 'gif' ? r.bgMediaKind : '',
    bgMediaName: typeof r.bgMediaName === 'string' ? r.bgMediaName.slice(0, 120) : '',
    textColors: normalizeColorList(r.textColors, d.textColors),
    colorOrder: r.colorOrder === 'random' ? 'random' : r.colorOrder === 'order' ? 'order' : d.colorOrder,
    bgColor: typeof r.bgColor === 'string' && HEX6.test(r.bgColor.trim()) ? r.bgColor.trim().toUpperCase() : d.bgColor,
    bgMotion: clampN(r.bgMotion, 0, 100, d.bgMotion),
    motionRev: FX_MOTION_REV,
  };
}

/**
 * Settings revision written by every save. Rev 2 (2026-12-20): ilham v2's lyrics and ilham v1
 * glow's float are still by default.
 */
export const FX_MOTION_REV = 2;

/**
 * The motion defaults before rev 2: a set saved earlier that still holds one of these values never
 * moved that slider (the inspector saves the whole set on any edit), so it takes the new still
 * default. A value the user picked is kept; sets saved from rev 2 on are never touched.
 */
export const FX_OLD_MOTION_DEFAULTS = {
  'ilham-v2': { expand: 50, bounce: 60, zoom: 50, warp: 50 },
  'ilham-v1-glow': { float: 50 },
} as const;

export function migrateStillMotion(r: Partial<IlhamFxSettings>, styleId: unknown): Partial<IlhamFxSettings> {
  if (!r || typeof r !== 'object') return r;
  if (typeof r.motionRev === 'number' && r.motionRev >= FX_MOTION_REV) return r;
  const old = styleId === 'ilham-v2' || styleId === 'ilham-v1-glow' ? FX_OLD_MOTION_DEFAULTS[styleId] : null;
  if (!old) return r;
  const out: Record<string, unknown> = { ...r };
  for (const [k, v] of Object.entries(old)) if (out[k] === v) delete out[k];
  return out as Partial<IlhamFxSettings>;
}

/** Most colours the ilham v2 text cycle can hold. */
export const FX_MAX_TEXT_COLORS = 12;

/** A clean colour list: valid #RRGGBB only, upper case, at most FX_MAX_TEXT_COLORS; empty → `d`. */
export function normalizeColorList(v: unknown, d: ReadonlyArray<string>): string[] {
  if (!Array.isArray(v)) return [...d];
  const out = v
    .filter((c): c is string => typeof c === 'string' && HEX6.test(c.trim()))
    .map((c) => c.trim().toUpperCase())
    .slice(0, FX_MAX_TEXT_COLORS);
  return out.length ? out : [...d];
}

function mixHex(a: string, b: string, k: number): string {
  const p = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16);
  const c = [1, 3, 5].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * k));
  return `#${c.map((x) => Math.max(0, Math.min(255, x)).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/**
 * What a colour combo (background + text colour, as on the classic styles) sets on an fx style:
 * the text colour, the style's background colour, and for riri v2 a big-copy colour between the two
 * so the huge background words sit in the same family.
 */
export function fxColorComboPatch(styleId: unknown, bg: string, fg: string): Partial<IlhamFxSettings> {
  const B = HEX6.test(bg) ? bg.toUpperCase() : '#000000';
  const F = HEX6.test(fg) ? fg.toUpperCase() : '#FFFFFF';
  const patch: Partial<IlhamFxSettings> = { textColor: F, bgColor: B };
  if (styleId === 'riri-v2') patch.accentColor = mixHex(B, F, 0.45);
  if (styleId === 'ilham-v1-glow') patch.accentColor = mixHex(F, B, 0.25);
  return patch;
}

// ---------------------------------------------------------------------------------------------
// Words, phrases, rows
// ---------------------------------------------------------------------------------------------

export interface FxToken {
  text: string;
  /** The word as it finally reads while a word finisher shows part of it (layout only). */
  layout?: string;
  start: number;
  end: number;
}

/** Timed words of a line (word timing when the line has it, else spread evenly). */
export function fxTokens(line: LyricLine): FxToken[] {
  const s = Number.isFinite(line.start) ? line.start : 0;
  const e = Number.isFinite(line.end) && line.end > s ? line.end : s + 0.5;
  const words = Array.isArray(line.words)
    ? line.words.filter((w) => w && String(w.text || '').trim() && Number.isFinite(w.start))
    : [];
  if (words.length) {
    return words.map((w) => ({
      text: String(w.text).trim(),
      ...(w.layoutText && String(w.layoutText).trim() !== String(w.text).trim() ? { layout: String(w.layoutText).trim() } : {}),
      start: w.start,
      end: Number.isFinite(w.end) && w.end >= w.start ? w.end : w.start + 0.3,
    }));
  }
  const parts = String(line.text || '').split(/\s+/).filter(Boolean);
  const span = Math.max(0.05, e - s) / Math.max(1, parts.length);
  return parts.map((text, i) => ({ text, start: s + i * span, end: s + (i + 1) * span }));
}

/**
 * v1 split: index of the first bottom-row word. Phrases of one or two short words, or under 12
 * characters, stay on one row (returns tokens.length). Otherwise the split that best balances the
 * two rows (character difference + 2 × word-count difference), preferring the earlier split on a tie
 * ("BUT I'D | RATHER", "AND I COULD | SAY I WANT YOU", "THE KIND THAT | MAKES YOU WEAK").
 */
export function splitV1Rows(words: string[]): number {
  const n = words.length;
  const chars = words.join(' ').length;
  if (n < 2 || (n === 2 && chars < 12) || chars < 12) return n;
  let best = n;
  let bestDiff = Infinity;
  for (let k = 1; k < n; k++) {
    const top = words.slice(0, k).join(' ').length;
    const bot = words.slice(k).join(' ').length;
    // characters balance first, word counts break near-ties ("CAUSE YOU'VE GOT | A HOLD OF ME")
    const diff = Math.abs(top - bot) + 2 * Math.abs(k - (n - k));
    if (diff < bestDiff - 1e-9) {
      bestDiff = diff;
      best = k;
    }
  }
  return best;
}

/** Greedy wrap into rows no wider than `maxWidth` (v2 left column). Never leaves a row empty. */
export function wrapRows(words: string[], measure: (s: string) => number, maxWidth: number): number[][] {
  const rows: number[][] = [];
  let cur: number[] = [];
  let curText = '';
  words.forEach((w, i) => {
    const next = curText ? `${curText} ${w}` : w;
    if (cur.length && measure(next) > maxWidth) {
      rows.push(cur);
      cur = [i];
      curText = w;
    } else {
      cur.push(i);
      curText = next;
    }
  });
  if (cur.length) rows.push(cur);
  return rows;
}

/** v2: target row length in em of the squeezed font (fitted to the reference's own wraps). */
export const V2_ROW_EM = 4.75;

/**
 * v2 wrap, fitted to the reference: the row count is ceil(total / 4.75 em) ("Oh, you're my
 * everything" 9.3 em → 2 rows, "Infect me with your loving" 9.9 em → 3), then the split that keeps
 * rows even and bottom-heavy (a row longer than the one below costs extra), so it reads
 * "Oh, you're / my everything", "For you, / i'll risk it all", "Somebody / could feel / like this".
 * `widths` are the word widths, `spaceW` a space, `em` the font size; returns rows of word indices.
 */
export function balanceRows(widths: number[], spaceW: number, em: number, maxRowWidth = Infinity): number[][] {
  const n = widths.length;
  if (!n) return [];
  const total = widths.reduce((a, b) => a + b, 0) + spaceW * (n - 1);
  let k = Math.max(1, Math.ceil(total / (V2_ROW_EM * em) - 0.02));
  k = Math.min(n, Math.max(k, Math.ceil(total / Math.max(1, maxRowWidth) - 0.02)));
  if (k === 1) return [widths.map((_, i) => i)];
  const rowW = (a: number, b: number) => {
    let w = 0;
    for (let i = a; i < b; i++) w += widths[i];
    return w + spaceW * (b - a - 1);
  };
  let best: number[] | null = null;
  let bestCost = Infinity;
  // enumerate split points (n is a lyric line: small)
  const cuts: number[] = [];
  const walk = (from: number, left: number) => {
    if (left === 1) {
      const bounds = [0, ...cuts, n];
      const ws = bounds.slice(1).map((b, i) => rowW(bounds[i], b));
      const mean = ws.reduce((a, b) => a + b, 0) / ws.length;
      let cost = 0;
      for (let i = 0; i < ws.length; i++) {
        cost += Math.abs(ws[i] - mean);
        if (i < ws.length - 1) cost += Math.max(0, ws[i] - ws[i + 1]) * 1.0;
        if (ws[i] > maxRowWidth) cost += (ws[i] - maxRowWidth) * 10;
      }
      if (cost < bestCost - 1e-9) {
        bestCost = cost;
        best = [...cuts];
      }
      return;
    }
    for (let c = from + 1; c <= n - left + 1; c++) {
      cuts.push(c);
      walk(c, left - 1);
      cuts.pop();
    }
  };
  if (n > 16) {
    // very long line: greedy fallback
    const out: number[][] = [];
    let cur: number[] = [];
    let w = 0;
    const target = total / k;
    widths.forEach((ww, i) => {
      if (cur.length && w + spaceW + ww > target * 1.08) {
        out.push(cur);
        cur = [];
        w = 0;
      }
      w += (cur.length ? spaceW : 0) + ww;
      cur.push(i);
    });
    if (cur.length) out.push(cur);
    return out;
  }
  walk(0, k);
  const bounds = [0, ...(best ?? []), n];
  return bounds.slice(1).map((b, i) => Array.from({ length: b - bounds[i] }, (_, j) => bounds[i] + j));
}

export interface FxPhrase {
  lineIndex: number;
  start: number;
  /** When the phrase is fully gone. */
  goneAt: number;
  /** 0 visible … 1 gone (exit animation progress over FX_EXIT_SEC). */
  exitT: number;
  /** Seconds left until the phrase is gone (Infinity when not visible). */
  timeLeft: number;
  visible: boolean;
}

/** Exit (accelerating spread, then a cut) duration, measured on the reference: ~0.4 s. */
export const FX_EXIT_SEC = 0.35;
/** A phrase lingers this long after its last word when nothing follows straight away. */
export const FX_HOLD_SEC = 0.6;
/** The reference leaves the frame empty for ~0.2 s (6–7 frames) between phrases. */
export const FX_PHRASE_GAP_SEC = 0.2;

/** The phrase on screen at `t` (the last line that has started), with its exit progress. */
export function findFxPhrase(lines: LyricLine[], t: number): FxPhrase {
  const none: FxPhrase = { lineIndex: -1, start: 0, goneAt: 0, exitT: 1, timeLeft: Infinity, visible: false };
  if (!Array.isArray(lines) || !lines.length || !Number.isFinite(t)) return none;
  let idx = -1;
  let bestStart = -Infinity;
  let nextStart = Infinity;
  for (let i = 0; i < lines.length; i++) {
    const ls = lines[i]?.start;
    if (!Number.isFinite(ls)) continue;
    if (ls <= t) {
      if (ls >= bestStart) {
        bestStart = ls;
        idx = i;
      }
    } else if (ls < nextStart) nextStart = ls;
  }
  if (idx < 0) return none;
  const line = lines[idx];
  const toks = fxTokens(line);
  const lastWordEnd = toks.length ? Math.max(...toks.map((k) => k.end)) : line.start + 0.5;
  const lastWordStart = toks.length ? Math.max(...toks.map((k) => k.start)) : line.start;
  const end = Math.max(Number.isFinite(line.end) ? line.end : 0, lastWordEnd);
  let cut = Infinity;
  if (Number.isFinite(nextStart)) {
    // Leave a short empty gap before the next phrase, unless that would cut the last word short.
    cut = nextStart - FX_PHRASE_GAP_SEC;
    if (cut < lastWordStart + 0.35) cut = nextStart - 0.02;
  }
  const goneAt = Math.min(cut, end + FX_HOLD_SEC);
  if (t >= goneAt) return { lineIndex: idx, start: bestStart, goneAt, exitT: 1, timeLeft: 0, visible: false };
  const exitDur = Math.min(FX_EXIT_SEC, Math.max(0.04, (goneAt - bestStart) * 0.3));
  const exitT = Math.max(0, Math.min(1, (t - (goneAt - exitDur)) / exitDur));
  return { lineIndex: idx, start: bestStart, goneAt, exitT, timeLeft: goneAt - t, visible: true };
}

// ---------------------------------------------------------------------------------------------
// v1 motion curves (all closed-form in time: smooth at any frame rate, no stepping)
// ---------------------------------------------------------------------------------------------

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};
/** 1 − e^(−x/τ), 0 for x ≤ 0. */
const rise = (x: number, tau: number) => (x <= 0 ? 0 : 1 - Math.exp(-x / tau));

/** Smootherstep 0..1 (zero speed and zero acceleration at both ends). */
export function smootherStep(v: number): number {
  const x = clamp01(v);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/**
 * Text expand timing shared by ilham v1 glow and ilham v2: the phrase lands and holds still for
 * `hold` seconds, then the words expand on a smooth ease-in / ease-out over `dur` seconds and stop.
 * No continuous growth and no pop at the start (zero speed when the expand begins and ends).
 */
export const FX_EXPAND = { hold: 0.3, dur: 1.1 } as const;

/** 0..1 expand progress `age` seconds into a phrase: 0 during the hold, eased to 1, then still. */
export function fxExpandProgress(age: number): number {
  if (!(age > FX_EXPAND.hold)) return 0;
  if (age >= FX_EXPAND.hold + FX_EXPAND.dur) return 1;
  return smootherStep((age - FX_EXPAND.hold) / FX_EXPAND.dur);
}

/**
 * v1 letter spacing (em): `base` while the phrase holds, then opens by `amount` (at expand 60, the
 * reference) on the hold-then-ease curve and stays put.
 */
export const V1_TRACK = { base: -0.07, amount: 0.24 } as const;
/** Exit spread: up to +0.1 em, growing exponentially (τ 0.11 s) into the cut. */
export const V1_EXIT_TRACK = { amount: 0.1, tau: 0.11 } as const;

/** 0..1 opening curve of a v1 phrase (same as fxExpandProgress). */
export function v1ExpandIn(age: number): number {
  return fxExpandProgress(age);
}

/** 0..1 exit spread over the last FX_EXIT_SEC before the phrase leaves (0 before the window). */
export function v1ExpandOut(timeLeft: number): number {
  if (!Number.isFinite(timeLeft) || timeLeft >= FX_EXIT_SEC) return 0;
  const E = V1_EXIT_TRACK;
  const z = Math.exp(-FX_EXIT_SEC / E.tau);
  return (Math.exp(-Math.max(0, timeLeft) / E.tau) - z) / (1 - z);
}

/**
 * Letter spacing (em) of a v1 phrase `age` seconds after it starts, at expand 0..100 (60 = the
 * reference amount). Hold ~0.3 s, eased expand ~1.1 s, still; then over the last FX_EXIT_SEC the
 * letters spread out as the phrase leaves (v1ExpandOut). Continuous everywhere.
 */
export function v1Tracking(age: number, expand: number, timeLeft = Infinity): number {
  const k = Math.max(0, Math.min(100, expand)) / 60;
  const T = V1_TRACK;
  const base = T.base + T.amount * fxExpandProgress(age);
  return base * k + V1_EXIT_TRACK.amount * v1ExpandOut(timeLeft) * Math.max(0.3, k);
}

/** ilham v2 letter spacing (em): base, plus `amount` at Text expand 50 (scales 0..2x for 0..100). */
export const ILHAM_V2_TRACK = { base: 0.005, amount: 0.2, max: 0.6 } as const;

/** ilham v2 letter spacing (em) `age` seconds into a phrase: hold, eased expand, then still. */
export function ilhamV2Tracking(age: number, expand: number): number {
  const k = Math.max(0, Math.min(100, Number.isFinite(expand) ? expand : 50)) / 50;
  const T = ILHAM_V2_TRACK;
  return Math.min(T.max, T.base + T.amount * k * fxExpandProgress(age));
}

/**
 * Phrase exit opacity: 1 until `fadeOut` seconds before the phrase leaves, then eases to 0
 * (smoothstep). fadeOut 0 = a hard cut, like the earlier versions.
 */
export function fxFadeOutAlpha(timeLeft: number, fadeOut: number): number {
  if (!Number.isFinite(timeLeft)) return 1;
  if (timeLeft <= 0) return 0;
  const f = clampFadeOut(fadeOut, 0);
  if (f <= 0) return 1;
  return smooth(timeLeft / f);
}

/**
 * The reference's float, measured by tracking the white row's centre and tilt on all 589 frames
 * that show it (1280x720 @ 30 fps), each fitted with one sinusoid on the media clock (continuous
 * across phrases): amplitude in frame heights (rot in radians), period in seconds, phase in
 * radians (value = amp · sin(2πt/period + phase)). R²: y 0.79, x 0.88, rot 0.81.
 */
export const V1_FLOAT = {
  y: { amp: 9.726 / 720, period: 0.835, phase: -0.596 },
  x: { amp: 4.689 / 720, period: 1.001, phase: -0.603 },
  rot: { amp: (0.678 * Math.PI) / 180, period: 2.002, phase: 2.916 },
} as const;

export interface V1FloatPose {
  /** Offsets in frame heights (+y down). */
  dx: number;
  dy: number;
  /** Radians, clockwise on screen. */
  rot: number;
}

/** v1 block pose at media time `t` for Float / sway 0..100 (50 = the reference, 0 = still). */
export function v1FloatPose(t: number, amount: number): V1FloatPose {
  const k = Math.max(0, Math.min(100, Number.isFinite(amount) ? amount : 0)) / 50;
  if (k <= 0 || !Number.isFinite(t)) return { dx: 0, dy: 0, rot: 0 };
  const f = (c: { amp: number; period: number; phase: number }) => k * c.amp * Math.sin((2 * Math.PI * t) / c.period + c.phase);
  return { dx: f(V1_FLOAT.x), dy: f(V1_FLOAT.y), rot: f(V1_FLOAT.rot) };
}

export interface FxWordLook {
  /** 0..1 opacity. */
  alpha: number;
  /** 0..1: 0 = landing colour, 1 = final colour. */
  color: number;
  /** 0..1 blur while landing / leaving. */
  blur: number;
  /** 0..1 glow amount. */
  glow: number;
}

/**
 * v1 top-row word, measured on the reference (core colour of "I'D" per frame at 30 fps): it lands
 * in the accent colour at ~half opacity and turns white along 1 − e^(−age/0.07)
 * ((132,181,254) → (168,210,255) → (191,226,255) → (218,241,255) → (240,252,255) for blue).
 */
export function v1TopWordLook(age: number): FxWordLook {
  if (age < 0) return { alpha: 0, color: 0, blur: 1, glow: 0 };
  // smooth eased fade-in (2026-12-20 request; the reference's near-instant 0.02 s landing read as a pop)
  const alpha = wordFadeAlpha(age);
  const color = rise(age - 0.012, 0.07);
  return { alpha, color, blur: 0.35 * wordFadeIn(age).blur, glow: (1 - 0.55 * color) * alpha };
}

/**
 * v1 bottom-row word: lands deep and saturated ((24,51,103) → (9,66,175) → (9,90,253) at 30 fps),
 * is at full strength after ~0.1 s, then keeps warming towards the accent over ~0.4 s.
 */
export function v1BottomWordLook(age: number): FxWordLook {
  if (age < 0) return { alpha: 0, color: 0, blur: 1, glow: 0 };
  const alpha = wordFadeAlpha(age);
  return { alpha, color: rise(age - 0.03, 0.16), blur: 0.3 * wordFadeIn(age).blur, glow: rise(age, 0.06) * alpha };
}

/** v2 word: grey at ~45 % then white after ~0.25 s. */
export function v2WordLook(age: number): FxWordLook {
  if (age < 0) return { alpha: 0, color: 0, blur: 1, glow: 0 };
  const p = 1 - Math.pow(1 - clamp01(age / 0.26), 3);
  return { alpha: wordFadeAlpha(age), color: p, blur: 0.35 * (1 - p), glow: p };
}

/**
 * v1 colour-row particles (deterministic, on the media clock so they never jump between phrases):
 * soft light blobs ~0.2–0.5 em that drift right through the glyphs and breathe, plus fine specks
 * that twinkle. Positions are in em relative to the row's left edge / cap top; `spanEm` is the
 * row width in em. `amount` 0..100 (60 = reference).
 */
export interface FxParticle {
  x: number;
  y: number;
  r: number;
  alpha: number;
  speck: boolean;
}

export function v1Particles(t: number, spanEm: number, amount: number, seed = 0): FxParticle[] {
  if (amount <= 0 || !(spanEm > 0)) return [];
  const k = Math.min(100, amount) / 60;
  const out: FxParticle[] = [];
  const span = spanEm + 1.2;
  const blobs = Math.max(1, Math.round(spanEm * 1.15 * Math.min(1.6, k)));
  for (let i = 0; i < blobs; i++) {
    const h = (n: number) => fxHash(seed * 131 + i, n + 11);
    const vx = 0.35 + 0.55 * h(2); // em / s, drifting right
    const x = ((h(1) * span + vx * t) % span) - 0.6;
    const y = 0.15 + 0.7 * h(3) + 0.12 * Math.sin(t * (0.6 + 0.9 * h(4)) + h(5) * 6.283);
    const r = 0.17 + 0.3 * h(6);
    const breathe = 0.55 + 0.45 * Math.sin(t * (1.1 + 1.6 * h(7)) + h(8) * 6.283);
    out.push({ x, y, r, alpha: Math.min(1, (0.3 + 0.3 * h(9)) * breathe * Math.min(1.4, k)), speck: false });
  }
  const specks = Math.round(spanEm * 5 * Math.min(1.6, k));
  for (let i = 0; i < specks; i++) {
    const h = (n: number) => fxHash(seed * 977 + i, n + 51);
    const vx = 0.1 + 0.25 * h(2);
    const vy = -(0.05 + 0.12 * h(3));
    const x = ((h(1) * span + vx * t) % span) - 0.6;
    const y = ((((h(4) + vy * t) % 1) + 1) % 1) * 1.1 - 0.05;
    const tw = Math.max(0, Math.sin(t * (2.2 + 3.5 * h(5)) + h(6) * 6.283));
    out.push({ x, y, r: 0.012 + 0.02 * h(7), alpha: Math.min(1, tw * tw * (0.5 + 0.5 * h(8)) * Math.min(1.3, k)), speck: true });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Procedural fractal ridges
// ---------------------------------------------------------------------------------------------

export function fxHash(a: number, b = 0, c = 0): number {
  let h = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ ((b | 0) + 0x632be5ab), 0xc2b2ae35);
  h = Math.imul(h ^ ((c | 0) + 0x27d4eb2f), 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return ((h >>> 0) % 1000003) / 1000003;
}

/** Smooth 1D value noise in [-1, 1]. */
export function noise1(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  const a = fxHash(i, seed) * 2 - 1;
  const b = fxHash(i + 1, seed) * 2 - 1;
  return a + (b - a) * u;
}

/** Ridged multifractal (1 − |noise|, squared, 4 octaves) in [0, 1]: sharp crests, soft valleys. */
export function ridgedFbm(x: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  let weight = 1;
  for (let o = 0; o < octaves; o++) {
    let n = 1 - Math.abs(noise1(x * freq, seed + o * 131));
    n *= n;
    n *= weight;
    weight = clamp01(n * 2);
    sum += n * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return sum / norm;
}

/** Plain fbm in [-1, 1] (meander of a ridge seam). */
export function fbm1(x: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += noise1(x * freq, seed + o * 71) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

export interface FxRidge {
  /** Stable id (seed). */
  seed: number;
  /** Horizontal position of the seam in the text block, 0..1 of its width. */
  u: number;
  /** 0..1 envelope strength right now. */
  strength: number;
  /** Seconds since the ridge was born (drives its fractal evolution). */
  age: number;
}

/**
 * The ridges alive at `t` for a phrase that started at `phraseStart` (index `lineIndex`).
 * Each phrase gets 1–2 seams at seeded moments (0.25–1.1 s in), each lasting 0.6–1.6 s with
 * smooth 0.15 s fades, at seeded positions across the block. `amount` 0 disables them.
 */
export function fxRidgesAt(lineIndex: number, phraseStart: number, t: number, amount: number): FxRidge[] {
  if (amount <= 0 || lineIndex < 0) return [];
  const out: FxRidge[] = [];
  const count = amount >= 70 ? 2 : fxHash(lineIndex, 7) < 0.35 + amount / 200 ? (fxHash(lineIndex, 8) < amount / 100 ? 2 : 1) : 1;
  for (let k = 0; k < count; k++) {
    const seed = lineIndex * 17 + k * 5 + 3;
    const born = phraseStart + 0.25 + fxHash(seed, 1) * 0.85 + k * 0.45;
    const life = 0.6 + fxHash(seed, 2) * 1.0;
    const age = t - born;
    if (age < 0 || age > life) continue;
    const env = smooth(age / 0.15) * smooth((life - age) / 0.2);
    out.push({ seed, u: 0.12 + fxHash(seed, 3) * 0.76, strength: env * Math.min(1, amount / 55), age });
  }
  return out;
}

/**
 * Horizontal displacement (px) of the ridge at vertical position `y` (0..1 down the band) and
 * horizontal offset `dx` (px) from the seam centre, for a seam `widthPx` wide. A derivative-of-
 * gaussian profile pulls pixels into the seam from both sides (the thin sliced look), modulated
 * along the seam by a ridged fractal so it breaks into crests and gaps.
 */
export function ridgeDisplacement(ridge: FxRidge, y: number, dx: number, widthPx: number): number {
  const s = dx / Math.max(1, widthPx);
  const prof = s * Math.exp(-s * s * 0.9) * 1.6;
  const along = ridgedFbm(y * 3.2 + ridge.age * 0.9, ridge.seed);
  const amp = widthPx * 1.3 * (0.35 + along * 1.2);
  return -prof * amp * ridge.strength;
}

/** Seam meander: horizontal offset (px) of the seam centre at vertical position `y` (0..1). */
export function ridgeMeander(ridge: FxRidge, y: number, widthPx: number): number {
  return fbm1(y * 2.6 + ridge.age * 1.3, ridge.seed + 999) * widthPx * 1.4;
}

// ---------------------------------------------------------------------------------------------
// v2 motion
// ---------------------------------------------------------------------------------------------

export interface V2BouncePose {
  /** Translation: tx in frame widths, ty in frame heights. */
  tx: number;
  ty: number;
  /** Rotations in radians: rotX tilt (pitch), rotY side-to-side turn (yaw), rotZ roll. */
  rotX: number;
  rotY: number;
  rotZ: number;
  /** Uniform scale (a gentle breathe). */
  scale: number;
}

/** Seconds of media time over which the bounce eases in from rest at the start of the video. */
export const V2_BOUNCE_EASE_IN = 0.8;

/**
 * ilham v2 lyric motion: the smooth bounce with side-to-side sway, tilt and roll the style had
 * before the measured two-beat rework (bounce 0..100, 60 = that look; speed 50..200 %). Sums of
 * incommensurate sines on the media clock, so it is smooth at any frame rate, never visibly loops
 * and never jitters; the amplitude eases in (smootherstep) over the first V2_BOUNCE_EASE_IN s so the
 * motion starts from rest. bob ±3 % H at ~0.73 s, sway ±1.7 % W at ~1.1 s, turn ±11°, tilt ±6°,
 * roll ±2.5°.
 */
export function v2BouncePose(t: number, bounce: number, speed = 100): V2BouncePose {
  const T0 = Number.isFinite(t) ? Math.max(0, t) : 0;
  const amt = Number.isFinite(bounce) ? Math.max(0, Math.min(100, bounce)) : 0;
  const m = (amt / 60) * smootherStep(T0 / V2_BOUNCE_EASE_IN);
  if (m <= 0) return { tx: 0, ty: 0, rotX: 0, rotY: 0, rotZ: 0, scale: 1 };
  const sp = Math.max(50, Math.min(200, Number.isFinite(speed) ? speed : 100)) / 100;
  const T = T0 * sp;
  const deg = Math.PI / 180;
  const w = (p: number, ph: number) => Math.sin((2 * Math.PI * T) / p + ph);
  return {
    tx: m * 0.017 * (0.75 * w(1.1, 0.4) + 0.25 * w(2.9, 1.7)),
    ty: m * 0.03 * (0.8 * w(0.73, 0) + 0.2 * w(1.9, 2.1)),
    rotY: m * 11 * deg * (0.7 * w(1.45, 0.9) + 0.3 * w(3.3, 0.2)),
    rotX: m * 6 * deg * (0.7 * w(1.17, 2.4) + 0.3 * w(2.6, 1.1)),
    rotZ: m * 2.5 * deg * (0.6 * w(1.9, 0.3) + 0.4 * w(4.1, 2.8)),
    scale: 1 + m * 0.025 * w(2.1, 0.7),
  };
}

/**
 * Projects a point (x, y) given relative to the pivot (pixels) through the bounce pose: roll, then
 * tilt, then turn, with a perspective divide at `focal` pixels. Returns the offset from the pivot.
 */
export function projectBounce(p: V2BouncePose, x: number, y: number, focal: number): [number, number] {
  let X = x * p.scale;
  let Y = y * p.scale;
  let Z = 0;
  const cZ = Math.cos(p.rotZ), sZ = Math.sin(p.rotZ);
  const cX = Math.cos(p.rotX), sX = Math.sin(p.rotX);
  const cY = Math.cos(p.rotY), sY = Math.sin(p.rotY);
  let x1 = X * cZ - Y * sZ;
  let y1 = X * sZ + Y * cZ;
  X = x1;
  Y = y1;
  y1 = Y * cX - Z * sX;
  let z1 = Y * sX + Z * cX;
  Y = y1;
  Z = z1;
  x1 = X * cY + Z * sY;
  z1 = -X * sY + Z * cY;
  X = x1;
  Z = z1;
  const k = focal / Math.max(focal * 0.2, focal + Z);
  return [X * k, Y * k];
}

/**
 * The v2 text motion, measured on the reference (white lotus clip, 1280x720 @ 30 fps): the text
 * block was tracked frame by frame (ECC homography, 700+ frames over 12 phrases), each frame's
 * homography decomposed around the block centre in units of the frame height, and each parameter
 * fitted with the same two periods on the media clock (continuous across phrases):
 *   A = 0.7411 s (vertical bob) and B = 1.1323 s (perspective turn, sway, roll and shear),
 * fundamental and 2nd harmonic. Per parameter: [A1 sin, A1 cos, A2 sin, A2 cos, B1 sin, B1 cos,
 * B2 sin, B2 cos]. tx / ty in frame heights, sx / sy scale offsets, rz radians, k shear,
 * gx / gy projective terms (per frame height). R² of the fit: ty 0.92, tx 0.76, sx 0.71.
 */
export const V2_MOTION = {
  periods: [0.7411, 1.1323] as const,
  tx: [-0.00031, -0.00004, 0.00015, 0.00004, -0.00924, 0.00769, -0.00023, 0.00044],
  ty: [-0.01444, 0.01077, 0.00019, 0.00019, -0.01138, -0.00058, 0.00005, -0.00000],
  sx: [0.00002, -0.00095, 0.00149, -0.00054, -0.03630, -0.02179, -0.00228, -0.00191],
  sy: [-0.00945, -0.00109, 0.00128, 0.00191, 0.02257, 0.01346, 0.00585, 0.00050],
  rz: [0.00267, -0.00076, 0.00106, 0.00022, -0.01647, -0.01428, -0.00235, -0.00437],
  k: [0.00090, -0.00037, 0.00216, 0.00194, 0.04439, 0.02748, 0.00811, -0.00112],
  gx: [0.00094, 0.01249, -0.00260, -0.00037, -0.02276, 0.04649, 0.00110, -0.00379],
  gy: [-0.00197, 0.01690, -0.00886, -0.01238, 0.05896, -0.23190, -0.02377, 0.00700],
} as const;

export interface V2Pose {
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  rz: number;
  k: number;
  gx: number;
  gy: number;
}

const V2_KEYS = ['tx', 'ty', 'sx', 'sy', 'rz', 'k', 'gx', 'gy'] as const;

/** The reference's text pose at media time `t` (seconds). Smooth, deterministic, never loops visibly. */
export function v2Pose(t: number): V2Pose {
  const T = Number.isFinite(t) ? t : 0;
  const trig: number[] = [];
  for (const per of V2_MOTION.periods) {
    for (let h = 1; h <= 2; h++) {
      const w = (2 * Math.PI * h * T) / per;
      trig.push(Math.sin(w), Math.cos(w));
    }
  }
  const out = {} as Record<(typeof V2_KEYS)[number], number>;
  for (const key of V2_KEYS) {
    const c = V2_MOTION[key];
    let v = 0;
    for (let i = 0; i < 8; i++) v += c[i] * trig[i];
    out[key] = v;
  }
  return { ...out, sx: 1 + out.sx, sy: 1 + out.sy };
}

/**
 * 3x3 homography (row-major) for the pose: maps a point of the flat text block, relative to the
 * block centre and in frame heights, to its place on screen (same units).
 */
export function v2Homography(p: V2Pose): number[] {
  const c = Math.cos(p.rz);
  const s = Math.sin(p.rz);
  const a = c * p.sx;
  const b = c * p.k - s * p.sy;
  const d = s * p.sx;
  const e = s * p.k + c * p.sy;
  return [a, b, p.tx, d, e, p.ty, p.gx, p.gy, 1];
}

/** Applies a row-major homography to (x, y). */
export function applyHomography(h: number[], x: number, y: number): [number, number] {
  const w = h[6] * x + h[7] * y + h[8];
  const iw = Math.abs(w) < 1e-6 ? 1e6 : 1 / w;
  return [(h[0] * x + h[1] * y + h[2]) * iw, (h[3] * x + h[4] * y + h[5]) * iw];
}

/** Sentence case per displayed row: the first letter of the row's first word becomes a capital. */
export function capitalizeFirst(word: string): string {
  const chars = Array.from(word);
  const i = chars.findIndex((ch) => /\p{L}/u.test(ch));
  if (i < 0) return word;
  chars[i] = chars[i].toLocaleUpperCase();
  return chars.join('');
}

/**
 * Capitalises the first word of every displayed row (rows are lists of word indices). Returns a
 * new array; words that do not start a row are left as typed.
 */
export function capitalizeRowStarts(words: string[], rows: number[][]): string[] {
  const out = words.slice();
  for (const r of rows) if (r.length && r[0] >= 0 && r[0] < out.length) out[r[0]] = capitalizeFirst(out[r[0]]);
  return out;
}

export { finisherSlotGlyphs as fxSlotGlyphs } from './wordFinisher';

/** Fade in from black over the first `dur` seconds (reference: ~0.3 s). */
export function fxIntroFade(t: number, dur = 0.3): number {
  return smooth(t / dur);
}

/**
 * Everything that moves ilham v2's lyrics at media time `t`, `age` s into the phrase: the zoom of
 * the whole composition, the big copy's extra creep, the letter spacing (em), the bounce pose, and
 * the Warp amount (seam tears through the letters + the whole-frame wave). The renderer takes its
 * transforms from here, so with the default settings (all motion 0) every value is the identity
 * and the letters stand still; only the Fractal Ridges texture flows inside them.
 */
export interface IlhamV2TextMotion {
  zoom: number;
  bigCreep: number;
  tracking: number;
  pose: V2BouncePose;
  warp: number;
}

export function ilhamV2TextMotion(s: Pick<IlhamFxSettings, 'zoom' | 'expand' | 'bounce' | 'speed' | 'warp'>, t: number, age: number, flash = false): IlhamV2TextMotion {
  return {
    zoom: ilhamV2Zoom(age, 0, s.zoom, flash),
    bigCreep: 1 + 0.05 * ilhamV2ZoomK(s.zoom) * Math.min(Math.max(0, Number.isFinite(age) ? age : 0), 4),
    tracking: ilhamV2Tracking(age, s.expand),
    pose: v2BouncePose(t, s.bounce, s.speed),
    warp: Math.max(0, Math.min(100, Number.isFinite(s.warp) ? s.warp : 0)),
  };
}
