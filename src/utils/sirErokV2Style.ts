/**
 * "sir.erok v2": pure (DOM-free, unit-tested) logic. A style (`sir-erok-v2`, every setting nested in
 * `style.sirErokV2`, one Firestore field).
 *
 * Reference (settings v2): the user's clip files/uploads/1000039636 (1440x1080 4:3, 60 fps, 18 s,
 * "Telephone"), measured frame by frame (spec + scripts: work/sir-erok-v2/). All numbers are frame px of
 * that clip; R = disc radius = 238.4 px = 0.2207 H.
 *  - A clear jewel case seen in 3D: yaw 15 deg (right side toward the viewer, right spine 1.19x taller
 *    than the left edge), focal 3.1 R, case local x -1.2R..+1.0R, y +-1.045R. The pose is static; the
 *    camera moves it. The disc inside shows the project's CD image (the album cover filling the disc,
 *    dark clear hub, bright rim) and SPINS clockwise at 130 deg/s.
 *  - "@sir.erok" bold slab-serif handle above the case's top-left corner (flat, -0.8 deg), a dashed
 *    waveform with audio bars under it (x -1.17R..+1.18R, y +1.47R, slope +3.3 deg).
 *  - On the left, white Roboto-like text, ROWS LEFT-ALIGNED, block centred at x 33.5 % / y 50.5 %,
 *    builds word by word and long words syllable by syllable ("te" -> "tele" -> "telephone"); every
 *    reveal re-wraps (~4.7 em a row) and re-fits the block; letters shrink left to right.
 *  - Every 4th line is RED (#EE0201, a narrow face) and lands OVER the previous white line, which holds
 *    ~0.13 s and then fades out over ~0.4 s.
 *  - CD movement (settings v4, 2026-12-28): the user's motion clip files/uploads/1000039748 (1920x1080,
 *    59 fps VFR, 17.2 s) tracked frame by frame (phase correlation + affine ECC, work/sir-erok-cd/analysis):
 *    the case only TRANSLATES (scale 1 +- 0.0002, rotation 0 +- 0.004 deg, disc does not spin) along one
 *    closed loop that repeats every 1.25 s exactly; a 6-harmonic Fourier series of it leaves 0.13 px
 *    across the path (the rest is the screen recorder's frame-time jitter). Applied to the CD / case /
 *    handle / waveform only: the text is static. Extra (off at the reference): amplitude, speed, angle,
 *    slack (spring lag + overshoot), XY shake, Z shake, lean, zoom pulse, beat kick, camera strength.
 *  - Intro: glowing ring dot -> iris with a bright band -> light line sweep (0..0.8 s), then black until
 *    the first lyric; outro: the same backwards over the last 0.8 s.
 *  - Text (settings v5, 2026-12-28): the user's clip files/uploads/1000039641 (960x720 4:3, 30 fps, 15 s)
 *    tracked frame by frame (work/sir-erok-text/analysis): ONE lyric animation, words typing on as they
 *    are sung, in 1-3 short balanced rows (never more than 3 in the clip: 65 / 57 / 16 frames with 1 / 2 / 3
 *    rows). The block is a plane turned in 3D with its LEFT side toward the viewer (letters 0.78x as tall
 *    across a 0.38 W row; tops slope down +2.5 deg, bottoms up -2.4 deg, so the row centre line is level)
 *    and it rotate-swings -2.74 cos(2 pi t / 1.305 s) deg (fit leaves 0.27 of 0.93 deg rms) while it sways
 *    sideways 1.9 % of the width every 1.42 s. The red line, syllables, accent / outline / echo / glitch /
 *    dust / star / stretch extras and the landing morph are gone (v5 saves drop them).
 *  - Whole-frame camera (v5): riri v1's measured camera (data/ririCamera.ts: zoom, roll, drift, 5.65 s
 *    loop) moves the whole frame (text, CD, handle, bars) about the disc centre, strength + speed sliders.
 *  - Wobble movement v2 (v9, default): a gentle whole-frame wobble derived from the NEW reference clip's
 *    measured camera (data/erok2CameraV2.ts: the "Telephone" clip 1440x1080 60 fps, work/sir-erok-cam2,
 *    one rigid move of the whole frame on a 3.000 s loop, 180 frames, two bars at 120 BPM). The measured
 *    swing zoomed out to 87 % and swung the disc centre +114 / -89 px, which pushed the layout out of
 *    place; wobble v2 (data/erok2WobbleV2.ts) removes the loop's mean and keeps 30 % of the zoom, 50 % of
 *    the roll and 50 % of the pan, turning and swaying the picture about the FRAME CENTRE: zoom
 *    0.977..1.021 (never zooms out below 97.7 %), roll -1.08..+1.15 deg, frame-centre sway -27..+32 px
 *    across and -32..+13 px down, mean offset 0. It starts at t = 91/60 s and eases in over 0.8 s. Its
 *    own speed drives the optional "Glow on camera moves" (no glow on the clip itself).
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { SHARED_FONTS } from './fontCatalogue';
import { hash3, strHash } from './textSpriteCache';
import { RIRI_GLOW_RELEASE_SEC, RIRI_GLOW_STEP_SEC, RIRI_GLOW_TAPS, RIRI_MOTION_RADIUS, computeRiriCamera, ririGlowAmount, ririGlowEnvelope } from './ririStyle';
import { beatInvertSettings, gapSymbolEmUnit, instrGapAt, instrGapPlan, lyricFlipAt, lyricFlipTimes, type GapSymbolPlace } from './beatInvert';
import { RIRI_CAM_DX, RIRI_CAM_DY, RIRI_CAM_SCALE } from '../data/ririCamera';
import { EROK2_CAM_V2_FPS, EROK2_CAM_V2_PERIOD_SEC, EROK2_CAM_V2_T0 } from '../data/erok2CameraV2';
import { EROK2_WOBBLE_V2_DX, EROK2_WOBBLE_V2_DY, EROK2_WOBBLE_V2_EASE_SEC, EROK2_WOBBLE_V2_ROT_DEG, EROK2_WOBBLE_V2_SCALE } from '../data/erok2WobbleV2';
export const SIR_EROK_V2_VERSION = 15;
// ---- fonts -------------------------------------------------------------------------------------------------

export const EROK2_FONTS = [
  {
    id: 'roboto',
    label: 'Roboto (reference look: a regular neo-grotesque)',
    family: '"TypoEdit Roboto", Roboto, "Helvetica Neue", Helvetica, Arial, sans-serif',
    load: '"TypoEdit Roboto"',
  },
  {
    id: 'narrow',
    label: 'Arial Narrow (reference; Liberation Sans Narrow until Arial Narrow is installed)',
    family: '"Arial Narrow", "Liberation Sans Narrow", "Roboto Condensed", Arial, sans-serif',
    load: '"Liberation Sans Narrow"',
  },
  { id: 'libnarrow', label: 'Liberation Sans Narrow (bundled Arial Narrow look-alike)', family: '"Liberation Sans Narrow", "Arial Narrow", Arial, sans-serif', load: '"Liberation Sans Narrow"' },
  { id: 'arial', label: 'Arial (wider)', family: '"Cadence Arial", Arial, Helvetica, sans-serif', load: '"Cadence Arial"' },
  { id: 'condensed', label: 'Roboto Condensed', family: '"Roboto Condensed", "Arial Narrow", Arial, sans-serif', load: '"Roboto Condensed"' },
  // 2026-12-31 the one shared font list (fontCatalogue.ts, Primo v2's 19 faces): every style offers it
  ...SHARED_FONTS.filter((f) => f.id !== 'arial').map((f) => ({ id: f.id, label: f.label, family: f.stack, load: f.load })),
];
const EROK2_FONT_IDS = EROK2_FONTS.map((f) => f.id) as readonly string[];
/** The handle above the case: a heavy slab serif (Zilla Slab SemiBold, SIL OFL, bundled). */
export const EROK2_HANDLE_FAMILY = '"Erok2 Slab", "Zilla Slab", Rockwell, "Roboto Slab", Georgia, serif';
export const EROK2_HANDLE_DEFAULT = '@sir.erok';
export const EROK2_FONT_LOADS: readonly string[] = ['400 48px "TypoEdit Roboto"', '400 48px "Liberation Sans Narrow"', '700 48px "Liberation Sans Narrow"', '600 64px "Erok2 Slab"'];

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
} as const;

// ---- settings ----------------------------------------------------------------------------------------------

export type Erok2BgFlip = 'off' | 'line' | 'word' | 'beat';
/** Words revealed whole ('off', the only animation since v5) or syllable by syllable (kept for the pure helpers). */
export type Erok2Syllables = 'off' | 'long' | 'all';
export type Erok2Align = 'left' | 'center';
export type Erok2Case = 'asis' | 'upper';
/** Whole-frame camera: 'v2' = this clip's own measured 3 s loop (default), 'v1' = riri v1's curve. */
export type Erok2FrameCamVersion = 'v1' | 'v2';
/** Auto text stretch: the whole text block (reference) or only the newest word. */
export type Erok2StretchScope = 'block' | 'word';
/**
 * The disc / case artwork. 'classic' is the original look (the disc picture printed on the disc in
 * the white line-art case) and 'xray' the X-ray glass reference. The other 14 are detailed painted
 * jewel-case fronts (see sirErokV2CdArt.ts, bitmaps in src/assets/thunder and src/assets/erok2cd):
 * the six thunderclouds looks sampled from the reference clips (gold, amethyst, frost, outline,
 * chrome, smoke) and eight painted cases in the same style (rose gold filigree, obsidian silver,
 * glacier ice, pink kawaii, matte black serpent, cyber neon, Carrara marble, magma lava). The case
 * front is drawn over the spinning disc, which shows through its transparent tray opening and is
 * printed with the user's CD picture. "Black and white CD" (`cdMono`) renders the whole case, disc
 * and print in monochrome.
 */
export const EROK2_CD_STYLES = [
  { id: 'classic', label: 'Classic', hint: 'Your CD image printed on the disc in the white line-art case (the original look)' },
  { id: 'xray', label: 'X-ray Glass', hint: 'Clear see-through disc with glowing rings in a glowing white wireframe case on black (the reference)' },
  { id: 'gold', label: 'Gold Tray', hint: 'Brushed gold metal tray with an advisory sticker, moulded cut-outs and a gold hub' },
  { id: 'amethyst', label: 'Amethyst Crest', hint: 'Purple amethyst case with a tribal crest, thorns, roses and an ornate hub' },
  { id: 'frost', label: 'Frost Tray', hint: 'Frosted silver tray with a white hub, moulded cut-outs and a label window' },
  { id: 'outline', label: 'Clear Outline', hint: 'Clear outline case with white label sheets, a barcode strip and a clear tray' },
  { id: 'chrome', label: 'Chrome X-Frame', hint: 'Black chrome X-frame case with glowing bevels, a barcode strip and label window' },
  { id: 'smoke', label: 'Smoke Tray', hint: 'Smoked charcoal tray with a label window, moulded cut-outs and a dark hub' },
  { id: 'rosegold', label: 'Rose Gold Filigree', hint: 'Blush rose-gold case with engine-turned metal, engraved baroque filigree, sculpted pink roses, a ROSE GOLD card and barcode' },
  { id: 'obsidian', label: 'Obsidian Silver', hint: 'Polished black obsidian with a silver tribal crest, a black glass plaque, an oval medallion with a silver rose and silver filigree' },
  { id: 'glacier', label: 'Glacier Ice', hint: 'Icy blue frosted glass tray with carved snowflakes, ice crystal corners, icicles and a white snowflake hub' },
  { id: 'kawaii', label: 'Pink Kawaii', hint: 'Pastel pink kawaii case with glossy hearts, a ribbon bow, sparkles, a heart hub and a pink advisory badge' },
  { id: 'serpent', label: 'Matte Black Serpent', hint: 'Matte black leather case with a scaled emerald serpent, a coiled serpent emblem in the hub and emerald filigree' },
  { id: 'cyber', label: 'Cyber Neon', hint: 'Neon blue cyber case with glowing circuit lines, a cassette playlist sticker and an advisory badge' },
  { id: 'marble', label: 'Carrara Marble', hint: 'White Carrara marble with grey veining, fine gold kintsugi seams and gold corner scrollwork' },
  { id: 'magma', label: 'Magma Lava', hint: 'Black volcanic basalt with glowing orange lava cracks, charred iron scrollwork and a molten hub' },
] as const;
export type Erok2CdStyle = (typeof EROK2_CD_STYLES)[number]['id'];
export const EROK2_CD_STYLE_IDS = EROK2_CD_STYLES.map((s) => s.id) as readonly Erok2CdStyle[];
export interface SirErokV2Settings {
  v: number;
  /** Background (reference black) and its flipped light colour. */
  bg: string;
  bgAlt: string;
  /** Text colour on the dark / light background. */
  ink: string;
  inkAlt: string;

  /** Face: an EROK2_FONTS id or 'custom:<family>'. */
  font: string;
  fontWeight: number;
  /** As written (reference) or capitals. */
  textCase: Erok2Case;
  /** Letter spacing, % of an em. */
  tracking: number;
  /** Letter width, % (the reference face is ~8 % narrower than Roboto: 92). */
  squeeze: number;
  /** Curly apostrophes ("you’re"), as in the reference. */
  curly: boolean;
  /** Rows left-aligned in the block (reference) or each row centred. */
  align: Erok2Align;

  /** Largest letter size for a single word, % of the frame height (reference 37). */
  maxEm1: number;
  /** Largest letter size for two or more words, % H (reference 19.6). */
  maxEm: number;
  /** Row pitch, em (reference 1.17). */
  pitch: number;
  /** Most rows on screen at once (1-5, reference 3: the reference shows 1-3 short rows of 1-2 words). */
  maxRows: number;
  /**
   * Most words on screen at once (reference 5). A longer lyric line is split into short phrase pages at
   * natural breaks ("Ain’t nobody in here / that could say / that I did you wrong"); each page clears the
   * screen and starts big again.
   */
  maxWords: number;
  /** Longest row, em of the face (reference 4.1: one or two short words a row); longer lines take more rows. */
  rowLen: number;
  /**
   * Optional word kick, % (0 = the default: each new word pops in with one clean cut, the block already
   * at its new size). Above 0 a new word gets a soft motion blur for a frame or two (an average of shifted
   * copies, never brighter or bolder than the text) and the block eases in from at most a few % larger.
   */
  wordKick: number;
  /** Glow burst on every camera move (riri v1's camera glow): on / off and strength (50 = riri v1's reference). */
  moveGlow: boolean;
  moveGlowStrength: number;
  /** The text plane turned in 3D, left side toward you, % (100 = the reference: letters 0.78x as tall across a 0.38 W row). */
  persp: number;
  /** Base roll of the text block, degrees clockwise (reference 0). */
  textRoll: number;
  /** Rotate-swing of the text, % (100 = the reference +-2.74 deg) and its speed (1 = one swing every 1.305 s). */
  swing: number;
  swingSpeed: number;
  /** Sideways sway of the text, % (100 = the reference +-1.9 % of the width every 1.42 s). */
  sway: number;
  /** Whole-frame camera on / off, strength % and speed %, and which camera: v2 (this clip, default) or riri v1. */
  frameCam: boolean;
  frameCamStrength: number;
  frameCamSpeed: number;
  frameCamVersion: Erok2FrameCamVersion;
  /** Text box width, % of the stage width (reference 38). */
  boxWidth: number;
  /** Text box centre across, % of the stage width (reference 35.7). */
  boxCenterX: number;
  /** Text block centre down, % of the stage height (reference 50). */
  boxCenterY: number;
  /** Text box height, % of the stage height (reference 70). */
  boxHeight: number;
  /** CD movement on / off, loop amplitude % (100 = the reference path) and speed (1 = the reference 1.25 s loop). */
  camOn: boolean;
  camAmount: number;
  camSpeed: number;
  /** Everything the movement does (loop, shakes, lean, zoom, beat kick) scaled together, % (reference 100). */
  camStrength: number;
  /** The loop path turned on screen, degrees (reference 0). */
  moveAngle: number;
  /** Slack: the CD follows the path on a spring (lags and overshoots), % (reference 0 = rigid). */
  moveSlack: number;
  /** Seeded hand-held shake across (XY) and in depth (Z = size), % (reference 0). */
  shakeXY: number;
  shakeZ: number;
  /** The CD leans (rolls) into its sideways movement, degrees at full speed (reference 0). */
  lean: number;
  /** Zoom in / out once a loop, % (reference 0). */
  zoomPulse: number;
  /** Kick on each beat (zoom + dip), % (reference 0). */
  beatReact: number;
  /** Seed of the shake pattern. */
  moveSeed: number;
  /** CD spin, degrees per second clockwise (reference 130; 0 = still). */
  spin: number;
  /** Disc picture: the project's CD image / first photo (reference: the album cover) or the built-in print. */
  discSource: 'cover' | 'print';
  /** Black and white disc picture. */
  discMono: boolean;
  /** Black and white CD: the whole case artwork, tray, hub, stickers and disc picture in monochrome. */
  cdMono: boolean;
  /** CD + case artwork style (classic = the original printed disc in the line-art case). */
  cdStyle: Erok2CdStyle;
  /** Case turned in 3D: yaw (right side toward you, reference 15 deg) and pitch (bottom toward you). */
  caseYaw: number;
  casePitch: number;
  /** Slow sway of the CD tilt, degrees (reference 0: the pose is still, only the camera moves it). */
  tiltSway: number;
  /** Case size, % (100 = the reference). */
  cdSize: number;
  /** Scene (CD, handle, bars) stays black after the intro until the first lyric (off by default: it left the preview black). */
  waitFirst: boolean;
  /**
   * Auto text stretch (reference clip 1000042461): a word lands at its normal height, then the text
   * grows steadily TALLER (widths unchanged) for as long as that word is the newest on screen, and
   * snaps back to its normal height when the next word lands. On by default.
   */
  stretch: boolean;
  /** How much taller the text grows before the next word lands, % (50 = 1.5x height; the reference's peak). */
  stretchIntensity: number;
  /** Stretch speed, % of the reference timing (100 = full height at the next landing; 200 = twice as fast). */
  stretchSpeed: number;
  /** What stretches: the whole text block (reference) or only the word that just landed. */
  stretchScope: Erok2StretchScope;

  /** Handle above the case. */
  handleShow: boolean;
  handleText: string;
  handleSize: number;
  handleHideAt: boolean;
  /** Dotted baseline + audio bars under the case. */
  waveShow: boolean;
  waveAmp: number;

  /** Background flips to white (per line / on the beat); off by default. */
  bgFlip: Erok2BgFlip;
  /** Intro + outro length, s (reference 0.8; 0 = none). */
  introSec: number;
  seed: number;
  /** The style's own CD image (a photo asset id on this device; '' = the first background photo). See cdImage.ts. */
  cdImageId: string;
}

export const SIR_EROK_V2_DEFAULTS: SirErokV2Settings = {
  v: SIR_EROK_V2_VERSION,
  bg: EROK2_COLORS.bg,
  bgAlt: EROK2_COLORS.bgAlt,
  ink: EROK2_COLORS.ink,
  inkAlt: EROK2_COLORS.inkAlt,
  font: 'roboto',
  fontWeight: 400,
  textCase: 'asis',
  tracking: 0,
  squeeze: 92,
  curly: true,
  align: 'left',
  maxEm1: 39.5,
  maxEm: 26.5,
  pitch: 1.12,
  maxRows: 3,
  maxWords: 5,
  rowLen: 4.1,
  wordKick: 0,
  moveGlow: true,
  moveGlowStrength: 50,
  persp: 100,
  textRoll: 0,
  swing: 100,
  swingSpeed: 1,
  sway: 100,
  frameCam: true,
  frameCamStrength: 100,
  frameCamSpeed: 100,
  frameCamVersion: 'v2',
  boxWidth: 54,
  boxCenterX: 37,
  boxCenterY: 51,
  boxHeight: 56,
  camOn: true,
  camAmount: 100,
  camSpeed: 1,
  camStrength: 100,
  moveAngle: 0,
  moveSlack: 0,
  shakeXY: 0,
  shakeZ: 0,
  lean: 0,
  zoomPulse: 0,
  beatReact: 0,
  moveSeed: 1,
  spin: 170,
  discSource: 'cover',
  discMono: false,
  cdMono: false,
  cdStyle: 'classic',
  caseYaw: 15,
  casePitch: 0,
  tiltSway: 0,
  cdSize: 100,
  waitFirst: false,
  stretch: true,
  stretchIntensity: 50,
  stretchSpeed: 100,
  stretchScope: 'block',
  handleShow: true,
  handleText: '',
  handleSize: 100,
  handleHideAt: false,
  waveShow: true,
  waveAmp: 100,
  bgFlip: 'off',
  introSec: 0.8,
  seed: 1,
  cdImageId: '',
};

/** Slider ranges (the panel, the effect picker and the clamping read the same table). */
export const SIR_EROK_V2_SPEC = {
  fontWeight: { min: 400, max: 700, step: 100 },
  tracking: { min: -3, max: 10, step: 0.5 },
  squeeze: { min: 60, max: 130, step: 1 },
  maxEm1: { min: 20, max: 60, step: 0.5 },
  maxEm: { min: 8, max: 40, step: 0.2 },
  pitch: { min: 0.9, max: 1.8, step: 0.01 },
  maxRows: { min: 1, max: 5, step: 1 },
  maxWords: { min: 1, max: 10, step: 1 },
  rowLen: { min: 2, max: 10, step: 0.1 },
  wordKick: { min: 0, max: 200, step: 5 },
  stretchIntensity: { min: 0, max: 100, step: 5 },
  stretchSpeed: { min: 25, max: 300, step: 5 },
  moveGlowStrength: { min: 0, max: 100, step: 1 },
  persp: { min: 0, max: 250, step: 5 },
  textRoll: { min: -15, max: 15, step: 0.5 },
  swing: { min: 0, max: 300, step: 5 },
  swingSpeed: { min: 0.25, max: 3, step: 0.05 },
  sway: { min: 0, max: 300, step: 5 },
  frameCamStrength: { min: 0, max: 200, step: 5 },
  frameCamSpeed: { min: 25, max: 200, step: 5 },
  boxWidth: { min: 20, max: 70, step: 0.5 },
  boxCenterX: { min: 15, max: 60, step: 0.1 },
  boxCenterY: { min: 20, max: 80, step: 0.5 },
  boxHeight: { min: 30, max: 90, step: 1 },
  camAmount: { min: 0, max: 300, step: 5 },
  camSpeed: { min: 0.25, max: 3, step: 0.05 },
  camStrength: { min: 0, max: 200, step: 5 },
  moveAngle: { min: -180, max: 180, step: 1 },
  moveSlack: { min: 0, max: 100, step: 1 },
  shakeXY: { min: 0, max: 100, step: 1 },
  shakeZ: { min: 0, max: 100, step: 1 },
  lean: { min: 0, max: 20, step: 0.5 },
  zoomPulse: { min: 0, max: 100, step: 1 },
  beatReact: { min: 0, max: 100, step: 1 },
  moveSeed: { min: 0, max: 99999, step: 1 },
  spin: { min: 0, max: 400, step: 1 },
  caseYaw: { min: -40, max: 40, step: 0.5 },
  casePitch: { min: -30, max: 30, step: 0.5 },
  tiltSway: { min: 0, max: 20, step: 0.5 },
  cdSize: { min: 50, max: 150, step: 1 },
  handleSize: { min: 40, max: 220, step: 1 },
  waveAmp: { min: 0, max: 250, step: 5 },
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

/**
 * Settings v1 were tuned to the first reference clip (red-swirl disc, Arial Narrow, 1920-wide stage);
 * v2 re-measured everything on the "Telephone" clip. A v1 save keeps what the person chose that still
 * means the same (colours they changed, handle, toggles, extras, seed) and takes the v2 look.
 */
const V1_RETUNED = ['fontWeight', 'font', 'spin'];
function migrateV1(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) if (!V1_RETUNED.includes(k)) out[k] = v;
  // an uploaded face is the person's own choice: keep it (and its weight)
  if (typeof r.font === 'string' && r.font.startsWith('custom:')) {
    out.font = r.font;
    if (r.fontWeight !== undefined) out.fontWeight = r.fontWeight;
  }
  return out;
}

/**
 * v3 (2026-12-27): the text is completely still (no row fan, row wobble or letter tilt; it is drawn
 * outside the camera) and the CD / case moves more and faster (camera strength 180 %, speed 1.3x, CD
 * sway 2.5 deg, spin 170 deg/s). A v1 / v2 save that still holds the old default for one of these takes
 * the new default; a value the person changed is kept.
 */
const V2_OLD_DEFAULTS: Record<string, number> = { camAmount: 100, camSpeed: 1, spin: 130, tiltSway: 0 };
function migrateV2(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...r };
  for (const [k, d] of Object.entries(V2_OLD_DEFAULTS)) if (out[k] === d) delete out[k];
  return out;
}

/**
 * v4 (2026-12-28): the CD movement is replaced by the one measured on the user's motion clip (a 1.25 s
 * translation loop, no zoom, no sway). The old loop's strength / speed / sway numbers described a
 * different movement, so every v1-v3 save takes the new reference movement; everything else is kept.
 */
export const EROK2_MOVE_KEYS = ['camOn', 'camAmount', 'camSpeed', 'camStrength', 'moveAngle', 'moveSlack', 'shakeXY', 'shakeZ', 'lean', 'zoomPulse', 'beatReact', 'moveSeed', 'tiltSway'] as const;
function migrateV3(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...r };
  for (const k of ['camAmount', 'camSpeed', 'tiltSway']) delete out[k];
  return out;
}

/**
 * v5 (2026-12-28): one lyric animation (words typing on as sung) in short balanced rows on a tilted,
 * swinging text plane, plus riri v1's camera on the whole frame. The red line, syllables, accent words,
 * outline, echo, glitch, dust, star burst, stretch, landing morph, row fan / wobble / letter tilt and the
 * left-to-right gradient are gone: their keys are dropped. The text block size / place / row spacing of
 * v1-v4 saves were tuned to the old greedy wrap (which could give 5 tall rows), so they take the v5 values.
 */
export const EROK2_V5_DROPPED = ['accent', 'accentMode', 'accentPct', 'accentGlow', 'accentEvery', 'accentFont', 'accentWeight', 'accentSize', 'dimHold', 'dimSec', 'outlinePct', 'echoPct', 'glitch', 'dust', 'star', 'stretchPct', 'syllables', 'morphSec', 'blur', 'gradient', 'tilt', 'wobble', 'jitter'] as const;
const V4_RETUNED = ['maxEm1', 'maxEm', 'pitch', 'boxWidth', 'boxHeight', 'boxCenterX', 'boxCenterY'];
function migrateV4(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...r };
  for (const k of [...EROK2_V5_DROPPED, ...V4_RETUNED]) delete out[k];
  return out;
}
/** v6 re-measured the word reveal, the size-vs-words curve and the rows: v1-v5 saves take the new text box. */
export const EROK2_V5_RETUNED = ['maxRows', 'rowLen', 'maxEm1', 'maxEm', 'pitch', 'boxWidth', 'boxHeight', 'boxCenterX', 'boxCenterY'] as const;
function migrateV5(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...r };
  for (const k of EROK2_V5_RETUNED) delete out[k];
  return out;
}
/**
 * v7 (2026-12-28): the v6 word kick (on at 100 %) drew a white, bold smear and an oversized block on the
 * frame each word appeared (the "white word glitch"). Words now pop in with one clean cut by default, so
 * v1-v6 saves drop their word kick (it was the default 100 in almost every save).
 */
function migrateV6(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...r };
  delete out.wordKick;
  return out;
}

/**
 * v8 (2026-12-28): long lyric lines are split into short phrase pages (at most `maxWords` words, at most
 * `maxRows` rows of 1-2 words). The old "Most rows per line" squeezed a whole long line into that many
 * long rows (3-4 words a row at 3), so v1-v7 saves take the new default rows (3).
 */
function migrateV7(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...r };
  delete out.maxRows;
  return out;
}
/**
 * v9 (2026-12-29): the whole-frame camera has a second version: v2 (now "Wobble movement v2") is the
 * new reference clip's 3.000 s loop of zoom, roll and pan of the whole frame, tamed into a gentle wobble
 * about the frame centre; v1 was riri v1's curve.
 * v1-v8 saves only knew riri v1's curve, so they drop any stored version and take the default (v2);
 * their on / off, strength and speed are kept.
 */
function migrateV8(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...r };
  delete out.frameCamVersion;
  return out;
}

/**
 * v10 (2026-12-30): "Black until the first lyric" was on by default and left the preview all black
 * after the intro whenever the first lyric came later (the user: "after Sir erok v2 intro it's just all
 * black"). It is now off by default (the scene is shown from the intro on) and stays an option. Every
 * v1-v9 save stored it (true unless turned off), so the stored value is dropped and they take the new
 * default. Auto text stretch is new: missing keys take its defaults (on, 35 %, 100 %, whole block).
 */
function migrateV9(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...r };
  delete out.waitFirst;
  return out;
}

/**
 * v11 (2026-12-30): 15 new CD / case artwork styles (`cdStyle`). v1-v10 saves have no stored style:
 * the missing key takes the default 'classic', so every old project keeps exactly its current look.
 */
function migrateV10(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...r };
  delete out.cdStyle;
  return out;
}

/**
 * v12 (2026-12-30): the 15 recoloured disc / case variants were replaced by 13 different media
 * objects. 'classic', 'xray' and 'vinyl' keep their id; every removed v11 colour style falls back to
 * 'classic' so old projects keep the original look instead of an unrelated object.
 */
const EROK2_CD_V11_KEPT: ReadonlySet<string> = new Set(['classic', 'xray', 'vinyl']);
function migrateV11(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...r };
  out.cdStyle = typeof out.cdStyle === 'string' && EROK2_CD_V11_KEPT.has(out.cdStyle) ? out.cdStyle : 'classic';
  return out;
}

/**
 * v13 (2026-12-30): the 14 media objects (cassette, MiniDisc, mini CD, vinyl, 7" single, picture disc,
 * digipak, slim case, envelope, spindle, wallet, floppy, tape reel, 8-track) were removed and replaced
 * by 18 painted jewel-case artworks: the six thunderclouds looks plus twelve new ornate cases.
 * 'classic' and 'xray' keep their id and every id still in the list is kept; a removed media object
 * falls back to 'classic' so old projects keep the original look instead of an unrelated case.
 */
const EROK2_CD_V12_KEPT: ReadonlySet<string> = new Set<string>(EROK2_CD_STYLE_IDS);
function migrateV12(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...r };
  out.cdStyle = typeof out.cdStyle === 'string' && EROK2_CD_V12_KEPT.has(out.cdStyle) ? out.cdStyle : 'classic';
  return out;
}

/**
 * v14 (2026-12-30): the four duplicate-looking painted cases (crimson, holo, emerald, gothic) were
 * removed and the other eight repainted; "Black and white CD" (`cdMono`, off by default) is new.
 * A v13 save keeps its style when it is still in the list; a removed id falls back to 'classic' so
 * old projects keep the original look instead of a missing artwork.
 */
const EROK2_CD_V13_KEPT: ReadonlySet<string> = new Set<string>(EROK2_CD_STYLE_IDS);
function migrateV13(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...r };
  out.cdStyle = typeof out.cdStyle === 'string' && EROK2_CD_V13_KEPT.has(out.cdStyle) ? out.cdStyle : 'classic';
  return out;
}

/**
 * v15 (2027-01-01): the auto text stretch was a brief sideways pulse (a width multiplier that snapped
 * back in 0.28 s). It is now the reference's real motion: the text grows steadily taller while a word
 * stays on screen and snaps back when the next one lands. The stored intensity meant "width at the
 * pulse's peak", which no longer means anything, so a v14 save drops it and takes the new reference
 * default (50 % = 1.5x height, the clip's measured peak); the on/off, speed and scope stay.
 */
function migrateV14(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...r };
  delete out.stretchIntensity;
  return out;
}

/** The style's settings with every missing / broken field filled from the defaults. */
export function sirErokV2Settings(style: Pick<LyricStyleConfig, 'sirErokV2'> | null | undefined): SirErokV2Settings {
  const raw = (style?.sirErokV2 && typeof style.sirErokV2 === 'object' ? style.sirErokV2 : {}) as Record<string, unknown>;
  const r1 = raw.v === 1 ? migrateV1(raw) : raw;
  const r2 = raw.v === 1 || raw.v === 2 ? migrateV2(r1) : r1;
  const r3 = typeof raw.v === 'number' && raw.v < 4 ? migrateV3(r2) : r2;
  const r4 = typeof raw.v === 'number' && raw.v < 5 ? migrateV4(r3) : r3;
  const r5 = typeof raw.v === 'number' && raw.v < 6 ? migrateV5(r4) : r4;
  const r6 = typeof raw.v === 'number' && raw.v < 7 ? migrateV6(r5) : r5;
  const r7 = typeof raw.v === 'number' && raw.v < 8 ? migrateV7(r6) : r6;
  const r = typeof raw.v === 'number' && raw.v < 9 ? migrateV8(r7) : r7;
  const r9 = typeof raw.v === 'number' && raw.v < 10 ? migrateV9(r) : r;
  const r10 = typeof raw.v === 'number' && raw.v < 11 ? migrateV10(r9) : r9;
  const r11 = typeof raw.v === 'number' && raw.v < 12 ? migrateV11(r10) : r10;
  const r12 = typeof raw.v === 'number' && raw.v < 13 ? migrateV12(r11) : r11;
  const r13 = typeof raw.v === 'number' && raw.v < 14 ? migrateV13(r12) : r12;
  const r14 = typeof raw.v === 'number' && raw.v < 15 ? migrateV14(r13) : r13;
  const D = SIR_EROK_V2_DEFAULTS;
  const out = { ...D } as SirErokV2Settings;
  const o = out as unknown as Record<string, unknown>;
  for (const k of Object.keys(SIR_EROK_V2_SPEC) as Erok2NumKey[]) o[k] = num(r14[k], k, D[k] as number);
  for (const k of ['bg', 'bgAlt', 'ink', 'inkAlt'] as const) out[k] = hex(r14[k], D[k]);
  for (const k of ['camOn', 'frameCam', 'moveGlow', 'handleShow', 'handleHideAt', 'waveShow', 'discMono', 'cdMono', 'waitFirst', 'stretch', 'curly'] as const) out[k] = bool(r14[k], D[k]);
  out.fontWeight = Math.round(out.fontWeight / 100) * 100;
  out.maxRows = Math.round(out.maxRows);
  out.maxWords = Math.round(out.maxWords);
  out.font = typeof r14.font === 'string' && (EROK2_FONT_IDS.includes(r14.font) || /^custom:.{1,80}$/.test(r14.font)) ? r14.font : D.font;
  out.textCase = oneOf(r14.textCase, ['asis', 'upper'] as const, D.textCase);
  out.bgFlip = oneOf(r14.bgFlip, ['off', 'line', 'word', 'beat'] as const, D.bgFlip);
  out.align = oneOf(r14.align, ['left', 'center'] as const, D.align);
  out.frameCamVersion = oneOf(r14.frameCamVersion, ['v1', 'v2'] as const, D.frameCamVersion);
  out.discSource = oneOf(r14.discSource, ['cover', 'print'] as const, D.discSource);
  out.cdStyle = oneOf(r14.cdStyle, EROK2_CD_STYLE_IDS, D.cdStyle);
  out.stretchScope = oneOf(r14.stretchScope, ['block', 'word'] as const, D.stretchScope);
  out.handleText = typeof r14.handleText === 'string' ? r14.handleText.slice(0, 64) : D.handleText;
  out.cdImageId = typeof r14.cdImageId === 'string' ? r14.cdImageId.slice(0, 120) : D.cdImageId;
  out.seed = typeof r14.seed === 'number' && Number.isFinite(r14.seed) ? Math.round(Math.min(99999, Math.max(0, r14.seed))) : D.seed;
  out.moveSeed = Math.round(out.moveSeed);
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
    discSource: s.discSource,
    cdImageId: s.cdImageId,
  };
}

/** The CD movement back to the measured reference (every other setting kept). */
export function erok2MatchReferenceMove(s: SirErokV2Settings): SirErokV2Settings {
  const out = { ...s } as unknown as Record<string, unknown>;
  for (const k of EROK2_MOVE_KEYS) out[k] = SIR_EROK_V2_DEFAULTS[k];
  return out as unknown as SirErokV2Settings;
}

/** True when the CD movement is exactly the measured reference. */
export function erok2IsReferenceMove(s: SirErokV2Settings): boolean {
  return EROK2_MOVE_KEYS.every((k) => s[k] === SIR_EROK_V2_DEFAULTS[k]);
}

/** Straight apostrophes to curly ones ("you're" -> "you’re"), as the reference prints them. */
export function erok2Curly(text: string): string {
  return text.replace(/'/g, '\u2019');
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
 * The stage every element is laid out in: 1440x1080 landscape (the reference clip; wider frames centre
 * it), or 1080x1920 portrait (case on top, text below). All numbers in stage px. The case, handle and
 * bars hang off the disc centre and radius (erok2Geo).
 */
export interface Erok2Stage {
  portrait: boolean;
  sw: number;
  sh: number;
  /** Disc centre and radius (outer edge of the disc) at 100 % CD size, camera at rest. */
  discX: number;
  discY: number;
  R: number;
  /** Text block centre down (portrait; landscape reads the settings) and the block's height budget. */
  boxCY: number;
  /** Camera pivot (the frame centre). */
  camX: number;
  camY: number;
}

export const EROK2_LAND: Erok2Stage = {
  portrait: false,
  sw: 1440,
  sh: 1080,
  discX: 1146.5,
  discY: 541.4,
  R: 238.4,
  boxCY: 545,
  camX: 720,
  camY: 540,
};

export const EROK2_PORT: Erok2Stage = {
  portrait: true,
  sw: 1080,
  sh: 1920,
  discX: 560,
  discY: 640,
  R: 290,
  boxCY: 1440,
  camX: 540,
  camY: 960,
};

/** The jewel case in its own plane, in disc radii (x right, y down; the disc centre is the origin). */
export const EROK2_CASE = {
  left: -1.2,
  right: 1.0,
  top: -1.045,
  bottom: 1.045,
  /** Spine on the right: two bars, a little taller than the case. */
  spineX0: 0.9,
  spineX1: 0.985,
  spineH: 1.07,
  /** Focal length of the 3D view, in disc radii (measured: right edge 1.19x the left at 15 deg). */
  focal: 3.1,
} as const;

/** Where the handle, bars and case sit for a stage and a CD size (stage px). */
export interface Erok2Geo {
  discX: number;
  discY: number;
  R: number;
  /** Handle: left end of the baseline, baseline y, width of the default "@sir.erok" (px), angle (deg). */
  handleX: number;
  handleY: number;
  handleW: number;
  handleRot: number;
  /** Waveform baseline ends and centre y, slope (deg). */
  waveX0: number;
  waveX1: number;
  waveY: number;
  waveSlope: number;
}

export function erok2Geo(stage: Erok2Stage, cdSize = 100): Erok2Geo {
  const R = stage.R * (cdSize / 100);
  return {
    discX: stage.discX,
    discY: stage.discY,
    R,
    handleX: stage.discX - 1.085 * R,
    handleY: stage.discY - 1.09 * R,
    handleW: 0.995 * R,
    handleRot: -0.8,
    waveX0: stage.discX - 1.17 * R,
    waveX1: stage.discX + 1.18 * R,
    waveY: stage.discY + 1.47 * R,
    waveSlope: 3.3,
  };
}

/**
 * 3D view of a point of the case plane (disc radii) turned by yaw (right side toward the viewer) and
 * pitch (bottom toward the viewer), seen from `focal` radii away: screen offset from the disc centre in
 * disc radii, and the perspective scale there.
 */
export function erok2Project(x: number, y: number, yawDeg: number, pitchDeg: number, focal: number = EROK2_CASE.focal): { x: number; y: number; k: number } {
  const ya = (yawDeg * Math.PI) / 180;
  const pa = (pitchDeg * Math.PI) / 180;
  // yaw about the vertical axis
  const x1 = x * Math.cos(ya);
  const z1 = -x * Math.sin(ya);
  // pitch about the horizontal axis
  const y2 = y * Math.cos(pa);
  const z2 = z1 - y * Math.sin(pa);
  const k = focal / Math.max(0.2, focal + z2);
  return { x: x1 * k, y: y2 * k, k };
}

/**
 * The exact inverse of erok2Project: the case-plane point (disc radii) that lands on screen point
 * (X, Y) (disc radii from the disc centre) at this yaw / pitch. A circle of radius r on the plane comes
 * out as a conic on screen, so drawing a case front flat (an affine fit of the turn) leaves it ~8 %
 * short at the near edge and ~6 % long at the far one; warping the artwork through this inverse puts
 * every pixel of the painted case where the 3D turn actually puts it. Pure; round-trips erok2Project.
 */
export function erok2Unproject(X: number, Y: number, yawDeg: number, pitchDeg: number, focal: number = EROK2_CASE.focal): { x: number; y: number } {
  const ya = (yawDeg * Math.PI) / 180;
  const pa = (pitchDeg * Math.PI) / 180;
  const sa = Math.sin(ya);
  const ca = Math.cos(ya);
  const sp = Math.sin(pa);
  const cp = Math.cos(pa);
  // screen (X, Y) = f (x ca, y cp) / (f - x sa - y sp): solve for the depth term first
  const den = ca * cp * (focal + (X * sa) / ca + (Y * sp) / cp);
  if (Math.abs(den) < 1e-9) return { x: 0, y: 0 };
  return { x: (X * focal * cp) / den, y: (Y * focal * ca) / den };
}

/** The CD tilt at a time: the base yaw / pitch plus the optional slow sway (pure). */
export function erok2Tilt(t: number, s: Pick<SirErokV2Settings, 'caseYaw' | 'casePitch' | 'tiltSway'> & { camSpeed?: number }): { yaw: number; pitch: number } {
  if (s.tiltSway <= 0) return { yaw: s.caseYaw, pitch: s.casePitch };
  // the sway runs with the camera loop speed (defaults 1.3x)
  t = t * Math.max(0.25, s.camSpeed ?? 1);
  return {
    yaw: s.caseYaw + s.tiltSway * Math.sin((t * 2 * Math.PI) / 5.98),
    pitch: s.casePitch + s.tiltSway * 0.6 * Math.sin((t * 2 * Math.PI) / 4.1 + 1.1),
  };
}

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
    const st = EROK2_LAND;
    const k = Math.min(H / st.sh, W / st.sw);
    return { stage: st, k, ox: (W - st.sw * k) / 2, oy: (H - st.sh * k) / 2 };
  }
  const st = EROK2_PORT;
  const k = Math.min(W / st.sw, H / st.sh);
  return { stage: st, k, ox: (W - st.sw * k) / 2, oy: (H - st.sh * k) / 2 };
}

/** Where the text block sits on the stage (stage px). The settings' percentages, except that the portrait
 *  stage has its own centre (text below the case instead of beside it). */
export function erok2BlockCenter(s: Pick<SirErokV2Settings, 'boxCenterX' | 'boxCenterY'>, stage: Erok2Stage): { x: number; y: number } {
  if (stage.portrait) {
    return {
      x: (0.5 + (s.boxCenterX - SIR_EROK_V2_DEFAULTS.boxCenterX) / 100) * stage.sw,
      y: (stage.boxCY / stage.sh + (s.boxCenterY - SIR_EROK_V2_DEFAULTS.boxCenterY) / 100) * stage.sh,
    };
  }
  return { x: (s.boxCenterX / 100) * stage.sw, y: (s.boxCenterY / 100) * stage.sh };
}

/** Text box size on a stage (stage px): the settings' % of the reference stage, narrower box budget in portrait. */
export function erok2Box(s: Pick<SirErokV2Settings, 'boxWidth' | 'boxHeight'>, stage: Erok2Stage): { w: number; h: number } {
  if (stage.portrait) return { w: Math.min(stage.sw * 0.9, (s.boxWidth / 100) * EROK2_LAND.sw * 1.35), h: Math.min(stage.sh * 0.46, (s.boxHeight / 100) * EROK2_LAND.sh * 1.15) };
  return { w: (s.boxWidth / 100) * stage.sw, h: (s.boxHeight / 100) * stage.sh };
}

/**
 * Where sir.erok v2's instrumental gap symbol sits (frame px): the centre of the lyric text block
 * (erok2BlockCenter, carried by the block's own sideways sway erok2TextMove) mapped through the stage
 * -> frame view (erok2View). The lyrics live on the left in landscape and below the case in portrait,
 * so the symbol does too, clear of the jewel case, the handle and the waveform at any aspect ratio.
 * Sized against the style's own lyric em (maxEm, the layout's full-block size): the default 130 % is
 * 1.3x the lyric text.
 */
export function erok2GapSymbolPlace(
  s: Pick<SirErokV2Settings, 'boxCenterX' | 'boxCenterY' | 'maxEm' | 'swing' | 'swingSpeed' | 'sway' | 'textRoll'>,
  width: number,
  height: number,
  tSec: number
): GapSymbolPlace {
  const v = erok2View(width, height);
  const bc = erok2BlockCenter(s, v.stage);
  const tm = erok2TextMove(tSec, s, v.stage.sw);
  // erok2Layout's em for a full block: maxEm % of the reference stage height (portrait's own 1.15x)
  const em = (s.maxEm / 100) * (v.stage.portrait ? 1.15 : 1) * EROK2_LAND.sh;
  return { cx: v.ox + v.k * (bc.x + tm.dx), cy: v.oy + v.k * bc.y, unit: gapSymbolEmUnit(v.k * em) };
}

// ---- CD movement --------------------------------------------------------------------------------------------

/**
 * The reference CD movement, measured on the user's motion clip (files/uploads/1000039748, 1920x1080,
 * 1015 frames; work/sir-erok-cd/analysis: trans.py phase correlation of every frame, affine.py ECC,
 * spin.py hub polar correlation, coeffs.py fit). The jewel case only translates: scale stayed 1 +- 0.0002,
 * rotation 0 +- 0.004 deg and the disc did not turn. Its path is one closed loop repeating every
 * EROK2_MOVE_PERIOD s (least-squares period 1.25003 s over 13.8 loops), phase 0 at the clip start.
 * Offsets are in case heights (the reference case was 609.5 px tall), +x right, +y down, about the
 * loop's mean: dx(t) = sum_k X[k-1][0] cos(k w t) + X[k-1][1] sin(k w t), w = 2 pi / period. Six
 * harmonics fit every frame to 0.93 px rms (0.13 px across the path; the rest is frame-time jitter of
 * the screen recording, 4.8 ms rms); the loop spans x -7.2..+6.5 % and y -3.4..+2.7 % of the case height.
 */
export const EROK2_MOVE_PERIOD = 1.25;
export const EROK2_MOVE_X: ReadonlyArray<readonly [number, number]> = [
  [-0.012115, 0.052364],
  [-0.013521, 0.017402],
  [0.010641, -0.001095],
  [-0.001326, -0.000791],
  [-0.000442, -0.001106],
  [-0.000042, 0.000008],
];
export const EROK2_MOVE_Y: ReadonlyArray<readonly [number, number]> = [
  [0.000853, 0.018183],
  [0.013432, -0.009333],
  [-0.000134, 0.001402],
  [-0.002849, -0.000192],
  [-0.000707, 0.000453],
  [-0.000471, 0.000134],
];

export interface Erok2Move {
  /** Size about the case centre (1 = rest). */
  s: number;
  /** Roll, degrees (positive = clockwise on screen). */
  rot: number;
  /** Offset of the case, in case heights (scale by the case height on the stage). */
  dx: number;
  dy: number;
}
export const EROK2_MOVE_REST: Erok2Move = { s: 1, rot: 0, dx: 0, dy: 0 };

type MoveSettings = Pick<SirErokV2Settings, 'camAmount' | 'camSpeed' | 'camStrength' | 'moveAngle' | 'moveSlack' | 'shakeXY' | 'shakeZ' | 'lean' | 'zoomPulse' | 'beatReact' | 'moveSeed'>;

/** One sinusoid of the movement: a cos(wt) + b sin(wt) at angular frequency w (rad/s of video time). */
interface Partial3 {
  w: number;
  ax: number;
  bx: number;
  ay: number;
  by: number;
}

/**
 * Slack: the CD hangs on a damped spring that follows the path. The path is a sum of sinusoids, so the
 * spring's steady state is exact per sinusoid (gain and lag of a 2nd-order low-pass at that frequency):
 * no state, no warm-up, the same frame at the same time in preview and export. 0 = rigid (exact path).
 */
function slackGain(w: number, w1: number, slack: number): { re: number; im: number } {
  if (slack <= 0) return { re: 1, im: 0 };
  const u = Math.min(1, slack / 100);
  const w0 = w1 * (1.6 + 10.4 * (1 - u) * (1 - u));
  const z = 0.7 + (0.35 - 0.7) * u;
  // H = w0^2 / (w0^2 - w^2 + 2 j z w0 w)
  const dr = w0 * w0 - w * w;
  const di = 2 * z * w0 * w;
  const n = w0 * w0;
  const m = dr * dr + di * di;
  return { re: (n * dr) / m, im: (-n * di) / m };
}
/** a cos + b sin through a complex gain: (a - jb) * H = a' - j b'. */
function through(a: number, b: number, g: { re: number; im: number }): [number, number] {
  return [a * g.re + b * g.im, -(-b * g.re + a * g.im)];
}

/** Seeded shake sinusoids (3 per axis), unit peak size, frequencies 2.2-7 Hz at speed 1. */
function shakeParts(seed: number): { f: number; px: number; py: number; ps: number; kx: number; ky: number; ks: number }[] {
  const out = [];
  for (let i = 0; i < 3; i++) {
    out.push({
      f: 2.2 + hash3(seed, i, 11) * (2.2 + i * 1.3),
      px: hash3(seed, i, 12) * Math.PI * 2,
      py: hash3(seed, i, 13) * Math.PI * 2,
      ps: hash3(seed, i, 14) * Math.PI * 2,
      kx: (0.55 + 0.45 * hash3(seed, i, 15)) / (1 + i * 0.6),
      ky: (0.55 + 0.45 * hash3(seed, i, 16)) / (1 + i * 0.6),
      ks: (0.55 + 0.45 * hash3(seed, i, 17)) / (1 + i * 0.6),
    });
  }
  return out;
}
const shakeCache = new Map<number, ReturnType<typeof shakeParts>>();
const shakeOf = (seed: number) => {
  let p = shakeCache.get(seed);
  if (!p) {
    p = shakeParts(seed);
    if (shakeCache.size > 32) shakeCache.clear();
    shakeCache.set(seed, p);
  }
  return p;
};
// peak sideways speed of the reference loop (case heights / s), for the lean
const LEAN_NORM = (() => {
  let m = 1e-6;
  const w = (Math.PI * 2) / EROK2_MOVE_PERIOD;
  for (let i = 0; i < 500; i++) {
    const t = (i / 500) * EROK2_MOVE_PERIOD;
    let v = 0;
    EROK2_MOVE_X.forEach(([a, b], j) => {
      const k = (j + 1) * w;
      v += k * (-a * Math.sin(k * t) + b * Math.cos(k * t));
    });
    m = Math.max(m, Math.abs(v));
  }
  return m;
})();

/**
 * The CD movement at a video time (pure): the measured loop scaled by amplitude and speed, turned by the
 * angle, through the slack spring, plus the seeded XY / Z shake, the lean, the zoom pulse and the beat
 * kick (`beatPulse` 0..1, 1 on the beat), all scaled by the camera strength. At the defaults it is the
 * reference path exactly.
 */
export function erok2Move(tSec: number, s: MoveSettings, beatPulse = 0): Erok2Move {
  const t = Math.max(0, tSec);
  const sp = Math.max(0.05, s.camSpeed);
  const amp = s.camAmount / 100;
  const str = s.camStrength / 100;
  const w1 = ((Math.PI * 2) / EROK2_MOVE_PERIOD) * sp;
  const parts: Partial3[] = [];
  for (let j = 0; j < EROK2_MOVE_X.length; j++) {
    const [ax, bx] = EROK2_MOVE_X[j];
    const [ay, by] = EROK2_MOVE_Y[j];
    parts.push({ w: w1 * (j + 1), ax: ax * amp, bx: bx * amp, ay: ay * amp, by: by * amp });
  }
  const shXY = (s.shakeXY / 100) * 0.035;
  if (shXY > 0) {
    for (const p of shakeOf(s.moveSeed)) {
      // a phase shift is a rotation of (a, b): a cos(wt + phi) = a cos(phi) cos(wt) - a sin(phi) sin(wt)
      const w = Math.PI * 2 * p.f * sp;
      parts.push({ w, ax: shXY * p.kx * Math.cos(p.px), bx: -shXY * p.kx * Math.sin(p.px), ay: shXY * p.ky * Math.cos(p.py), by: -shXY * p.ky * Math.sin(p.py) });
    }
  }
  const ang = (s.moveAngle * Math.PI) / 180;
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  let dx = 0;
  let dy = 0;
  let vx = 0;
  for (const p of parts) {
    const g = slackGain(p.w, w1, s.moveSlack);
    const [ax, bx] = through(p.ax, p.bx, g);
    const [ay, by] = through(p.ay, p.by, g);
    const c = Math.cos(p.w * t);
    const si = Math.sin(p.w * t);
    const x = ax * c + bx * si;
    const y = ay * c + by * si;
    dx += x * ca - y * sa;
    dy += x * sa + y * ca;
    vx += p.w * (-ax * si + bx * c) * ca - p.w * (-ay * si + by * c) * sa;
  }
  let scale = 0;
  const shZ = (s.shakeZ / 100) * 0.03;
  if (shZ > 0) for (const p of shakeOf(s.moveSeed)) scale += shZ * p.ks * Math.sin(Math.PI * 2 * p.f * 1.17 * sp * t + p.ps);
  if (s.zoomPulse > 0) scale += (s.zoomPulse / 100) * 0.06 * (0.5 - 0.5 * Math.cos(w1 * t));
  const bp = Math.max(0, Math.min(1, beatPulse)) * (s.beatReact / 100);
  if (bp > 0) {
    scale += bp * 0.06;
    dy += bp * 0.025;
  }
  const rot = s.lean > 0 ? (s.lean * Math.max(-1.5, Math.min(1.5, vx / (LEAN_NORM * sp * Math.max(0.05, amp))))) : 0;
  return { s: 1 + scale * str, rot: rot * str, dx: dx * str, dy: dy * str };
}

/** Disc spin angle at a time, radians clockwise (reference 130 deg/s). */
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
  /** Reveal steps of the word: cumulative text and the time it shows (one step = the whole word). */
  steps: { text: string; start: number }[];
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

const VOW = 'aeiouy';
const DIGRAPHS = ['th', 'ch', 'sh', 'ph', 'wh', 'gh', 'ck', 'qu'];

/**
 * Splits a word into syllables with a small English rule set (vowel groups; a silent final e; between
 * groups one consonant starts the next syllable, a cluster splits after its first letter unless it is a
 * digraph): "telephone" -> te|le|phone, "bubbly" -> bub|bly, "gonna" -> gon|na. Punctuation stays on
 * its neighbour. Words without two vowel groups come back whole.
 */
export function erok2Syllables(word: string): string[] {
  const chars = Array.from(word);
  const low = chars.map((c) => c.toLowerCase());
  const isV = (i: number) => VOW.includes(low[i]) && !(low[i] === 'y' && i === 0) && !(low[i] === 'u' && i > 0 && low[i - 1] === 'q');
  const groups: [number, number][] = [];
  for (let i = 0; i < chars.length; i++) {
    if (!isV(i)) continue;
    const a = i;
    while (i + 1 < chars.length && isV(i + 1)) i++;
    groups.push([a, i]);
  }
  // silent final e ("phone", "home"), but not "-le" ("bubble") or a word that is only "the"
  const lastLetter = (() => {
    for (let i = chars.length - 1; i >= 0; i--) if (/\p{L}/u.test(chars[i])) return i;
    return -1;
  })();
  if (groups.length > 1) {
    const g = groups[groups.length - 1];
    if (g[0] === g[1] && g[0] === lastLetter && low[g[0]] === 'e' && !(lastLetter > 0 && low[lastLetter - 1] === 'l' && lastLetter > 1 && !isV(lastLetter - 2))) groups.pop();
  }
  if (groups.length < 2) return [word];
  const cuts: number[] = [];
  for (let gi = 0; gi + 1 < groups.length; gi++) {
    const a = groups[gi][1] + 1;
    const b = groups[gi + 1][0];
    const n = b - a;
    let cut: number;
    if (n <= 0) cut = b;
    else if (n === 1) cut = a;
    else if (n === 2 && DIGRAPHS.includes(low[a] + low[a + 1])) cut = a;
    else if (n >= 3 && DIGRAPHS.includes(low[a + 1] + low[a + 2])) cut = a + 1;
    else cut = a + 1;
    // never split a letter from an apostrophe run ("you're", "sippin'")
    if (cut > 0 && !/\p{L}/u.test(chars[cut - 1])) continue;
    if (!/\p{L}/u.test(chars[cut])) continue;
    cuts.push(cut);
  }
  const out: string[] = [];
  let prev = 0;
  for (const c of cuts) {
    if (c > prev) out.push(chars.slice(prev, c).join(''));
    prev = c;
  }
  out.push(chars.slice(prev).join(''));
  return out.filter(Boolean);
}

/**
 * Reveal steps of a word (pure): whole, or syllable by syllable for long words. Steps are spaced evenly
 * over the word, at most 0.22 s apart (reference "te" 4.93, "tele" 5.13, "telephone" 5.47 s).
 */
export function erok2WordSteps(text: string, start: number, end: number, mode: Erok2Syllables): { text: string; start: number }[] {
  if (mode === 'off') return [{ text, start }];
  const syl = erok2Syllables(text);
  if (syl.length < 2 || (mode === 'long' && syl.length < 3)) return [{ text, start }];
  const step = Math.min(0.22, Math.max(0.04, (end - start) / syl.length));
  const out: { text: string; start: number }[] = [];
  let acc = '';
  syl.forEach((p, i) => {
    acc += p;
    out.push({ text: acc, start: start + i * step });
  });
  return out;
}

/** Words of a line (synthesised evenly from the text when the line carries no word timings). */
export function erok2Words(line: LyricLine, mode: Erok2Syllables = 'off'): Erok2Word[] {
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
  return out.map((w, i) => ({ ...w, i, last: i === out.length - 1, steps: erok2WordSteps(w.text, w.start, Math.max(w.end, w.start + 0.05), mode) }));
}

/**
 * The lyric lines as the style shows them: a line stays until the next one starts (the reference has
 * no blank gaps); after the last word it holds for `tailSec` at most before the next line.
 */
export function planErok2(lyrics: LyricLine[], durationSec: number, tailSec = 0.4, syllables: Erok2Syllables = 'off'): Erok2Seg[] {
  const lines = (Array.isArray(lyrics) ? lyrics : [])
    .map((l) => ({ line: l, words: erok2Words(l, syllables) }))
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

/** The text on screen for a segment at a time: landed words, the newest one possibly part-revealed. */
export function erok2Visible(seg: Erok2Seg, t: number): string[] {
  const out: string[] = [];
  for (const w of seg.words) {
    if (w.start > t + 1e-6 && out.length) break;
    let txt = w.steps[0].text;
    for (const st of w.steps) if (st.start <= t + 1e-6) txt = st.text;
    out.push(txt);
    if (w.start > t + 1e-6) break;
  }
  return out;
}

/** Time of the latest reveal step (word or syllable) at or before t (for the landing morph). */
export function erok2LastStep(seg: Erok2Seg, t: number): number {
  let last = seg.start;
  for (const w of seg.words) for (const st of w.steps) if (st.start <= t + 1e-6 && st.start > last) last = st.start;
  return last;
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
  /** Centre of the letter's advance, from the block centre (stage px, the 3D turn applied). */
  x: number;
  /** Centre of the cap band, from the block centre (stage px, the 3D turn applied). */
  y: number;
  /** Font size of this letter (stage px). */
  em: number;
  /** Extra horizontal squeeze of the glyph from the 3D turn (1 = none). */
  sx: number;
  word: number;
  /** Index within the line. */
  i: number;
}

export interface Erok2Row {
  letters: Erok2Letter[];
  /** Flat row width (stage px, before the 3D turn). */
  w: number;
  /** Flat row centre from the block centre (stage px). */
  y: number;
  wordFrom: number;
  wordTo: number;
}

export interface Erok2Layout {
  /** Fitted font size (stage px, before the 3D turn). */
  em: number;
  rows: Erok2Row[];
  /** Block width and height (stage px, after the 3D turn). */
  w: number;
  h: number;
  /** Right edge of the text, stage px from the block centre (the stretch widens leftward from it). */
  right: number;
  /** Visible text (for debugging and tests). */
  text: string;
}

const CAP_EM = 0.688;
/** Perspective of the text plane at 100 %: 1 / (1 + q x), q = this / stage width; tuned so our rendered rows measure the reference's 0.78x letter height across 400 px of 960 (same tracker, work/sir-erok-text/analysis*). */
export const EROK2_PERSP_Q = 0.56;

/** Rows may be up to this much wider than the narrowest split when that keeps the first rows fuller (top-heavy: "The lean / got me / like", not "The / lean got / me like"). */
export const EROK2_TOP_HEAVY = 0.1;

/**
 * Balanced rows (pure): the words split into exactly `n` rows (in order). Among the splits whose widest
 * row is within EROK2_TOP_HEAVY of the narrowest possible, the one with the fullest first row wins (then
 * second row, ...), so the reference's "You really / got my / soul untold", "Off their / pants".
 * `rowW(i, j)` is the width of words i..j (inclusive) on one row.
 */
export function erok2BalancedRows(count: number, n: number, rowW: (i: number, j: number) => number, limit = Infinity, perRow = Infinity): number[][] {
  if (count <= 0) return [];
  n = Math.max(1, Math.min(count, n));
  let all: { cuts: number[]; max: number; ws: number[] }[] = [];
  const cuts: number[] = [];
  const consider = () => {
    const ws: number[] = [];
    let a = 0;
    for (const c of [...cuts, count]) {
      ws.push(rowW(a, c - 1));
      a = c;
    }
    all.push({ cuts: cuts.slice(), max: Math.max(...ws), ws });
  };
  const rec = (from: number, left: number) => {
    if (left === 0) {
      consider();
      return;
    }
    for (let c = from; c <= count - left; c++) {
      cuts.push(c);
      rec(c + 1, left - 1);
      cuts.pop();
    }
  };
  rec(1, n - 1);
  // at most `perRow` words a row, when some split allows it
  const fits = all.filter((x) => [...x.cuts, count].every((c, i, arr) => c - (i ? arr[i - 1] : 0) <= perRow));
  if (fits.length) all = fits;
  const minMax = Math.min(...all.map((x) => x.max));
  // (and never wider than `limit` when the narrowest split fits it)
  const lim = Math.min(minMax * (1 + EROK2_TOP_HEAVY), Math.max(minMax, limit)) + 1e-9;
  const ok = all.filter((x) => x.max <= lim);
  ok.sort((p, q) => {
    for (let i = 0; i < p.cuts.length; i++) if (p.cuts[i] !== q.cuts[i]) return q.cuts[i] - p.cuts[i];
    return 0;
  });
  const b = ok[0];
  const out: number[][] = [];
  let a = 0;
  for (const c of [...b.cuts, count]) {
    const r: number[] = [];
    for (let k = a; k < c; k++) r.push(k);
    out.push(r);
    a = c;
  }
  return out;
}

/** Most words on one row: the reference never puts more than two on a row ("The lean / got me / like"). */
export const EROK2_ROW_WORDS = 2;

/** Rows filled in order (pure): a row takes the next word while it stays within `rowLen` em and EROK2_ROW_WORDS words. */
export function erok2GreedyRows(n: number, rowW: (i: number, j: number) => number, rowLen: number): number[][] {
  if (n <= 0) return [];
  const rows: number[][] = [[0]];
  for (let k = 1; k < n; k++) {
    const r = rows[rows.length - 1];
    if (r.length < EROK2_ROW_WORDS && rowW(r[0], k) <= rowLen + 1e-9) r.push(k);
    else rows.push([k]);
  }
  return rows;
}

// ---- phrase pages: a long lyric line shown a short phrase at a time ---------------------------------------

/** Words a page should not end on (they lean on the next word: "the / way", "your / s-", "I / did"). */
const EROK2_LEAN_FWD = new Set(['a', 'an', 'the', 'my', 'your', 'ya', 'his', 'her', 'our', 'their', 'its', 'this', 'these', 'those', 'to', 'of', 'in', 'on', 'at', 'with', 'from', 'for', 'into', 'onto', 'by', 'and', 'but', 'or', 'nor', 'so', 'if', 'when', 'cause', 'because', 'i', 'we', 'they', 'he', 'she', 'i’m', "i'm", 'i’ma', "i'ma", 'don’t', "don't", 'ain’t', "ain't", 'can’t', "can't", 'won’t', "won't", 'gonna', 'wanna', 'gotta', 'could', 'would', 'should', 'will', 'can', 'just', 'not', 'no', 'every', 'all', 'some', 'that’s', "that's"]);
/** Words a page likes to start on (a new clause or phrase: "that could say", "the way I done", "with your s-"). */
const EROK2_CLAUSE = new Set(['and', 'but', 'or', 'so', 'that', 'cause', '’cause', "'cause", 'because', 'when', 'while', 'if', 'then', 'til', '’til', "'til", 'till', 'until', 'who', 'where', 'what', 'why', 'how', 'since', 'unless', 'though', 'like']);
const EROK2_PREP = new Set(['in', 'on', 'at', 'with', 'from', 'to', 'for', 'into', 'onto', 'by', 'up', 'down', 'out', 'over', 'under', 'through', 'the', 'my', 'your', 'a']);

function bare(w: string): string {
  return w.toLowerCase().replace(/^[^\p{L}\p{N}’']+|[^\p{L}\p{N}’']+$/gu, '');
}

/**
 * Splits a lyric line into short phrase pages (pure). Each page holds at most `maxWords` words and lays
 * out in at most `maxRows` rows of 1-2 words, each within `rowLen` em (a single word wider than that gets
 * a row of its own). Among the splits into the fewest pages possible (or one more, when that reads much
 * better) the best wins: breaks after punctuation, before a new clause ("that", "and", "the way") or a
 * preposition, and at a pause in the singing score well; a page ending on a word that leans on the next
 * ("the", "your", "I", "gonna") scores badly, as does a page of one short word and pages of very
 * different lengths. `words` are the texts as shown, `measure(text, 100) / 100` their width in em, and
 * `starts` (optional) the word start times. Returns the word indices of each page.
 */
export function erok2Pages(words: string[], s: Pick<SirErokV2Settings, 'maxWords' | 'maxRows' | 'rowLen'>, measure: Erok2Measure, starts?: number[]): number[][] {
  const n = words.length;
  if (n <= 1) return n ? [[0]] : [];
  const maxWords = Math.max(1, Math.round(s.maxWords));
  const maxRows = Math.max(1, Math.round(s.maxRows));
  const memo = new Map<number, number>();
  const rowW = (i: number, j: number) => {
    const key = i * 1000 + j;
    let w = memo.get(key);
    if (w === undefined) {
      w = measure(words.slice(i, j + 1).join(' '), 100) / 100;
      memo.set(key, w);
    }
    return w;
  };
  // page i..j fits when its words fill at most maxRows rows (greedy filling gives the fewest rows)
  const fits = (i: number, j: number) => {
    if (j - i + 1 > maxWords) return false;
    return erok2GreedyRows(j - i + 1, (a, b) => rowW(i + a, i + b), s.rowLen).length <= maxRows;
  };
  // the pause before each word, relative to the line's typical word step
  const steps: number[] = [];
  if (starts && starts.length === n) for (let k = 1; k < n; k++) steps.push(Math.max(0, starts[k] - starts[k - 1]));
  const med = steps.length ? steps.slice().sort((a, b) => a - b)[Math.floor(steps.length / 2)] : 0;
  // cost of a break before word b (page ends with word b - 1)
  const breakCost = (b: number) => {
    const prev = words[b - 1];
    const next = bare(words[b]);
    let c = 0;
    if (/[,.;:!?…)\]"”—–-]$/.test(prev) && !/^\p{L}-$/u.test(prev)) c -= 0.9;
    if (EROK2_LEAN_FWD.has(bare(prev))) c += 0.9;
    if (EROK2_CLAUSE.has(next)) c -= 0.5;
    else if (EROK2_PREP.has(next)) c -= 0.25;
    if (med > 0 && steps.length) c -= 0.6 * Math.max(0, Math.min(1, (steps[b - 1] - med) / med));
    return c;
  };
  const pageCost = (i: number, j: number, target: number) => {
    const cnt = j - i + 1;
    let c = 0.15 * (cnt - target) * (cnt - target);
    if (cnt === 1) {
      // a lone short word on screen reads as a glitch; a long one ("Screamin’", "Telephone") is fine
      c += bare(words[i]).length >= 6 ? 0.4 : 1.6;
    }
    return c;
  };
  let best: { cost: number; pages: number[][] } | null = null;
  // fewest pages possible (DP), then try that many and one more
  const minPages = (() => {
    const f = new Array<number>(n + 1).fill(Infinity);
    f[0] = 0;
    for (let j = 1; j <= n; j++) for (let i = j - 1; i >= 0 && j - i <= maxWords; i--) if (f[i] + 1 < f[j] && fits(i, j - 1)) f[j] = f[i] + 1;
    return f[n];
  })();
  if (!Number.isFinite(minPages)) return words.map((_, k) => [k]);
  for (let k = minPages; k <= Math.min(n, minPages + 1); k++) {
    const target = n / k;
    // g[p][j]: best cost of the first j words in p pages
    const g: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(n + 1).fill(Infinity));
    const from: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(n + 1).fill(-1));
    g[0][0] = 0;
    for (let p = 1; p <= k; p++)
      for (let j = p; j <= n; j++)
        for (let i = j - 1; i >= p - 1 && j - i <= maxWords; i--) {
          if (!Number.isFinite(g[p - 1][i]) || !fits(i, j - 1)) continue;
          const c = g[p - 1][i] + pageCost(i, j - 1, target) + (i > 0 ? breakCost(i) : 0);
          if (c < g[p][j]) {
            g[p][j] = c;
            from[p][j] = i;
          }
        }
    if (!Number.isFinite(g[k][n])) continue;
    // one page more costs a little (fewer, fuller pages like the reference's 3-5 words)
    const cost = g[k][n] + 0.7 * (k - minPages);
    if (!best || cost < best.cost - 1e-9) {
      const pages: number[][] = [];
      let j = n;
      for (let p = k; p >= 1; p--) {
        const i = from[p][j];
        const pg: number[] = [];
        for (let q = i; q < j; q++) pg.push(q);
        pages.unshift(pg);
        j = i;
      }
      best = { cost, pages };
    }
  }
  return best ? best.pages : [words.map((_, k) => k)];
}

/**
 * The page on screen at a time (pure): a page shows from its first word's start until the next page's
 * first word starts (the last page until the line leaves). Returns its index, or -1 before the line.
 */
export function erok2PageAt(seg: Pick<Erok2Seg, 'words'>, pages: number[][], t: number): number {
  let idx = -1;
  for (let p = 0; p < pages.length; p++) {
    const w = seg.words[pages[p][0]];
    if (w && w.start <= t + 1e-6) idx = p;
    else break;
  }
  return idx;
}

/**
 * How a whole line splits into rows (pure): as many rows as filling each up to `rowLen` em of the face
 * takes (a single word wider than that gets a row of its own; maxRows at most, then rows are wider and
 * the letters smaller), split into that many balanced rows (erok2BalancedRows, fuller first rows). At the reference's 4.1 em
 * this splits every line of the user's clip as it does ("I like / hanging / with", "Crazy / fans",
 * "Screamin’ / they like", "Off their / pants", "The lean / got me / like", "They / singin’ / my song",
 * "Like, ooh", "I can’t / let go", "You really / got me") except "soul untold" (4.5 em, split in two).
 */
export function erok2ChooseRows(words: string[], s: Pick<SirErokV2Settings, 'maxRows' | 'maxEm' | 'maxEm1' | 'pitch' | 'rowLen'>, box: { w: number; h: number }, cap1: number, capN: number, measure: Erok2Measure): { rows: number[][]; em: number } {
  const n = words.length;
  if (!n) return { rows: [], em: capN };
  const memo = new Map<number, number>();
  const rowW = (i: number, j: number) => {
    const key = i * 1000 + j;
    let w = memo.get(key);
    if (w === undefined) {
      w = measure(words.slice(i, j + 1).join(' '), 100) / 100;
      memo.set(key, w);
    }
    return w;
  };
  const maxRows = Math.max(1, Math.min(n, Math.round(s.maxRows)));
  // fill each row up to rowLen and 2 words (top-heavy, as the reference: "The lean / got me / like")
  let rows = erok2GreedyRows(n, rowW, s.rowLen);
  // that many rows (maxRows at most), balanced: "They / singin’ / my song", "I can’t / let go"
  rows = erok2BalancedRows(n, Math.min(maxRows, rows.length), rowW, s.rowLen, EROK2_ROW_WORDS);
  const em = erok2FitEm(rows.map((r) => rowW(r[0], r[r.length - 1])), s.pitch, box, n === 1 ? cap1 : capN);
  return { rows, em };
}

/** The font size at which rows of these widths (em units) fill the box: widest row 94 % of its width, the block its height, at most `cap`. */
export function erok2FitEm(rowWidths: number[], pitch: number, box: { w: number; h: number }, cap: number): number {
  const wMax = Math.max(1e-6, ...rowWidths);
  const hUnits = (Math.max(1, rowWidths.length) - 1) * pitch + CAP_EM;
  return Math.max(4, Math.min(cap, (box.w * 0.94) / wMax, box.h / hUnits));
}

/**
 * Lays a line out as its first `visible` words show (pure). The rows are the whole line's (erok2ChooseRows,
 * so a word never jumps to another row), but the size fits only the words on screen: the first word
 * shows big and the block re-fits smaller as each word arrives (measured on the reference: one word
 * ~0.3 H tall, one row of two ~0.19 H, three rows ~0.15 H). Left-aligned, centred on the box, then the
 * 3D turn of the text plane (left side toward the viewer): a point x px right of the block centre is
 * scaled by 1 / (1 + q x) about the centre line, so tops slope down and bottoms up across a row, as
 * measured (+2.5 / -2.4 deg). The block is shrunk if the turned text would leave the box.
 */
export function erok2Layout(words: string[], s: SirErokV2Settings, stage: Erok2Stage, measure: Erok2Measure, sizeK = 1, visible = words.length): Erok2Layout {
  const box = erok2Box(s, stage);
  const k1 = (stage.portrait ? 1.15 : stage.sh / EROK2_LAND.sh) * EROK2_LAND.sh * sizeK;
  const cap1 = (s.maxEm1 / 100) * k1;
  const capN = (s.maxEm / 100) * k1;
  const { rows: lineRows } = erok2ChooseRows(words, s, box, cap1, capN, measure);
  const nVis = Math.max(0, Math.min(words.length, Math.round(visible)));
  const rowIdx = lineRows.map((r) => r.filter((k) => k < nVis)).filter((r) => r.length > 0);
  const em0 = erok2FitEm(
    rowIdx.map((r) => measure(r.map((k) => words[k]).join(' '), 100) / 100),
    s.pitch,
    box,
    nVis === 1 ? cap1 : capN,
  );
  const pitch = s.pitch;
  const q = (EROK2_PERSP_Q / stage.sw) * (s.persp / 100);
  const build = (em: number) => {
    const blockH = (rowIdx.length - 1) * pitch * em + CAP_EM * em;
    const flat = rowIdx.map((r) => measure(r.map((k) => words[k]).join(' '), em));
    const maxW = flat.length ? Math.max(...flat) : 0;
    let li = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const rows: Erok2Row[] = rowIdx.map((r, ri) => {
      const y = -blockH / 2 + (CAP_EM * em) / 2 + ri * pitch * em;
      const x0 = s.align === 'left' ? -maxW / 2 : -flat[ri] / 2;
      const letters: Erok2Letter[] = [];
      let prefix = '';
      r.forEach((wi, wj) => {
        if (wj > 0) prefix += ' ';
        for (const ch of Array.from(words[wi])) {
          const before = measure(prefix, em);
          const after = measure(prefix + ch, em);
          const xc = x0 + (before + after) / 2;
          const kk = 1 / Math.max(0.35, 1 + q * xc);
          const L: Erok2Letter = { ch, x: xc * kk, y: y * kk, em: em * kk, sx: kk, word: wi, i: li++ };
          letters.push(L);
          const half = ((after - before) / 2) * kk * kk;
          minX = Math.min(minX, L.x - half);
          maxX = Math.max(maxX, L.x + half);
          minY = Math.min(minY, L.y - (CAP_EM / 2) * L.em);
          maxY = Math.max(maxY, L.y + (CAP_EM / 2) * L.em);
          prefix += ch;
        }
      });
      return { letters, w: flat[ri], y, wordFrom: r[0], wordTo: r[r.length - 1] };
    });
    return { rows, w: Number.isFinite(maxX) ? maxX - minX : 0, h: Number.isFinite(maxY) ? maxY - minY : 0, right: Number.isFinite(maxX) ? maxX : 0 };
  };
  let em = em0;
  let lay = build(em);
  const over = Math.max(lay.w / Math.max(1, box.w), lay.h / Math.max(1, box.h));
  if (over > 1.0001) {
    em = em / over;
    lay = build(em);
  }
  return { em, rows: lay.rows, w: lay.w, h: lay.h, right: lay.right, text: rowIdx.flat().map((k) => words[k]).join(' ') };
}

/**
 * Word kick at a word's arrival (pure): `smear` 1 -> 0 over the first frame or two (motion blur), `fit`
 * 0 -> 1 (eases the block from a little larger to its new size). amount 0 (the default) = a clean cut.
 */
export const EROK2_KICK_SEC = 0.05;
export const EROK2_FIT_SEC = 0.06;
export function erok2Kick(dt: number, amount: number): { smear: number; fit: number } {
  const a = Math.max(0, amount);
  if (dt < 0 || a <= 0.001) return { smear: 0, fit: 1 };
  const smear = dt < EROK2_KICK_SEC * a ? (1 - dt / (EROK2_KICK_SEC * a)) * Math.min(1, a) : 0;
  const u = Math.min(1, dt / (EROK2_FIT_SEC * Math.min(2, a)));
  const fit = 1 - Math.pow(1 - u, 3);
  return { smear, fit };
}
/** The most the kick's ease may start larger than the block's new size (v6 started at the old size, up to ~1.4x, overflowing the box). */
export const EROK2_KICK_MAX_OVER = 0.06;
/** Start scale of the kick's ease for a block whose previous size was `prevOverNew` times its new one (pure). */
export function erok2KickStartScale(prevOverNew: number, amount: number): number {
  const a = Math.max(0, Math.min(2, amount));
  if (!(prevOverNew > 1) || a <= 0.001) return 1;
  return 1 + Math.min(prevOverNew - 1, EROK2_KICK_MAX_OVER * a);
}

// ---- auto text stretch (reference clip 1000042461) --------------------------------------------------------

/**
 * Auto text stretch (pure), measured on the clip: the text is stretched VERTICALLY only (letter widths
 * and word spacing stay exactly as laid out) and it grows continuously for as long as the word stays
 * the newest on screen, then snaps back to its normal height the instant the next word lands.
 *
 * Every page of the clip was measured frame by frame (letter height / camera zoom, so the camera's own
 * ±3 % zoom is removed): the height rises steadily, in a straight line with time, and reaches 1.42-1.52x
 * of the height it had when the word landed, at the very frame before the next landing:
 *   "I'm"            0.50 s  1.42x      "I'm the"        0.47 s  1.43x
 *   "Cut"            1.20 s  1.52x      "I'm the/prize"  1.90 s  1.51x
 * So the stretch is driven by the word's own progress: 0 at its landing, 1 at the next landing, and
 * `intensity` is how much taller the text is at that peak (0.5 = 1.5x, the clip's measured peak).
 * `speed` scales how fast it gets there (1 = full height exactly at the next landing, 2 = twice as fast).
 * Returns the vertical scale: 1 at the landing, growing to 1 + intensity, never below 1.
 */
export function erok2Stretch(dt: number, span: number, intensity: number, speed = 1): number {
  const k = Math.max(0, intensity);
  if (!(dt >= 0) || k <= 0.0005) return 1;
  if (!(span > 1e-4)) return 1 + k;
  const u = Math.min(1, (dt * Math.max(0.05, speed)) / span);
  return 1 + k * u;
}

/**
 * How long the word at `wordIdx` of `seg` stays the newest one on screen: from its landing to the next
 * landing, i.e. the next word of the line, or the next line's first word (the gap between lines is
 * included, as in the clip: the last page of a line keeps growing until the next line replaces it), or
 * the moment the line leaves. `plan` is the whole line plan (planErok2), in time order.
 */
export function erok2StretchSpan(seg: Pick<Erok2Seg, 'index' | 'until' | 'words'>, plan: ReadonlyArray<Pick<Erok2Seg, 'index' | 'start'>>, wordIdx: number): number {
  const cur = seg.words[wordIdx];
  if (!cur) return 0;
  let next = wordIdx + 1 < seg.words.length ? seg.words[wordIdx + 1].start : NaN;
  if (!(next > cur.start + 1e-4)) {
    const ns = plan.find((p) => p.index > seg.index);
    next = ns && ns.start > cur.start + 1e-4 ? ns.start : seg.until;
  }
  return Math.max(0, next - cur.start);
}

// ---- text motion: the reference's rotate-swing and sideways sway ------------------------------------------

/** Measured on files/uploads/1000039641 (work/sir-erok-text/analysis/fit2.py): roll deg = A cos(wt) + B sin(wt). */
export const EROK2_SWING = { period: 1.305, a: -2.739, b: 0.091 } as const;
/** Sideways sway, fraction of the frame width: a cos(wt) + b sin(wt) (measured -3.06 / +18.60 px of 960). */
export const EROK2_SWAY = { period: 1.42, a: -3.06 / 960, b: 18.6 / 960 } as const;

export interface Erok2TextMove {
  /** Roll of the text block about its centre, degrees clockwise. */
  rot: number;
  /** Sideways offset, stage px. */
  dx: number;
}

/** The text block's motion at a video time (pure; the same frame in preview and export). */
export function erok2TextMove(tSec: number, s: Pick<SirErokV2Settings, 'swing' | 'swingSpeed' | 'sway' | 'textRoll'>, stageW: number): Erok2TextMove {
  const t = Math.max(0, tSec);
  const sp = Math.max(0.05, s.swingSpeed);
  const w1 = ((Math.PI * 2) / EROK2_SWING.period) * sp;
  const w2 = ((Math.PI * 2) / EROK2_SWAY.period) * sp;
  const rot = s.textRoll + (s.swing / 100) * (EROK2_SWING.a * Math.cos(w1 * t) + EROK2_SWING.b * Math.sin(w1 * t));
  const dx = (s.sway / 100) * stageW * (EROK2_SWAY.a * Math.cos(w2 * t) + EROK2_SWAY.b * Math.sin(w2 * t));
  return { rot: rot + 0, dx: dx + 0 };
}

// ---- whole-frame camera: riri v1's measured curve ------------------------------------------------------------

/** riri v1's curve zooms between ~0.93 and ~1.0 around its own layout; sir.erok v2 uses it about 1. */
const mean = (a: readonly number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
const RIRI_SCALE_MEAN = mean(RIRI_CAM_SCALE);
/** ... and drifts about (-x, +y) of its pivot; sir.erok v2 drifts about the rest position. */
const RIRI_DX_MEAN = mean(RIRI_CAM_DX);
const RIRI_DY_MEAN = mean(RIRI_CAM_DY);

export interface Erok2FrameCam {
  s: number;
  /** Roll, degrees clockwise. */
  rot: number;
  /** Offset, stage px. */
  dx: number;
  dy: number;
}
export const EROK2_FRAMECAM_REST: Erok2FrameCam = { s: 1, rot: 0, dx: 0, dy: 0 };

/**
 * riri v1's measured camera (zoom, roll and drift per reference frame, 5.65 s loop; data/ririCamera.ts)
 * for the whole sir.erok v2 frame at a video time (pure). Strength scales every term toward rest, speed
 * plays the curve faster or slower; drift is in riri's 1080-tall design px, mapped to this stage.
 */
export function erok2FrameCam(tSec: number, s: Pick<SirErokV2Settings, 'frameCam' | 'frameCamStrength' | 'frameCamSpeed'>, stage: Erok2Stage): Erok2FrameCam {
  if (!s.frameCam || s.frameCamStrength <= 0) return EROK2_FRAMECAM_REST;
  const k = s.frameCamStrength / 100;
  const c = computeRiriCamera(Math.max(0, tSec), { intensity: 1, speed: s.frameCamSpeed / 100 });
  const px = Math.min(stage.sw, stage.sh) / 1080;
  return {
    s: 1 + (c.scale / RIRI_SCALE_MEAN - 1) * k,
    rot: ((c.rot * 180) / Math.PI) * k,
    dx: (c.dx - RIRI_DX_MEAN) * px * k,
    dy: (c.dy - RIRI_DY_MEAN) * px * k,
  };
}
// ---- wobble movement v2: the whole-frame wobble (the clip's 3 s loop, tamed) -------------------------------
/** First frame of the wobble loop (t = 91/60 s); before it the frame rests at the layout. */
export const EROK2_CAM_V2_START_SEC = EROK2_CAM_V2_T0;
/** Wobble speed (stage px/s at the 300 px radius) where v2's camera glow starts and is full. */
export const EROK2_CAM_V2_GLOW_START_VEL = 100;
export const EROK2_CAM_V2_GLOW_FULL_VEL = 320;
/** Wobble time of the loop at video time t: it plays from EROK2_CAM_V2_T0 at `speed` and repeats every 3 s. */
export function erok2CamV2CurveTime(tSec: number, speed = 1): number {
  const sp = Math.max(0.25, Math.min(2, speed));
  return EROK2_CAM_V2_T0 + Math.max(0, tSec - EROK2_CAM_V2_T0) * sp;
}
/** Position inside the loop, in frames 0..179 (wraps; 0 at the loop's first frame). */
export function erok2CamV2Phase(tSec: number, speed = 1): number {
  const n = EROK2_CAM_V2_PERIOD_SEC * EROK2_CAM_V2_FPS;
  const f = ((erok2CamV2CurveTime(tSec, speed) - EROK2_CAM_V2_T0) * EROK2_CAM_V2_FPS) % n;
  return (f + n) % n;
}
/** Smoothstep 0..1 over u in 0..1 (wobble v2's ease-in from the layout). */
const wobbleEase = (u: number): number => {
  const t = Math.min(1, Math.max(0, u));
  return t * t * (3 - 2 * t);
};
/** A per-frame loop table at `phase` (frames): the value itself, linear between frames, wrapping at the seam. */
export function sampleErok2CamV2(table: readonly number[], phase: number): number {
  const n = table.length;
  const f = ((phase % n) + n) % n;
  const i0 = Math.floor(f);
  const i1 = (i0 + 1) % n;
  return table[i0] + (table[i1] - table[i0]) * (f - i0);
}
/**
 * Wobble movement v2: the whole-frame wobble at video time t (pure): one strong rigid move of the whole
 * picture (text, jewel case, disc, handle, bars) about the FRAME CENTRE, derived from the reference
 * clip's measured 3.000 s loop (data/erok2WobbleV2.ts): zoom 0.961..1.035 (never zooms out below 96.1 %),
 * roll -2.16..+2.30 deg, frame-centre sway -55..+64 px across and -65..+27 px down, mean offset 0 so the
 * layout stays where it is. Strength scales every term toward rest (1, 0 deg, 0 px), speed plays the
 * loop faster or slower. It eases in from the layout over the first 0.8 s of the loop (so it never
 * jumps at the start) and rests before it (t <= 91/60 s).
 */
export function erok2FrameCamV2(tSec: number, s: Pick<SirErokV2Settings, 'frameCam' | 'frameCamStrength' | 'frameCamSpeed'>, stage: Erok2Stage): Erok2FrameCam {
  if (!s.frameCam || s.frameCamStrength <= 0 || tSec <= EROK2_CAM_V2_T0) return EROK2_FRAMECAM_REST;
  const sp = Math.max(0.25, Math.min(2, s.frameCamSpeed / 100));
  const k = (s.frameCamStrength / 100) * wobbleEase((tSec - EROK2_CAM_V2_T0) / (EROK2_WOBBLE_V2_EASE_SEC / sp));
  if (k <= 0) return EROK2_FRAMECAM_REST;
  const phase = erok2CamV2Phase(tSec, s.frameCamSpeed / 100);
  const px = Math.min(stage.sw, stage.sh) / 1080;
  return {
    s: 1 + (sampleErok2CamV2(EROK2_WOBBLE_V2_SCALE, phase) - 1) * k,
    rot: sampleErok2CamV2(EROK2_WOBBLE_V2_ROT_DEG, phase) * k + 0,
    dx: sampleErok2CamV2(EROK2_WOBBLE_V2_DX, phase) * px * k + 0,
    dy: sampleErok2CamV2(EROK2_WOBBLE_V2_DY, phase) * px * k + 0,
  };
}
/** Speed of v2's wobble at the 300 px radius (stage px/s: sway + zoom + roll), from a central difference. */
export function erok2FrameCamV2Velocity(tSec: number, s: Pick<SirErokV2Settings, 'frameCam' | 'frameCamStrength' | 'frameCamSpeed'>, stage: Erok2Stage, h = 0.01): number {
  const a = erok2FrameCamV2(Math.max(0, tSec - h), s, stage);
  const b = erok2FrameCamV2(tSec + h, s, stage);
  const dt = tSec - h < 0 ? tSec + h : 2 * h;
  const R = RIRI_MOTION_RADIUS * (Math.min(stage.sw, stage.sh) / 1080);
  const drift = Math.hypot(b.dx - a.dx, b.dy - a.dy);
  const zoom = Math.abs(b.s - a.s) * R;
  const tilt = (Math.abs(b.rot - a.rot) * Math.PI * R) / 180;
  return (drift + zoom + tilt) / Math.max(1e-6, dt);
}
/**
 * v2's camera-move glow envelope (0..1) at t: the clip itself has no glow (its brightness follows the
 * zoom, not the camera speed), so v2's glow only fires on the faster sways: sqrt response from
 * EROK2_CAM_V2_GLOW_START_VEL to EROK2_CAM_V2_GLOW_FULL_VEL, peak-held over the last 12 x 0.02 s and
 * released over 0.08 s (riri v1's hold and release), so it stays 0 while the wobble is slow.
 */
export function erok2CamV2GlowEnvelope(tSec: number, s: Pick<SirErokV2Settings, 'frameCam' | 'frameCamStrength' | 'frameCamSpeed'>, stage: Erok2Stage): number {
  let e = 0;
  for (let j = 0; j < RIRI_GLOW_TAPS; j++) {
    const tj = tSec - j * RIRI_GLOW_STEP_SEC;
    if (tj < 0) break;
    const decay = Math.exp(-(j * RIRI_GLOW_STEP_SEC) / RIRI_GLOW_RELEASE_SEC);
    if (decay <= e) break;
    const v = erok2FrameCamV2Velocity(tj, s, stage);
    const u = Math.sqrt(Math.max(0, Math.min(1, (v - EROK2_CAM_V2_GLOW_START_VEL) / (EROK2_CAM_V2_GLOW_FULL_VEL - EROK2_CAM_V2_GLOW_START_VEL))));
    e = Math.max(e, u * decay);
  }
  return e;
}
export type Erok2FrameCamPick = Pick<SirErokV2Settings, 'frameCam' | 'frameCamStrength' | 'frameCamSpeed' | 'frameCamVersion'>;
/** The whole-frame camera of the chosen version (v2 by default) at video time t. */
export function erok2FrameCamFor(tSec: number, s: Erok2FrameCamPick, stage: Erok2Stage): Erok2FrameCam {
  return s.frameCamVersion === 'v1' ? erok2FrameCam(tSec, s, stage) : erok2FrameCamV2(tSec, s, stage);
}
export type Erok2MoveGlowPick = Erok2FrameCamPick & Pick<SirErokV2Settings, 'moveGlow' | 'moveGlowStrength'>;
/**
 * Glow strength for the frame (0..2) from "Glow on camera moves": 0 when off, the camera or the glow is
 * off; otherwise the glow slider (0-100, 50 = reference) times the chosen camera's move envelope.
 */
export function erok2MoveGlowAmount(tSec: number, s: Erok2MoveGlowPick, stage: Erok2Stage): number {
  if (!s.moveGlow || !s.frameCam || s.frameCamStrength <= 0 || s.moveGlowStrength <= 0) return 0;
  const env =
    s.frameCamVersion === 'v1'
      ? ririGlowEnvelope(tSec, { intensity: Math.min(2, s.frameCamStrength / 100), speed: s.frameCamSpeed / 100 })
      : erok2CamV2GlowEnvelope(tSec, s, stage);
  return ririGlowAmount(s.moveGlowStrength, env);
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

/** Background lightness over time: flips every line, every word or on the beat (off = always dark). */
export function erok2IsLight(segIndex: number, beatIndex: number, mode: Erok2BgFlip, startLight = false, wordIndex = 0): boolean {
  if (mode === 'line') return (segIndex + (startLight ? 1 : 0)) % 2 === 1;
  if (mode === 'word') return (Math.max(0, wordIndex) + (startLight ? 1 : 0)) % 2 === 1;
  if (mode === 'beat') return (Math.max(0, beatIndex) + (startLight ? 1 : 0)) % 2 === 1;
  return false;
}

/** How many words of the whole song have landed at or before t (every word flips the page). */
export function erok2WordIndexAt(segs: Erok2Seg[], t: number): number {
  let n = 0;
  for (const seg of segs) for (const w of seg.words) if (w.start <= t + 1e-6) n++;
  return n;
}

/**
 * Whether the sir.erok v2 frame at lyric time t is on its light (inverted) page (bgFlip 'line' /
 * 'beat', same plan and beat clock as the renderer). canvasRenderer uses it to keep Deep glow off the
 * white pages: an additive bloom over a white page clips it and washes the ink, the disc and the case
 * to near nothing.
 */
export function erok2LightAt(
  style: Pick<LyricStyleConfig, 'sirErokV2' | 'beatInvert'> | null | undefined,
  lyrics: LyricLine[],
  durationSec: number,
  t: number,
  beats?: number[] | null
): boolean {
  const s = sirErokV2Settings(style);
  const bi = beatInvertSettings(style as Pick<LyricStyleConfig, 'beatInvert'>);
  if (s.bgFlip === 'off' && bi.lyricMode === 'off' && !bi.beatOn && !bi.symOn) return false;
  const plan = planErok2(Array.isArray(lyrics) ? lyrics : [], Math.max(0.2, durationSec || 0), 0.4, 'off');
  const tt = Math.max(0, t);
  const seg = erok2SegAt(plan, tt);
  // 2026-12-30 Instrumental beat invert: in a gap the page follows the gap's beat flips
  if (!seg && (bi.beatOn || bi.symOn)) {
    const gs = instrGapAt(instrGapPlan(Array.isArray(lyrics) ? lyrics : [], durationSec, bi, beats ?? null, { every: bi.every, offsetMs: bi.offsetMs, minGap: bi.minGap, beatOn: bi.beatOn }), tt);
    if (gs) return gs.parity;
  }
  // Flip on lyrics (beatInvert lyricMode): every line or every word
  if (seg && bi.lyricMode !== 'off') {
    return lyricFlipAt(lyricFlipTimes(Array.isArray(lyrics) ? lyrics : [], bi.lyricMode), tt).parity;
  }
  let beatIndex = 0;
  if (Array.isArray(beats) && beats.length) {
    let idx = -1;
    for (let i = 0; i < beats.length; i++) {
      if (beats[i] <= tt + 1e-6) idx = i;
      else break;
    }
    beatIndex = Math.max(0, idx);
  } else beatIndex = Math.floor(tt * 2);
  return s.bgFlip !== 'off' && erok2IsLight(seg ? seg.index : 0, beatIndex, s.bgFlip, false, erok2WordIndexAt(plan, tt));
}

/** Font faces the style needs (the lyric face and the slab-serif handle), for styleFontLoads.ts. */
export function sirErokV2FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'sirErokV2'> | null | undefined): string[] {
  if (style?.animationStyle !== 'sir-erok-v2') return [];
  const s = sirErokV2Settings(style);
  const out = new Set<string>(EROK2_FONT_LOADS);
  for (const [id, w] of [[s.font, s.fontWeight]] as const) {
    if (!id) continue;
    const f = EROK2_FONTS.find((x) => x.id === id);
    if (f && f.load) out.add(/^\d/.test(f.load) ? f.load : `${w} 64px ${f.load}`);
    else if (id.startsWith('custom:')) out.add(`${w} 64px "${id.slice(7).replace(/"/g, '')}"`);
  }
  return [...out];
}
