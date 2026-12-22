/**
 * "ourplaylist v2": pure (DOM-free, unit-tested) logic. A separate style from ourplaylist v1.
 *
 * Measured frame by frame on the reference clips 1000032849 / 1000032850 (1280x720, 29.96 fps):
 *  - Flat background in two colours, hard cut between them: purple (mean #734199, flickering in
 *    brightness every frame, 2nd-98th percentile 0.75x-1.15x, smooth: lag-1 correlation ~0.7) and
 *    navy #00001E (steady). The text is always the OTHER colour: navy #000226 on purple, a brighter
 *    purple #8F51C4 on navy (the text never flickers).
 *  - The colours swap on EVERY reveal step (each word, and each syllable of a word that is typed in
 *    syllables: "Pa" -> "Papa-" -> "Papa-pa" -> ... , "PRO" -> "PROMISE"). While a line holds with no
 *    new word the colours keep swapping about every 0.43-0.9 s (median ~0.55 s, the beat).
 *  - Normal lines: a heavy condensed grotesk (Archivo ExtraCondensed ExtraBold here, squeezed to
 *    87 %, word gaps 1.3x), centred and re-centred as it grows, cap height 9.9 % of the frame height, the cap middle on
 *    the frame centre (cap 322-393 px of 720, x-height 0.73 of the cap).
 *  - Big lines (about every other line, short ones): ONE word at a time, upper case, an ultra
 *    condensed grotesk (Anton, squeezed to 52 %), cap height 55.5 % of the frame height, centred.
 *  - A small 7-point star (outer radius 2.0 % of the height, inner 0.6 of that, soft tips) under the
 *    text at 93.8 % of the height, spinning clockwise ~73 deg/s: always the bright purple with a
 *    dark outline (so it reads filled on navy and as an outlined star on purple); it grows in over
 *    the first ~0.35 s of the video.
 *  - Watermark "- handle -" in a small bold sans (em 3.1 % of the height) tucked under the line
 *    (baseline 3.5 % below the line's baseline) on every 3rd normal line once it is complete; it
 *    jumps with the colour: right-aligned under the end of the line on navy, starting 27 % into the
 *    line on purple.
 *  - A grunge print texture (specks, thin scratches) eats into the letters in the reference; since
 *    v2 settings (2026-12-21, the user's call) it is OFF by default ("Worn print" slider brings it back).
 *  - The last ~0.45 s fades to black.
 *
 * Added on top of the reference (2026-12-21, the user's asks): normal lines in Coolvetica Rg (Onest
 * fallback), a choice of 12 big-word fonts, the big word filling in as it is sung,
 * corner decorations (stay or swap corners), more palettes and the app's Fractal warp.
 * v3 (2026-12-22, the user's asks): normal words in lower case by default (the first letter too;
 * CAPITALS / Letter case still selectable), big words on every 2nd line whatever the line's length
 * (adjustable 2-6), a black flash on each new line / big word, 30+ symbols for the bottom symbol and
 * the side / corner symbols (separate pickers, up to 800 %, kept inside the frame), slow spins by
 * default with fine control near zero, and a mirrored side pair (the left one turns right, the right
 * one turns left).
 *
 * v7 (2026-12-22, the user's asks): the old palettes replaced by 50 light + slightly darker combos
 * (default Cyan / Navy), big words in Bebas Neue, the dark strobe at 30 %, and a Fill style choice:
 * v1 (default) keeps what is sung filled, v2 fills only the syllable being sung.
 *
 * Everything here is a pure function of the lyrics + time, so the preview and the export match.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { wordChunks } from './wordChunks';
import { displayChunkMeta } from './displayLines';
import { sanitizeSymbol } from './opSymbols';
import { hexDeltaE } from './colorDedupe';
import {
  OP_DECO_DEFAULTS,
  OP_SYMBOL_MAX_SIZE,
  sanitizeBigFont,
  sanitizeDeco,
  type OpColorMode,
  type OpDecoSettings,
  type OpFillMode,
  type OpFillStyle,
  OP_FILL_STYLES,
  type OpUnfilled,
} from './ourplaylistShared';

// ---- Settings ----------------------------------------------------------------------------------

export interface Op2Palette {
  id: string;
  label: string;
  bgDark: string;
  bgLight: string;
  textOnDark: string;
  textOnLight: string;
}

/**
 * v7 (2026-12-22, the user's ask): every earlier combo is gone; these are light colours, each with
 * a slightly darker partner (the "dark" background is a step deeper, not black). Text is a deep ink
 * on both (or white on the deeper muted partners), at least 7:1 on the light colour and 4.5:1 on
 * the darker one (checked by a test). No two look alike (op2PaletteDistance >= OP2_PALETTE_DUPLICATE
 * and their two swatches differ, checked by a test). Default: Cyan / Navy.
 */
export const OP2_PALETTES: Op2Palette[] = [
  { id: 'ice-navy', label: 'Ice / Navy', bgDark: '#A4C1E0', bgLight: '#D9EAFC', textOnDark: '#05173F', textOnLight: '#0C2352' },
  { id: 'cyan-navy', label: 'Cyan / Navy', bgDark: '#37D2F2', bgLight: '#CCF8FA', textOnDark: '#001535', textOnLight: '#012147' },
  { id: 'grey-black', label: 'Light Grey / Black', bgDark: '#BDBDBD', bgLight: '#E6E6E6', textOnDark: '#000000', textOnLight: '#0A0A0A' },
  { id: 'white-grey', label: 'White / Grey', bgDark: '#6E6E6E', bgLight: '#F7F7F7', textOnDark: '#FFFFFF', textOnLight: '#141414' },
  { id: 'rose-wine', label: 'Rose / Wine', bgDark: '#F4B2C5', bgLight: '#FFE5ED', textOnDark: '#320819', textOnLight: '#441125' },
  { id: 'rose-dusty-rose', label: 'Rose / Dusty rose', bgDark: '#926673', bgLight: '#FFE5ED', textOnDark: '#FFF5F8', textOnLight: '#3D1825' },
  { id: 'coral-rust', label: 'Coral / Rust', bgDark: '#FFB6A4', bgLight: '#FFD7CC', textOnDark: '#340904', textOnLight: '#46130A' },
  { id: 'coral-terracotta', label: 'Coral / Terracotta', bgDark: '#965447', bgLight: '#FFCBBD', textOnDark: '#FFF6F3', textOnLight: '#3F1A13' },
  { id: 'peach-terracotta', label: 'Peach / Terracotta', bgDark: '#905A32', bgLight: '#FFF2E9', textOnDark: '#FFF7F1', textOnLight: '#3C1D04' },
  { id: 'peach-brown', label: 'Peach / Brown', bgDark: '#FFC283', bgLight: '#FFDDBC', textOnDark: '#301100', textOnLight: '#401B00' },
  { id: 'sand-brown', label: 'Sand / Brown', bgDark: '#BAA88B', bgLight: '#FCF4E6', textOnDark: '#2B1500', textOnLight: '#3A2000' },
  { id: 'sand-caramel', label: 'Sand / Caramel', bgDark: '#846324', bgLight: '#FAD9A2', textOnDark: '#FDF8F0', textOnLight: '#362200' },
  { id: 'butter-olive', label: 'Butter / Olive', bgDark: '#E6D17A', bgLight: '#F0E5B8', textOnDark: '#241900', textOnLight: '#322500' },
  { id: 'lemon-moss', label: 'Lemon / Moss', bgDark: '#726B26', bgLight: '#F7F6E7', textOnDark: '#FAF9F0', textOnLight: '#2C2700' },
  { id: 'lemon-olive', label: 'Lemon / Olive', bgDark: '#ABAE8E', bgLight: '#EFF1D7', textOnDark: '#1C1D00', textOnLight: '#282900' },
  { id: 'pistachio-sage', label: 'Pistachio / Sage', bgDark: '#5A7337', bgLight: '#CFE9B0', textOnDark: '#F6FAF2', textOnLight: '#1E2C07' },
  { id: 'mint-forest', label: 'Mint / Forest', bgDark: '#B0E299', bgLight: '#D3EEC7', textOnDark: '#092100', textOnLight: '#122E00' },
  { id: 'mint-sage', label: 'Mint / Sage', bgDark: '#3D784F', bgLight: '#ECF9EF', textOnDark: '#F3FBF4', textOnLight: '#0A2F17' },
  { id: 'seafoam-teal', label: 'Seafoam / Teal', bgDark: '#90B4A5', bgLight: '#D9F7EA', textOnDark: '#002414', textOnLight: '#00321F' },
  { id: 'aqua-teal', label: 'Aqua / Teal', bgDark: '#0A796F', bgLight: '#B8F2E9', textOnDark: '#F0FBF9', textOnLight: '#002F2A' },
  { id: 'aqua-deep-sea', label: 'Aqua / Deep sea', bgDark: '#6CE7ED', bgLight: '#E6FAFA', textOnDark: '#002327', textOnLight: '#003136' },
  { id: 'ice-deep-sea', label: 'Ice / Deep sea', bgDark: '#8AB3BA', bgLight: '#9DEDFA', textOnDark: '#00222B', textOnLight: '#00303B' },
  { id: 'ice-dusty-blue', label: 'Ice / Dusty blue', bgDark: '#0B758A', bgLight: '#E7F9FE', textOnDark: '#F0FBFE', textOnLight: '#002D39' },
  { id: 'powder-denim', label: 'Powder / Denim', bgDark: '#456A9C', bgLight: '#BCE1FF', textOnDark: '#F3F9FF', textOnLight: '#112743' },
  { id: 'lavender-dusty-violet', label: 'Lavender / Dusty violet', bgDark: '#67609A', bgLight: '#EDEBFF', textOnDark: '#F8F7FF', textOnLight: '#252142' },
  { id: 'lavender-indigo', label: 'Lavender / Indigo', bgDark: '#A9A7C6', bgLight: '#E2DFFF', textOnDark: '#1A1339', textOnLight: '#261E4B' },
  { id: 'lilac-mauve', label: 'Lilac / Mauve', bgDark: '#84698B', bgLight: '#F6CDFF', textOnDark: '#FCF6FE', textOnLight: '#331C38' },
  { id: 'orchid-plum', label: 'Orchid / Plum', bgDark: '#CDAACB', bgLight: '#FCCCF9', textOnDark: '#2B0C2B', textOnLight: '#3A153A' },
  { id: 'rose-navy', label: 'Rose / Navy', bgDark: '#C4A0A9', bgLight: '#FFE5ED', textOnDark: '#05173F', textOnLight: '#0C2352' },
  { id: 'blush-black', label: 'Blush / Black', bgDark: '#F7B3AE', bgLight: '#FFF0EF', textOnDark: '#000000', textOnLight: '#111111' },
  { id: 'coral-black', label: 'Coral / Black', bgDark: '#C5A296', bgLight: '#FFCDB6', textOnDark: '#000000', textOnLight: '#111111' },
  { id: 'coral-navy', label: 'Coral / Navy', bgDark: '#FFBB91', bgLight: '#FFE8DB', textOnDark: '#05173F', textOnLight: '#0C2352' },
  { id: 'sand-black', label: 'Sand / Black', bgDark: '#FEC57E', bgLight: '#FEF3E7', textOnDark: '#000000', textOnLight: '#111111' },
  { id: 'sand-navy', label: 'Sand / Navy', bgDark: '#BDA78C', bgLight: '#FFD6A4', textOnDark: '#05173F', textOnLight: '#0C2352' },
  { id: 'butter-navy', label: 'Butter / Navy', bgDark: '#D7C88B', bgLight: '#F9F5E6', textOnDark: '#05173F', textOnLight: '#0C2352' },
  { id: 'butter-black', label: 'Butter / Black', bgDark: '#B3AB8B', bgLight: '#EEDFA2', textOnDark: '#000000', textOnLight: '#111111' },
  { id: 'pistachio-black', label: 'Pistachio / Black', bgDark: '#C7DC88', bgLight: '#EBF2D9', textOnDark: '#000000', textOnLight: '#111111' },
  { id: 'pistachio-navy', label: 'Pistachio / Navy', bgDark: '#B2BE93', bgLight: '#D7E6AB', textOnDark: '#05173F', textOnLight: '#0C2352' },
  { id: 'mint-black', label: 'Mint / Black', bgDark: '#9AB399', bgLight: '#BFEDBD', textOnDark: '#000000', textOnLight: '#111111' },
  { id: 'mint-navy', label: 'Mint / Navy', bgDark: '#A1D7AE', bgLight: '#ECF9EF', textOnDark: '#05173F', textOnLight: '#0C2352' },
  { id: 'seafoam-navy', label: 'Seafoam / Navy', bgDark: '#92C4B0', bgLight: '#A9F0D4', textOnDark: '#05173F', textOnLight: '#0C2352' },
  { id: 'seafoam-black', label: 'Seafoam / Black', bgDark: '#8ED9C5', bgLight: '#D7F7ED', textOnDark: '#000000', textOnLight: '#111111' },
  { id: 'sky-black', label: 'Sky / Black', bgDark: '#8EC0D4', bgLight: '#D6F4FF', textOnDark: '#000000', textOnLight: '#111111' },
  { id: 'periwinkle-black', label: 'Periwinkle / Black', bgDark: '#AAB6DF', bgLight: '#CBDCFF', textOnDark: '#000000', textOnLight: '#111111' },
  { id: 'lilac-black', label: 'Lilac / Black', bgDark: '#D9B9EE', bgLight: '#F6E8FF', textOnDark: '#000000', textOnLight: '#111111' },
  { id: 'rose-sky', label: 'Rose / Sky', bgDark: '#8EC5EC', bgLight: '#FFE5ED', textOnDark: '#001D37', textOnLight: '#002A49' },
  { id: 'peach-lavender', label: 'Peach / Lavender', bgDark: '#C2B4EC', bgLight: '#FFF2E9', textOnDark: '#1E1137', textOnLight: '#2B1C48' },
  { id: 'lemon-sky', label: 'Lemon / Sky', bgDark: '#83C9E4', bgLight: '#F2F0D6', textOnDark: '#002032', textOnLight: '#002D43' },
  { id: 'mint-blush', label: 'Mint / Blush', bgDark: '#EDAAA5', bgLight: '#CDF0CC', textOnDark: '#340909', textOnLight: '#461212' },
  { id: 'periwinkle-butter', label: 'Periwinkle / Butter', bgDark: '#C9BF83', bgLight: '#D3D9FF', textOnDark: '#231A00', textOnLight: '#302600' },
];

/**
 * Palettes that were removed and the new one that replaces each (the nearest look): projects that
 * picked one move to it. 'purple' was the default before v7, so untouched older projects land on
 * Lavender / Dusty violet.
 */
export const OP2_PALETTE_ALIASES: Readonly<Record<string, string>> = { purple: 'lavender-dusty-violet', red: 'coral-terracotta', blue: 'powder-denim', green: 'mint-sage', pink: 'orchid-plum', orange: 'peach-terracotta', teal: 'aqua-teal', yellow: 'butter-olive', mono: 'white-grey', lilac: 'lilac-mauve', 'mono-white': 'grey-black', cream: 'sand-brown', cherry: 'rose-wine', lime: 'pistachio-black', cyan: 'cyan-navy', sky: 'ice-navy', coral: 'coral-rust', violet: 'lavender-dusty-violet', mint: 'mint-navy', peach: 'coral-navy', rose: 'rose-wine', acid: 'pistachio-black', indigo: 'powder-denim', bubblegum: 'rose-wine', wine: 'rose-dusty-rose', lavender: 'lavender-indigo', forest: 'mint-sage', denim: 'powder-denim', citrus: 'butter-olive', grape: 'lavender-dusty-violet', seafoam: 'seafoam-navy', flame: 'coral-terracotta', gold: 'butter-olive', crimson: 'coral-terracotta', 'hot-pink': 'lilac-mauve' };

/** The two swatches (light + darker background) of palettes closer than this (CIEDE2000) read as the same combo. */
export const OP2_SWATCH_DUPLICATE = 7;

/** Two palettes closer than this (weighted CIEDE2000, see op2PaletteDistance) look the same. */
export const OP2_PALETTE_DUPLICATE = 10;

/**
 * How different two palettes look: the light background (every other word fills the frame with
 * it) weighs most, then the dark background and the two text colours.
 */
export function op2PaletteDistance(a: Omit<Op2Palette, 'id' | 'label'>, b: Omit<Op2Palette, 'id' | 'label'>): number {
  const sq = (x: string, y: string) => hexDeltaE(x, y) ** 2;
  return Math.sqrt(0.45 * sq(a.bgLight, b.bgLight) + 0.25 * sq(a.bgDark, b.bgDark) + 0.2 * sq(a.textOnDark, b.textOnDark) + 0.1 * sq(a.textOnLight, b.textOnLight));
}

/** Which lines are shown as big words. */
export type Op2BigRule = 'alternate' | 'short' | 'all' | 'none';
export const OP2_BIG_RULES: Op2BigRule[] = ['alternate', 'short', 'all', 'none'];
/** How a word comes in: in syllable steps (reference) or whole. */
export type Op2Reveal = 'syllable' | 'word';
/** Where the watermark sits under the line. 'jump' = the reference (end on dark, inside on light). */
/**
 * Where the watermark sits: under the line (jumping between the end and inside on light frames, at
 * its end, centre or start), or 'around': a different tidy spot around each line (below / above
 * left or right, below centre, beside), picked per line from the seed so preview and export match.
 */
export type Op2WmPlace = 'jump' | 'right' | 'centre' | 'left' | 'around';
export const OP2_WM_PLACES: Op2WmPlace[] = ['jump', 'right', 'centre', 'left', 'around'];

/** Face of the normal lines: Coolvetica Rg (Onest until it is installed / uploaded) or the reference condensed grotesk. */
export type Op2LineFont = 'coolvetica' | 'condensed';
/** Letter case of the normal (small) lines: all lower case (default since v3, first letter too), CAPITALS, or the shared Letter case. */
export type Op2LineCase = 'lower' | 'upper' | 'asis';
export const OP2_LINE_CASES: readonly Op2LineCase[] = ['lower', 'upper', 'asis'];
/** When the dark strobe fires: a burst on every new line, every big word, both, or all the time while lyrics are on screen. */
export type Op2BlackWhere = 'lines' | 'big' | 'both' | 'continuous';
export const OP2_BLACK_WHERE: readonly Op2BlackWhere[] = ['lines', 'big', 'both', 'continuous'];
/** Strobe speed range, flashes per second. Above half the export frame rate the flashes alias (30 fps shows at most 15). */
export const OP2_STROBE_RATE_MIN = 1;
export const OP2_STROBE_RATE_MAX = 30;
/** Strobe burst length range, ms. */
export const OP2_STROBE_BURST_MIN = 40;
export const OP2_STROBE_BURST_MAX = 3000;

export interface Ourplaylist2Settings extends OpDecoSettings {
  v: number;
  palette: string;
  bgDark: string;
  bgLight: string;
  textOnDark: string;
  textOnLight: string;
  /** First reveal lands on the dark colour (reference: the first word is on purple). */
  startDark: boolean;
  /** Normal line size, 100 = reference (cap 9.9 % of the height). */
  lineSize: number;
  /** Letter case of the normal lines ('lower' = every letter, the first one too). */
  lineCase: Op2LineCase;
  lineFont: Op2LineFont;
  /** Horizontal squeeze of the line font, % of the face's own width (100 = Coolvetica as drawn, the condensed face at the reference 87 %). */
  lineSqueeze: number;
  /** Extra word spacing, % of a normal space (100 = font's own). */
  wordSpace: number;
  /** Big word size, 100 = reference (cap 55.5 % of the height). */
  bigSize: number;
  /** Horizontal squeeze of the big word font, % of the face's recommended width (100 = Anton at the reference 52 %). */
  bigSqueeze: number;
  /** Big-word face: an OP_BIG_FONTS id or "user:<uploaded family>". */
  bigFont: string;
  /** The big word fills in as it is sung. */
  fillOn: boolean;
  fillMode: OpFillMode;
  /** v1: what is sung stays filled (cumulative). v2: only the syllable being sung is filled; sung and future parts are unfilled. */
  fillStyle: OpFillStyle;
  fillUnfilled: OpUnfilled;
  fillColorMode: OpColorMode;
  fillColor: string;
  bigRule: Op2BigRule;
  /** 'alternate': every Nth line is a big-word line (2 = every second line, the reference). */
  bigEvery: number;
  /** 'short': lines with more words than this are never big. */
  bigMaxWords: number;
  /** Big words in CAPITALS (reference). */
  bigCaps: boolean;
  reveal: Op2Reveal;
  /** Colours swap on every reveal step. */
  flipOnWords: boolean;
  /** While a line holds, the colours keep swapping every this many seconds (0 = off). */
  idleFlipSec: number;
  /** Brightness flicker of the light background, % (100 = reference). */
  flicker: number;
  /** How long a finished line stays after its last word ends when nothing follows, s. */
  holdSec: number;
  symbol: boolean;
  /** Bottom-middle symbol: an id of the symbol set ('star-n' = the reference star with `symbolPoints`). */
  symbolShape: string;
  /** % of the reference star (up to 800 %, kept inside the frame). */
  symbolSize: number;
  /** Spin speed in degrees per second (reference 73, clockwise). Negative = anticlockwise. */
  symbolSpin: number;
  symbolPoints: number;
  /** Distance of the symbol below the centre, % of the reference. */
  symbolDistance: number;
  /** Grunge print texture on the type, % (100 = reference). */
  grunge: number;
  /** Fine grain over the frame, % (reference has almost none). */
  grain: number;
  endFade: boolean;
  /** Dark strobe: the frame flashes dark/light repeatedly (was a single black frame before v5). */
  blackOn: boolean;
  blackWhere: Op2BlackWhere;
  /** Length of each strobe burst, ms (ignored when `blackWhere` is 'continuous'). */
  blackMs: number;
  /** Strobe speed, flashes per second (one dark + one light phase per flash). */
  blackRate: number;
  /** Darkness of the dark phase, % (100 = solid black, 0 = no strobe). */
  blackIntensity: number;
  wmText: string;
  /** Draw the watermark at all (blank text draws the creator handle; switch this off to hide it). */
  wmShow: boolean;
  /** Watermark on every Nth normal line (1 = every line, 0 = never). */
  wmEvery: number;
  wmDashes: boolean;
  wmPlace: Op2WmPlace;
  wmSize: number;
  seed: number;
}

export const OP2_VERSION = 7;

export const OP2_DEFAULTS: Ourplaylist2Settings = {
  v: OP2_VERSION,
  palette: 'cyan-navy',
  bgDark: '#37D2F2',
  bgLight: '#CCF8FA',
  textOnDark: '#001535',
  textOnLight: '#012147',
  startDark: false,
  lineSize: 100,
  lineCase: 'lower',
  lineFont: 'coolvetica',
  lineSqueeze: 100,
  wordSpace: 100,
  bigSize: 100,
  bigSqueeze: 100,
  bigFont: 'bebas',
  fillOn: true,
  fillMode: 'syllable',
  fillStyle: 'v1',
  fillUnfilled: 'outline',
  fillColorMode: 'ink',
  fillColor: '#FFFFFF',
  bigRule: 'alternate',
  bigEvery: 2,
  bigMaxWords: 5,
  bigCaps: true,
  reveal: 'syllable',
  flipOnWords: true,
  idleFlipSec: 0.55,
  flicker: 100,
  holdSec: 4.0,
  symbol: true,
  symbolShape: 'star-n',
  symbolSize: 100,
  symbolSpin: 24,
  symbolPoints: 7,
  symbolDistance: 100,
  grunge: 0,
  grain: 0,
  endFade: true,
  blackOn: true,
  blackWhere: 'lines',
  blackMs: 600,
  blackRate: 10,
  blackIntensity: 30,
  wmText: '',
  wmShow: true,
  wmEvery: 3,
  wmDashes: true,
  wmPlace: 'jump',
  wmSize: 100,
  seed: 7,
  ...OP_DECO_DEFAULTS,
  // v3: slow, mirrored side symbols (the left one turns right, the right one turns left)
  decoSpin: 8,
  decoMirror: true,
  // v6 (2026-12-22, the user's reference video): big thin-spiked bursts top-right + bottom-left,
  // each centre just inside its corner so most of it shows, spikes running off the edges
  decoPlacement: 'peek',
  decoShape: 'spike-burst',
  decoPair: 'trbl',
};

/** Defaults before v7: the old palette, the Anton big words and a solid-black strobe (now 30 %). */
export const OP2_V6_PALETTE = 'purple';
export const OP2_V6_BIG_FONT = 'anton';
export const OP2_V6_BLACK_INTENSITY = 100;

/** v2 corner defaults before v6 (an untouched one moves to the reference look). */
export const OP2_V5_DECO = { placement: 'bleed', shape: 'sparkle', pair: 'tlbr' } as const;

/** Defaults that were too fast before v3 (the user: "way too fast"). */
export const OP2_V2_STAR_SPIN = 73;
export const OP2_V2_DECO_SPIN = 30;

/** Word spacing default before v4. */
export const OP2_V3_WORD_SPACE = 130;

/** Reference squeezes before v2 settings stored them as absolute %, now % of each face's own width. */
export const OP2_V1_LINE_SQUEEZE = 87;
export const OP2_V1_BIG_SQUEEZE = 52;

/**
 * Version-1 saves -> v2: the worn-print texture at its old default (100) goes off (the user found the
 * specks "weird"); the squeezes move to the new relative scale (87 % -> 100 %, 52 % -> 100 %).
 */
export function migrateOp2(raw: Record<string, unknown>): Record<string, unknown> {
  const r = { ...raw };
  const v = typeof r.v === 'number' ? r.v : 1;
  if (v >= OP2_VERSION) return r;
  if (v < 2) {
    if (r.grunge === undefined || r.grunge === 100) r.grunge = 0;
    if (typeof r.lineSqueeze === 'number') r.lineSqueeze = Math.round((r.lineSqueeze / OP2_V1_LINE_SQUEEZE) * 1000) / 10;
    if (typeof r.bigSqueeze === 'number') r.bigSqueeze = Math.round((r.bigSqueeze / OP2_V1_BIG_SQUEEZE) * 1000) / 10;
  }
  if (v < 3) {
    // v3 (the user's asks, 2026-12-22): normal words in lower case (the first letter too), the
    // untouched old spin speeds slowed down, mirrored side symbols. Changed values are kept.
    delete r.smallCaps;
    r.lineCase = 'lower';
    if (r.symbolSpin === undefined || r.symbolSpin === OP2_V2_STAR_SPIN) r.symbolSpin = OP2_DEFAULTS.symbolSpin;
    if (r.decoSpin === undefined || r.decoSpin === OP2_V2_DECO_SPIN) r.decoSpin = OP2_DEFAULTS.decoSpin;
    if (r.decoMirror === undefined) r.decoMirror = true;
  }
  if (v < 4) {
    // v4 (2026-12-22): natural word gaps. The old default (130 %) on top of the font's own space
    // spread lines out like justified text; an untouched 130 goes to the new 100.
    if (r.wordSpace === undefined || r.wordSpace === OP2_V3_WORD_SPACE) r.wordSpace = OP2_DEFAULTS.wordSpace;
  }
  if (v < 5) {
    // v5 (2026-12-22): the black flash became a dark strobe. The old `blackMs` was the length of
    // one 1-2 frame flash (17-400 ms, 60 by default); it now means the length of a strobe burst,
    // so old values take the new burst length and the default speed. On/off, trigger and
    // darkness are kept as they were.
    r.blackMs = OP2_DEFAULTS.blackMs;
    if (r.blackRate === undefined) r.blackRate = OP2_DEFAULTS.blackRate;
  }
  if (v < 6) {
    // v6 (2026-12-22): the corner symbols take the user's reference look - peek placement (centre
    // just inside the corner, mostly visible), the thin spiky burst, top-right + bottom-left.
    // Only untouched (missing or old-default) values move; anything the user picked is kept.
    if (r.decoPlacement === undefined || r.decoPlacement === OP2_V5_DECO.placement) r.decoPlacement = OP2_DEFAULTS.decoPlacement;
    if (r.decoShape === undefined || r.decoShape === OP2_V5_DECO.shape) r.decoShape = OP2_DEFAULTS.decoShape;
    if (r.decoPair === undefined || r.decoPair === OP2_V5_DECO.pair) r.decoPair = OP2_DEFAULTS.decoPair;
  }
  if (v < 7) {
    // v7 (2026-12-22, the user's asks): every old palette was replaced by light + slightly darker
    // combos (a saved or untouched old palette moves to its nearest new one via
    // OP2_PALETTE_ALIASES), big words in Bebas Neue, the dark strobe at 30 % instead of solid black.
    // Only untouched (missing or old-default) values move.
    // (an empty object is no save at all: it takes the new defaults)
    if (r.palette === undefined && typeof raw.v === 'number') r.palette = OP2_V6_PALETTE;
    if (r.bigFont === undefined || r.bigFont === OP2_V6_BIG_FONT) r.bigFont = OP2_DEFAULTS.bigFont;
    if (r.blackIntensity === undefined || r.blackIntensity === OP2_V6_BLACK_INTENSITY) r.blackIntensity = OP2_DEFAULTS.blackIntensity;
  }
  r.v = OP2_VERSION;
  return r;
}

function num(v: unknown, lo: number, hi: number, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
}
function hex(v: unknown, d: string): string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : d;
}
function bool(v: unknown, d: boolean): boolean {
  return typeof v === 'boolean' ? v : d;
}
function pick<T extends string>(v: unknown, all: readonly T[], d: T): T {
  return typeof v === 'string' && (all as readonly string[]).includes(v) ? (v as T) : d;
}

export function ourplaylist2Settings(style: Pick<LyricStyleConfig, 'ourplaylist2'> | null | undefined): Ourplaylist2Settings {
  const r = migrateOp2((style?.ourplaylist2 && typeof style.ourplaylist2 === 'object' ? style.ourplaylist2 : {}) as Record<string, unknown>);
  const D = OP2_DEFAULTS;
  const rawPalette = typeof r.palette === 'string' ? OP2_PALETTE_ALIASES[r.palette] ?? r.palette : '';
  const palette = rawPalette === 'custom' || OP2_PALETTES.some((p) => p.id === rawPalette) ? rawPalette : D.palette;
  return {
    v: OP2_VERSION,
    palette,
    bgDark: hex(r.bgDark, D.bgDark),
    bgLight: hex(r.bgLight, D.bgLight),
    textOnDark: hex(r.textOnDark, D.textOnDark),
    textOnLight: hex(r.textOnLight, D.textOnLight),
    startDark: bool(r.startDark, D.startDark),
    lineSize: num(r.lineSize, 40, 250, D.lineSize),
    lineCase: pick(r.lineCase, OP2_LINE_CASES, D.lineCase),
    lineFont: pick(r.lineFont, ['coolvetica', 'condensed'] as const, D.lineFont),
    lineSqueeze: num(r.lineSqueeze, 40, 200, D.lineSqueeze),
    wordSpace: num(r.wordSpace, 40, 300, D.wordSpace),
    bigSize: num(r.bigSize, 30, 150, D.bigSize),
    bigSqueeze: num(r.bigSqueeze, 40, 250, D.bigSqueeze),
    bigFont: sanitizeBigFont(r.bigFont, D.bigFont),
    fillOn: bool(r.fillOn, D.fillOn),
    fillMode: pick(r.fillMode, ['syllable', 'smooth'] as const, D.fillMode),
    fillStyle: pick(r.fillStyle, OP_FILL_STYLES, D.fillStyle),
    fillUnfilled: pick(r.fillUnfilled, ['outline', 'dim'] as const, D.fillUnfilled),
    fillColorMode: pick(r.fillColorMode, ['ink', 'custom'] as const, D.fillColorMode),
    fillColor: hex(r.fillColor, D.fillColor),
    bigRule: pick(r.bigRule, OP2_BIG_RULES, D.bigRule),
    bigEvery: Math.round(num(r.bigEvery, 2, 6, D.bigEvery)),
    bigMaxWords: Math.round(num(r.bigMaxWords, 1, 6, D.bigMaxWords)),
    bigCaps: bool(r.bigCaps, D.bigCaps),
    reveal: pick(r.reveal, ['syllable', 'word'] as const, D.reveal),
    flipOnWords: bool(r.flipOnWords, D.flipOnWords),
    idleFlipSec: num(r.idleFlipSec, 0, 5, D.idleFlipSec),
    flicker: num(r.flicker, 0, 300, D.flicker),
    holdSec: num(r.holdSec, 0, 10, D.holdSec),
    symbol: bool(r.symbol, D.symbol),
    symbolShape: sanitizeSymbol(r.symbolShape, D.symbolShape),
    symbolSize: num(r.symbolSize, 30, OP_SYMBOL_MAX_SIZE, D.symbolSize),
    symbolSpin: num(r.symbolSpin, -720, 720, D.symbolSpin),
    symbolPoints: Math.round(num(r.symbolPoints, 4, 12, D.symbolPoints)),
    symbolDistance: num(r.symbolDistance, 30, 150, D.symbolDistance),
    grunge: num(r.grunge, 0, 200, D.grunge),
    grain: num(r.grain, 0, 100, D.grain),
    endFade: bool(r.endFade, D.endFade),
    blackOn: bool(r.blackOn, D.blackOn),
    blackWhere: pick(r.blackWhere, OP2_BLACK_WHERE, D.blackWhere),
    blackMs: num(r.blackMs, OP2_STROBE_BURST_MIN, OP2_STROBE_BURST_MAX, D.blackMs),
    blackRate: num(r.blackRate, OP2_STROBE_RATE_MIN, OP2_STROBE_RATE_MAX, D.blackRate),
    blackIntensity: num(r.blackIntensity, 0, 100, D.blackIntensity),
    wmText: typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText,
    wmShow: bool(r.wmShow, D.wmShow),
    wmEvery: Math.round(num(r.wmEvery, 0, 8, D.wmEvery)),
    wmDashes: bool(r.wmDashes, D.wmDashes),
    wmPlace: pick(r.wmPlace, OP2_WM_PLACES, D.wmPlace),
    wmSize: num(r.wmSize, 40, 250, D.wmSize),
    seed: Math.round(num(r.seed, 0, 99999, D.seed)),
    ...sanitizeDeco(r, D),
  };
}


export function op2Colors(s: Ourplaylist2Settings): Omit<Op2Palette, 'id' | 'label'> {
  const p = OP2_PALETTES.find((x) => x.id === s.palette);
  if (p) return { bgDark: p.bgDark, bgLight: p.bgLight, textOnDark: p.textOnDark, textOnLight: p.textOnLight };
  return { bgDark: s.bgDark, bgLight: s.bgLight, textOnDark: s.textOnDark, textOnLight: s.textOnLight };
}

// ---- Measured geometry (fractions of the layout unit; the unit is the height on 16:9) -------------

/** Normal line cap height. */
export const OP2_LINE_CAP = 0.099;
/** Big word cap height. */
export const OP2_BIG_CAP = 0.555;
/** Star: outer radius at size 100 % (was 0.0201, a speck; now about the corner sparkles), inner/outer ratio, centre below the frame centre. */
export const OP2_STAR_R = 0.05;
export const OP2_STAR_INNER = 0.6;
export const OP2_STAR_DY = 0.438;
/** Watermark em, its baseline below the line baseline, inset from the line end, start inside the line. */
export const OP2_WM_EM = 0.0306;
export const OP2_WM_DROP = 0.0347;
export const OP2_WM_INSET = 0.008;
export const OP2_WM_INNER = 0.27;
/** Widest a big word may get, share of the frame width. */
export const OP2_MAX_W = 0.9;
/** Widest a normal line may get, share of the frame width (a margin each side, not edge to edge). */
export const OP2_LINE_MAX_W = 0.84;
/** Word gap at "Word spacing 100 %": the font's own space, kept inside this share of the em. */
export const OP2_GAP_MIN_EM = 0.2;
export const OP2_GAP_MAX_EM = 0.3;

/**
 * Gap between two words of a normal line, px. The font's measured space is clamped to a natural
 * 0.2 - 0.3 em (some faces, an uploaded font or a fallback still loading report a space close to
 * a full em, which spread the line out like justified text), then scaled by the Word spacing slider.
 */
export function op2WordGap(measuredSpace: number, px: number, wordSpacePct: number): number {
  const sp = Number.isFinite(measuredSpace) && measuredSpace > 0 ? measuredSpace : px * 0.25;
  const natural = Math.min(px * OP2_GAP_MAX_EM, Math.max(px * OP2_GAP_MIN_EM, sp));
  return natural * (wordSpacePct / 100);
}

/**
 * Radius of the spinning symbol under the text, px: OP2_STAR_R of the layout unit at 100 % (about
 * the corner sparkles' size), scaled by the Size slider (up to 800 %), never more than 45 % of the
 * frame's short side so it always fits.
 */
export function op2StarRadius(W: number, H: number, sizePct: number): number {
  return Math.min(OP2_STAR_R * op2Unit(W, H) * (sizePct / 100), Math.min(W, H) * 0.45);
}
/** End fade length, s. */
export const OP2_END_FADE = 0.45;

/**
 * Layout unit: the frame height on landscape frames (as measured), and 0.75 x the width on narrow
 * ones, so a 9:16 phone frame gets type sized for its width instead of overflowing.
 */
export function op2Unit(width: number, height: number): number {
  return Math.max(1, Math.min(height, width * 0.75));
}

// ---- Plan --------------------------------------------------------------------------------------

export interface Op2Step {
  /** Time this step appears. */
  t: number;
  /** Word index in the line. */
  w: number;
  /** Text of that word shown so far ("Pa", "Papa-", ...). */
  part: string;
}

export interface Op2Line {
  index: number;
  big: boolean;
  words: string[];
  /**
   * Each word's time on screen (for the fill-in). `sungEnd`: when the voice really ends it (the
   * display hold keeps a word up until the next one starts); fill style v2 follows it.
   */
  wordTimes: Array<{ start: number; end: number; sungEnd: number }>;
  /** Reveal steps of all earlier lines (counts words for the corner decorations' "every word" swap). */
  stepBase: number;
  steps: Op2Step[];
  start: number;
  /** When the line leaves the screen. */
  end: number;
  /** Time the line is complete (its last step). */
  doneAt: number;
  /** Watermark shown under this line once complete. */
  wm: boolean;
}

export interface Op2Plan {
  lines: Op2Line[];
  /** Colour swap times (sorted). */
  flips: number[];
  /** Black flash start times (sorted). */
  flashes: number[];
}

function cleanWords(line: LyricLine): Array<{ text: string; start: number; end: number; sungEnd?: number }> {
  const ws = Array.isArray(line?.words) ? line.words : [];
  const out: Array<{ text: string; start: number; end: number; sungEnd?: number }> = [];
  for (const w of ws) {
    const text = typeof w?.text === 'string' ? w.text.trim() : '';
    if (!text) continue;
    const start = Number.isFinite(w.start) ? w.start : line.start;
    const end = Number.isFinite(w.end) && w.end > start ? w.end : start + 0.3;
    const sung = typeof w.sungEnd === 'number' && Number.isFinite(w.sungEnd) && w.sungEnd > start ? Math.min(end, w.sungEnd) : undefined;
    out.push({ text, start, end, sungEnd: sung });
  }
  if (!out.length && typeof line?.text === 'string' && line.text.trim()) {
    // a line without word timing: spread its words over the line
    const parts = line.text.trim().split(/\s+/);
    const dur = Math.max(0.2, (line.end ?? line.start + parts.length * 0.3) - line.start);
    parts.forEach((p, i) => out.push({ text: p, start: line.start + (dur * i) / parts.length, end: line.start + (dur * (i + 1)) / parts.length }));
  }
  return out;
}

/**
 * Whether line `i` with `nWords` words is a big-word line.
 * 'alternate': every `every`-th line (2 = the reference: normal, big, normal, big...), whatever its
 * length (a big line shows one word at a time, so long lines work too; before v3 lines over
 * `maxWords` words were skipped, so with real lyrics big words almost never came).
 * 'short': every line of at most `maxWords` words. 'all' / 'none'.
 */
export function op2IsBig(rule: Op2BigRule, i: number, nWords: number, maxWords: number, every = 2): boolean {
  if (rule === 'none' || nWords < 1) return false;
  if (rule === 'all') return true;
  if (rule === 'short') return nWords <= maxWords;
  const n = Math.max(2, Math.round(every) || 2);
  return i % n === n - 1;
}

/** Shortest syllable step, s: a word sung faster than this per step comes in whole. */
export const OP2_MIN_STEP = 0.09;

/**
 * The steps a word is revealed in (syllables when the word is long enough in time). With the word
 * finisher (`sym`, "While typing") every step but the last carries the mark ("ex-", "extra-",
 * "extraordinary"; `keepMark` keeps it on the finished word too).
 */
export function op2WordSteps(text: string, start: number, end: number, reveal: Op2Reveal, w: number, sym = '', keepMark = false): Op2Step[] {
  const whole = [{ t: start, w, part: keepMark && sym ? text + sym : text }];
  if (reveal === 'word' && !sym) return [{ t: start, w, part: text }];
  const chunks = wordChunks(text);
  const dur = Math.max(0, end - start);
  if (chunks.length <= 1 || dur / chunks.length < OP2_MIN_STEP) return sym ? whole : [{ t: start, w, part: text }];
  const out: Op2Step[] = [];
  let acc = 0;
  chunks.forEach((c, i) => {
    const last = i === chunks.length - 1;
    out.push({ t: start + acc * dur, w, part: last ? (keepMark && sym ? c.text + sym : c.text) : c.text + sym });
    acc += c.share;
  });
  return out;
}

/** Word finisher as ourplaylist v2 draws it: the symbol after each syllable step, or after each line's last word. */
export interface Op2Finisher {
  mode: 'none' | 'typing' | 'line-end';
  sym: string;
  keepMark: boolean;
}

export function buildOp2Plan(lines: LyricLine[], s: Ourplaylist2Settings, durationSec = 0, fin: Op2Finisher = { mode: 'none', sym: '', keepMark: false }): Op2Plan {
  const src = (Array.isArray(lines) ? lines : []).filter((l) => l && Number.isFinite(l.start)).slice().sort((a, b) => a.start - b.start);
  const out: Op2Line[] = [];
  let normalCount = 0;
  let stepBase = 0;
  // Big lines alternate per SUNG line: a long line the app cuts into display chunks (6+ words) is
  // one line here, so its chunks are all normal or all big words (never "every other chunk").
  let group = -1;
  let lastKey = '';
  src.forEach((l) => {
    const words = cleanWords(l);
    if (!words.length) return;
    const idx = out.length;
    const meta = displayChunkMeta(l);
    const key = meta ? `s${meta.sourceIndex}` : `u${idx}`;
    if (key !== lastKey) {
      group++;
      lastKey = key;
    }
    const big = op2IsBig(s.bigRule, group, words.length, s.bigMaxWords, s.bigEvery);
    const steps: Op2Step[] = [];
    if (fin.mode === 'line-end' && fin.sym) {
      const lw = words[words.length - 1];
      lw.text = (lw.text.replace(/[,.;:]+$/, '') || lw.text) + fin.sym;
    }
    const typing = fin.mode === 'typing' && Boolean(fin.sym);
    words.forEach((w, k) => steps.push(...op2WordSteps(w.text, w.start, w.end, typing ? 'syllable' : s.reveal, k, typing ? fin.sym : '', typing && fin.keepMark)));
    // reveal steps in word order, never earlier than the step before: a word whose time is out of
    // order never shows up before (or pulls in) the words sung ahead of it
    for (let k = 1; k < steps.length; k++) if (steps[k].t < steps[k - 1].t) steps[k].t = steps[k - 1].t;
    const lastEnd = Math.max(words[words.length - 1].end, l.end ?? 0);
    let wm = false;
    if (!big) {
      normalCount++;
      wm = s.wmEvery > 0 && normalCount % s.wmEvery === 0;
    }
    out.push({
      index: idx,
      big,
      words: words.map((w) => w.text),
      wordTimes: words.map((w) => ({ start: w.start, end: w.end, sungEnd: w.sungEnd ?? w.end })),
      stepBase,
      steps,
      start: steps[0].t,
      end: lastEnd + s.holdSec,
      doneAt: steps[steps.length - 1].t,
      wm,
    });
    stepBase += words.length;
  });
  // a line leaves when the next one starts
  for (let i = 0; i + 1 < out.length; i++) out[i].end = Math.min(out[i].end, out[i + 1].start);
  if (durationSec > 0 && out.length) out[out.length - 1].end = Math.max(out[out.length - 1].end, Math.min(durationSec, out[out.length - 1].end + 60));
  for (const l of out) l.end = Math.max(l.end, l.doneAt + 0.05);

  // colour swaps: every reveal step, and on the beat while a line holds
  const flips: number[] = [];
  for (const l of out) {
    const times = s.flipOnWords ? l.steps.map((x) => x.t) : [l.start];
    let last = -Infinity;
    for (let k = 0; k < times.length; k++) {
      const t = times[k];
      if (t - last < 1 / 30) continue; // never two swaps in one frame
      // idle swaps in the gap before this step
      if (s.idleFlipSec > 0 && Number.isFinite(last)) {
        for (let x = last + s.idleFlipSec; x < t - s.idleFlipSec * 0.6; x += s.idleFlipSec) flips.push(x);
      }
      flips.push(t);
      last = t;
    }
    // after the last word: on the beat until the line leaves (not right before the next line's first swap)
    const next = out[l.index + 1];
    const stop = next && next.start <= l.end + 1e-6 ? l.end - s.idleFlipSec * 0.6 : l.end - 0.05;
    if (s.idleFlipSec > 0) for (let x = last + s.idleFlipSec; x < stop; x += s.idleFlipSec) flips.push(x);
  }
  flips.sort((a, b) => a - b);
  return { lines: out, flips, flashes: op2FlashTimes(out, s.blackWhere) };
}

/** When a strobe burst starts: each new line (not the very first), and / or each big word as it lands. 'continuous' has no burst starts. */
export function op2FlashTimes(lines: Op2Line[], where: Op2BlackWhere): number[] {
  const out: number[] = [];
  if (where === 'continuous') return out;
  lines.forEach((l, i) => {
    if ((where === 'lines' || where === 'both') && i > 0) out.push(l.start);
    if ((where === 'big' || where === 'both') && l.big) {
      for (const wt of l.wordTimes) {
        const t = Math.max(l.start, wt.start);
        if (!(where === 'both' && i > 0 && Math.abs(t - l.start) < 1e-6)) out.push(t);
      }
    }
  });
  out.sort((a, b) => a - b);
  return out;
}

/** Share of each strobe cycle that is dark (a square wave: half dark, half light). */
export const OP2_STROBE_DUTY = 0.5;

/** Is the strobe in its dark phase `sinceStart` seconds after it started, at `rate` flashes / s? */
export function op2StrobeDark(sinceStart: number, rate: number): boolean {
  if (!(sinceStart >= 0) || !(rate > 0)) return false;
  const phase = sinceStart * rate;
  // tiny epsilon so a frame landing exactly on a cycle boundary counts as the new (dark) cycle
  const frac = phase - Math.floor(phase + 1e-9);
  return frac < OP2_STROBE_DUTY || frac > 1 - 1e-9;
}

/**
 * Opacity of the dark strobe at `t` (0 = light phase / off). After each trigger (new line, big
 * word) the frame flashes dark/light at `blackRate` flashes per second for `blackMs`; in
 * 'continuous' mode it flashes the whole time lyrics are on screen. The dark phase is
 * `blackIntensity` % black. The preview and the export both draw it through this one function.
 */
export function op2BlackAlpha(
  plan: Op2Plan,
  t: number,
  s: Pick<Ourplaylist2Settings, 'blackOn' | 'blackMs' | 'blackIntensity'> & Partial<Pick<Ourplaylist2Settings, 'blackRate' | 'blackWhere'>>
): number {
  if (!s.blackOn || s.blackIntensity <= 0) return 0;
  const rate = Math.min(OP2_STROBE_RATE_MAX, Math.max(OP2_STROBE_RATE_MIN, Number(s.blackRate) || OP2_DEFAULTS.blackRate));
  const peak = Math.min(1, s.blackIntensity / 100);
  if (s.blackWhere === 'continuous') {
    const first = plan.lines[0];
    if (!first) return 0;
    const last = plan.lines.reduce((m, l) => Math.max(m, l.end), first.end);
    if (t < first.start || t > last) return 0;
    return op2StrobeDark(t - first.start, rate) ? peak : 0;
  }
  if (!plan.flashes.length) return 0;
  const n = op2FlipCount(plan.flashes, t);
  if (n === 0) return 0;
  const since = t - plan.flashes[n - 1];
  if (since < 0 || since >= s.blackMs / 1000) return 0;
  return op2StrobeDark(since, rate) ? peak : 0;
}

/** Number of swaps at or before `t` (binary search). */
export function op2FlipCount(flips: number[], t: number): number {
  let lo = 0;
  let hi = flips.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (flips[m] <= t) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/** True when the background is the light colour at `t`. Before the first swap it is dark (so the first word lands on light). */
export function op2IsLight(plan: Op2Plan, t: number, startDark: boolean): boolean {
  const odd = op2FlipCount(plan.flips, t) % 2 === 1;
  return startDark ? !odd : odd;
}

export function op2LineAt(plan: Op2Plan, t: number): Op2Line | null {
  // lines are sorted by start
  let lo = 0;
  let hi = plan.lines.length - 1;
  let best = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (plan.lines[m].start <= t) {
      best = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  if (best < 0) return null;
  const l = plan.lines[best];
  return t < l.end ? l : null;
}

/** Index of the last line that started at or before `t` (-1 before the first): keeps the corner decorations put in gaps. */
export function op2LastLineAt(plan: Op2Plan, t: number): number {
  let lo = 0;
  let hi = plan.lines.length - 1;
  let best = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (plan.lines[m].start <= t) {
      best = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  return best;
}

/** Words sung so far in the whole song at `t` (the "every word" swap count of the corner decorations). */
export function op2WordCount(plan: Op2Plan, t: number): number {
  const i = op2LastLineAt(plan, t);
  if (i < 0) return 0;
  const l = plan.lines[i];
  let n = 0;
  for (const wt of l.wordTimes) if (wt.start <= t) n++;
  return l.stepBase + n;
}

/** The corner decorations' swap count at `t` (lines or words so far). */
export function op2DecoIndex(plan: Op2Plan, t: number, on: 'line' | 'word'): number {
  return on === 'word' ? Math.max(0, op2WordCount(plan, t) - 1) : Math.max(0, op2LastLineAt(plan, t));
}

/** What a line shows at `t`: normal lines the words so far, big lines only the current word. */
export function op2Visible(line: Op2Line, t: number): { text: string; part: string; word: number; complete: boolean } {
  let k = -1;
  for (let i = 0; i < line.steps.length; i++) if (line.steps[i].t <= t) k = i;
  if (k < 0) return { text: '', part: '', word: -1, complete: false };
  const st = line.steps[k];
  const complete = k === line.steps.length - 1;
  if (line.big) return { text: st.part, part: st.part, word: st.w, complete };
  const parts = line.words.slice(0, st.w);
  parts.push(st.part);
  return { text: parts.join(' '), part: st.part, word: st.w, complete };
}

// ---- Motion / texture ----------------------------------------------------------------------------

/**
 * Brightness of the light background (1 = palette colour). Two incommensurate waves give the smooth,
 * frame-to-frame flicker of the reference (std ~7.5 %, lag-1 correlation ~0.7 at 30 fps).
 */
export function op2Flicker(t: number, amount: number): number {
  const a = 0.147 * (amount / 100);
  const v = 0.6 * Math.sin(2 * Math.PI * 3.1 * t) + 0.4 * Math.sin(2 * Math.PI * 4.7 * t + 1.3) + 0.25 * Math.sin(2 * Math.PI * 1.3 * t + 0.4);
  return Math.max(0.3, 1 + a * v);
}

/** Star rotation in radians at `t` (positive = clockwise on screen). */
export function op2StarAngle(t: number, degPerSec: number): number {
  return (t * degPerSec * Math.PI) / 180;
}

/** Star outline (n points), centred on 0,0, first tip straight up, rotated by `angle`. */
export function op2StarPoints(n: number, rOut: number, rIn: number, angle: number): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 === 0 ? rOut : rIn;
    const a = angle - Math.PI / 2 + (i * Math.PI) / n;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return pts;
}

/** Star scale during its grow-in at the start of the video (0 -> 1 between 0.1 s and 0.4 s). */
export function op2StarIntro(t: number): number {
  const x = Math.max(0, Math.min(1, (t - 0.1) / 0.3));
  return 1 - (1 - x) * (1 - x);
}

/** Whole-frame fade at the end of the song (1 = full, 0 = black). */
export function op2EndFade(t: number, durationSec: number, on: boolean): number {
  if (!on || !(durationSec > 0)) return 1;
  const left = durationSec - t;
  if (left >= OP2_END_FADE) return 1;
  return Math.max(0, left / OP2_END_FADE);
}

/** Watermark x (left edge) for a line spanning [x0, x1], watermark width `w`. */
export function op2WmX(place: Op2WmPlace, light: boolean, x0: number, x1: number, w: number, inset: number): number {
  const lw = x1 - x0;
  const right = x1 - inset - w;
  const inner = x0 + OP2_WM_INNER * lw;
  if (place === 'right') return right;
  if (place === 'left') return x0 + inset;
  if (place === 'centre') return (x0 + x1) / 2 - w / 2;
  return light ? Math.min(inner, right) : right;
}

/** A box in frame px. */
export interface Op2Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Spots the 'around' watermark picks from (relative to the line's text box). */
export const OP2_WM_SPOTS = ['below-right', 'below-left', 'below-centre', 'above-right', 'above-left', 'beside-right', 'beside-left'] as const;
export type Op2WmSpot = (typeof OP2_WM_SPOTS)[number];

function boxesOverlap(a: Op2Box, b: Op2Box): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

export interface Op2WmPlacementInput {
  place: Op2WmPlace;
  /** Light frame (the 'jump' mode moves inside the line on light frames). */
  light: boolean;
  lineIndex: number;
  seed: number;
  W: number;
  H: number;
  /** The finished line's measured ink box (ascenders to descenders). */
  text: Op2Box;
  /** Watermark width, ascent and descent, px. */
  w: number;
  ascent: number;
  descent: number;
  /** Gap kept from the text (and from everything in `avoid`). */
  pad: number;
  /** The old under-the-line drop: baseline this far below the line's baseline at least. */
  minBaseline: number;
  /** Inset from the line end (end / jump modes). */
  inset: number;
  /** Other things the watermark must not touch (corner symbols, the spinning star). */
  avoid?: Op2Box[];
}

/**
 * Where the watermark is drawn (left x, alphabetic baseline). It never touches the lyric text: every
 * candidate spot keeps `pad` clear of the measured text box, stays inside the safe margins (3 % of the
 * short side) and off the corner symbols; the first candidate that fits wins. 'around' tries the
 * spots in a seeded order per line, the other modes try their own spot first, then the rest.
 */
export function op2WmPlacement(p: Op2WmPlacementInput): { x: number; y: number; spot: Op2WmSpot | 'under' } {
  const { W, H, text: b, w, ascent, descent, pad } = p;
  const m = 0.03 * Math.min(W, H);
  const below = Math.max(p.minBaseline, b.y1 + pad + ascent);
  const above = b.y0 - pad - descent;
  const midY = (b.y0 + b.y1) / 2 + (ascent - descent) / 2;
  const at = (spot: Op2WmSpot): { x: number; y: number } => {
    switch (spot) {
      case 'below-right':
        return { x: b.x1 - p.inset - w, y: below };
      case 'below-left':
        return { x: b.x0 + p.inset, y: below };
      case 'below-centre':
        return { x: (b.x0 + b.x1) / 2 - w / 2, y: below };
      case 'above-right':
        return { x: b.x1 - p.inset - w, y: above };
      case 'above-left':
        return { x: b.x0 + p.inset, y: above };
      case 'beside-right':
        return { x: b.x1 + pad * 1.5, y: midY };
      case 'beside-left':
        return { x: b.x0 - pad * 1.5 - w, y: midY };
    }
  };
  const boxOf = (x: number, y: number): Op2Box => ({ x0: x, y0: y - ascent, x1: x + w, y1: y + descent });
  const grown = (r: Op2Box, g: number): Op2Box => ({ x0: r.x0 - g, y0: r.y0 - g, x1: r.x1 + g, y1: r.y1 + g });
  const fits = (x: number, y: number) => {
    const r = boxOf(x, y);
    if (r.x0 < m || r.x1 > W - m || r.y0 < m || r.y1 > H - m) return false;
    if (boxesOverlap(r, grown(b, pad * 0.999))) return false;
    for (const a of p.avoid ?? []) if (boxesOverlap(r, grown(a, pad * 0.5))) return false;
    return true;
  };
  let order: Op2WmSpot[];
  if (p.place === 'around') {
    // seeded shuffle per line (Fisher-Yates on op2Hash): same spot in the preview and the export
    order = [...OP2_WM_SPOTS];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(op2Hash(p.seed, 900 + p.lineIndex, i) * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
  } else {
    const first: Op2WmSpot = p.place === 'left' ? 'below-left' : p.place === 'centre' ? 'below-centre' : 'below-right';
    order = [first, ...OP2_WM_SPOTS.filter((x) => x !== first)];
  }
  if (p.place === 'jump' || p.place === 'right' || p.place === 'left' || p.place === 'centre') {
    // the classic look first: under the line at the mode's x (jump: inside the line on light frames)
    const x = op2WmX(p.place, p.light, b.x0, b.x1, w, p.inset);
    if (fits(x, below)) return { x, y: below, spot: 'under' };
  }
  for (const spot of order) {
    const c = at(spot);
    if (fits(c.x, c.y)) return { ...c, spot };
  }
  // nothing fits (a line filling the frame): under the line, kept on screen, still clear of the text
  const x = Math.max(m, Math.min(W - m - w, (b.x0 + b.x1) / 2 - w / 2));
  return { x, y: Math.min(H - m - descent, below), spot: 'below-centre' };
}

export function op2WmLabel(text: string, dashes: boolean): string {
  const t = text.trim();
  if (!t) return '';
  return dashes ? `- ${t} -` : t;
}

/** Simple seeded hash in [0, 1). */
export function op2Hash(seed: number, a: number, b = 0): number {
  let h = (seed * 374761393 + a * 668265263 + b * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return ((h >>> 0) % 100000) / 100000;
}
