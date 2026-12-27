/**
 * "sir.erok v2": pure (DOM-free, unit-tested) logic. A new style (`sir-erok-v2`, every setting nested
 * in `style.sirErokV2`, one Firestore field).
 *
 * Measured frame by frame on the reference clip (1440x1080, 60 fps, 29.8 s; frames and measurements in
 * work/erok2/). The clip is a 4:3 CENTRE CROP of a 1920x1080 design: design_x = ref_x + 240, y the same.
 *  - A clear jewel case holding a red-swirl CD on the right: the case is white line art on black (sampled
 *    from the clip, src/assets/erok2/case.webp), the disc art is sampled from the clip (disc.webp, outer
 *    edge at R = 0.2264 H) and SPINS clockwise at 83 deg/s; the white symbols on the rim turn with it.
 *    The "@sir.erok" slab-serif handle sits above the case (Zilla Slab SemiBold, ~63 px em, -3.5 deg).
 *  - Under the case a dotted baseline with rounded bars that pulse with the audio.
 *  - On the left, Arial Narrow white text (Liberation Sans Narrow until Arial Narrow is installed)
 *    builds word by word. Every word re-wraps the line and re-fits it in a box (design x 320..1050,
 *    centred at y 540): one word alone may be giant (em 0.37 H), two or more cap at em 0.196 H, the
 *    rows wrap greedily. LETTERS SHRINK LEFT TO RIGHT (letter em = em * (1 + g (0.5 - u)), g = 0.22
 *    across the row: "Too": T 443 -> o 365; "Can't": C 218 -> t 167), each letter has a small random
 *    tilt (+-5 deg) and the rows fan out (top row +2.6 deg, bottom -2.6 deg) and wobble slowly.
 *  - A word landing morphs the old layout into the new one over ~60 ms with a horizontal smear.
 *  - Camera: a 2.9 s loop (zoom 0.993..1.122, rotation -1.5..+2 deg, drift +-41 / +-32 px about the
 *    frame centre; table below, measured from the clip). The disc does not move in the frame beyond
 *    this camera transform; only its spin.
 *  - Intro (0..0.8 s): a glowing ring dot at the centre grows, opens into an iris (black hole in a white
 *    glow) crossed by a bright textured band that shows the scene, then a thin light line sweeps up
 *    through the frame. Outro: the same backwards over the last 0.8 s.
 *  - Extra effects from the twelve inspiration clips (off by default so the reference look is exact):
 *    black/white background flip, red accent words, hollow outline words, a faint echo of the line
 *    behind, block-tear glitch on word landings, drifting red dust, a white star burst on line
 *    changes, a stretched last syllable ("Sta-a-a-ar") and the strength of the blur transitions.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { hash3, strHash } from './textSpriteCache';

export const SIR_EROK_V2_VERSION = 1;

// ---- fonts -------------------------------------------------------------------------------------------------

export const EROK2_FONTS = [
  {
    id: 'narrow',
    label: 'Arial Narrow (reference; Liberation Sans Narrow until Arial Narrow is installed)',
    family: '"Arial Narrow", "Liberation Sans Narrow", "Roboto Condensed", Arial, sans-serif',
    load: '"Liberation Sans Narrow"',
  },
  { id: 'libnarrow', label: 'Liberation Sans Narrow (bundled Arial Narrow look-alike)', family: '"Liberation Sans Narrow", "Arial Narrow", Arial, sans-serif', load: '"Liberation Sans Narrow"' },
  { id: 'arial', label: 'Arial (wider)', family: '"Cadence Arial", Arial, Helvetica, sans-serif', load: '"Cadence Arial"' },
  { id: 'condensed', label: 'Roboto Condensed', family: '"Roboto Condensed", "Arial Narrow", Arial, sans-serif', load: '"Roboto Condensed"' },
] as const;
const EROK2_FONT_IDS = EROK2_FONTS.map((f) => f.id) as readonly string[];
/** The handle above the case: a heavy slab serif (Zilla Slab SemiBold, SIL OFL, bundled). */
export const EROK2_HANDLE_FAMILY = '"Erok2 Slab", "Zilla Slab", Rockwell, "Roboto Slab", Georgia, serif';
export const EROK2_HANDLE_DEFAULT = '@sir.erok';
export const EROK2_FONT_LOADS: readonly string[] = ['400 48px "Liberation Sans Narrow"', '700 48px "Liberation Sans Narrow"', '600 64px "Erok2 Slab"', '400 48px "Cadence Arial"'];

export function erok2FontFamily(id: string): string {
  if (id.startsWith('custom:')) return `"${id.slice(7).replace(/"/g, '')}", "Liberation Sans Narrow", "Arial Narrow", Arial, sans-serif`;
  return (EROK2_FONTS.find((f) => f.id === id) ?? EROK2_FONTS[0]).family;
}

// ---- colours -----------------------------------------------------------------------------------------------

export const EROK2_COLORS = {
  bg: '#000000',
  bgAlt: '#F2F2F2',
  ink: '#FFFFFF',
  inkAlt: '#0A0A0A',
  accent: '#EE1B2E',
} as const;

// ---- settings ----------------------------------------------------------------------------------------------

export type Erok2BgFlip = 'off' | 'line' | 'beat';
export type Erok2AccentMode = 'off' | 'last' | 'random';
export type Erok2Case = 'asis' | 'upper';

export interface SirErokV2Settings {
  v: number;
  /** Background (reference black) and its flipped light colour. */
  bg: string;
  bgAlt: string;
  /** Text colour on the dark / light background. */
  ink: string;
  inkAlt: string;
  /** Red accent (accent words, dust). */
  accent: string;

  /** Face: an EROK2_FONTS id or 'custom:<family>'. */
  font: string;
  fontWeight: number;
  /** As written (reference) or capitals. */
  textCase: Erok2Case;
  /** Letter spacing, % of an em. */
  tracking: number;

  /** Largest letter size for a single word, % of the frame height (reference 37). */
  maxEm1: number;
  /** Largest letter size for two or more words, % H (reference 19.6). */
  maxEm: number;
  /** How much smaller the letters get from the left of a row to its right, % (reference 22). */
  gradient: number;
  /** Row pitch, em (reference 1.2). */
  pitch: number;
  /** Rows fan out: top row +tilt, bottom row -tilt, degrees (reference 2.6). */
  tilt: number;
  /** Slow row wobble (sideways + tilt), % (reference 100). */
  wobble: number;
  /** Random tilt of each letter, degrees (reference 5). */
  jitter: number;
  /** Text box width, % of the stage width (reference 38). */
  boxWidth: number;
  /** Text box centre across, % of the stage width (reference 35.7). */
  boxCenterX: number;
  /** Text block centre down, % of the stage height (reference 50). */
  boxCenterY: number;
  /** Text box height, % of the stage height (reference 70). */
  boxHeight: number;
  /** Word landing morph, s (reference 0.06). */
  morphSec: number;
  /** Horizontal smear of the morph, % (reference 100). */
  blur: number;

  /** Camera loop on / off, strength % and speed (1 = the reference 2.9 s loop). */
  camOn: boolean;
  camAmount: number;
  camSpeed: number;
  /** CD spin, degrees per second clockwise (reference 83; 0 = still). */
  spin: number;

  /** Handle above the case. */
  handleShow: boolean;
  handleText: string;
  handleSize: number;
  handleHideAt: boolean;
  /** Dotted baseline + audio bars under the case. */
  waveShow: boolean;
  waveAmp: number;

  /** Extra: background flips to white (per line / on the beat). */
  bgFlip: Erok2BgFlip;
  /** Extra: red accent words. */
  accentMode: Erok2AccentMode;
  accentPct: number;
  accentGlow: number;
  /** Extra: share of words drawn hollow (outline only), % (reference 0). */
  outlinePct: number;
  /** Extra: share of lines with the previous line faint behind, % (reference 0). */
  echoPct: number;
  /** Extra: block-tear glitch as words land, % (reference 0). */
  glitch: number;
  /** Extra: drifting red dust, % (reference 0). */
  dust: number;
  /** Extra: white star burst on line changes, % (reference 0). */
  star: number;
  /** Extra: share of lines whose last word stretches its last vowel ("Sta-a-ar"), % (reference 0). */
  stretchPct: number;
  /** Intro + outro length, s (reference 0.8; 0 = none). */
  introSec: number;
  seed: number;
}

export const SIR_EROK_V2_DEFAULTS: SirErokV2Settings = {
  v: SIR_EROK_V2_VERSION,
  bg: EROK2_COLORS.bg,
  bgAlt: EROK2_COLORS.bgAlt,
  ink: EROK2_COLORS.ink,
  inkAlt: EROK2_COLORS.inkAlt,
  accent: EROK2_COLORS.accent,
  font: 'narrow',
  fontWeight: 400,
  textCase: 'asis',
  tracking: 0,
  maxEm1: 39,
  maxEm: 38,
  gradient: 22,
  pitch: 1.15,
  tilt: 2.6,
  wobble: 100,
  jitter: 5,
  boxWidth: 38,
  boxCenterX: 35.7,
  boxCenterY: 50,
  boxHeight: 62,
  morphSec: 0.06,
  blur: 100,
  camOn: true,
  camAmount: 100,
  camSpeed: 1,
  spin: 83,
  handleShow: true,
  handleText: '',
  handleSize: 100,
  handleHideAt: false,
  waveShow: true,
  waveAmp: 100,
  bgFlip: 'off',
  accentMode: 'off',
  accentPct: 35,
  accentGlow: 100,
  outlinePct: 0,
  echoPct: 0,
  glitch: 0,
  dust: 0,
  star: 0,
  stretchPct: 0,
  introSec: 0.8,
  seed: 1,
};

/** Slider ranges (the panel, the effect picker and the clamping read the same table). */
export const SIR_EROK_V2_SPEC = {
  fontWeight: { min: 400, max: 700, step: 100 },
  tracking: { min: -3, max: 10, step: 0.5 },
  maxEm1: { min: 20, max: 60, step: 0.5 },
  maxEm: { min: 8, max: 40, step: 0.2 },
  gradient: { min: 0, max: 50, step: 1 },
  pitch: { min: 0.9, max: 1.8, step: 0.01 },
  tilt: { min: 0, max: 12, step: 0.2 },
  wobble: { min: 0, max: 200, step: 5 },
  jitter: { min: 0, max: 15, step: 0.5 },
  boxWidth: { min: 20, max: 60, step: 0.5 },
  boxCenterX: { min: 20, max: 60, step: 0.1 },
  boxCenterY: { min: 20, max: 80, step: 0.5 },
  boxHeight: { min: 30, max: 90, step: 1 },
  morphSec: { min: 0, max: 0.3, step: 0.01 },
  blur: { min: 0, max: 300, step: 5 },
  camAmount: { min: 0, max: 250, step: 5 },
  camSpeed: { min: 0.25, max: 2.5, step: 0.05 },
  spin: { min: 0, max: 360, step: 1 },
  handleSize: { min: 40, max: 220, step: 1 },
  waveAmp: { min: 0, max: 250, step: 5 },
  accentPct: { min: 0, max: 100, step: 1 },
  accentGlow: { min: 0, max: 200, step: 5 },
  outlinePct: { min: 0, max: 100, step: 1 },
  echoPct: { min: 0, max: 100, step: 1 },
  glitch: { min: 0, max: 100, step: 1 },
  dust: { min: 0, max: 100, step: 1 },
  star: { min: 0, max: 100, step: 1 },
  stretchPct: { min: 0, max: 100, step: 1 },
  introSec: { min: 0, max: 2, step: 0.05 },
  seed: { min: 0, max: 99999, step: 1 },
} as const;
export type Erok2NumKey = keyof typeof SIR_EROK_V2_SPEC;

const HEX = /^#[0-9a-fA-F]{6}$/;
const hex = (v: unknown, d: string) => (typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const num = (v: unknown, k: Erok2NumKey, d: number) => {
  const sp = SIR_EROK_V2_SPEC[k];
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(sp.max, Math.max(sp.min, v)) : d;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);

/** The style's settings with every missing / broken field filled from the defaults. */
export function sirErokV2Settings(style: Pick<LyricStyleConfig, 'sirErokV2'> | null | undefined): SirErokV2Settings {
  const r = (style?.sirErokV2 && typeof style.sirErokV2 === 'object' ? style.sirErokV2 : {}) as Record<string, unknown>;
  const D = SIR_EROK_V2_DEFAULTS;
  const out = { ...D } as SirErokV2Settings;
  const o = out as unknown as Record<string, unknown>;
  for (const k of Object.keys(SIR_EROK_V2_SPEC) as Erok2NumKey[]) o[k] = num(r[k], k, D[k] as number);
  for (const k of ['bg', 'bgAlt', 'ink', 'inkAlt', 'accent'] as const) out[k] = hex(r[k], D[k]);
  for (const k of ['camOn', 'handleShow', 'handleHideAt', 'waveShow'] as const) out[k] = bool(r[k], D[k]);
  out.fontWeight = Math.round(out.fontWeight / 100) * 100;
  out.font = typeof r.font === 'string' && (EROK2_FONT_IDS.includes(r.font) || /^custom:.{1,80}$/.test(r.font)) ? r.font : D.font;
  out.textCase = oneOf(r.textCase, ['asis', 'upper'] as const, D.textCase);
  out.bgFlip = oneOf(r.bgFlip, ['off', 'line', 'beat'] as const, D.bgFlip);
  out.accentMode = oneOf(r.accentMode, ['off', 'last', 'random'] as const, D.accentMode);
  out.handleText = typeof r.handleText === 'string' ? r.handleText.slice(0, 64) : D.handleText;
  out.seed = typeof r.seed === 'number' && Number.isFinite(r.seed) ? Math.round(Math.min(99999, Math.max(0, r.seed))) : D.seed;
  out.v = SIR_EROK_V2_VERSION;
  return out;
}

/** Every look knob back to the reference (keeps the typed handle, an uploaded face and the seed). */
export function erok2ResetToReference(s: SirErokV2Settings): SirErokV2Settings {
  return {
    ...SIR_EROK_V2_DEFAULTS,
    handleText: s.handleText,
    seed: s.seed,
    font: s.font.startsWith('custom:') ? s.font : SIR_EROK_V2_DEFAULTS.font,
  };
}

/** Mixes two #rrggbb colours (t = 0 -> a, 1 -> b). */
export function mixHex(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (sh: number) => Math.round(((pa >> sh) & 255) * (1 - t) + ((pb >> sh) & 255) * t);
  return '#' + [16, 8, 0].map((sh) => ch(sh).toString(16).padStart(2, '0')).join('').toUpperCase();
}

// ---- stage geometry ----------------------------------------------------------------------------------------

/**
 * The stage every element is laid out in: 1920x1080 landscape (the reference clip is its centre 1440x1080
 * crop), or 1080x1920 portrait (case on top, text below). All numbers in stage px.
 */
export interface Erok2Stage {
  portrait: boolean;
  sw: number;
  sh: number;
  /** Disc centre and radius (outer edge of the artwork). */
  discX: number;
  discY: number;
  R: number;
  /** Case art rectangle (case.webp covers exactly this). */
  caseX: number;
  caseY: number;
  caseW: number;
  caseH: number;
  /** Text box. */
  boxX0: number;
  boxX1: number;
  boxCY: number;
  boxH: number;
  /** Handle: left end of the baseline, baseline y, em, angle (deg). */
  handleX: number;
  handleY: number;
  handleEm: number;
  handleRot: number;
  /** Waveform baseline. */
  waveX0: number;
  waveX1: number;
  waveY: number;
  /** Camera pivot (the frame centre). */
  camX: number;
  camY: number;
}

export const EROK2_LAND: Erok2Stage = {
  portrait: false,
  sw: 1920,
  sh: 1080,
  discX: 1338.5,
  discY: 537.5,
  R: 244.5,
  caseX: 1020,
  caseY: 200,
  caseW: 640,
  caseH: 632,
  boxX0: 320,
  boxX1: 1050,
  boxCY: 540,
  boxH: 756,
  handleX: 1058,
  handleY: 313,
  handleEm: 47,
  handleRot: -3.5,
  waveX0: 1092,
  waveX1: 1640,
  waveY: 903,
  camX: 960,
  camY: 540,
};

export const EROK2_PORT: Erok2Stage = {
  portrait: true,
  sw: 1080,
  sh: 1920,
  discX: 540,
  discY: 620,
  R: 300,
  caseX: 149.2,
  caseY: 205.9,
  caseW: 785.3,
  caseH: 775.5,
  boxX0: 80,
  boxX1: 1000,
  boxCY: 1430,
  boxH: 1150,
  handleX: 202,
  handleY: 355.6,
  handleEm: 58,
  handleRot: -3.5,
  waveX0: 237.6,
  waveX1: 910,
  waveY: 1027.4,
  camX: 540,
  camY: 960,
};

/** How the stage maps onto a frame: scale k, offset (ox, oy) in frame px. */
export interface Erok2View {
  stage: Erok2Stage;
  k: number;
  ox: number;
  oy: number;
}

export function erok2View(width: number, height: number): Erok2View {
  const W = Math.max(1, width);
  const H = Math.max(1, height);
  if (W / H >= 1.2) {
    const k = H / EROK2_LAND.sh;
    return { stage: EROK2_LAND, k, ox: W / 2 - (EROK2_LAND.sw / 2) * k, oy: 0 };
  }
  const st = EROK2_PORT;
  const k = Math.min(W / st.sw, H / st.sh);
  return { stage: st, k, ox: (W - st.sw * k) / 2, oy: (H - st.sh * k) / 2 };
}

/** Where the text block sits on the stage (stage px). The settings' percentages, except that the portrait
 *  stage has its own centre (text below the case instead of on top of it). */
export function erok2BlockCenter(s: Pick<SirErokV2Settings, 'boxCenterX' | 'boxCenterY'>, stage: Erok2Stage): { x: number; y: number } {
  if (stage.portrait) {
    return {
      x: (0.5 + (s.boxCenterX - SIR_EROK_V2_DEFAULTS.boxCenterX) / 100) * stage.sw,
      y: (stage.boxCY / stage.sh + (s.boxCenterY - SIR_EROK_V2_DEFAULTS.boxCenterY) / 100) * stage.sh,
    };
  }
  return { x: (s.boxCenterX / 100) * stage.sw, y: (s.boxCenterY / 100) * stage.sh };
}

// ---- camera ------------------------------------------------------------------------------------------------

/** The reference camera loop: one period, sampled every 0.1 s as [phase s, zoom, rotation deg, dx, dy]. */
export const EROK2_CAM_PERIOD = 2.9;
export const EROK2_CAM_CYCLE: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [0.0, 1.0209, -0.3256, 18.3, -3.3],
  [0.1, 1.0131, -0.1411, 15.0556, -1.9889],
  [0.2, 1.0176, 0.0011, 15.0889, 2.5111],
  [0.3, 1.0281, 0.2444, 16.6556, 12.1333],
  [0.4, 1.0389, 0.5733, 19.9444, 23.0556],
  [0.5, 1.0483, 1.234, 9.04, 32.05],
  [0.6, 1.061, 1.769, -8.14, 30.3],
  [0.7, 1.0714, 2.046, -22.78, 21.12],
  [0.8, 1.0717, 1.943, -29.6, 9.22],
  [0.9, 1.0642, 1.351, -32.96, 7.3],
  [1.0, 1.0504, 0.606, -28.69, 17.25],
  [1.1, 1.0338, 0.045, -12.55, 27.39],
  [1.2, 1.0254, -0.191, 7.51, 32.25],
  [1.3, 1.0247, -0.176, 21.56, 28.75],
  [1.4, 1.0399, -0.21, 29.05, 25.61],
  [1.5, 1.0748, -0.577, 33.76, 23.1],
  [1.6, 1.1088, -1.023, 35.28, 18.86],
  [1.7, 1.1218, -1.436, 34.03, 15.9],
  [1.8, 1.1142, -1.475, 33.09, 13.96],
  [1.9, 1.0838, -0.97, 35.72, 8.66],
  [2.0, 1.0449, -0.263, 38.45, 1.6],
  [2.1, 1.0081, 0.388, 39.92, -7.39],
  [2.2, 0.9935, 0.481, 41.27, -13.3],
  [2.3, 0.9992, 0.22, 41.16, -13.73],
  [2.4, 1.0256, -0.281, 35.23, -5.52],
  [2.5, 1.0614, -0.825, 25.86, 8.24],
  [2.6, 1.0838, -1.106, 21.67, 17.95],
  [2.7, 1.0774, -1.0011, 22.9, 14.7889],
  [2.8, 1.0458, -0.6622, 20.9222, 2.8444],
];

export interface Erok2Cam {
  /** Zoom about the frame centre. */
  s: number;
  /** Rotation, degrees (positive = clockwise on screen). */
  rot: number;
  /** Drift in stage px (the reference clip's px; scale by the stage). */
  dx: number;
  dy: number;
}

/** Camera at a time: the 2.9 s loop (interpolated), scaled by strength and speed. */
export function erok2Cam(tSec: number, amount = 100, speed = 1): Erok2Cam {
  const n = EROK2_CAM_CYCLE.length;
  const step = EROK2_CAM_PERIOD / n;
  const tt = Math.max(0, tSec) / Math.max(0.05, speed);
  const ph = (((tt % EROK2_CAM_PERIOD) + EROK2_CAM_PERIOD) % EROK2_CAM_PERIOD) / step;
  const i0 = Math.floor(ph) % n;
  const i1 = (i0 + 1) % n;
  const f = ph - Math.floor(ph);
  // smooth (cosine) blend between the 0.1 s samples so the velocity never jumps
  const w = 0.5 - 0.5 * Math.cos(Math.PI * f);
  const a = EROK2_CAM_CYCLE[i0];
  const b = EROK2_CAM_CYCLE[i1];
  const m = amount / 100;
  return {
    s: 1 + ((a[1] + (b[1] - a[1]) * w) - 1) * m,
    rot: (a[2] + (b[2] - a[2]) * w) * m,
    dx: (a[3] + (b[3] - a[3]) * w) * m,
    dy: (a[4] + (b[4] - a[4]) * w) * m,
  };
}

/** Disc spin angle at a time, radians clockwise (reference 83 deg/s). */
export function erok2Spin(tSec: number, degPerSec: number): number {
  return (tSec * degPerSec * Math.PI) / 180;
}

// ---- plan: lines and their words ---------------------------------------------------------------------------

export interface Erok2Word {
  text: string;
  start: number;
  end: number;
  /** Index within the line. */
  i: number;
  /** The last word of the line. */
  last: boolean;
}

export interface Erok2Seg {
  index: number;
  /** First word lands. */
  start: number;
  /** Leaves the screen. */
  until: number;
  words: Erok2Word[];
  /** Stable key for the random choices of this line. */
  key: number;
}

/** Words of a line (synthesised evenly from the text when the line carries no word timings). */
export function erok2Words(line: LyricLine): Erok2Word[] {
  const parts = (line.text || '').split(/\s+/).filter(Boolean);
  const raw = Array.isArray(line.words) && line.words.length ? line.words : [];
  const out: { text: string; start: number; end: number }[] = [];
  if (raw.length) {
    for (const w of raw) {
      const text = (w.text || '').trim();
      if (text) out.push({ text, start: Number(w.start) || 0, end: Number(w.end) || 0 });
    }
  }
  if (!out.length) {
    const t0 = Number(line.start) || 0;
    const t1 = Math.max(t0 + 0.2, Number(line.end) || t0 + 0.2);
    const d = (t1 - t0) / Math.max(1, parts.length);
    parts.forEach((text, i) => out.push({ text, start: t0 + i * d, end: t0 + (i + 1) * d }));
  }
  return out.map((w, i) => ({ ...w, i, last: i === out.length - 1 }));
}

/**
 * The lyric lines as the style shows them: a line stays until the next one starts (the reference has
 * no blank gaps); after the last word it holds for `tailSec` at most before the next line.
 */
export function planErok2(lyrics: LyricLine[], durationSec: number, tailSec = 0.4): Erok2Seg[] {
  const lines = (Array.isArray(lyrics) ? lyrics : [])
    .map((l) => ({ line: l, words: erok2Words(l) }))
    .filter((x) => x.words.length > 0)
    .sort((a, b) => a.words[0].start - b.words[0].start);
  const end = Math.max(0.2, durationSec || 0);
  const segs: Erok2Seg[] = [];
  for (let i = 0; i < lines.length; i++) {
    const words = lines[i].words;
    const start = words[0].start;
    if (start >= end - 0.02) continue;
    const lastEnd = Math.max(...words.map((w) => w.end || w.start));
    const next = i + 1 < lines.length ? lines[i + 1].words[0].start : Infinity;
    const hold = Math.max(start + 0.2, lastEnd) + tailSec;
    const until = Math.min(end, next, Math.max(hold, next === Infinity ? hold : next));
    if (until <= start + 0.01) continue;
    segs.push({ index: segs.length, start, until, words, key: strHash(`${lines[i].line.id || ''}|${words.map((w) => w.text).join(' ')}|${segs.length}`) });
  }
  return segs;
}

/** The segment on screen at a time, or null. */
export function erok2SegAt(segs: Erok2Seg[], t: number): Erok2Seg | null {
  for (let i = segs.length - 1; i >= 0; i--) if (t >= segs[i].start && t < segs[i].until) return segs[i];
  return null;
}

/** Words of a segment that have landed by a time. */
export function erok2Landed(seg: Erok2Seg, t: number): number {
  let n = 0;
  for (const w of seg.words) if (w.start <= t + 1e-6) n++;
  return n;
}

// ---- text layout (pure; the renderer passes the font measurer) --------------------------------------------

export type Erok2Measure = (text: string, px: number) => number;

export interface Erok2Letter {
  ch: string;
  /** Centre of the advance, from the row's left end (stage px, before the row is centred). */
  x: number;
  /** Font size of this letter (stage px). */
  em: number;
  /** Extra rotation, degrees. */
  rot: number;
  /** Vertical offset, stage px. */
  dy: number;
  word: number;
  /** Index within the row. */
  i: number;
}

export interface Erok2Row {
  letters: Erok2Letter[];
  /** Row width (stage px). */
  w: number;
  /** Row vertical centre from the block centre (stage px, before wobble). */
  y: number;
  /** Row tilt, degrees (positive = clockwise). */
  tilt: number;
  /** Row sideways offset from the wobble (stage px). */
  dx: number;
  wordFrom: number;
  wordTo: number;
}

export interface Erok2Layout {
  /** Fitted font size of the row's first letter (stage px). */
  em: number;
  rows: Erok2Row[];
  /** Block width and height. */
  w: number;
  h: number;
  /** Visible text (for debugging and tests). */
  text: string;
}

const CAP_EM = 0.688;

/** Greedy wrap of the words at a font size: rows of word indexes. */
function wrapWords(words: string[], em: number, boxW: number, measure: Erok2Measure): number[][] {
  const rows: number[][] = [];
  let cur: number[] = [];
  for (let i = 0; i < words.length; i++) {
    const trial = cur.concat(i).map((k) => words[k]).join(' ');
    if (cur.length && measure(trial, em) > boxW) {
      rows.push(cur);
      cur = [i];
    } else cur.push(i);
  }
  if (cur.length) rows.push(cur);
  return rows;
}

/**
 * Lays the visible words out in the box: wrap, fit (one word may be giant, two or more cap at maxEm,
 * never wider than the box, never taller than the box), then per-letter positions with the left-to-right
 * shrink and the random letter tilt. `t` drives the slow row wobble.
 */
export function erok2Layout(words: string[], s: SirErokV2Settings, stage: Erok2Stage, measure: Erok2Measure, t: number, rowSeed: number): Erok2Layout {
  const boxW = (s.boxWidth / 100) * stage.sw;
  const boxH = (s.boxHeight / 100) * stage.sh;
  const g = s.gradient / 100;
  const pitch = s.pitch;
  const one = words.length === 1;
  // Wrap at the reference's nominal size (18.5% of the frame height), then scale the rows to fit the
  // box: the widest row may use 93% of the box width and the block the full box height. One word may
  // grow up to maxEm1 (the giant single word), several words up to maxEm.
  const nomEm = 0.185 * stage.sh;
  const rows: number[][] = wrapWords(words, nomEm, boxW * 0.96, measure);
  const wNom = Math.max(...rows.map((r) => measure(r.map((k) => words[k]).join(' '), nomEm)));
  const hNom = ((rows.length - 1) * pitch + CAP_EM) * nomEm;
  const cap = ((one ? s.maxEm1 : s.maxEm) / 100) * stage.sh;
  const em = Math.max(4, Math.min(cap, (boxW * 0.93 * nomEm) / Math.max(1e-6, wNom), (boxH * nomEm) / Math.max(1e-6, hNom)));
  const blockH = (rows.length - 1) * pitch * em + CAP_EM * em;
  const out: Erok2Row[] = [];
  let maxW = 0;
  const wobPx = 16 * (s.wobble / 100);
  const tick = Math.floor(t / 0.22);
  const fr = t / 0.22 - tick;
  const sf = 0.5 - 0.5 * Math.cos(Math.PI * fr);
  const nRows = rows.length;
  rows.forEach((r, ri) => {
    const text = r.map((k) => words[k]).join(' ');
    const rowW0 = measure(text, em);
    // letters
    const letters: Erok2Letter[] = [];
    let pen = 0;
    let prefix = '';
    let li = 0;
    r.forEach((wi, wj) => {
      const word = words[wi];
      if (wj > 0) {
        pen += measure(prefix + ' ', em) - measure(prefix, em);
        prefix += ' ';
      }
      const chars = Array.from(word);
      for (let ci = 0; ci < chars.length; ci++) {
        const ch = chars[ci];
        const before = measure(prefix, em);
        const after = measure(prefix + ch, em);
        const adv = Math.max(0, after - before);
        const u = rowW0 > 0 ? (pen + adv / 2) / rowW0 : 0.5;
        const scale = 1 + g * (0.5 - u);
        const lem = em * scale;
        letters.push({
          ch,
          x: pen + adv / 2,
          em: lem,
          rot: (hash3(s.seed, rowSeed * 31 + ri, li * 3 + 1) - 0.5) * 2 * s.jitter,
          dy: (hash3(s.seed, rowSeed * 31 + ri, li * 3 + 2) - 0.5) * 0.035 * lem,
          word: wi,
          i: li,
        });
        pen += adv;
        prefix += ch;
        li++;
      }
    });
    const w = pen;
    maxW = Math.max(maxW, w);
    // wobble: sideways drift and extra tilt, changing every 0.22 s (smooth)
    const hx = (k: number) => hash3(s.seed, rowSeed * 53 + ri * 7 + 1, tick + k) - 0.5;
    const ht = (k: number) => hash3(s.seed, rowSeed * 53 + ri * 7 + 2, tick + k) - 0.5;
    const dx = (hx(0) + (hx(1) - hx(0)) * sf) * 2 * wobPx;
    const dt = (ht(0) + (ht(1) - ht(0)) * sf) * 2 * s.tilt * 0.9 * (s.wobble / 100);
    const fan = s.tilt * ((nRows - 1) / 2 - ri);
    out.push({
      letters,
      w,
      y: -blockH / 2 + (CAP_EM * em) / 2 + ri * pitch * em,
      tilt: fan + dt,
      dx,
      wordFrom: r[0],
      wordTo: r[r.length - 1],
    });
  });
  return { em, rows: out, w: maxW, h: blockH, text: words.join(' ') };
}

// ---- intro / outro -----------------------------------------------------------------------------------------

export interface Erok2Overlay {
  /** 'ring' (glowing ring dot), 'iris' (white glow around a hole + barcode band) or 'sweep' (light line). */
  kind: 'ring' | 'iris' | 'sweep';
  /** 0..1 progress inside the phase. */
  u: number;
  /** Fade 0..1 of the whole overlay. */
  a: number;
  /** Black veil over the scene (1 = only the overlay is visible, 0 = scene at full strength). */
  black: number;
  /** Ring outer radius, or iris hole radius (fraction of the frame height). */
  r: number;
  /** Ring thickness as a fraction of r. */
  ring: number;
  /** Glow strength of the ring (0..1). */
  glow: number;
  /** White glow around the iris hole (0..1). */
  white: number;
  /** Barcode band: centre y, thickness (fractions of the frame height) and alpha outside / inside the hole. */
  bandC: number;
  bandTh: number;
  bandA: number;
  bandIn: number;
  /** Light line y (fraction of the frame height) and alpha. */
  lineY: number;
  lineA: number;
}

/** Piecewise-linear keyframes [x, y] sorted by x. */
function kf(points: readonly (readonly [number, number])[], x: number): number {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    if (x <= x1) {
      const [x0, y0] = points[i - 1];
      const u = (x - x0) / Math.max(1e-6, x1 - x0);
      return y0 + (y1 - y0) * u;
    }
  }
  return points[points.length - 1][1];
}
const kstep = (a: number, b: number, x: number) => {
  const u = Math.min(1, Math.max(0, (x - a) / Math.max(1e-6, b - a)));
  return u * u * (3 - 2 * u);
};
const emptyOverlay = (kind: Erok2Overlay['kind']): Erok2Overlay => ({
  kind,
  u: 0,
  a: 1,
  black: 1,
  r: 0,
  ring: 0.39,
  glow: 1,
  white: 0,
  bandC: 0.5,
  bandTh: 0,
  bandA: 0,
  bandIn: 0,
  lineY: 0,
  lineA: 0,
});

// Reference measurements from the clip (1440x1080, fractions of the frame height).
// Intro, seconds from the start:  ring 0-0.35 (r = 0.009 e^(9.1x)) · iris 0.35-0.50 · sweep 0.585-0.735
// Outro, seconds to the end:     sweep 0.59-0.74 · iris 0.35-0.50 · ring 0.065-0.35 · black below 0.065
const IN_R = [[0.34, 0.13], [0.35, 0.187], [0.367, 0.27], [0.383, 0.42], [0.4, 0.61], [0.417, 0.68], [0.433, 0.75], [0.45, 0.86], [0.467, 1.08], [0.5, 1.35]] as const;
const IN_BAND_C = [[0.35, 0.5], [0.417, 0.5], [0.433, 0.591], [0.45, 0.591], [0.467, 0.929], [0.5, 0.929]] as const;
const IN_BAND_TH = [[0.35, 0], [0.367, 0.207], [0.417, 0.214], [0.433, 0.091], [0.45, 0.091], [0.467, 0.019], [0.483, 0.019], [0.5, 0]] as const;
const IN_BAND_IN = [[0.35, 0.34], [0.383, 0.33], [0.4, 0.94], [0.417, 0.94], [0.433, 0.7], [0.45, 0.7], [0.467, 0.72], [0.5, 0.72]] as const;
const IN_WHITE = [[0.35, 1], [0.367, 0.98], [0.383, 0.87], [0.4, 0.68], [0.417, 0.56], [0.433, 0.42], [0.45, 0.28], [0.467, 0.14], [0.483, 0.06], [0.5, 0]] as const;
const IN_BLACK = [[0.35, 1], [0.4, 0.8], [0.417, 0.68], [0.433, 0.58], [0.45, 0.44], [0.467, 0.29], [0.483, 0.16], [0.5, 0]] as const;
const OUT_WHITE = [[0.35, 1], [0.367, 1], [0.383, 0.98], [0.4, 0.85], [0.417, 0.68], [0.433, 0.55], [0.45, 0.45], [0.467, 0.32], [0.483, 0.3], [0.5, 0.3]] as const;
const IN_LINE_Y = [[0.585, 0.93], [0.6, 0.895], [0.633, 0.686], [0.667, 0.554], [0.7, 0.5], [0.735, 0.47]] as const;
const OUT_R = [[0.065, 0], [0.083, 0.0056], [0.1, 0.0074], [0.117, 0.0111], [0.133, 0.0157], [0.15, 0.0204], [0.167, 0.026], [0.183, 0.032], [0.2, 0.038], [0.217, 0.048], [0.233, 0.058], [0.25, 0.07], [0.267, 0.082], [0.283, 0.096], [0.3, 0.112], [0.317, 0.135], [0.333, 0.16], [0.35, 0.194]] as const;
const OUT_HOLE = [[0.35, 0.125], [0.367, 0.16], [0.383, 0.265], [0.4, 0.41], [0.417, 0.585], [0.433, 0.655], [0.45, 0.7], [0.467, 0.73], [0.483, 0.85], [0.5, 1.2]] as const;
const OUT_BAND_C = [[0.35, 0.499], [0.433, 0.499], [0.45, 0.408], [0.467, 0.408], [0.483, 0.02], [0.5, 0.02]] as const;
const OUT_BAND_TH = [[0.35, 0.226], [0.433, 0.226], [0.45, 0.117], [0.467, 0.117], [0.483, 0.04], [0.5, 0.04]] as const;
const OUT_BAND_IN = [[0.35, 0], [0.367, 0], [0.383, 0.35], [0.4, 0.35], [0.417, 0.96], [0.433, 0.96], [0.45, 0.77], [0.467, 0.75], [0.483, 0.5], [0.5, 0.5]] as const;
const OUT_BAND_A = [[0.35, 0], [0.367, 0.18], [0.383, 0.82], [0.4, 0.85], [0.433, 0.86], [0.45, 0.77], [0.467, 0.75], [0.483, 0.7], [0.5, 0.7]] as const;
const OUT_LINE_Y = [[0.59, -0.05], [0.61, 0.02], [0.633, 0.105], [0.667, 0.311], [0.7, 0.445], [0.74, 0.52]] as const;

function introOverlay(x: number): Erok2Overlay | null {
  if (x < 0.35) {
    const o = emptyOverlay('ring');
    o.u = Math.min(1, Math.max(0, x / 0.35));
    o.r = 0.009 * Math.exp(9.1 * Math.max(0, x));
    return o;
  }
  if (x < 0.5) {
    const o = emptyOverlay('iris');
    o.u = (x - 0.35) / 0.15;
    o.r = kf(IN_R, x);
    o.white = kf(IN_WHITE, x);
    o.black = kf(IN_BLACK, x);
    o.bandC = kf(IN_BAND_C, x);
    o.bandTh = kf(IN_BAND_TH, x);
    o.bandA = 1 - kstep(0.483, 0.5, x);
    o.bandIn = kf(IN_BAND_IN, x) * o.bandA;
    return o;
  }
  if (x >= 0.585 && x < 0.735) {
    const o = emptyOverlay('sweep');
    o.u = (x - 0.585) / 0.15;
    o.black = 0;
    o.lineY = kf(IN_LINE_Y, x);
    o.lineA = kstep(0.585, 0.6, x) * (1 - kstep(0.7, 0.735, x));
    o.a = o.lineA;
    return o;
  }
  return null;
}

function outroOverlay(rr: number): Erok2Overlay | null {
  if (rr < 0.065) {
    const o = emptyOverlay('ring');
    o.r = 0;
    return o;
  }
  if (rr < 0.35) {
    const o = emptyOverlay('ring');
    o.u = Math.min(1, rr / 0.35);
    o.r = kf(OUT_R, rr);
    return o;
  }
  if (rr < 0.5) {
    const o = emptyOverlay('iris');
    o.u = (0.5 - rr) / 0.15;
    o.r = kf(OUT_HOLE, rr);
    o.white = kf(OUT_WHITE, rr);
    o.bandC = kf(OUT_BAND_C, rr);
    o.bandTh = kf(OUT_BAND_TH, rr);
    o.bandA = kf(OUT_BAND_A, rr);
    o.bandIn = kf(OUT_BAND_IN, rr);
    return o;
  }
  if (rr < 0.74) {
    const o = emptyOverlay('sweep');
    o.u = (0.74 - rr) / 0.15;
    o.black = 0;
    o.lineY = kf(OUT_LINE_Y, rr);
    o.lineA = kstep(0.59, 0.615, rr) * (1 - kstep(0.72, 0.74, rr));
    o.a = o.lineA;
    return o;
  }
  return null;
}

/**
 * Intro / outro overlay at a time. Both run over `introSec` seconds (reference speed: 0.8 s) and are
 * measured from the reference clip, in fractions of the frame height:
 *
 *  Intro  ring 0-0.35 s (black frame, glowing ring dot growing from r=0.009 to 0.22, glow ~0.85 r)
 *         iris 0.35-0.50 s (white glow around a hole opening past the frame, barcode band across the middle
 *                            that collapses into a thin line at y=0.93 as the scene comes back)
 *         sweep 0.585-0.735 s (thin light line rising 0.90 -> 0.50 and fading)
 *  Outro  sweep 0.59-0.74 s to the end (line rising 0.52 -> 0 out of the top)
 *         iris 0.35-0.50 s (band drops in from the top, white flash, hole closes to a ring)
 *         ring 0.065-0.35 s (ring shrinks to nothing), then black.
 */
export function erok2Overlay(t: number, durationSec: number, introSec: number): Erok2Overlay | null {
  if (introSec <= 0.01) return null;
  const T = Math.max(0.1, durationSec);
  const outro = t > T - introSec;
  const tt = outro ? introSec - (t - (T - introSec)) : t;
  if (tt < 0) {
    const o = emptyOverlay('ring');
    o.r = 0;
    return o;
  }
  if (tt > introSec) return null;
  const x = tt / (introSec / 0.8); // reference seconds
  return outro ? outroOverlay(x) : introOverlay(x);
}

// ---- waveform ----------------------------------------------------------------------------------------------

/** The five bars' places along the baseline (fractions), as in the reference. */
export const EROK2_BARS = [0.31, 0.44, 0.59, 0.75, 0.95] as const;

/** Bar heights (0..1) at a time: the audio peak when known, else a soft synthetic pulse. */
export function erok2BarHeights(t: number, energy: number, beat: number): number[] {
  return EROK2_BARS.map((u, i) => {
    const wob = 0.5 + 0.5 * Math.sin(t * (5.5 + i * 1.7) + i * 2.1);
    const wob2 = 0.5 + 0.5 * Math.sin(t * (2.3 + i * 0.6) + i * 4.7);
    const base = 0.12 + 0.55 * Math.pow(wob * 0.6 + wob2 * 0.4, 1.6);
    const e = Math.min(1, Math.max(0, energy));
    const h = base * (1 - 0.65 * Math.min(1, e + 0.35)) + e * (0.45 + 0.55 * wob) + beat * 0.18 * (i % 2 ? 0.6 : 1);
    return Math.min(1, Math.max(0.06, h));
  });
}

// ---- extras: which word / line gets what -------------------------------------------------------------------

export interface Erok2LineFx {
  /** Background is the light one. */
  light: boolean;
  /** The previous line stays faint behind. */
  echo: boolean;
  /** White star burst on this line's start. */
  star: boolean;
  /** The last word stretches its last vowel. */
  stretch: boolean;
  /** Words drawn in the accent colour. */
  accentWords: Set<number>;
  /** Words drawn hollow. */
  outlineWords: Set<number>;
}

/** Deterministic choices for a line (from its key, the weights and the seed). */
export function erok2LineFx(seg: Erok2Seg, s: SirErokV2Settings, light: boolean, hasPrev: boolean): Erok2LineFx {
  const h = (k: number) => hash3(s.seed, seg.key % 100003, k);
  const accentWords = new Set<number>();
  if (s.accentMode === 'last') {
    if (h(1) * 100 < s.accentPct) accentWords.add(seg.words.length - 1);
  } else if (s.accentMode === 'random') {
    seg.words.forEach((w, i) => {
      if (h(10 + i) * 100 < s.accentPct) accentWords.add(i);
    });
  }
  const outlineWords = new Set<number>();
  if (s.outlinePct > 0) {
    seg.words.forEach((w, i) => {
      // the last word of a line is the one the reference clips outline
      if (h(40 + i) * 100 < s.outlinePct * (w.last ? 1.6 : 0.6)) outlineWords.add(i);
    });
  }
  return {
    light,
    echo: hasPrev && s.echoPct > 0 && h(3) * 100 < s.echoPct,
    star: s.star > 0 && h(4) * 100 < Math.min(100, s.star * 0.7),
    stretch: s.stretchPct > 0 && seg.words[seg.words.length - 1].last && h(5) * 100 < s.stretchPct,
    accentWords,
    outlineWords,
  };
}

/** Background lightness over time: flips per line or on the beat (off = always dark). */
export function erok2IsLight(segIndex: number, beatIndex: number, mode: Erok2BgFlip, startLight = false): boolean {
  if (mode === 'line') return (segIndex + (startLight ? 1 : 0)) % 2 === 1;
  if (mode === 'beat') return (Math.max(0, beatIndex) + (startLight ? 1 : 0)) % 2 === 1;
  return false;
}

const VOWELS = 'aeiouAEIOU';

/** "Star" -> "Sta-a-a-a-ar" as the line holds (u = 0..1 of the line). Returns null when there is nothing to stretch. */
export function erok2StretchWord(word: string, u: number): string | null {
  const chars = Array.from(word);
  let vi = -1;
  for (let i = chars.length - 1; i >= 0; i--) {
    if (VOWELS.includes(chars[i])) {
      vi = i;
      break;
    }
  }
  if (vi < 0) return null;
  // stretch the vowel run that ends at vi
  let a = vi;
  while (a > 0 && VOWELS.includes(chars[a - 1])) a--;
  const run = chars.slice(a, vi + 1).join('');
  const n = Math.max(0, Math.min(6, Math.floor(u * 6.5)));
  if (n === 0) return null;
  return chars.slice(0, a).join('') + run + Array(n).fill('-' + run[run.length - 1]).join('') + chars.slice(vi + 1).join('');
}

/** Font faces the style needs (the lyric face and the slab-serif handle), for styleFontLoads.ts. */
export function sirErokV2FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'sirErokV2'> | null | undefined): string[] {
  if (style?.animationStyle !== 'sir-erok-v2') return [];
  const s = sirErokV2Settings(style);
  const out = new Set<string>(EROK2_FONT_LOADS);
  const f = EROK2_FONTS.find((x) => x.id === s.font);
  if (f && f.load) out.add(`${s.fontWeight} 64px ${f.load}`);
  else if (s.font.startsWith('custom:')) out.add(`${s.fontWeight} 64px "${s.font.slice(7).replace(/"/g, '')}"`);
  return [...out];
}
