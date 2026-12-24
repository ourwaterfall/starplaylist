/**
 * "ilham v4" lyric style (flower edit), measured on the reference clip 1000033503 (1280x720, 30 fps,
 * 19.8 s). Pure settings / layout / timing logic; drawing lives in ilhamV4Renderer.ts.
 *
 * What the reference shows (numbers at 720p):
 *  - Lyrics on the LEFT in Mickten (Sronstudio, bundled for this style only), ~82 px (0.114 H),
 *    left edge at 0.126 W. A phrase sits on two rows: row 1 white with a wide soft white glow; row 2
 *    a vertical gradient (pink-magenta #F638FF at the top into violet #8F14FF at the bottom) with a
 *    strong purple glow. Row 1 baseline 0.476 H, row gap 1.17 x the font size.
 *  - Words land one at a time when sung: a row-1 word arrives lilac and turns white in ~0.18 s; a
 *    row-2 word arrives deep and see-through and warms to the full gradient in ~0.3 s, its glow
 *    growing for ~0.4 s.
 *  - The block oscillates: up and down ~±16 px once per beat (0.67 s at the clip's tempo), sideways
 *    ~±10 px at half that rate, and slowly grows (~+8 % over a phrase). The letters bend in a soft
 *    travelling wave (Wave Warp) and wobble a little (Fractal Warp).
 *  - A purple flower on the RIGHT (centre 0.718 W, 0.505 H, ~0.47 H tall) breathes ±9 % about every
 *    2.2 s (4 beats), drifts ±8 px and turns a degree or two.
 *  - Phrase change is a cut: the old phrase dims and greys for ~0.15 s, then the next one starts.
 *  - Background: the user's video, fully desaturated and dark; faint bokeh specks drift.
 *
 * The three warp effects follow Alight Motion's controls:
 *  - Wave Warp: Phase, Direction, Spacing, Magnitude, Warp Angle, Damping, Anchor, Screen Space
 *    (+ a phase speed so the wave travels).
 *  - Oscillate: Direction, Magnitude, Frequency (or once per beat), Phase, Wave shape, Rotation.
 *  - Fractal Warp: two saved settings (Setting 1 "Silk", Setting 2 "Shimmer") or Custom, on the
 *    text only or on the whole video.
 *
 * All settings live in ONE nested field, `style.ilhamV4` (Firestore 80-key cap). Everything is a
 * function of the lyric clock, so preview and export draw the same frame.
 */
import type { LyricStyleConfig } from '../types/studio';

/**
 * v2: re-measured on the reference frames (15 fps): the gradient goes on the LAST row of every lyric
 * block (the reference's "i need" / "belong" / "my jealousy"), white light sweeps run right -> left
 * across it, the Wave Warp is a long diagonal wave (rows bend / tilt independently, ~±2° each) and
 * the gradient is the reference's saturated magenta -> violet. Saves from v1 that still hold the v1
 * defaults move to the new ones; values the user changed are kept.
 */
/**
 * v3: the motion re-fitted frame by frame on the reference (15 fps, every row of every phrase measured
 * against a still render of the same lyrics): the bob is a steady 1.30 Hz (not the beat), a long
 * Wave Warp (511 px, running at 115°, pushing at -78° to it, 0.78 Hz) gives the rows their lean,
 * sideways sway and width breathing, and the block turns ±1.3° at 0.50 Hz about its centre. Saves
 * that still hold the v2 defaults move to the v3 ones; values the user changed are kept.
 */
export const ILHAM_V4_VERSION = 3;

export type IlhamV4GradientRow = 'row2' | 'row3' | 'last' | 'all' | 'none';
export type IlhamV4WaveShape = 'sine' | 'triangle' | 'square' | 'sawtooth';
export type IlhamV4FractalTarget = 'text' | 'video';
export type IlhamV4FractalPreset = 'setting1' | 'setting2' | 'custom';
export type IlhamV4FlowerSide = 'right' | 'left';

export interface IlhamV4Wave {
  enabled: boolean;
  /** degrees */
  phase: number;
  /** degrees per second the phase moves (0 = a still bend) */
  phaseSpeed: number;
  /** degrees: the way the wave travels across the layer (0 = left to right) */
  direction: number;
  /** px at 720p between two peaks */
  spacing: number;
  /** px at 720p pixels are pushed */
  magnitude: number;
  /** degrees, relative to the wave (90 = across it: the letters bend up and down) */
  warpAngle: number;
  /** 0 - 100: calm near the anchor, full strength far from it */
  damping: number;
  /** % of the text block (0 = left / top edge) */
  anchorX: number;
  anchorY: number;
  /** the wave is fixed to the screen, so moving text slides through it */
  screenSpace: boolean;
  /** degrees: each row also tilts on its own (own phase / speed per row, seeded by the phrase) */
  rowTilt: number;
  /** cycles per second of the per-row tilt */
  rowTiltSpeed: number;
}

/**
 * White light sweeps across the gradient row (reference: soft "/" bands of light ~40 px wide, one
 * every ~160 px, sliding right -> left at ~330 px/s, lifting the violet to a pink-white).
 */
export interface IlhamV4Sweep {
  enabled: boolean;
  /** px at 720p between two bands */
  spacing: number;
  /** px at 720p: a band's soft width */
  width: number;
  /** px at 720p per second the bands slide */
  speed: number;
  /** degrees the bands lean off vertical (top to the right) */
  angle: number;
  /** 0 - 100 */
  strength: number;
  /** 'left' = bands slide right -> left (the reference) */
  direction: 'left' | 'right';
  color: string;
}

export interface IlhamV4Oscillate {
  enabled: boolean;
  /** degrees: 90 = up and down */
  direction: number;
  /** px at 720p */
  magnitude: number;
  /** cycles per second (used when beatSync is off or no beats are known) */
  frequency: number;
  /** one cycle per beat when the song's beats are known */
  beatSync: boolean;
  /** degrees */
  phase: number;
  shape: IlhamV4WaveShape;
  /** px at 720p of the slower sideways drift (across `direction`) */
  drift: number;
  /** cycles per second of the drift (0 = half the up-and-down rate, the v1/v2 behaviour) */
  driftFreq: number;
  /** degrees: where the drift starts in its cycle */
  driftPhase: number;
  /** px at 720p of a second, slower up-and-down layer (along `direction`) */
  bob2: number;
  /** cycles per second of the second layer */
  bob2Freq: number;
  /** degrees */
  bob2Phase: number;
  /** degrees of sway */
  rotation: number;
  /** cycles per second of the sway (0 = half the up-and-down rate, the v1/v2 behaviour) */
  rotationFreq: number;
  /** degrees: where the sway starts in its cycle */
  rotationPhase: number;
  /** % of the block's width the sway turns about (0 = left edge, 50 = centre) */
  pivot: number;
  /** degrees of a second, slower sway layer (same pivot) */
  rotation2: number;
  /** cycles per second of the second sway */
  rotation2Freq: number;
  /** degrees */
  rotation2Phase: number;
  /** % the block grows over a phrase */
  grow: number;
}

export interface IlhamV4Fractal {
  enabled: boolean;
  target: IlhamV4FractalTarget;
  preset: IlhamV4FractalPreset;
  /** px at 720p */
  magnitude: number;
  /** 10 - 400: noise scale (higher = finer) */
  detail: number;
  /** 0 - 300: how fast the field evolves */
  evolution: number;
  /** 1 - 8 */
  octaves: number;
  /** 0 - 360 degrees: the field drifts this way */
  flow: number;
}

export interface IlhamV4Settings {
  v: number;
  textColor: string;
  /** row-2 gradient, top -> bottom */
  gradTop: string;
  gradBottom: string;
  /** glow colour of the gradient row and the tint a landing row-1 word arrives in */
  accent: string;
  gradientRow: IlhamV4GradientRow;
  /** 0 - 100 */
  glow: number;
  /** 0 - 100 */
  glowSize: number;
  /** % of the reference size */
  size: number;
  /** % of the width: the block's left edge */
  textX: number;
  /** % of the height: the block's centre */
  textY: number;
  /** % of the width a row may use */
  maxWidth: number;
  /** s a row-1 word takes to turn white */
  whiteSec: number;
  /** s a row-2 word takes to warm up */
  warmSec: number;
  /** s the old phrase takes to dim before the cut (0 = hard cut) */
  fadeOut: number;
  wave: IlhamV4Wave;
  sweep: IlhamV4Sweep;
  oscillate: IlhamV4Oscillate;
  fractal: IlhamV4Fractal;
  flower: boolean;
  flowerSide: IlhamV4FlowerSide;
  /** % of the reference size */
  flowerSize: number;
  /** % of the width / height of the flower's centre (side mirrors X) */
  flowerX: number;
  flowerY: number;
  /** 0 - 100: breathing */
  flowerPulse: number;
  /** 0 - 100: drift and turn */
  flowerSway: number;
  /** degrees of hue shift (0 = the reference purple) */
  flowerHue: number;
  /** 0 - 100: purple bloom round the flower */
  flowerGlow: number;
  /** 0 - 100 */
  bgDim: number;
  /** 0 - 100 */
  bgDesat: number;
  /** 0 - 100: drifting light specks */
  bokeh: number;
}

/** Fractal Warp's two saved settings. */
export const ILHAM_V4_FRACTAL_PRESETS: Record<Exclude<IlhamV4FractalPreset, 'custom'>, { label: string; hint: string; values: Pick<IlhamV4Fractal, 'magnitude' | 'detail' | 'evolution' | 'octaves' | 'flow'> }> = {
  setting1: { label: 'Setting 1: Silk', hint: 'Slow liquid bends, like the reference', values: { magnitude: 7, detail: 90, evolution: 55, octaves: 3, flow: 20 } },
  setting2: { label: 'Setting 2: Shimmer', hint: 'Fine fast heat-haze ripple', values: { magnitude: 4, detail: 280, evolution: 160, octaves: 6, flow: 270 } },
};

export const ILHAM_V4_DEFAULTS: IlhamV4Settings = {
  v: ILHAM_V4_VERSION,
  textColor: '#FFFFFF',
  // measured on the reference's gradient rows (letter cores, top 10 % -> bottom 10 %): #DC09E6 -> #910AE6
  // v2 (re-measured with the full cap height): #FF00FF -> #7A00E8 reads as the reference's
  // ~#D806E0 at the letter tops and ~#8A0AE4 at the bottom once glow and anti-aliasing mix in
  gradTop: '#FF00FF',
  gradBottom: '#7A00E8',
  accent: '#C80CFF',
  gradientRow: 'last',
  glow: 72,
  glowSize: 55,
  // v2: the reference's 'communicate' row is ~10 % narrower than v1 drew it
  size: 91,
  textX: 12.6,
  textY: 49.5,
  maxWidth: 47,
  whiteSec: 0.18,
  warmSec: 0.3,
  fadeOut: 0.15,
  // v3: fitted on every row of every reference frame (see ILHAM_V4_VERSION): one long wave that
  // runs up-left through the block (115°) and pushes mostly sideways-down (-78° to the wave), so the
  // rows lean, sway and stretch with their own timing (row 2 trails row 1 by ~60°); no random tilt
  wave: {
    enabled: true,
    phase: -128,
    phaseSpeed: 282,
    direction: 115,
    spacing: 513,
    magnitude: 9.4,
    warpAngle: -81.3,
    damping: 0,
    anchorX: 0,
    anchorY: 50,
    screenSpace: false,
    rowTilt: 0,
    rowTiltSpeed: 0.55,
  },
  sweep: {
    enabled: true,
    spacing: 160,
    width: 28,
    speed: 330,
    angle: 30,
    strength: 34,
    direction: 'left',
    color: '#FFFFFF',
  },
  // v3: fitted with the wave (see ILHAM_V4_VERSION). The reference bobs ±16.9 px at a steady 1.30 Hz
  // on the clip's clock (not its beats) plus a ±5.7 px layer at the wave's 0.78 Hz, drifts ±5 px
  // sideways every ~5 s, and turns ±1.1° at 0.51 Hz (+ ±0.4° at 0.25 Hz) about the block's middle
  oscillate: {
    enabled: true,
    direction: 90,
    magnitude: 16.9,
    frequency: 1.3,
    beatSync: false,
    phase: 47.7,
    shape: 'sine',
    drift: 5,
    driftFreq: 0.19,
    driftPhase: 52.8,
    bob2: 5.7,
    bob2Freq: 0.783,
    bob2Phase: -179.4,
    rotation: 1.08,
    rotationFreq: 0.507,
    rotationPhase: 26.3,
    pivot: 52.5,
    rotation2: 0.4,
    rotation2Freq: 0.251,
    rotation2Phase: -109.2,
    grow: 4,
  },
  fractal: { enabled: true, target: 'text', preset: 'setting1', ...ILHAM_V4_FRACTAL_PRESETS.setting1.values },
  flower: true,
  flowerSide: 'right',
  flowerSize: 100,
  flowerX: 71.8,
  flowerY: 50.5,
  flowerPulse: 50,
  flowerSway: 50,
  flowerHue: 0,
  flowerGlow: 35,
  bgDim: 72,
  bgDesat: 100,
  bokeh: 40,
};

/** Number ranges (min, max) every saved value is clamped to. */
export const ILHAM_V4_SPEC = {
  glow: [0, 100],
  glowSize: [0, 100],
  size: [40, 220],
  textX: [0, 80],
  textY: [10, 90],
  maxWidth: [20, 95],
  whiteSec: [0, 1],
  warmSec: [0, 1.5],
  fadeOut: [0, 0.8],
  flowerSize: [20, 250],
  flowerX: [10, 95],
  flowerY: [10, 90],
  flowerPulse: [0, 100],
  flowerSway: [0, 100],
  flowerHue: [-180, 180],
  flowerGlow: [0, 100],
  bgDim: [0, 100],
  bgDesat: [0, 100],
  bokeh: [0, 100],
} as const;

export const ILHAM_V4_WAVE_SPEC = {
  phase: [-360, 360],
  phaseSpeed: [-720, 720],
  direction: [-180, 180],
  spacing: [20, 1200],
  magnitude: [0, 80],
  warpAngle: [-180, 180],
  damping: [0, 100],
  anchorX: [0, 100],
  anchorY: [0, 100],
  rowTilt: [0, 12],
  rowTiltSpeed: [0, 4],
} as const;

export const ILHAM_V4_SWEEP_SPEC = {
  spacing: [40, 800],
  width: [4, 200],
  speed: [0, 1500],
  angle: [-60, 60],
  strength: [0, 100],
} as const;

/** The v1 defaults a v1 save may still carry (moved to the v2 defaults on load). */
const V1_WAVE = { phaseSpeed: 160, direction: 0, spacing: 230, magnitude: 4 } as const;
/** The v2 defaults a v1 / v2 save may still carry (moved to the v3 defaults on load). */
const V2_WAVE = { phase: 0, phaseSpeed: 200, direction: 35, spacing: 600, magnitude: 8, warpAngle: 90, rowTilt: 0.6 } as const;
const V2_OSC = { magnitude: 16, frequency: 1.5, beatSync: true, phase: 0, drift: 10, rotation: 0.6, grow: 8 } as const;
const V2_TOP = { size: 91, textX: 12.6, textY: 49.5 } as const;
const V1_COLOURS = { gradTop: '#F638FF', gradBottom: '#8F14FF', accent: '#C21BFF' } as const;

export const ILHAM_V4_OSC_SPEC = {
  direction: [-180, 180],
  magnitude: [0, 120],
  frequency: [0.05, 8],
  phase: [-360, 360],
  drift: [0, 80],
  rotation: [0, 15],
  rotationFreq: [0, 4],
  rotationPhase: [-360, 360],
  pivot: [0, 100],
  driftFreq: [0, 4],
  driftPhase: [-360, 360],
  bob2: [0, 80],
  bob2Freq: [0.02, 4],
  bob2Phase: [-360, 360],
  rotation2: [0, 15],
  rotation2Freq: [0.02, 4],
  rotation2Phase: [-360, 360],
  grow: [0, 40],
} as const;

export const ILHAM_V4_FRACTAL_SPEC = {
  magnitude: [0, 60],
  detail: [10, 400],
  evolution: [0, 300],
  octaves: [1, 8],
  flow: [0, 360],
} as const;

const HEX6 = /^#[0-9a-fA-F]{6}$/;
const num = (v: unknown, lo: number, hi: number, d: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.max(lo, Math.min(hi, n));
};
const hex = (v: unknown, d: string) => (typeof v === 'string' && HEX6.test(v.trim()) ? v.trim().toUpperCase() : d);
const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);

function clampGroup<T extends Record<string, unknown>>(raw: unknown, d: T, spec: Record<string, readonly [number, number]>): T {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out: Record<string, unknown> = { ...d };
  for (const [k, def] of Object.entries(d)) {
    if (k in spec) out[k] = num(r[k], spec[k][0], spec[k][1], def as number);
    else if (typeof def === 'boolean') out[k] = bool(r[k], def);
  }
  return out as T;
}

/** The style's settings with every missing / broken value replaced by its default. */
export function ilhamV4Settings(style: Pick<LyricStyleConfig, 'ilhamV4'> | null | undefined): IlhamV4Settings {
  const r0 = (style?.ilhamV4 ?? {}) as Partial<IlhamV4Settings> & Record<string, unknown>;
  const r = migrateIlhamV4(r0);
  const d = ILHAM_V4_DEFAULTS;
  const top: Record<string, unknown> = {};
  for (const [k, [lo, hi]] of Object.entries(ILHAM_V4_SPEC)) top[k] = num(r[k], lo, hi, d[k as keyof typeof ILHAM_V4_SPEC] as number);
  const wave = clampGroup(r.wave, d.wave as unknown as Record<string, unknown>, ILHAM_V4_WAVE_SPEC) as unknown as IlhamV4Wave;
  const swRaw = (r.sweep ?? {}) as Partial<IlhamV4Sweep>;
  const sweep = clampGroup(swRaw, d.sweep as unknown as Record<string, unknown>, ILHAM_V4_SWEEP_SPEC) as unknown as IlhamV4Sweep;
  sweep.direction = pick(swRaw.direction, ['left', 'right'] as const, d.sweep.direction);
  sweep.color = hex(swRaw.color, d.sweep.color);
  const osc = clampGroup(r.oscillate, d.oscillate as unknown as Record<string, unknown>, ILHAM_V4_OSC_SPEC) as unknown as IlhamV4Oscillate;
  osc.shape = pick((r.oscillate as Partial<IlhamV4Oscillate> | undefined)?.shape, ['sine', 'triangle', 'square', 'sawtooth'] as const, d.oscillate.shape);
  const frRaw = (r.fractal ?? {}) as Partial<IlhamV4Fractal>;
  const preset = pick(frRaw.preset, ['setting1', 'setting2', 'custom'] as const, d.fractal.preset);
  const frBase = preset === 'custom' ? d.fractal : { ...d.fractal, ...ILHAM_V4_FRACTAL_PRESETS[preset].values };
  // a named setting fills any value the save lacks; values the save has are kept (the panel writes
  // the preset's values when one is picked)
  const fractal = clampGroup(frRaw, frBase as unknown as Record<string, unknown>, ILHAM_V4_FRACTAL_SPEC) as unknown as IlhamV4Fractal;
  fractal.octaves = Math.round(fractal.octaves);
  fractal.preset = preset;
  fractal.target = pick(frRaw.target, ['text', 'video'] as const, d.fractal.target);
  return {
    ...(top as Pick<IlhamV4Settings, keyof typeof ILHAM_V4_SPEC>),
    v: ILHAM_V4_VERSION,
    textColor: hex(r.textColor, d.textColor),
    gradTop: hex(r.gradTop, d.gradTop),
    gradBottom: hex(r.gradBottom, d.gradBottom),
    accent: hex(r.accent, d.accent),
    gradientRow: pick(r.gradientRow, ['row2', 'row3', 'last', 'all', 'none'] as const, d.gradientRow),
    wave,
    sweep,
    oscillate: osc,
    fractal,
    flower: bool(r.flower, d.flower),
    flowerSide: pick(r.flowerSide, ['right', 'left'] as const, d.flowerSide),
  } as IlhamV4Settings;
}

/**
 * Old saves -> now. A value still equal to an older version's default moves to today's default;
 * values the user changed stay as they are.
 *  - v1 -> v2: 2nd-row gradient -> last row, the short 230 px wave -> the long wave, the v1 colours
 *    -> the measured ones, size 100 -> the measured size.
 *  - v2 -> v3: the re-fitted motion (wave angles / spacing / speed, the 1.30 Hz bob, the 0.50 Hz
 *    sway about the centre, no random row tilt, no side drift) and the re-measured placement.
 */
export function migrateIlhamV4(r: Partial<IlhamV4Settings> & Record<string, unknown>): Partial<IlhamV4Settings> & Record<string, unknown> {
  const v = typeof r.v === 'number' ? r.v : 1;
  if (v >= ILHAM_V4_VERSION || Object.keys(r).length === 0) return r;
  const D = ILHAM_V4_DEFAULTS as unknown as Record<string, unknown>;
  const out: Partial<IlhamV4Settings> & Record<string, unknown> = { ...r };
  const moveGroup = (key: 'wave' | 'oscillate', olds: Array<Record<string, unknown>>) => {
    const raw = out[key];
    if (!raw || typeof raw !== 'object') return;
    const g = { ...(raw as unknown as Record<string, unknown>) };
    const d = D[key] as Record<string, unknown>;
    for (const old of olds) for (const [k, o] of Object.entries(old)) if (g[k] === o) g[k] = d[k];
    out[key] = g as never;
  };
  if (v < 2) {
    if (r.gradientRow === undefined || r.gradientRow === 'row2') out.gradientRow = 'last';
    if (r.size === 100) out.size = ILHAM_V4_DEFAULTS.size;
    for (const [k, old] of Object.entries(V1_COLOURS)) if (typeof r[k] === 'string' && (r[k] as string).toUpperCase() === old) out[k] = D[k];
  }
  // v1 and v2 defaults both move to today's (a v1 save never had v2 values it did not choose)
  moveGroup('wave', v < 2 ? [V1_WAVE, V2_WAVE] : [V2_WAVE]);
  moveGroup('oscillate', [V2_OSC]);
  for (const [k, old] of Object.entries(V2_TOP)) if (out[k] === old) out[k] = D[k];
  return out;
}

/** The settings as the reference clip has them. */
export function ilhamV4ResetToReference(): IlhamV4Settings {
  return JSON.parse(JSON.stringify(ILHAM_V4_DEFAULTS)) as IlhamV4Settings;
}

/** Colour presets (gradient top, gradient bottom, glow). The first is the reference. */
export const ILHAM_V4_PALETTES: ReadonlyArray<{ id: string; label: string; gradTop: string; gradBottom: string; accent: string; flowerHue: number }> = [
  { id: 'violet', label: 'Violet (reference)', gradTop: '#FF00FF', gradBottom: '#7A00E8', accent: '#C80CFF', flowerHue: 0 },
  { id: 'rose', label: 'Rose', gradTop: '#FF6FB5', gradBottom: '#E0287A', accent: '#FF2E8F', flowerHue: 50 },
  { id: 'ice', label: 'Ice blue', gradTop: '#8FE3FF', gradBottom: '#3D7BFF', accent: '#2F8CFF', flowerHue: -60 },
  { id: 'ember', label: 'Ember', gradTop: '#FFD15C', gradBottom: '#FF5A2B', accent: '#FF6A1F', flowerHue: 110 },
  { id: 'mint', label: 'Mint', gradTop: '#9CFFD9', gradBottom: '#22C38A', accent: '#1FD796', flowerHue: -150 },
  { id: 'crimson', label: 'Crimson', gradTop: '#FF6B6B', gradBottom: '#B0102E', accent: '#E3122F', flowerHue: 75 },
];

// ---- layout ------------------------------------------------------------------------------------

/** Reference geometry, as fractions of the frame height (16:9). */
export const V4_FONT_H = 0.114;
export const V4_ROW1_BASELINE = 0.476;
export const V4_ROW_GAP = 1.17;
export const V4_FLOWER_H = 0.47;

/**
 * Split a phrase's words into rows the way the reference does: a line break the user typed
 * ("\n" or " / ") always wins; otherwise as few rows as fit `maxW`, balanced in width, a break after
 * a hyphenated word ("tho-") preferred, and the first row never much shorter than the next.
 */
export function ilhamV4Rows(widths: number[], maxW: number, hyphenAfter: boolean[] = [], forced: number[] = [], spaceW = 0): number[][] {
  const n = widths.length;
  if (n === 0) return [];
  // user breaks split the phrase into segments, each laid out on its own
  const cuts = [...new Set(forced.filter((i) => i > 0 && i < n))].sort((a, b) => a - b);
  if (cuts.length) {
    const out: number[][] = [];
    let s = 0;
    for (const c of [...cuts, n]) {
      const seg = ilhamV4Rows(widths.slice(s, c), maxW, hyphenAfter.slice(s, c), [], spaceW);
      for (const row of seg) out.push(row.map((i) => i + s));
      s = c;
    }
    return out;
  }
  const sp = spaceW;
  const rowW = (a: number, b: number) => {
    let w = 0;
    for (let i = a; i < b; i++) w += widths[i] + (i > a ? sp : 0);
    return w;
  };
  const fullW = rowW(0, n);
  if (n === 1) return [[0]];
  let rows = Math.max(2, Math.ceil(fullW / Math.max(1, maxW)));
  // a short phrase that fits on one row still goes on two rows when it has 2+ words (the reference
  // never shows a finished multi-word phrase on one row), unless it is very short
  if (fullW < maxW * 0.2) rows = 1;
  rows = Math.min(rows, n);
  if (rows === 1) return [Array.from({ length: n }, (_, i) => i)];
  // dynamic programming over break positions: minimise width spread + penalties
  type Best = { cost: number; breaks: number[] };
  const memo = new Map<string, Best>();
  const solve = (start: number, left: number): Best => {
    const key = `${start}:${left}`;
    const hit = memo.get(key);
    if (hit) return hit;
    let best: Best = { cost: Infinity, breaks: [] };
    if (left === 1) {
      const w = rowW(start, n);
      best = { cost: w > maxW ? (w - maxW) * 4 : 0, breaks: [] };
    } else {
      for (let b = start + 1; b <= n - (left - 1); b++) {
        const w = rowW(start, b);
        const rest = solve(b, left - 1);
        const next = rowW(b, rest.breaks[0] ?? n);
        let c = rest.cost + Math.abs(w - next) + (w > maxW ? (w - maxW) * 4 : 0);
        if (hyphenAfter[b - 1]) c -= Math.max(w, next) * 0.45;
        if (w < next * 0.55) c += (next - w) * 0.3;
        if (c < best.cost) best = { cost: c, breaks: [b, ...rest.breaks] };
      }
    }
    memo.set(key, best);
    return best;
  };
  // smart breaking: when every split into `rows` rows still has a row wider than `maxW` (it would
  // run into the flower), try one or two more rows, like the reference's "this is / everything /
  // i need"; a lone word wider than the limit can't be helped, so stop once rows == words
  let { breaks } = solve(0, rows);
  const over = (br: number[]) => {
    let a = 0;
    for (const b of [...br, n]) {
      if (b - a > 1 && rowW(a, b) > maxW + 0.5) return true;
      a = b;
    }
    return false;
  };
  for (let extra = 1; extra <= 2 && over(breaks) && rows + extra <= n; extra++) {
    memo.clear();
    breaks = solve(0, rows + extra).breaks;
  }
  const out: number[][] = [];
  let s = 0;
  for (const b of [...breaks, n]) {
    out.push(Array.from({ length: b - s }, (_, i) => s + i));
    s = b;
  }
  return out;
}

/**
 * The widest a row may be (px) so it never runs into the flower: the user's line width, capped at
 * the gap between the text's left edge and the flower's left edge (less ~0.07 W of air) when the
 * flower sits to the right of the text in a landscape frame. The reference breaks "this is
 * everything i need" into three rows for exactly this reason. Never below 18 % of the width, so a
 * moved / huge flower can't squeeze the lyric into one word per row.
 */
export function ilhamV4RowLimit(s: Pick<IlhamV4Settings, 'maxWidth' | 'textX' | 'flower' | 'flowerSide' | 'flowerX' | 'flowerSize'>, W: number, H: number): number {
  const userMax = (s.maxWidth / 100) * W;
  const portrait = W < H * 0.9;
  if (!s.flower || portrait) return userMax;
  const sideX = s.flowerSide === 'left' ? 100 - s.flowerX : s.flowerX;
  const left = (s.textX / 100) * W;
  const cx = (sideX / 100) * W;
  if (cx <= left) return userMax;
  // the drawn flower box is V4_FLOWER_H * H * size * 1.22; its petals reach ~92 % of the half box
  const half = (V4_FLOWER_H * H * (s.flowerSize / 100) * 1.22 * 0.92) / 2;
  // the reference keeps ~0.07 W of clear air between the longest row ("I can't change") and the petals
  const room = cx - half - left - 0.07 * W;
  return Math.min(userMax, Math.max(0.18 * W, room));
}

/**
 * Sweep band centres (layer px) at time `t` that can touch [x0, x1]: one band every `spacing`,
 * sliding at `speed` (right -> left for 'left'). Pure in time, so the preview and the export agree.
 */
export function ilhamV4SweepCentres(sw: Pick<IlhamV4Sweep, 'spacing' | 'speed' | 'direction' | 'width' | 'angle'>, t: number, unit: number, x0: number, x1: number, rowH: number): number[] {
  const sp = Math.max(4, sw.spacing * unit);
  const shift = (sw.direction === 'left' ? -1 : 1) * sw.speed * unit * t;
  const lean = Math.abs(Math.tan((sw.angle * Math.PI) / 180)) * rowH;
  const reach = sw.width * unit + lean;
  const off = ((shift % sp) + sp) % sp;
  const first = Math.floor((x0 - reach - off) / sp);
  const out: number[] = [];
  for (let k = first; k * sp + off <= x1 + reach; k++) out.push(k * sp + off);
  return out;
}

/** Which rows (0-based) get the gradient. */
export function ilhamV4GradientRows(mode: IlhamV4GradientRow, rowCount: number): boolean[] {
  return Array.from({ length: rowCount }, (_, i) => {
    if (mode === 'none') return false;
    if (mode === 'all') return true;
    if (mode === 'row2') return i === 1;
    if (mode === 'row3') return i === 2;
    return rowCount > 1 && i === rowCount - 1;
  });
}

// ---- timing ------------------------------------------------------------------------------------

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
export const smooth = (v: number) => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};
export const easeOut = (v: number) => 1 - Math.pow(1 - clamp01(v), 3);

/** A white-row word `age` s after it was sung: its colour mix (0 = accent tint, 1 = white) and alpha. */
export function ilhamV4WhiteLand(age: number, whiteSec: number): { white: number; alpha: number } {
  if (age < 0) return { white: 0, alpha: 0 };
  return { white: whiteSec <= 0 ? 1 : smooth(age / whiteSec), alpha: 0.55 + 0.45 * smooth(age / 0.07) };
}

/** A gradient-row word `age` s after it was sung: brightness, alpha and glow, each 0 - 1. */
export function ilhamV4WarmLand(age: number, warmSec: number): { light: number; alpha: number; glow: number } {
  if (age < 0) return { light: 0, alpha: 0, glow: 0 };
  const k = warmSec <= 0 ? 1 : easeOut(age / warmSec);
  return { light: 0.35 + 0.65 * k, alpha: 0.45 + 0.55 * k, glow: warmSec <= 0 ? 1 : smooth(age / (warmSec * 1.35)) };
}

/** A waveform of `shape` at phase `p` (cycles), in -1 .. 1. */
export function oscWave(shape: IlhamV4WaveShape, p: number): number {
  const f = p - Math.floor(p);
  switch (shape) {
    case 'triangle':
      return 1 - 4 * Math.abs(f - 0.5);
    case 'square':
      // softened edges so it never pops
      return Math.tanh(Math.sin(2 * Math.PI * p) * 6);
    case 'sawtooth':
      return 2 * f - 1;
    default:
      return Math.sin(2 * Math.PI * p);
  }
}

/** Beat phase (in beats, continuous) at time `t` from beat times; null without at least 2 beats. */
export function beatPosition(t: number, beats: readonly number[] | null | undefined): number | null {
  if (!beats || beats.length < 2) return null;
  if (t <= beats[0]) return (t - beats[0]) / Math.max(0.2, beats[1] - beats[0]);
  let lo = 0;
  let hi = beats.length - 1;
  if (t >= beats[hi]) return hi + (t - beats[hi]) / Math.max(0.2, beats[hi] - beats[hi - 1]);
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (beats[m] <= t) lo = m;
    else hi = m;
  }
  return lo + (t - beats[lo]) / Math.max(0.05, beats[hi] - beats[lo]);
}

export interface IlhamV4BlockPose {
  /** px offset at the frame's scale */
  dx: number;
  dy: number;
  /** radians */
  rot: number;
  scale: number;
}

/**
 * The text block's oscillation at time `t` (`phraseAge` s into the phrase). `unit` = frame height
 * / 720, so the reference's pixel values hold at any size.
 */
export function ilhamV4BlockPose(s: IlhamV4Oscillate, t: number, phraseAge: number, unit: number, beats?: readonly number[] | null, blockW = 0): IlhamV4BlockPose {
  const grow = 1 + (s.grow / 100) * easeOut(Math.max(0, phraseAge) / 1.6) - (s.grow / 100) * 0.5;
  if (!s.enabled) return { dx: 0, dy: 0, rot: 0, scale: grow };
  const bp = s.beatSync ? beatPosition(t, beats) : null;
  const cyc = bp !== null ? bp : t * s.frequency;
  const ph = s.phase / 360;
  const main = oscWave(s.shape, cyc + ph);
  // drift: its own rate (v3) or half the bob rate, a quarter turn on (driftFreq 0, v1 / v2)
  const side = s.driftFreq > 0 ? Math.sin(2 * Math.PI * (t * s.driftFreq + (s.driftPhase ?? 0) / 360)) : Math.sin(2 * Math.PI * (cyc * 0.5 + ph + 0.25));
  // a second, slower layer along the same axis (its own clock, never the beat)
  const main2 = (s.bob2 ?? 0) > 0 ? Math.sin(2 * Math.PI * (t * s.bob2Freq + (s.bob2Phase ?? 0) / 360)) * s.bob2 * unit : 0;
  const a = (s.direction * Math.PI) / 180;
  const mag = s.magnitude * unit;
  const drift = s.drift * unit;
  // main axis along `direction` (90 = down), drift across it
  let dx = Math.cos(a) * (mag * main + main2) + Math.cos(a - Math.PI / 2) * drift * side;
  let dy = Math.sin(a) * (mag * main + main2) + Math.sin(a - Math.PI / 2) * drift * side;
  // sway: its own rate (v3) or half the bob rate (rotationFreq 0, the v1 / v2 behaviour)
  const rc = s.rotationFreq > 0 ? t * s.rotationFreq + (s.rotationPhase ?? 0) / 360 : cyc * 0.5 + ph + (s.rotationPhase ?? 0) / 360;
  const rot2 = (s.rotation2 ?? 0) > 0 ? ((s.rotation2 * Math.PI) / 180) * Math.sin(2 * Math.PI * (t * s.rotation2Freq + (s.rotation2Phase ?? 0) / 360)) : 0;
  const rot = ((s.rotation * Math.PI) / 180) * Math.sin(2 * Math.PI * rc) + rot2;
  // the block turns about `pivot` % of its width (the layer itself turns about its left edge, so
  // shift it by the difference): rotation about c = rotation about the edge + (c - R c)
  const cx = ((s.pivot ?? 0) / 100) * blockW * grow;
  if (cx !== 0 && rot !== 0) {
    dx += cx * (1 - Math.cos(rot));
    dy -= cx * Math.sin(rot);
  }
  return { dx, dy, rot, scale: grow };
}

/** Small deterministic hash -> 0..1 (per phrase / row seeds). */
export function ilhamV4Hash(a: number, b: number): number {
  let h = (Math.imul(a + 0x9e37, 0x85ebca6b) ^ Math.imul(b + 0x7f4a, 0xc2b2ae35)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/**
 * Independent per-row tilt (radians) at time `t`: every row of a phrase gets its own phase and a
 * slightly different speed (seeded by phrase + row), so neighbouring rows lean apart like the
 * reference instead of following one shared wave.
 */
export function ilhamV4RowTilt(w: Pick<IlhamV4Wave, 'enabled' | 'rowTilt' | 'rowTiltSpeed'>, t: number, phrase: number, row: number): number {
  if (!w.enabled || !(w.rowTilt > 0)) return 0;
  const r1 = ilhamV4Hash(phrase, row);
  const r2 = ilhamV4Hash(row + 17, phrase + 3);
  const speed = w.rowTiltSpeed * (0.75 + 0.5 * r2);
  const sign = row % 2 === 0 ? 1 : -1;
  return sign * ((w.rowTilt * Math.PI) / 180) * Math.sin(2 * Math.PI * (t * speed + r1));
}

/** Wave Warp displacement (px) at a layer point, as Alight Motion computes it. */
export function waveWarpOffset(
  w: IlhamV4Wave,
  x: number,
  y: number,
  t: number,
  unit: number,
  anchor: { x: number; y: number },
  span: number
): { dx: number; dy: number } {
  if (!w.enabled || w.magnitude <= 0) return { dx: 0, dy: 0 };
  const dir = (w.direction * Math.PI) / 180;
  const along = (x - anchor.x) * Math.cos(dir) + (y - anchor.y) * Math.sin(dir);
  const phase = ((w.phase + w.phaseSpeed * t) * Math.PI) / 180;
  const k = (2 * Math.PI) / Math.max(1, w.spacing * unit);
  let amt = Math.sin(along * k - phase) * w.magnitude * unit;
  if (w.damping > 0) {
    const d = Math.hypot(x - anchor.x, y - anchor.y) / Math.max(1, span);
    amt *= 1 - (w.damping / 100) * (1 - Math.min(1, d));
  }
  const pa = dir + (w.warpAngle * Math.PI) / 180;
  return { dx: Math.cos(pa) * amt, dy: Math.sin(pa) * amt };
}

/** Flower breathing / drift / turn at time `t`. */
export function ilhamV4FlowerPose(s: Pick<IlhamV4Settings, 'flowerPulse' | 'flowerSway'>, t: number, unit: number, beats?: readonly number[] | null): { scale: number; dx: number; dy: number; rot: number } {
  const bp = beatPosition(t, beats);
  const cyc = bp !== null ? bp / 4 : t / 2.2;
  const pulse = (s.flowerPulse / 50) * 0.085;
  const sway = s.flowerSway / 50;
  return {
    scale: 1 + pulse * Math.sin(2 * Math.PI * cyc - Math.PI / 2) * 0.5 + pulse * 0.5 * Math.sin(2 * Math.PI * cyc),
    dx: sway * 8 * unit * Math.sin(2 * Math.PI * (t / 4.7) + 0.6),
    dy: sway * 9 * unit * Math.sin(2 * Math.PI * (t / 3.3) + 1.9),
    rot: sway * ((1.6 * Math.PI) / 180) * Math.sin(2 * Math.PI * (t / 5.9)),
  };
}

export const ILHAM_V4_FONT_STACK = '"Mickten", "Berkshire Swash", Georgia, cursive';
/** Fonts the preview / export must load before drawing. */
export function ilhamV4FontLoads(style: Pick<LyricStyleConfig, 'animationStyle'> | null | undefined): string[] {
  return style?.animationStyle === 'ilham-v4' ? ['400 82px "Mickten"'] : [];
}
