/**
 * "vibey v1": pure (DOM-free, unit-tested) logic. A NEW style with a fresh id (`vibey-v1`, settings
 * in `style.vibeyV1`); it shares nothing with the removed "vibey lyrics" (vibeylyrics-v1 / style.vibey).
 *
 * Measured frame by frame on the reference clip 1000033422 (960x720, 30 fps, 22.9 s; analysis in
 * work/vibey/). Sizes below are fractions of the frame height H (720 px there) or the short side S.
 *  - Colours: espresso #120E0A and greige #CAC6C2. The background hard-cuts between them on EVERY new
 *    word (and syllable step) across every effect; the text is always the other colour. A 3-line fade
 *    block counts as one step (its background holds). A faint frame-to-frame brightness flicker
 *    (dark frames 14 <-> 21 of 255).
 *  - Intro: a black five-pointed star (inner radius 0.50 of the tip radius) on white grows from the
 *    centre, tip radius linear-ish in time (333 px/s at 720p early on; here R = Rend * p^1.15 which
 *    matches 483 px at 1.43 s), turning clockwise -9 + 91 deg * sqrt(t) and covering the frame at
 *    3.0 s, then the first word cuts in.
 *  - BIG words: one giant condensed all-caps word fills the frame (cap height 0.75 H, cap centre at
 *    0.51 H; reference letters are ~0.47 of Bebas Neue's own width, so Bebas is squeezed to 47 %),
 *    each word a hard cut with the colours swapped. The first words of the video SLIDE in from
 *    off-screen, from the left, top, right, bottom in turn, over 8 frames (0.27 s), from fully off
 *    the frame to rest: progress = half linear + half smoothstep (measured 0.13/0.23/0.37/0.57/
 *    0.66/0.83 at each eighth).
 *  - SCRIPT + TRANSPARENT: the same word big at 46 % opacity (the text colour over the background:
 *    102 on 18..202 -> 0.457), with the word in a script (Italianno) across it, ~64 % of the big
 *    word's width, its centre 0.048 H above the cap centre and 1 % right. The script colour comes
 *    from the colour combo. The first script word right after a plain big word zooms in from 4.3x to
 *    1x around the frame centre in 9 frames (ease-out quad; reference 2.30x, 1.80x, 1.35x, 1.23x, 1.07x, 1x).
 *  - TYPE + ZOOM: a bold rounded sans line (Onest 700) builds word by word, centred, and zooms in:
 *    scale 1 + 0.315 (1 - e^(-t / 0.24 s)) + 0.07 t (fits 1.23 / 1.34 / 1.37 at 0.27 / 0.67 / 0.9 s);
 *    ascender 0.054 H at the start (0.074 H after the zoom), Onest 800 at -0.025 em. Here letters
 *    type in one by one.
 *  - STACK: condensed lower case (League Gothic, 88 % width) one word or a short pair per row
 *    ("why i / keep / bossing / like / i do?"), rows 0.89 em apart, the block centred and growing
 *    linearly +60 % per second (em 0.093 S at the first word).
 *  - SINGLE: one condensed word at a time, centred, still (ascender 0.15 H).
 *  - ITALIC: a bold italic sans line (Arial Bold Italic look; Liberation Sans Bold slanted) building
 *    word by word with the same zoom as TYPE, em 0.07 S at the start. A line too long for one row
 *    plays one row at a time (oneRow); with the italic evx tilt on, rows alternate flat and on an
 *    evxlyrics v1 turned plane (a 4+ word italic line always splits into the two).
 *  - FADE: a soft rounded serif (Fraunces Soft Bold, the closest OFL face to the reference) in up to
 *    3 centred rows laid out for the whole line; each word fades in where it will sit (0.22 s,
 *    starting blurred), the background holds. Ascender 0.115 H, rows 0.905 em apart.
 *
 * Which line gets which effect is decided by the effect director (vibeyDirector.ts: Automatic, or the
 * user's Custom order and per-line pins), deterministically from the lyrics, the enabled effects, the
 * seed and (when known) the song's beats. Nine more effects recreated from a 2nd reference video
 * (1000032824) sit beside these seven; every effect keeps a landed word at or above the readable
 * minimum (vibeyMinTextPx). Everything is a pure function of the lyrics + time, so the preview
 * and the export match frame for frame.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { VIBEY_SYMBOL_IDS } from './vibeySymbols';
import { VIBEY_ALL_EFFECTS, VIBEY_ORIG_EFFECTS, vibeyDirect, vibeyPartKey, vibeyTextHash, type VibeyPartInfo, type VibeyPin } from './vibeyDirector';

/**
 * v2 (2026-12-23, 3rd reference 1000033510): two new effects, "Random words (natlusmd)" and
 * "Camera focus". Saves made before keep the mix they had (both start switched off for them);
 * new projects get both at the neutral weight.
 */
/**
 * v3 (2026-12-24): "Random words (natlusmd)" re-made to match natlusmd v1: every word of the line
 * stays until the line ends, at its own spread-out random spot and size (never overlapping, inside
 * the safe area), sliding in from its own side; the background flips once per line like natlusmd v1
 * (natInvertBy, was every word) and blurred echo copies sit at the edges (natEcho). Older saves move
 * to the new look (the old one was the bug being fixed).
 */
/**
 * v4 (2026-12-24): six more effects from a second pass over the red / black clip (word-by-word
 * lines, scattered words in place, big serif words, outline + filled + band, left stack + side
 * panel, held-word letter stutter), an Effects picker (on / off without losing how often, presets,
 * Reset all) and the ending fade. Saves made before keep the mix they had (the six start off there).
 */
export const VIBEY_V1_VERSION = 4;
export const VIBEY_V1_FPS = 30;

/**
 * The first seven are vibey v1's own; the rest are recreated from the 2nd reference video
 * (1000032824: motion-blur slams, outline + fill stacks, scattered words, corner stacks with a
 * sideways tag, word builds, caps builds with a giant flash, slit bands, letter stutters and letter
 * fades). Six more come from a second pass over the same red / black clip (word-by-word lines,
 * in-place scattered words, big serif words, outline + filled + band, a left stack with a side panel,
 * a held-word letter stutter). vibeyDirector.ts decides which one each line gets.
 */
export type VibeyEffect =
  | 'big'
  | 'script'
  | 'type'
  | 'stack'
  | 'single'
  | 'italic'
  | 'fade'
  | 'slam'
  | 'outline'
  | 'scatter'
  | 'corner'
  | 'build'
  | 'caps'
  | 'band'
  | 'stutter'
  | 'spell'
  | 'natlus'
  | 'camera'
  | 'words'
  | 'walk'
  | 'serif'
  | 'redOutline'
  | 'left'
  | 'redStutter';
export const VIBEY_EFFECTS: VibeyEffect[] = VIBEY_ALL_EFFECTS;
export type VibeyOnly = 'auto' | VibeyEffect;
export type VibeyDirectorMode = 'auto' | 'custom';
/** Random words (natlusmd): flip the colours once per line (natlusmd v1) or on every word. */
export type VibeyNatInvertBy = 'line' | 'word';
/** The effects of the second pass over the red / black reference clip (1000032824). */
export const VIBEY_RED_EFFECTS: VibeyEffect[] = ['words', 'walk', 'serif', 'redOutline', 'left', 'redStutter'];
/** Effects that show one word at a time: they keep swapping on every word even with "Hold colours through a line". */
export const VIBEY_WORD_EFFECTS: readonly VibeyEffect[] = ['big', 'script', 'single', 'serif', 'walk', 'redStutter', 'slam', 'scatter', 'stutter'];
export type VibeySerifIn = 'mix' | 'blur' | 'smear' | 'cut';
export type VibeyFlashOn = 'caps' | 'all' | 'off';
export type VibeyScriptZoom = 'afterBig' | 'always' | 'off';
export type VibeyLineCase = 'lower' | 'asis';
export type VibeyScriptFont = 'italianno' | 'allison' | 'sacramento' | string; // 'custom:<family>'

// ---- intro animations (drawn by vibeyIntro.ts) --------------------------------------------------------

export const VIBEY_INTRO_ANIMS = [
  { id: 'reference', label: 'Grow & turn (reference)' },
  { id: 'grow', label: 'Straight grow' },
  { id: 'pop', label: 'Pop, then zoom' },
  { id: 'spin', label: 'Spin zoom' },
  { id: 'drop', label: 'Drop & bounce' },
  { id: 'heartbeat', label: 'Heartbeat' },
  { id: 'swirl', label: 'Swirl in' },
  { id: 'flip', label: 'Coin flip' },
  { id: 'burst', label: 'Burst' },
  { id: 'rain', label: 'Symbol rain' },
  { id: 'tunnel', label: 'Tunnel' },
  { id: 'orbit', label: 'Orbit & merge' },
  { id: 'kaleido', label: 'Kaleidoscope' },
  { id: 'glitch', label: 'Glitch' },
  { id: 'flicker', label: 'Neon flicker' },
  { id: 'elastic', label: 'Elastic' },
  { id: 'squash', label: 'Hop, squash & stretch' },
  { id: 'focus', label: 'Blur to focus' },
  { id: 'slide', label: 'Slide in' },
  { id: 'draw', label: 'Draw on' },
  { id: 'zoomStar', label: 'Fast zoom from black (red reference)' },
] as const;
export type VibeyIntroAnim = (typeof VIBEY_INTRO_ANIMS)[number]['id'];
export const VIBEY_INTRO_ANIM_IDS: readonly string[] = VIBEY_INTRO_ANIMS.map((a) => a.id);

/** Word entries for big, script and single words (the reference hard-cuts each word in). */
export const VIBEY_WORD_INS = [
  { id: 'cut', label: 'Hard cut (reference)' },
  { id: 'fadeUp', label: 'Fade up' },
  { id: 'pop', label: 'Pop' },
  { id: 'blur', label: 'Blur in' },
  { id: 'zoomFar', label: 'Zoom from far' },
  { id: 'drop', label: 'Drop & bounce' },
  { id: 'rise', label: 'Rise from below' },
  { id: 'spin', label: 'Spin in' },
  { id: 'slideL', label: 'Slide from left' },
  { id: 'slideR', label: 'Slide from right' },
  { id: 'stretch', label: 'Stretch' },
  { id: 'elastic', label: 'Elastic' },
  { id: 'flicker', label: 'Flicker on' },
  { id: 'glitch', label: 'Glitch' },
  { id: 'wipe', label: 'Wipe reveal' },
] as const;
export type VibeyWordIn = (typeof VIBEY_WORD_INS)[number]['id'];
export const VIBEY_WORD_IN_IDS: readonly string[] = VIBEY_WORD_INS.map((a) => a.id);

/** How several chosen intro symbols are used: the main one is the first (copies cycle) or picked at random. */
export type VibeyIntroMix = 'cycle' | 'random';

// ---- colour combos -------------------------------------------------------------------------------

export interface VibeyCombo {
  id: string;
  label: string;
  /** Dark background. */
  dark: string;
  /** Light background. */
  light: string;
  textOnDark: string;
  textOnLight: string;
  /** Script word colour on the dark / light background. */
  scriptOnDark: string;
  scriptOnLight: string;
  /** Tint of the transparent big word behind a script word (drawn at the ghost opacity). */
  ghostOnDark: string;
  ghostOnLight: string;
}

function clamp01(x: number) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}
function hexRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`.toUpperCase();
}
/** a -> b by k (0..1), in sRGB. */
export function vibeyMix(a: string, b: string, k: number): string {
  const x = hexRgb(a);
  const y = hexRgb(b);
  return rgbHex(x[0] + (y[0] - x[0]) * k, x[1] + (y[1] - x[1]) * k, x[2] + (y[2] - x[2]) * k);
}

/**
 * One combo: the text is the other background colour (lifted a touch on dark), the ghost word is the
 * text tinted `tint` of the way towards the script accent (a light tint, so the script stays legible
 * where it crosses the giant word).
 */
function combo(id: string, label: string, dark: string, light: string, scriptOnDark: string, scriptOnLight: string, tint = 0.12, text?: { onDark: string; onLight: string }): VibeyCombo {
  const textOnDark = text?.onDark ?? vibeyMix(light, '#FFFFFF', 0.04);
  const textOnLight = text?.onLight ?? dark;
  return {
    id,
    label,
    dark,
    light,
    textOnDark: id === 'espresso-greige' ? light : textOnDark,
    textOnLight,
    scriptOnDark,
    scriptOnLight,
    ghostOnDark: vibeyMix(id === 'espresso-greige' ? light : textOnDark, scriptOnDark, tint),
    ghostOnLight: vibeyMix(textOnLight, scriptOnLight, tint),
  };
}

/** Combo #1 is the reference (espresso / greige, script in the text colour). */
export const VIBEY_COMBOS: VibeyCombo[] = [
  combo('espresso-greige', 'Espresso / Greige (reference)', '#120E0A', '#CAC6C2', '#D2CEC9', '#120E0A', 0),
  combo('midnight-ice', 'Midnight / Ice', '#0B1020', '#D6DEE8', '#7FB2FF', '#2B59C3'),
  combo('wine-blush', 'Wine / Blush', '#24090F', '#EBD3D3', '#FF8FA3', '#A3123A'),
  combo('forest-sage', 'Forest / Sage', '#0E1A12', '#CFDACB', '#9BE07A', '#2E7D32'),
  combo('cocoa-cream', 'Cocoa / Cream', '#1E130C', '#EDE3D1', '#E3A869', '#8A4B14'),
  combo('ink-lilac', 'Ink / Lilac', '#140F24', '#DAD2EC', '#B79CFF', '#5B3FC4'),
  combo('carbon-lemon', 'Carbon / Lemon', '#111111', '#F0EBA0', '#F5E663', '#6E5A00'),
  combo('navy-coral', 'Navy / Coral', '#0D1530', '#F2C9BC', '#FF7A5C', '#C2410C'),
  combo('teal-mint', 'Deep teal / Mint', '#06201F', '#CBE8DF', '#3FE0C5', '#0F766E'),
  combo('charcoal-bone-red', 'Charcoal / Bone, red script', '#151515', '#E8E4DC', '#E63946', '#C1121F', 0.1),
  combo('plum-peach', 'Plum / Peach', '#22102A', '#F3D5C0', '#FFB38A', '#9D3C72'),
  combo('olive-linen', 'Olive / Linen', '#1B1C10', '#E6E1CB', '#C9D46C', '#5E6B12'),
  combo('concrete-orange', 'Concrete / Orange', '#1F1F1F', '#CFCFCF', '#FF6B00', '#D45500', 0.1),
  combo('burgundy-gold', 'Burgundy / Gold', '#2A0A10', '#EAD9AE', '#E8C25A', '#8C1C2C'),
  combo('denim-powder', 'Denim / Powder, yellow script', '#101C33', '#C9D6EA', '#F4D35E', '#1D4E89'),
  combo('brick-terracotta', 'Brick / Terracotta', '#3A0F05', '#F0B79A', '#FFD08A', '#8F2D0B'),
  combo('aubergine-mauve', 'Aubergine / Mauve', '#1F0C20', '#DDC2D6', '#F28AC6', '#7A1F5C'),
  combo('pine-butter', 'Pine / Butter', '#0C1C16', '#EFE6BD', '#F2D45C', '#1F5E45'),
  combo('graphite-lime', 'Graphite / Lime', '#0F1A0A', '#D9F99D', '#A3E635', '#3F6212'),
  combo('black-fuchsia', 'Black / Fuchsia', '#0D0610', '#F9D3EC', '#FF3DB8', '#B0127A'),
  combo('abyss-aqua', 'Abyss / Aqua', '#031621', '#CDEBF2', '#4CC9F0', '#0A6C8A'),
  combo('mocha-lavender', 'Mocha / Lavender, gold script', '#241A17', '#E6E0F2', '#F2C14E', '#7A5A12'),
  combo('black-white-acid', 'Black / White, acid script', '#0A0A0A', '#EDEDED', '#D4FF3A', '#3D7A00', 0.06),
  combo('night-tangerine', 'Night / Tangerine', '#0F0E1A', '#F6D2A8', '#FF8C32', '#B8520A'),
  combo('moss-clay', 'Moss / Clay', '#17190F', '#E3C9B5', '#D97B4F', '#5C6B2E'),
  combo('indigo-cream', 'Indigo / Cream, gold script', '#120E33', '#F1E9CF', '#FFD166', '#3D2C8D'),
  combo('cherry-snow', 'Cherry / Snow', '#3D0010', '#FFF5F5', '#FFC2CC', '#E0002A', 0.1),
  combo('cobalt-sun', 'Cobalt / Sun', '#0A1F66', '#FFE9A8', '#FFD23F', '#0A3FD1'),
  // the red / black reference clip 1000032824: background 96 / 22 (red channel), text 92 on black, 23 on red
  combo('blood-black', 'Blood / Black (red reference)', '#160000', '#600000', '#C21A1A', '#1A0000', 0.1, { onDark: '#5E0000', onLight: '#170000' }),
];

// ---- settings ---------------------------------------------------------------------------------------

export interface VibeyV1Settings {
  v: number;
  combo: string;
  dark: string;
  light: string;
  textOnDark: string;
  textOnLight: string;
  scriptOnDark: string;
  scriptOnLight: string;
  ghostOnDark: string;
  ghostOnLight: string;
  /** The first lyric word lands on the light colour (reference: no, on the dark). */
  startLight: boolean;
  /** Swap the colours on every new word (reference: yes). */
  flipOnWords: boolean;
  /** Frame-to-frame brightness flicker, % of the reference's (0 = off). */
  flicker: number;

  /** Star intro before the first lyric (reference: yes). */
  intro: boolean;
  /** Intro animation (vibeyIntro.ts; 'reference' = the measured star grow & turn). */
  introAnim: VibeyIntroAnim;
  /** Intro symbols (vibeySymbols.ts ids); the first is the main one unless introMix is 'random'. */
  introSymbols: string[];
  introMix: VibeyIntroMix;
  /** Intro length, s (0 = the whole lead-in before the first word, the reference). */
  introSec: number;
  /** Symbol size before it zooms, % (intros that show it first). */
  introSize: number;
  /** How big, script and single words come in. */
  wordIn: VibeyWordIn;
  /** Seconds a word entry takes. */
  wordInSec: number;

  /** Only one effect for every line ('auto' = the mix). */
  only: VibeyOnly;
  /** Effect director: 'auto' (AI director picks per line, the default) or 'custom' (your order + pins). */
  director: VibeyDirectorMode;
  /** Share of the 2nd-video effects in Automatic, % (50 = half and half). */
  refMix: number;
  /** Custom order: effect ids used in turn, cycling. */
  order: string[];
  /** Lines pinned to a specific effect (both modes). */
  pins: VibeyPin[];
  /** Let the song's beats steer the director and the stutter (when they are known). */
  audioCues: boolean;
  /** 2nd-video effect weights (0 = off). */
  wSlam: number;
  wOutline: number;
  wScatter: number;
  wCorner: number;
  wBuild: number;
  wCaps: number;
  wBand: number;
  wStutter: number;
  wSpell: number;
  /** 3rd-video effect weights (0 = off). */
  wNatlus: number;
  wCamera: number;
  /** Random words (natlusmd): word size, % of natlusmd v1's (a big word is 25 % of the height). */
  natSize: number;
  /** Random words: how loosely the words are scattered, %. */
  natSpread: number;
  /** Random words: how far words slide in and how fast the cluster glides, % (0 = still). */
  natDrift: number;
  /** Random words: switch the font to Arial Narrow (an uploaded font still wins) for those lines. */
  natNarrow: boolean;
  /** Random words: the background (and text) flip once per line like natlusmd v1, or on every word. */
  natInvertBy: VibeyNatInvertBy;
  /** Random words: natlusmd v1's blurred echo copies of the words at the frame edges. */
  natEcho: boolean;
  /** Camera focus: zoom on the sung word, % (100 = no zoom). */
  camZoom: number;
  /** Camera focus: seconds the camera takes to glide to the next word. */
  camPanSec: number;
  /** Camera focus: seconds it takes to zoom back out before a line with another effect. */
  camOutSec: number;
  /** Camera focus: text size of the line, %. */
  camSize: number;
  /** Size of the 2nd-video effects, %. */
  refSize: number;
  /** Seconds between letter-stutter steps (when there are no beats). */
  stutterSec: number;
  /** How often each effect is picked (0 = never). */
  wBig: number;
  wScript: number;
  wType: number;
  wStack: number;
  wSingle: number;
  wItalic: number;
  wFade: number;
  /** Word-by-word line, scattered words, big serif words, outline + filled, left stack, letter stutter. */
  wWords: number;
  wWalk: number;
  wSerif: number;
  wRedOutline: number;
  wLeft: number;
  wRedStutter: number;
  /** Effects switched off in the Effects picker (their how-often values are kept). */
  fxOff: string[];
  /** Hold the colours through a line (typed / stacked / outline lines); one-word-at-a-time effects
   * still swap on every word (red reference). Off: every word swaps (vibey reference). */
  lineHold: boolean;
  /** Word-by-word line / scattered words: size %, word fade-in s, stretch-snap chance %. */
  wordsSize: number;
  wordsFadeSec: number;
  stretch: number;
  /** One-frame flashes of the new word as a giant serif word: on CAPS lines, every line, never. */
  flashOn: VibeyFlashOn;
  /** A word-by-word line that repeats the line before comes back in CAPS (reference). */
  capsRepeat: boolean;
  /** Scattered words: width of the invisible line they sit on, % of the frame. */
  walkSpan: number;
  /** Big serif words: cap height % of the frame, letter width % of Abril Fatface's own. */
  serifSize: number;
  serifWidth: number;
  serifIn: VibeySerifIn;
  serifInSec: number;
  /** Outline + filled: third and later words in a band across the middle. */
  outlineBanner: boolean;
  /** Left stack size % and the final word in a side panel. */
  leftSize: number;
  sidePanel: boolean;
  /** Held-word letter stutter beat, s. */
  redStutterSec: number;
  /** Fade to black over the last N s of the video (0 = off; red reference 1.7). */
  outroSec: number;
  /** Chance (%) that a word in a big-word line gets the script + transparent look. */
  scriptInBig: number;
  /** Lines longer than this are cut into balanced parts. */
  maxWords: number;
  /** Lower-case lines (reference) or as written. Big words are always capitals. */
  lineCase: VibeyLineCase;

  /** The first N big words of the video slide in (left, top, right, bottom in turn). */
  slideWords: number;
  /** Also slide the first big word after a pause of this many seconds (0 = off). */
  slideAfterGapSec: number;
  slideSec: number;
  /** Script zoom-in: after a plain big word (reference), every script word, or never. */
  scriptZoom: VibeyScriptZoom;
  /** Zoom-in start size, % (reference 430). */
  scriptZoomFrom: number;
  scriptZoomSec: number;

  /** Big word cap height, % of the frame height (reference 75). */
  bigSize: number;
  /** Big word letter width, % of Bebas Neue's own width (reference look 47). */
  bigWidth: number;
  /** Transparent big word opacity, % (reference 46). */
  ghostOpacity: number;
  /** Transparent big word size, % of a plain big word (reference ~105). */
  ghostSize: number;
  scriptFont: VibeyScriptFont;
  /** Script size, % (100 = ~64 % of the big word's width). */
  scriptSize: number;

  /** Type + zoom line size, %. */
  lineSize: number;
  /** Letters per second while a word types in. */
  typeCps: number;
  /** Zoom of type / italic lines, % of the reference zoom. */
  lineZoom: number;
  italicSize: number;
  /** Long typed / italic lines: one row at a time, each replacing the last (on), or rows stacking up
   * (the old look). */
  oneRow: boolean;
  /** Italic lines alternate a flat row with an evxlyrics-style tilted row (the plane turns in 3D
   * as in evxlyrics v1): tilt strength, % of evxlyrics' reference turn (0 = off, all rows flat). */
  italicTilt: number;
  stackSize: number;
  /** Stack growth, % per second (reference 60). */
  stackZoom: number;
  singleSize: number;
  fadeSize: number;
  /** Seconds each word takes to fade in (reference 0.22). */
  fadeSec: number;
  /** Blur at the start of the fade, % of the reference. */
  fadeBlur: number;
  /** Most rows in a fade block (reference 3). */
  fadeRows: number;
  /** Height of the text centre, % of the frame (reference 50). */
  textY: number;

  wmText: string;
  wmShow: boolean;
  wmSize: number;
  seed: number;
}

export const VIBEY_V1_DEFAULTS: VibeyV1Settings = {
  v: VIBEY_V1_VERSION,
  combo: 'espresso-greige',
  dark: VIBEY_COMBOS[0].dark,
  light: VIBEY_COMBOS[0].light,
  textOnDark: VIBEY_COMBOS[0].textOnDark,
  textOnLight: VIBEY_COMBOS[0].textOnLight,
  scriptOnDark: VIBEY_COMBOS[0].scriptOnDark,
  scriptOnLight: VIBEY_COMBOS[0].scriptOnLight,
  ghostOnDark: VIBEY_COMBOS[0].ghostOnDark,
  ghostOnLight: VIBEY_COMBOS[0].ghostOnLight,
  startLight: false,
  flipOnWords: true,
  flicker: 60,
  intro: true,
  introAnim: 'reference',
  introSymbols: ['star5'],
  introMix: 'cycle',
  introSec: 0,
  introSize: 100,
  wordIn: 'cut',
  wordInSec: 0.25,
  only: 'auto',
  director: 'auto',
  refMix: 50,
  order: [],
  pins: [],
  audioCues: true,
  wSlam: 50,
  wOutline: 50,
  wScatter: 50,
  wCorner: 50,
  wBuild: 50,
  wCaps: 50,
  wBand: 50,
  wStutter: 50,
  wSpell: 50,
  wNatlus: 50,
  wCamera: 50,
  natSize: 100,
  natSpread: 100,
  natDrift: 100,
  natNarrow: true,
  natInvertBy: 'line',
  natEcho: true,
  camZoom: 230,
  camPanSec: 0.32,
  camOutSec: 0.45,
  camSize: 100,
  refSize: 100,
  stutterSec: 0.3,
  wBig: 60,
  wScript: 40,
  wType: 55,
  wStack: 45,
  wSingle: 40,
  wItalic: 40,
  wFade: 45,
  wWords: 45,
  wWalk: 35,
  wSerif: 45,
  wRedOutline: 35,
  wLeft: 35,
  wRedStutter: 25,
  fxOff: [],
  lineHold: false,
  wordsSize: 100,
  wordsFadeSec: 0.1,
  stretch: 25,
  flashOn: 'caps',
  capsRepeat: true,
  walkSpan: 75,
  serifSize: 70,
  serifWidth: 55,
  serifIn: 'mix',
  serifInSec: 0.15,
  outlineBanner: true,
  leftSize: 100,
  sidePanel: true,
  redStutterSec: 0.3,
  outroSec: 0,
  scriptInBig: 15,
  maxWords: 8,
  lineCase: 'lower',
  slideWords: 4,
  slideAfterGapSec: 0,
  slideSec: 0.24,
  scriptZoom: 'afterBig',
  scriptZoomFrom: 430,
  scriptZoomSec: 0.3,
  bigSize: 73,
  bigWidth: 50,
  ghostOpacity: 46,
  ghostSize: 105,
  scriptFont: 'italianno',
  scriptSize: 100,
  lineSize: 100,
  typeCps: 36,
  lineZoom: 100,
  italicSize: 100,
  oneRow: true,
  italicTilt: 100,
  stackSize: 100,
  stackZoom: 60,
  singleSize: 100,
  fadeSize: 100,
  fadeSec: 0.22,
  fadeBlur: 100,
  fadeRows: 3,
  textY: 50,
  wmText: '',
  wmShow: false,
  wmSize: 100,
  seed: 11,
};

/** Slider ranges (the panel and the clamping read the same table). */
export const VIBEY_V1_SPEC = {
  flicker: { min: 0, max: 300, step: 1 },
  introSec: { min: 0, max: 10, step: 0.1 },
  introSize: { min: 40, max: 250, step: 1 },
  wordInSec: { min: 0.08, max: 1, step: 0.01 },
  wBig: { min: 0, max: 100, step: 1 },
  wScript: { min: 0, max: 100, step: 1 },
  wType: { min: 0, max: 100, step: 1 },
  wStack: { min: 0, max: 100, step: 1 },
  wSingle: { min: 0, max: 100, step: 1 },
  wItalic: { min: 0, max: 100, step: 1 },
  wFade: { min: 0, max: 100, step: 1 },
  refMix: { min: 0, max: 100, step: 1 },
  wSlam: { min: 0, max: 100, step: 1 },
  wOutline: { min: 0, max: 100, step: 1 },
  wScatter: { min: 0, max: 100, step: 1 },
  wCorner: { min: 0, max: 100, step: 1 },
  wBuild: { min: 0, max: 100, step: 1 },
  wCaps: { min: 0, max: 100, step: 1 },
  wBand: { min: 0, max: 100, step: 1 },
  wStutter: { min: 0, max: 100, step: 1 },
  wSpell: { min: 0, max: 100, step: 1 },
  wNatlus: { min: 0, max: 100, step: 1 },
  wCamera: { min: 0, max: 100, step: 1 },
  natSize: { min: 40, max: 200, step: 1 },
  natSpread: { min: 60, max: 160, step: 1 },
  natDrift: { min: 0, max: 300, step: 1 },
  camZoom: { min: 100, max: 500, step: 5 },
  camPanSec: { min: 0.08, max: 1.5, step: 0.01 },
  camOutSec: { min: 0.08, max: 1.5, step: 0.01 },
  camSize: { min: 40, max: 200, step: 1 },
  refSize: { min: 60, max: 160, step: 1 },
  stutterSec: { min: 0.12, max: 1, step: 0.01 },
  wWords: { min: 0, max: 100, step: 1 },
  wWalk: { min: 0, max: 100, step: 1 },
  wSerif: { min: 0, max: 100, step: 1 },
  wRedOutline: { min: 0, max: 100, step: 1 },
  wLeft: { min: 0, max: 100, step: 1 },
  wRedStutter: { min: 0, max: 100, step: 1 },
  wordsSize: { min: 40, max: 250, step: 1 },
  wordsFadeSec: { min: 0, max: 0.6, step: 0.01 },
  stretch: { min: 0, max: 100, step: 1 },
  walkSpan: { min: 30, max: 95, step: 1 },
  serifSize: { min: 30, max: 95, step: 1 },
  serifWidth: { min: 30, max: 110, step: 1 },
  serifInSec: { min: 0.05, max: 0.6, step: 0.01 },
  leftSize: { min: 40, max: 200, step: 1 },
  redStutterSec: { min: 0.1, max: 1, step: 0.01 },
  outroSec: { min: 0, max: 5, step: 0.1 },
  scriptInBig: { min: 0, max: 100, step: 1 },
  maxWords: { min: 3, max: 14, step: 1 },
  slideWords: { min: 0, max: 20, step: 1 },
  slideAfterGapSec: { min: 0, max: 10, step: 0.1 },
  slideSec: { min: 0.1, max: 1, step: 0.01 },
  scriptZoomFrom: { min: 110, max: 800, step: 5 },
  scriptZoomSec: { min: 0.1, max: 1, step: 0.01 },
  bigSize: { min: 30, max: 95, step: 1 },
  bigWidth: { min: 30, max: 110, step: 1 },
  ghostOpacity: { min: 5, max: 100, step: 1 },
  ghostSize: { min: 60, max: 130, step: 1 },
  scriptSize: { min: 40, max: 200, step: 1 },
  lineSize: { min: 40, max: 200, step: 1 },
  typeCps: { min: 5, max: 120, step: 1 },
  lineZoom: { min: 0, max: 300, step: 1 },
  italicSize: { min: 40, max: 200, step: 1 },
  italicTilt: { min: 0, max: 200, step: 1 },
  stackSize: { min: 40, max: 200, step: 1 },
  stackZoom: { min: 0, max: 200, step: 1 },
  singleSize: { min: 40, max: 200, step: 1 },
  fadeSize: { min: 40, max: 200, step: 1 },
  fadeSec: { min: 0.05, max: 1.5, step: 0.01 },
  fadeBlur: { min: 0, max: 300, step: 1 },
  fadeRows: { min: 1, max: 3, step: 1 },
  textY: { min: 20, max: 80, step: 1 },
  wmSize: { min: 40, max: 250, step: 1 },
} as const;
export type VibeyNumKey = keyof typeof VIBEY_V1_SPEC;

const HEX = /^#[0-9a-fA-F]{6}$/;
const hex = (v: unknown, d: string) => (typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const num = (v: unknown, k: VibeyNumKey, d: number) => {
  const sp = VIBEY_V1_SPEC[k];
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(sp.max, Math.max(sp.min, v)) : d;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);

/** Known effect ids, no repeats, at most `max`. */
const effectList = (v: unknown, max: number): string[] => {
  const ok = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && (VIBEY_EFFECTS as string[]).includes(x)) : [];
  return Array.from(new Set(ok)).slice(0, max);
};

/** Known symbol ids, no repeats, at most 16; none left = the default. */
const symbolList = (v: unknown, d: string[]): string[] => {
  const out = Array.isArray(v) ? Array.from(new Set(v.filter((x): x is string => typeof x === 'string' && VIBEY_SYMBOL_IDS.includes(x)))).slice(0, 16) : [];
  return out.length ? out : [...d];
};

/** The style's settings with every missing / broken field filled from the defaults. */
export function vibeyV1Settings(style: Pick<LyricStyleConfig, 'vibeyV1'> | null | undefined): VibeyV1Settings {
  const r = migrateVibeyV1((style?.vibeyV1 && typeof style.vibeyV1 === 'object' ? style.vibeyV1 : {}) as Record<string, unknown>);
  const D = VIBEY_V1_DEFAULTS;
  const comboId = typeof r.combo === 'string' && (r.combo === 'custom' || VIBEY_COMBOS.some((c) => c.id === r.combo)) ? r.combo : D.combo;
  return {
    v: VIBEY_V1_VERSION,
    combo: comboId,
    dark: hex(r.dark, D.dark),
    light: hex(r.light, D.light),
    textOnDark: hex(r.textOnDark, D.textOnDark),
    textOnLight: hex(r.textOnLight, D.textOnLight),
    scriptOnDark: hex(r.scriptOnDark, D.scriptOnDark),
    scriptOnLight: hex(r.scriptOnLight, D.scriptOnLight),
    ghostOnDark: hex(r.ghostOnDark, D.ghostOnDark),
    ghostOnLight: hex(r.ghostOnLight, D.ghostOnLight),
    startLight: bool(r.startLight, D.startLight),
    flipOnWords: bool(r.flipOnWords, D.flipOnWords),
    flicker: num(r.flicker, 'flicker', D.flicker),
    intro: bool(r.intro, D.intro),
    introAnim: oneOf(r.introAnim, VIBEY_INTRO_ANIM_IDS as readonly VibeyIntroAnim[], D.introAnim),
    introSymbols: symbolList(r.introSymbols, D.introSymbols),
    introMix: oneOf(r.introMix, ['cycle', 'random'] as const, D.introMix),
    introSec: num(r.introSec, 'introSec', D.introSec),
    introSize: num(r.introSize, 'introSize', D.introSize),
    wordIn: oneOf(r.wordIn, VIBEY_WORD_IN_IDS as readonly VibeyWordIn[], D.wordIn),
    wordInSec: num(r.wordInSec, 'wordInSec', D.wordInSec),
    only: oneOf(r.only, ['auto', ...VIBEY_EFFECTS] as const, D.only),
    // an old save that forced one effect opens in Custom (where that setting lives now)
    director: oneOf(r.director, ['auto', 'custom'] as const, typeof r.only === 'string' && r.only !== 'auto' && VIBEY_EFFECTS.includes(r.only as VibeyEffect) ? 'custom' : D.director),
    refMix: num(r.refMix, 'refMix', D.refMix),
    order: Array.isArray(r.order) ? r.order.filter((x): x is string => typeof x === 'string' && VIBEY_EFFECTS.includes(x as VibeyEffect)).slice(0, 64) : [...D.order],
    pins: Array.isArray(r.pins)
      ? r.pins
          .filter((p): p is VibeyPin => Boolean(p) && typeof p === 'object' && Number.isInteger((p as VibeyPin).i) && (p as VibeyPin).i >= 0 && typeof (p as VibeyPin).fx === 'string' && VIBEY_EFFECTS.includes((p as VibeyPin).fx as VibeyEffect))
          .map((p) => ({ i: p.i, t: typeof p.t === 'string' ? p.t.slice(0, 40) : '', fx: p.fx }))
          .slice(0, 300)
      : [],
    audioCues: bool(r.audioCues, D.audioCues),
    wSlam: num(r.wSlam, 'wSlam', D.wSlam),
    wOutline: num(r.wOutline, 'wOutline', D.wOutline),
    wScatter: num(r.wScatter, 'wScatter', D.wScatter),
    wCorner: num(r.wCorner, 'wCorner', D.wCorner),
    wBuild: num(r.wBuild, 'wBuild', D.wBuild),
    wCaps: num(r.wCaps, 'wCaps', D.wCaps),
    wBand: num(r.wBand, 'wBand', D.wBand),
    wStutter: num(r.wStutter, 'wStutter', D.wStutter),
    wSpell: num(r.wSpell, 'wSpell', D.wSpell),
    wNatlus: num(r.wNatlus, 'wNatlus', D.wNatlus),
    wCamera: num(r.wCamera, 'wCamera', D.wCamera),
    natSize: num(r.natSize, 'natSize', D.natSize),
    natSpread: num(r.natSpread, 'natSpread', D.natSpread),
    natDrift: num(r.natDrift, 'natDrift', D.natDrift),
    natNarrow: bool(r.natNarrow, D.natNarrow),
    natInvertBy: oneOf(r.natInvertBy, ['line', 'word'] as const, D.natInvertBy),
    natEcho: bool(r.natEcho, D.natEcho),
    camZoom: num(r.camZoom, 'camZoom', D.camZoom),
    camPanSec: num(r.camPanSec, 'camPanSec', D.camPanSec),
    camOutSec: num(r.camOutSec, 'camOutSec', D.camOutSec),
    camSize: num(r.camSize, 'camSize', D.camSize),
    refSize: num(r.refSize, 'refSize', D.refSize),
    stutterSec: num(r.stutterSec, 'stutterSec', D.stutterSec),
    wBig: num(r.wBig, 'wBig', D.wBig),
    wScript: num(r.wScript, 'wScript', D.wScript),
    wType: num(r.wType, 'wType', D.wType),
    wStack: num(r.wStack, 'wStack', D.wStack),
    wSingle: num(r.wSingle, 'wSingle', D.wSingle),
    wItalic: num(r.wItalic, 'wItalic', D.wItalic),
    wFade: num(r.wFade, 'wFade', D.wFade),
    wWords: num(r.wWords, 'wWords', D.wWords),
    wWalk: num(r.wWalk, 'wWalk', D.wWalk),
    wSerif: num(r.wSerif, 'wSerif', D.wSerif),
    wRedOutline: num(r.wRedOutline, 'wRedOutline', D.wRedOutline),
    wLeft: num(r.wLeft, 'wLeft', D.wLeft),
    wRedStutter: num(r.wRedStutter, 'wRedStutter', D.wRedStutter),
    fxOff: effectList(r.fxOff, VIBEY_EFFECTS.length),
    lineHold: bool(r.lineHold, D.lineHold),
    wordsSize: num(r.wordsSize, 'wordsSize', D.wordsSize),
    wordsFadeSec: num(r.wordsFadeSec, 'wordsFadeSec', D.wordsFadeSec),
    stretch: num(r.stretch, 'stretch', D.stretch),
    flashOn: oneOf(r.flashOn, ['caps', 'all', 'off'] as const, D.flashOn),
    capsRepeat: bool(r.capsRepeat, D.capsRepeat),
    walkSpan: num(r.walkSpan, 'walkSpan', D.walkSpan),
    serifSize: num(r.serifSize, 'serifSize', D.serifSize),
    serifWidth: num(r.serifWidth, 'serifWidth', D.serifWidth),
    serifIn: oneOf(r.serifIn, ['mix', 'blur', 'smear', 'cut'] as const, D.serifIn),
    serifInSec: num(r.serifInSec, 'serifInSec', D.serifInSec),
    outlineBanner: bool(r.outlineBanner, D.outlineBanner),
    leftSize: num(r.leftSize, 'leftSize', D.leftSize),
    sidePanel: bool(r.sidePanel, D.sidePanel),
    redStutterSec: num(r.redStutterSec, 'redStutterSec', D.redStutterSec),
    outroSec: num(r.outroSec, 'outroSec', D.outroSec),
    scriptInBig: num(r.scriptInBig, 'scriptInBig', D.scriptInBig),
    maxWords: Math.round(num(r.maxWords, 'maxWords', D.maxWords)),
    lineCase: oneOf(r.lineCase, ['lower', 'asis'] as const, D.lineCase),
    slideWords: Math.round(num(r.slideWords, 'slideWords', D.slideWords)),
    slideAfterGapSec: num(r.slideAfterGapSec, 'slideAfterGapSec', D.slideAfterGapSec),
    slideSec: num(r.slideSec, 'slideSec', D.slideSec),
    scriptZoom: oneOf(r.scriptZoom, ['afterBig', 'always', 'off'] as const, D.scriptZoom),
    scriptZoomFrom: num(r.scriptZoomFrom, 'scriptZoomFrom', D.scriptZoomFrom),
    scriptZoomSec: num(r.scriptZoomSec, 'scriptZoomSec', D.scriptZoomSec),
    bigSize: num(r.bigSize, 'bigSize', D.bigSize),
    bigWidth: num(r.bigWidth, 'bigWidth', D.bigWidth),
    ghostOpacity: num(r.ghostOpacity, 'ghostOpacity', D.ghostOpacity),
    ghostSize: num(r.ghostSize, 'ghostSize', D.ghostSize),
    scriptFont:
      typeof r.scriptFont === 'string' && (['italianno', 'allison', 'sacramento'].includes(r.scriptFont) || /^custom:.{1,80}$/.test(r.scriptFont)) ? r.scriptFont : D.scriptFont,
    scriptSize: num(r.scriptSize, 'scriptSize', D.scriptSize),
    lineSize: num(r.lineSize, 'lineSize', D.lineSize),
    typeCps: num(r.typeCps, 'typeCps', D.typeCps),
    lineZoom: num(r.lineZoom, 'lineZoom', D.lineZoom),
    italicSize: num(r.italicSize, 'italicSize', D.italicSize),
    oneRow: bool(r.oneRow, D.oneRow),
    italicTilt: num(r.italicTilt, 'italicTilt', D.italicTilt),
    stackSize: num(r.stackSize, 'stackSize', D.stackSize),
    stackZoom: num(r.stackZoom, 'stackZoom', D.stackZoom),
    singleSize: num(r.singleSize, 'singleSize', D.singleSize),
    fadeSize: num(r.fadeSize, 'fadeSize', D.fadeSize),
    fadeSec: num(r.fadeSec, 'fadeSec', D.fadeSec),
    fadeBlur: num(r.fadeBlur, 'fadeBlur', D.fadeBlur),
    fadeRows: Math.round(num(r.fadeRows, 'fadeRows', D.fadeRows)),
    textY: num(r.textY, 'textY', D.textY),
    wmText: typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText,
    wmShow: bool(r.wmShow, D.wmShow),
    wmSize: num(r.wmSize, 'wmSize', D.wmSize),
    seed: typeof r.seed === 'number' && Number.isFinite(r.seed) ? Math.round(Math.min(99999, Math.max(0, r.seed))) : D.seed,
  };
}

/**
 * v1 -> v2: a save made before the 3rd-video effects existed keeps its mix (the director would
 * otherwise start handing its lines to the new effects); they start off there and can be switched
 * on in Effects. A brand-new save, or a partial one without a version, takes the defaults.
 */
export function migrateVibeyV1(raw: Record<string, unknown>): Record<string, unknown> {
  // every save the panel writes carries its version (the full settings object); an object without
  // one is a partial patch / preset and simply takes the defaults
  if (typeof raw.v !== 'number' || raw.v >= VIBEY_V1_VERSION) return raw;
  const v = raw.v;
  const r = { ...raw };
  if (v < 2) {
    if (r.wNatlus === undefined) r.wNatlus = 0;
    if (r.wCamera === undefined) r.wCamera = 0;
  }
  // v2 -> v3: random-words lines take the natlusmd v1 look (words stay, flip once per line, echo);
  // nothing to keep: the v2 look was the bug (only the newest word seemed to stay)
  if (v < 4) {
    // v3 -> v4: the six red-reference second-pass effects start off for older saves
    for (const k of ['wWords', 'wWalk', 'wSerif', 'wRedOutline', 'wLeft', 'wRedStutter']) if (r[k] === undefined) r[k] = 0;
  }
  r.v = VIBEY_V1_VERSION;
  return r;
}

export type VibeyColors = Omit<VibeyCombo, 'id' | 'label'>;

/** The colours in use: the chosen combo, or the custom colours. */
export function vibeyColors(s: Pick<VibeyV1Settings, 'combo' | keyof VibeyColors>): VibeyColors {
  const c = VIBEY_COMBOS.find((x) => x.id === s.combo);
  const src = c ?? s;
  return {
    dark: src.dark,
    light: src.light,
    textOnDark: src.textOnDark,
    textOnLight: src.textOnLight,
    scriptOnDark: src.scriptOnDark,
    scriptOnLight: src.scriptOnLight,
    ghostOnDark: src.ghostOnDark,
    ghostOnLight: src.ghostOnLight,
  };
}

/** Intro background: the light colour lifted most of the way to white (reference: white). */
export function vibeyIntroPaper(c: Pick<VibeyColors, 'light'>): string {
  return vibeyMix(c.light, '#FFFFFF', 0.9);
}

// ---- hash ---------------------------------------------------------------------------------------------

export function vibeyHash(seed: number, a: number, b = 0): number {
  let h = Math.imul((seed | 0) ^ 0x51ed27, 0x85ebca6b) ^ Math.imul((a | 0) + 0x632be5ab, 0xc2b2ae35) ^ Math.imul((b | 0) + 0x27d4eb2f, 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

// ---- easing / curves ------------------------------------------------------------------------------------

export const smoothstep = (u: number) => {
  const x = clamp01(u);
  return x * x * (3 - 2 * x);
};
/**
 * Slide progress (0..1): a light ease-out, 1 - (1 - u)^1.25 (reference BOOTY / SO over 0.24 s:
 * 0.23 / 0.46 / 0.60 / 0.77 at u 0.14 / 0.42 / 0.56 / 0.69), coming to rest without a bump.
 */
export function vibeySlideProgress(u: number): number {
  const x = clamp01(u);
  return 1 - Math.pow(1 - x, 1.25);
}

/** Direction of the n-th sliding word: 0 left, 1 top, 2 right, 3 bottom (the reference order). */
export type VibeySlideDir = 0 | 1 | 2 | 3;

/**
 * Offset of a sliding word at progress p: it starts fully off-screen on its side (its far edge on
 * the frame edge) and lands at rest. box = the word's resting ink box in the frame.
 */
export function vibeySlideOffset(dir: VibeySlideDir, p: number, box: { x0: number; y0: number; x1: number; y1: number }, W: number, H: number): { dx: number; dy: number } {
  const k = 1 - clamp01(p);
  if (dir === 0) return { dx: -box.x1 * k, dy: 0 };
  if (dir === 2) return { dx: (W - box.x0) * k, dy: 0 };
  if (dir === 1) return { dx: 0, dy: -box.y1 * k };
  return { dx: 0, dy: (H - box.y0) * k };
}

/** Script zoom-in scale at u (0..1): from `from` (e.g. 4.3) to 1, ease-out quad. */
export function vibeyScriptZoomScale(u: number, from: number): number {
  const k = 1 - clamp01(u);
  return 1 + (Math.max(1, from) - 1) * k * k;
}

/**
 * Smooth growth: linear `rate` per second for `t1` s, then easing out to a stop (time constant tau),
 * with no kink. Never negative before t = 0.
 */
export function vibeySoftLinear(t: number, rate: number, t1: number, tau: number): number {
  if (t <= 0) return 0;
  if (t <= t1) return rate * t;
  return rate * t1 + rate * tau * (1 - Math.exp(-(t - t1) / tau));
}

/** Type / italic line zoom at t s into the line (1 at its first word). amount 1 = the reference. */
export function vibeyLineZoom(t: number, amount = 1): number {
  if (t <= 0) return 1;
  return 1 + amount * (0.315 * (1 - Math.exp(-t / 0.24)) + vibeySoftLinear(t, 0.07, 2.5, 1.2));
}

/** Stack growth at t s into the stack (1 at its first word); rate per second (reference 0.6). */
export function vibeyStackZoom(t: number, rate = 0.6): number {
  return 1 + vibeySoftLinear(t, rate, 1.8, 0.6);
}

/** Word fade (0..1) and blur (0..1 of the max) at u = time since the word / fade duration. */
export function vibeyFadeAt(u: number): { alpha: number; blur: number } {
  const x = clamp01(u);
  // measured on "this": 0.03, 0.27, 0.38, 0.58, 0.82, 0.89, 1 over ~6.5 frames
  const alpha = 0.6 * x + 0.4 * smoothstep(x);
  const b = 1 - clamp01(x / 0.6);
  return { alpha: x >= 1 ? 1 : alpha, blur: b * b };
}

// ---- intro star ------------------------------------------------------------------------------------------

export const VIBEY_STAR_INNER = 0.5;

/**
 * The intro star at t (0..introEnd): centre of the frame, tip radius, rotation (radians, clockwise
 * from +x) and whether the frame is fully covered. Reference: 3.15 s intro.
 */
export function vibeyStarAt(t: number, introEnd: number, W: number, H: number): { r: number; rot: number; covered: boolean } {
  const halfDiag = Math.hypot(W, H) / 2;
  const rEnd = (halfDiag / VIBEY_STAR_INNER) * 1.04;
  // reference (3.15 s, 720p): tip radius 333 px/s, a touch faster at the end so the star covers the
  // frame just before the first word; other lengths and frame sizes are scaled to it
  const tr = Math.max(0, t) * (3.15 / Math.max(0.3, introEnd));
  const r = (rEnd / 1248) * (333 * tr + 8.1 * tr * tr * tr);
  // -9 + 91 deg * sqrt(t) up to 1.47 s (matched to 101 deg there), then easing to a stop (~111 deg)
  const T1 = 1.47;
  const rotDeg = tr <= T1 ? -9 + 91 * Math.sqrt(tr) : -9 + 91 * Math.sqrt(T1) + (45.5 / Math.sqrt(T1)) * 0.25 * (1 - Math.exp(-(tr - T1) / 0.25));
  return { r, rot: (rotDeg * Math.PI) / 180, covered: r * VIBEY_STAR_INNER >= halfDiag };
}

/** The ten corner points of a star (tips first), radius r, rotation rot, centred at cx, cy. */
export function vibeyStarPoints(cx: number, cy: number, r: number, rot: number, inner = VIBEY_STAR_INNER): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 10; i++) {
    const a = rot + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * inner;
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return pts;
}

// ---- plan -------------------------------------------------------------------------------------------------

export interface VibeyWord {
  text: string;
  /** When it shows (spaced so two reveals never share a frame). */
  start: number;
  /** Sung end. */
  end: number;
  /** Big lines: this word gets the script + transparent look. */
  script?: boolean;
  /** Big words that slide in, and from where. */
  slide?: VibeySlideDir;
  /** Script word that zooms in. */
  zoom?: boolean;
  /** Word-by-word line: a one-frame giant flash of the word / a tall stretch snapping into place. */
  flash?: boolean;
  stretch?: boolean;
  /** Big serif words: how it comes in. */
  entry?: 'blur' | 'smear' | 'cut';
  /** Left stack: the final word, turned in the side panel. */
  panel?: boolean;
}

/** Letter stutter: from `t` the word shows letters [a, b) (re-centred). */
export interface VibeyBeat {
  t: number;
  a: number;
  b: number;
}

export interface VibeySeg {
  index: number;
  effect: VibeyEffect;
  words: VibeyWord[];
  start: number;
  /** When it leaves the screen. */
  until: number;
  /** Stack: word indexes per row. */
  rows?: number[][];
  /** Why the director picked the effect (panel). */
  reason?: string;
  /** The user pinned this line's effect. */
  pinned?: boolean;
  /** Energy the director read (0..1). */
  energy?: number;
  /** Letter stutter: from time t the held last word shows letters [a, b) (the background swaps on each). */
  stutter?: Array<{ t: number; a: number; b: number }>;
  /** Letter stutter: the word fades out from here to `until` (a pause follows). */
  fadeFrom?: number;
  /** Caps build: the word that flashes giant as it lands. */
  flash?: number;
  /** Camera focus: the camera zooms in at the start (the line before was not a camera line). */
  camIn?: boolean;
  /** Camera focus: the camera zooms back out at the end (the next line uses another effect). */
  camOut?: boolean;
  /** Italic: how many italic segments came before it (alternates the flat / tilted rows). */
  alt?: number;
  /** Word-by-word line in capitals (a repeated line). */
  caps?: boolean;
  /** When the lyric line ends (its last word's hold), before any hold past it. */
  lineEnd?: number;
  /** Letter stutter beats of the last word. */
  beats?: VibeyBeat[];
  /** Left stack: the side panel sweeps across the frame, done at this time (the line's end). */
  wipe?: number;
}

/** Effects whose background swaps on every word (the others hold one colour for the whole line). */
export const VIBEY_SWAP_EACH_WORD: ReadonlySet<VibeyEffect> = new Set<VibeyEffect>([
  'big',
  'script',
  'single',
  'stack',
  'type',
  'italic',
  'slam',
  'scatter',
  'stutter',
  // the red-reference second pass swaps on every word too ("Hold colours through a line" calms the line ones)
  'words',
  'walk',
  'serif',
  'redOutline',
  'left',
  'redStutter',
]);

/**
 * Does this effect's background swap on every word with these settings? Random words (natlusmd)
 * flips once per line like natlusmd v1 unless "Invert by: word" is chosen.
 */
export function vibeySwapsEachWord(effect: VibeyEffect, s: Pick<VibeyV1Settings, 'natInvertBy'>): boolean {
  if (effect === 'natlus') return s.natInvertBy === 'word';
  return VIBEY_SWAP_EACH_WORD.has(effect);
}

export interface VibeyPlan {
  segs: VibeySeg[];
  /** Times the colours swap (sorted). */
  steps: number[];
  /** End of the star intro (0 = no intro). */
  introEnd: number;
}

/** Shortest time between two reveal events (one frame at 24 fps). */
export const VIBEY_MIN_GAP = 1 / 24;
/** How long a line stays after its last word when the next is not right behind it. */
export const VIBEY_HOLD_SEC = 1.0;
/** Shortest lead-in that still plays the star (a shorter one starts on the dark colour). */
export const VIBEY_INTRO_MIN_SEC = 0.6;

/** How often an effect is picked (0 = never; also 0 while it is switched off in the Effects picker, which keeps its value). */
export function vibeyWeightOf(s: VibeyV1Settings, e: VibeyEffect): number {
  if (s.fxOff.includes(e)) return 0;
  switch (e) {
    case 'words':
      return s.wWords;
    case 'walk':
      return s.wWalk;
    case 'serif':
      return s.wSerif;
    case 'redOutline':
      return s.wRedOutline;
    case 'left':
      return s.wLeft;
    case 'redStutter':
      return s.wRedStutter;
    case 'slam':
      return s.wSlam;
    case 'outline':
      return s.wOutline;
    case 'scatter':
      return s.wScatter;
    case 'corner':
      return s.wCorner;
    case 'build':
      return s.wBuild;
    case 'caps':
      return s.wCaps;
    case 'band':
      return s.wBand;
    case 'stutter':
      return s.wStutter;
    case 'spell':
      return s.wSpell;
    case 'natlus':
      return s.wNatlus;
    case 'camera':
      return s.wCamera;
    case 'big':
      return s.wBig;
    case 'script':
      return s.wScript;
    case 'type':
      return s.wType;
    case 'stack':
      return s.wStack;
    case 'single':
      return s.wSingle;
    case 'italic':
      return s.wItalic;
    default:
      return s.wFade;
  }
}

/**
 * How well a line's shape suits an effect: big words and script for short punchy lines, the stack
 * and single words for short-to-mid lines, typed / italic lines and the fade for longer ones.
 */
export function vibeyShapeFit(effect: VibeyEffect, nWords: number, secPerWord: number): number {
  const n = nWords;
  switch (effect) {
    case 'big':
      return (n <= 2 ? 2.2 : n <= 4 ? 1.5 : n <= 6 ? 0.7 : 0.3) * (secPerWord >= 0.25 ? 1.2 : secPerWord < 0.15 ? 0.5 : 1);
    case 'script':
      return n <= 2 ? 1.8 : n <= 4 ? 1.0 : n <= 6 ? 0.35 : 0;
    case 'single':
      return (n <= 3 ? 1.0 : n <= 6 ? 0.9 : 0.4) * (secPerWord < 0.15 ? 0.5 : 1);
    case 'stack':
      return n < 2 ? 0 : n <= 7 ? 1.0 : 0.5;
    case 'type':
      return n <= 2 ? 0.5 : n <= 8 ? 1.0 : 0.9;
    case 'italic':
      return n <= 2 ? 0.3 : n <= 8 ? 1.0 : 0.9;
    case 'words':
      return n <= 2 ? 0.7 : n <= 9 ? 1.0 : 0.8;
    case 'walk':
      return (n < 3 ? 0.25 : n <= 8 ? 1.1 : 0.4) * (secPerWord < 0.15 ? 0.5 : 1);
    case 'serif':
      return (n <= 2 ? 2.0 : n <= 4 ? 1.3 : n <= 6 ? 0.6 : 0.25) * (secPerWord >= 0.25 ? 1.2 : secPerWord < 0.15 ? 0.5 : 1);
    case 'redOutline':
      return n === 2 ? 2.0 : n === 3 ? 1.5 : n === 1 ? 0.2 : n <= 5 ? 0.5 : 0;
    case 'left':
      return n < 2 ? 0 : n <= 6 ? 1.2 : 0.3;
    case 'redStutter':
      return (n <= 2 ? 1.6 : n <= 3 ? 0.6 : 0) * (secPerWord >= 0.5 ? 1.5 : 1);
    default:
      return n <= 2 ? 0.2 : n <= 9 ? 1.2 : 0.8;
  }
}

/**
 * The effect of line `i`: the best of weight x shape fit x a seeded random draw, never the same as
 * the line before (when anything else is allowed). Deterministic for the same lyrics and seed.
 */
export function vibeyPickEffect(s: VibeyV1Settings, i: number, nWords: number, secPerWord: number, prev: VibeyEffect | null, prev2: VibeyEffect | null): VibeyEffect {
  if (s.only !== 'auto') return s.only;
  let best: VibeyEffect | null = null;
  let bestScore = -1;
  for (let k = 0; k < VIBEY_ORIG_EFFECTS.length; k++) {
    const e = VIBEY_ORIG_EFFECTS[k];
    const w = vibeyWeightOf(s, e);
    if (w <= 0) continue;
    let score = w * vibeyShapeFit(e, nWords, secPerWord) * (0.35 + vibeyHash(s.seed, i, k + 1));
    if (e === prev) score *= 0.02;
    else if (e === prev2) score *= 0.55;
    if (score > bestScore) {
      bestScore = score;
      best = e;
    }
  }
  return best ?? 'type';
}

/** The effects that are on (how often > 0, not switched off), in picker order. */
export function vibeyEffectsOn(s: VibeyV1Settings): VibeyEffect[] {
  return VIBEY_EFFECTS.filter((e) => vibeyWeightOf(s, e) > 0);
}

/** Splits long lines into parts of at most `maxWords` words (balanced). */
function chunkWords<T>(words: T[], maxWords: number): T[][] {
  if (words.length <= maxWords) return [words];
  const n = Math.ceil(words.length / maxWords);
  const size = Math.ceil(words.length / n);
  const out: T[][] = [];
  for (let i = 0; i < words.length; i += size) out.push(words.slice(i, i + size));
  return out;
}

/**
 * Stack rows (word indexes): one word per row, except a 1-letter word joins a short (<= 3 letter)
 * word before it ("why i"), and the word after a lone short word joins it ("i do?"). Reference:
 * "why i / keep / bossing / like / i do?".
 */
export function vibeyStackRows(words: string[]): number[][] {
  const rows: number[][] = [];
  const len = (w: string) => w.replace(/[^\p{L}\p{N}']/gu, '').length;
  for (let i = 0; i < words.length; i++) {
    const cur = rows[rows.length - 1];
    if (cur && cur.length === 1) {
      const prevLen = len(words[cur[0]]);
      const l = len(words[i]);
      if ((l <= 1 && prevLen <= 3) || (prevLen <= 1 && l <= 4)) {
        cur.push(i);
        continue;
      }
    }
    rows.push([i]);
  }
  return rows;
}

/**
 * Caps build: the word that flashes giant as it lands, the longest-sung long word (never the first
 * of a short line; the reference flashes FIGHT in "I'MMA FIGHT A MAN TONIGHT").
 */
export function vibeyFlashWord(texts: string[], durs: number[]): number {
  let best = -1;
  let bestScore = -1;
  texts.forEach((t, i) => {
    const len = t.replace(/[^\p{L}\p{N}]/gu, '').length;
    if (len < 3) return;
    const score = len * Math.max(0.1, durs[i] ?? 0.2) * (i === 0 && texts.length > 2 ? 0.6 : 1);
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best < 0 ? texts.length - 1 : best;
}

/**
 * Letter stutter steps after the word lands at t0, up to t1: every `every` s, or on the beats when
 * given. Each step shows a run of the word's letters [a, b): one letter, a prefix or a suffix, now and
 * then the whole word (reference: A, MAN, A, MA, A, AN), never the same run twice in a row.
 */
export function vibeyStutterSteps(word: string, t0: number, t1: number, every: number, beats: number[] | null, seed: number): Array<{ t: number; a: number; b: number }> {
  const n = Array.from(word).length;
  const out: Array<{ t: number; a: number; b: number }> = [];
  if (t1 - t0 < 0.2 || n < 1) return out;
  const times: number[] = [];
  if (beats && beats.length) {
    for (const b of beats) if (b > t0 + 0.15 && b < t1) times.push(b);
  }
  if (times.length < 2) {
    times.length = 0;
    for (let t = t0 + Math.max(0.12, every); t < t1 - 1e-6; t += Math.max(0.12, every)) times.push(t);
  }
  let pa = 0;
  let pb = n;
  times.slice(0, 16).forEach((t, k) => {
    let a = 0;
    let b = n;
    if (n > 1) {
      for (let tries = 0; tries < 6; tries++) {
        const h = vibeyHash(seed, k, tries);
        const kind = Math.floor(h * 4);
        if (kind === 0) {
          a = Math.floor(vibeyHash(seed, k, 50 + tries) * n);
          b = a + 1;
        } else if (kind === 1) {
          a = 0;
          b = 1 + Math.floor(vibeyHash(seed, k, 60 + tries) * (n - 1));
        } else if (kind === 2) {
          a = 1 + Math.floor(vibeyHash(seed, k, 70 + tries) * (n - 1));
          b = n;
        } else {
          a = 0;
          b = n;
        }
        if (a !== pa || b !== pb) break;
      }
    }
    if (out.length && times[k] - out[out.length - 1].t < VIBEY_MIN_GAP) return;
    out.push({ t, a, b });
    pa = a;
    pb = b;
  });
  return out;
}

/**
 * Builds the plan: each lyric line (cut to maxWords) becomes one segment with its effect; the
 * colour-swap steps are every word's (spaced) start, a fade block counting once.
 */
export function buildVibeyPlan(lines: LyricLine[], s: VibeyV1Settings, durationSec = 0, beats?: number[] | null): VibeyPlan {
  type Raw = { text: string; start: number; end: number; holdEnd?: number };
  const parts: Raw[][] = [];
  const sorted = (Array.isArray(lines) ? lines : []).filter((l) => l && typeof l.start === 'number' && Number.isFinite(l.start)).slice().sort((a, b) => a.start - b.start);
  for (const line of sorted) {
    let words: Raw[] = (Array.isArray(line.words) ? line.words : [])
      .filter((w) => w && typeof w.text === 'string' && w.text.trim() && Number.isFinite(w.start))
      .map((w) => ({
        text: w.text.trim(),
        start: w.start,
        end: Number.isFinite(w.sungEnd ?? w.end) ? ((w.sungEnd ?? w.end) as number) : w.start + 0.3,
        holdEnd: Number.isFinite(w.end) ? w.end : undefined,
      }));
    if (!words.length) {
      const toks = String(line.text || '').split(/\s+/).filter(Boolean);
      const span = Math.max(0.2, (Number.isFinite(line.end) ? line.end : line.start + 2) - line.start);
      words = toks.map((t, i) => ({ text: t, start: line.start + (span * i) / Math.max(1, toks.length), end: line.start + (span * (i + 1)) / Math.max(1, toks.length) }));
    }
    words.sort((a, b) => a.start - b.start);
    if (Number.isFinite(line.end) && words.length) {
      const last = words[words.length - 1];
      last.holdEnd = Math.max(last.holdEnd ?? Number.NEGATIVE_INFINITY, line.end);
    }
    for (const c of chunkWords(words, Math.max(3, s.maxWords))) if (c.length) parts.push(c);
  }

  // the director: which effect each part gets (seeded by the lyric itself + the style seed)
  const info: VibeyPartInfo[] = parts.map((ws, i) => {
    const prevEnd = i > 0 ? parts[i - 1][parts[i - 1].length - 1].end : Number.NEGATIVE_INFINITY;
    const next = parts[i + 1];
    const last = ws[ws.length - 1];
    const holdTo = Math.min(next ? next[0].start : Number.POSITIVE_INFINITY, Math.max(last.end + VIBEY_HOLD_SEC, last.holdEnd ?? Number.NEGATIVE_INFINITY));
    return {
      n: ws.length,
      start: ws[0].start,
      end: last.end,
      gapBefore: ws[0].start - prevEnd,
      gapAfter: next ? next[0].start - last.end : Number.POSITIVE_INFINITY,
      lastHold: holdTo - last.start,
      key: vibeyPartKey(ws.map((w) => w.text)),
      words: ws.map((w) => w.text),
      starts: ws.map((w) => w.start),
    };
  });
  const useBeats = s.audioCues && Array.isArray(beats) && beats.length > 4 ? beats : null;
  const weights: Record<string, number> = {};
  for (const e of VIBEY_EFFECTS) weights[e] = vibeyWeightOf(s, e);
  const lyricSeed = vibeyTextHash(info.map((p) => p.key).join('|'));
  const directions = vibeyDirect(info, {
    mode: s.director,
    only: s.director === 'custom' ? s.only : 'auto',
    weights,
    refMix: s.refMix,
    order: s.order,
    pins: s.pins,
    seed: (lyricSeed ^ Math.imul(s.seed + 1, 0x9e3779b1)) >>> 0,
    beats: useBeats,
  });

  const segs: VibeySeg[] = [];
  let lastReveal = Number.NEGATIVE_INFINITY;
  let italics = 0;
  let serifs = 0;
  let flashes = 0;
  let stretches = 0;
  let prevText = '';
  parts.forEach((ws, i) => {
    const effect = directions[i].effect;
    const norm = ws.map((w) => w.text.toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, '')).join(' ');
    const repeated = norm === prevText;
    prevText = norm;
    const words: VibeyWord[] = ws.map((w) => {
      const start = Math.max(w.start, lastReveal + VIBEY_MIN_GAP);
      lastReveal = start;
      return { text: w.text, start, end: Math.max(start + 0.05, w.end) };
    });
    if (!vibeySwapsEachWord(effect, s)) {
      // the block's words keep their own times (nothing swaps on them)
      words.forEach((w, j) => (w.start = j === 0 ? w.start : Math.max(ws[j].start, words[0].start)));
      lastReveal = words[0].start;
    }
    const last = ws[ws.length - 1];
    const seg: VibeySeg = {
      index: i,
      effect,
      words,
      start: words[0].start,
      until: Math.max(words[words.length - 1].end + VIBEY_HOLD_SEC, last.holdEnd ?? Number.NEGATIVE_INFINITY),
      reason: directions[i].reason,
      energy: directions[i].energy,
      lineEnd: last.holdEnd,
    };
    if (directions[i].pinned) seg.pinned = true;
    if (effect === 'caps') seg.flash = vibeyFlashWord(words.map((w) => w.text), words.map((w) => w.end - w.start));
    if (effect === 'stack') seg.rows = vibeyStackRows(words.map((w) => w.text));
    if (effect === 'italic') seg.alt = italics++;
    if (effect === 'words') {
      seg.caps = s.capsRepeat && repeated;
      // spread evenly rather than by chance: two of every three eligible words flash ("FIGHT",
      // "MAN", not "TONIGHT"); one in every (100 / stretch) eligible words stretch-snaps, the first
      // one included ("breaking")
      words.forEach((w, j) => {
        const letters = Array.from(w.text.replace(/[^\p{L}\p{N}]/gu, '')).length;
        const canFlash = j > 0 && letters >= 3 && (s.flashOn === 'all' || (s.flashOn === 'caps' && seg.caps === true));
        w.flash = canFlash && flashes++ % 3 !== 2;
        if (!w.flash && j > 0 && letters >= 5 && s.stretch > 0) w.stretch = stretches++ % Math.max(1, Math.round(100 / s.stretch)) === 0;
      });
    }
    if (effect === 'serif' || effect === 'redStutter') {
      words.forEach((w) => {
        const k = serifs++;
        w.entry = s.serifIn === 'mix' ? (k % 2 === 0 ? 'blur' : 'smear') : s.serifIn;
      });
    }
    if (effect === 'left' && s.sidePanel && words.length >= 4) words[words.length - 1].panel = true;
    if (effect === 'big') words.forEach((w, j) => (w.script = ws.length > 1 && vibeyHash(s.seed, i * 31 + j, 7) * 100 < s.scriptInBig));
    if (effect === 'script') words.forEach((w) => (w.script = true));
    segs.push(seg);
  });
  for (let i = 0; i < segs.length; i++) {
    const next = segs[i + 1];
    if (next) segs[i].until = Math.min(Math.max(segs[i].until, segs[i].start + 0.1), next.start);
    else if (durationSec > 0) segs[i].until = Math.max(segs[i].until, durationSec + 1);
  }
  // camera focus: zoom in when the line before was not a camera line, out when the next one is not
  for (let i = 0; i < segs.length; i++) {
    if (segs[i].effect !== 'camera') continue;
    segs[i].camIn = segs[i - 1]?.effect !== 'camera';
    segs[i].camOut = segs[i + 1]?.effect !== 'camera';
  }
  // letter stutter: the held last word steps through its letters (on the beats when known)
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (seg.effect !== 'stutter') continue;
    const w = seg.words[seg.words.length - 1];
    const end = Math.min(seg.until, w.start + 6);
    const gapAfter = (segs[i + 1]?.start ?? Number.POSITIVE_INFINITY) - w.end;
    if (gapAfter >= 0.6 && end - w.start > 1.2) seg.fadeFrom = Math.max(w.start + 0.6, end - 0.7);
    const stepEnd = (seg.fadeFrom ?? end) - 0.08;
    seg.stutter = vibeyStutterSteps(w.text, w.start, stepEnd, s.stutterSec, useBeats, s.seed + i * 13);
  }

  // held-word letter stutter beats (the last word, once it has been sung) and the left stack's wipe out
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (seg.effect === 'left' && seg.words.some((w) => w.panel) && segs[i + 1] && segs[i + 1].start - seg.until < 1e-6) {
      // the sweep ends with the line (reference: 10.30 s, the next line at 10.37 s), never before its last word has shown a while
      const lineEnd = Math.min(seg.until, Math.max(seg.lineEnd ?? seg.until, seg.words[seg.words.length - 1].start + 0.3));
      seg.wipe = lineEnd;
    }
    if (seg.effect !== 'redStutter') continue;
    const w = seg.words[seg.words.length - 1];
    const letters = Array.from(w.text.replace(/[^\p{L}\p{N}']/gu, '')).length;
    const beat = Math.max(0.1, s.redStutterSec);
    const beats: VibeyBeat[] = [];
    // reference: MAN lands at 19.67, the first beat at 20.53 (~0.86 s), then 6 beats ~0.3 s apart
    let t = w.start + Math.max(2 * beat, Math.min(Math.max(0.35, w.end - w.start), 0.86));
    for (let k = 0; k < 6 && t + 0.6 * beat < seg.until; k++, t += beat * (0.75 + 0.5 * vibeyHash(s.seed, seg.index, 61 + k))) {
      if (letters < 2) beats.push({ t, a: 0, b: Math.max(1, letters) });
      else {
        const len = 1 + Math.floor(vibeyHash(s.seed, seg.index * 13 + k, 67) * (letters - 1));
        const a = Math.floor(vibeyHash(s.seed, seg.index * 13 + k, 71) * (letters - len + 1));
        beats.push({ t, a, b: a + len });
      }
    }
    if (beats.length) seg.beats = beats;
  }

  // slides: the first N big words of the video, then (optionally) the first after a long pause
  let slid = 0;
  let prevUntil = Number.NEGATIVE_INFINITY;
  let gapArmed = false;
  for (const seg of segs) {
    if (s.slideAfterGapSec > 0 && seg.start - prevUntil >= s.slideAfterGapSec - 1e-6 && Number.isFinite(prevUntil)) gapArmed = true;
    prevUntil = seg.until;
    if (seg.effect !== 'big') continue;
    for (const w of seg.words) {
      if (w.script) continue;
      if (slid < s.slideWords || gapArmed) {
        w.slide = (slid % 4) as VibeySlideDir;
        slid++;
        gapArmed = false;
      }
    }
  }
  // script zoom-in
  let prevWasPlainBig = false;
  for (const seg of segs) {
    for (const w of seg.words) {
      const isScript = (seg.effect === 'big' || seg.effect === 'script') && Boolean(w.script);
      if (isScript) w.zoom = s.scriptZoom === 'always' || (s.scriptZoom === 'afterBig' && prevWasPlainBig);
      prevWasPlainBig = seg.effect === 'big' && !w.script;
    }
  }

  const steps: number[] = [];
  if (s.flipOnWords) {
    for (const seg of segs) {
      if (!vibeySwapsEachWord(seg.effect, s) || (s.lineHold && !VIBEY_WORD_EFFECTS.includes(seg.effect))) steps.push(seg.start);
      else for (const w of seg.words) steps.push(w.start);
      for (const st of seg.stutter ?? []) steps.push(st.t);
      for (const b of seg.beats ?? []) steps.push(b.t);
    }
  } else {
    for (const seg of segs) steps.push(seg.start);
  }
  steps.sort((a, b) => a - b);

  const first = segs[0]?.start ?? 0;
  const introEnd = s.intro && first >= (s.introAnim === 'zoomStar' ? 0.25 : VIBEY_INTRO_MIN_SEC) ? first : 0;
  return { segs, steps, introEnd };
}

/** Number of colour steps at or before t (binary search). */
export function vibeyStepCount(steps: number[], t: number): number {
  let lo = 0;
  let hi = steps.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (steps[m] <= t + 1e-9) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/** Is the background light at t? Before the first word it is the dark colour (the star covers to it). */
export function vibeyBgLight(plan: Pick<VibeyPlan, 'steps'>, s: Pick<VibeyV1Settings, 'startLight'>, t: number): boolean {
  const n = vibeyStepCount(plan.steps, t);
  if (n === 0) return false;
  return (n - 1) % 2 === 0 ? s.startLight : !s.startLight;
}

/** The segment on screen at t (-1 = none). */
export function vibeySegAt(plan: Pick<VibeyPlan, 'segs'>, t: number): number {
  const segs = plan.segs;
  let lo = 0;
  let hi = segs.length - 1;
  let found = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (segs[m].start <= t + 1e-9) {
      found = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  if (found < 0) return -1;
  return t < segs[found].until ? found : -1;
}

/** Index of the word on screen in a one-word-at-a-time segment (big / script / single), -1 = none yet. */
export function vibeyWordAt(seg: VibeySeg, t: number): number {
  let k = -1;
  for (let i = 0; i < seg.words.length; i++) if (seg.words[i].start <= t + 1e-9) k = i;
  return k;
}

/** Letters of a typing word shown at t: one every 1 / cps s, all of them by 70 % of the word. */
export function vibeyTypedLetters(word: Pick<VibeyWord, 'text' | 'start' | 'end'>, t: number, cps: number): number {
  const n = Array.from(word.text).length;
  if (t < word.start) return 0;
  const per = Math.min(1 / Math.max(1, cps), (Math.max(0.05, word.end - word.start) * 0.7) / Math.max(1, n));
  return Math.min(n, 1 + Math.floor((t - word.start) / per + 1e-6));
}

/** Continuous typed fraction of a word (0..1) at t, for smooth re-centring while it types. */
export function vibeyTypedFraction(word: Pick<VibeyWord, 'text' | 'start' | 'end'>, t: number, cps: number): number {
  const n = Array.from(word.text).length;
  if (t < word.start) return 0;
  const per = Math.min(1 / Math.max(1, cps), (Math.max(0.05, word.end - word.start) * 0.7) / Math.max(1, n));
  return clamp01((t - word.start) / (per * n) + 1 / Math.max(1, n));
}

// ---- layout (pure, with measured widths) -------------------------------------------------------------------

/** Font metrics of the bundled faces (fractions of the em, read from the font files). */
export const VIBEY_FONT = {
  big: { family: '"OPB Bebas Neue", "Bebas Neue", Impact, sans-serif', weight: 400, cap: 0.7 },
  line: { family: '"Onest", "Cadence Arial", Arial, sans-serif', weight: 800, asc: 0.708, desc: 0.243, tracking: -0.025 },
  italic: { family: '"VibeyV1 Italic", "Cadence Arial", Arial, sans-serif', weight: 700, asc: 0.725, desc: 0.208, tracking: -0.045, stroke: 0.035 },
  stack: { family: '"League Gothic", "Oswald", Impact, sans-serif', weight: 400, asc: 0.735, desc: 0.195, squeeze: 0.92 },
  single: { family: '"League Gothic", "Oswald", Impact, sans-serif', weight: 400, asc: 0.735, squeeze: 0.88 },
  fade: { family: '"VibeyV1 Fade", Georgia, serif', weight: 700, asc: 0.75, desc: 0.239, tracking: 0.035, wordGap: 0.2 },
  script: { asc: 0.621 },
} as const;

/** Script face for the setting. */
export function vibeyScriptFamily(f: VibeyScriptFont): string {
  if (typeof f === 'string' && f.startsWith('custom:')) return `"${f.slice(7).replace(/"/g, '')}", "Thunder Script", cursive`;
  if (f === 'allison') return '"Allison", "Thunder Script", cursive';
  if (f === 'sacramento') return '"Thunder1 Hand", "Thunder Script", cursive';
  return '"Thunder Script", "Italianno", cursive';
}

/**
 * Big word fit: cap height (px) and horizontal squeeze. Starts at bigSize % of H (scaled by `scale`)
 * and squeeze bigWidth %; a word too wide for 94 % of the frame is squeezed down to 85 % of that,
 * then shrunk. `natW` = the word's width at 1 px cap and no squeeze.
 */
export function vibeyBigFit(natW: number, W: number, H: number, s: Pick<VibeyV1Settings, 'bigSize' | 'bigWidth'>, scale = 1): { cap: number; sx: number } {
  let cap = (H * s.bigSize * scale) / 100;
  let sx = s.bigWidth / 100;
  const maxW = W * 0.94;
  const w = natW * cap * sx;
  if (w > maxW) {
    const sxMin = sx * 0.85;
    sx = Math.max(sxMin, (maxW / (natW * cap)));
    if (natW * cap * sx > maxW) cap = maxW / (natW * sx);
  }
  return { cap, sx };
}

/**
 * Wraps word widths into at most `maxRows` rows no wider than maxW: the fewest rows that fit, then
 * the most even split (least squared deviation from the mean row), never ending a row (but the last)
 * on a one-letter word ("all this / a - up in / my jeans", not "all this a / - up in").
 * `short[i]` marks those words. null = it does not fit. `strict`: a row ending on a short word is
 * never allowed (null instead); otherwise it is only the last resort.
 */
export function vibeyWrapRows(widths: number[], space: number, maxW: number, maxRows: number, short: boolean[] = [], strict = false): number[][] | null {
  const n = widths.length;
  if (!n) return [];
  if (widths.some((w) => w > maxW + 1e-6)) return null;
  const rowW = (a: number, b: number) => {
    let w = 0;
    for (let i = a; i < b; i++) w += widths[i] + (i > a ? space : 0);
    return w;
  };
  const total = rowW(0, n);
  for (let rows = Math.max(1, Math.ceil(total / maxW - 1e-9)); rows <= Math.min(maxRows, n); rows++) {
    const mean = total / rows;
    // best[k][i]: cost of putting words 0..i-1 into k rows
    const best: number[][] = Array.from({ length: rows + 1 }, () => new Array(n + 1).fill(Infinity));
    const from: number[][] = Array.from({ length: rows + 1 }, () => new Array(n + 1).fill(-1));
    best[0][0] = 0;
    for (let k = 1; k <= rows; k++) {
      for (let i = 1; i <= n; i++) {
        for (let a = k - 1; a < i; a++) {
          if (!Number.isFinite(best[k - 1][a])) continue;
          const w = rowW(a, i);
          if (w > maxW + 1e-6) continue;
          const isWidow = i < n && Boolean(short[i - 1]);
          if (strict && isWidow) continue;
          const widow = isWidow ? 1e9 : 0;
          const c = best[k - 1][a] + (w - mean) * (w - mean) + widow;
          if (c < best[k][i]) {
            best[k][i] = c;
            from[k][i] = a;
          }
        }
      }
    }
    if (!Number.isFinite(best[rows][n])) continue;
    const out: number[][] = [];
    let i = n;
    for (let k = rows; k > 0; k--) {
      const a = from[k][i];
      out.unshift(Array.from({ length: i - a }, (_, x) => a + x));
      i = a;
    }
    return out;
  }
  return null;
}

/** A one-letter word ("a", "i"): a fade row never ends on one. */
export function vibeyIsShortWord(text: string): boolean {
  return Array.from(text.replace(/[^\p{L}\p{N}]/gu, '')).length === 1 && /\p{L}/u.test(text);
}

/**
 * Lays out a fade block: word widths and the space in em (measured at 1 px = 1 em), the frame width,
 * the starting em in px and the most rows. Shrinks 8 % a step until the rows fit the wrap width
 * (min(0.86 W, 4.8 em), the reference wraps at ~4.6 em). A layout with no row ending on a one-letter
 * word wins when it costs at most 3 more steps than the first that fits at all, so a narrow (9:16)
 * frame shrinks a little rather than ending a row on "a" ("all this / a - up in / my jeans").
 */
export function vibeyFadeLayout(wEm: number[], spaceEm: number, W: number, em0: number, maxRows: number, short: boolean[] = [], minEm = 0): { em: number; rows: number[][] } {
  // `wrapEm`: the wrap width in em (the reference 4.8). Shrinking cannot help a line that is longer
  // than maxRows x wrapEm (widths and the wrap width shrink together), so such a line (or a long
  // word) gets a wider wrap instead of being shrunk to a sliver; never below the readable minimum.
  const fit = (strict: boolean, wrapEm: number) => {
    let em = em0;
    for (let tries = 0; tries < 24; tries++) {
      const rows = vibeyWrapRows(wEm.map((w) => w * em), spaceEm * em, Math.min(0.86 * W, wrapEm * em), maxRows, short, strict);
      if (rows) return { em, rows };
      em *= 0.92;
      if (em < minEm) break;
    }
    return null;
  };
  const best = (wrapEm: number) => {
    const soft = fit(false, wrapEm);
    if (!soft || !short.some(Boolean)) return soft;
    const strict = fit(true, wrapEm);
    return strict && strict.em >= soft.em * Math.pow(0.92, 3) - 1e-9 ? strict : soft;
  };
  // the reference wrap first (unchanged look for every line that fits it), then wider ones
  for (const wrapEm of VIBEY_FADE_WRAP_EM) {
    const r = best(wrapEm);
    if (r) return r;
  }
  // Still no fit at the readable minimum, even in the widest wrap (this used to end at 13 % of the
  // size, unreadable): keep the block's width fixed, shrink only down to the readable minimum, then
  // use more rows.
  const boxW = Math.min(0.86 * W, 4.8 * em0);
  const floor = Math.max(minEm, em0 * 0.5);
  for (let rows = maxRows; rows <= Math.max(maxRows, 6); rows++) {
    let em = em0;
    while (em >= floor - 1e-9) {
      const r = vibeyWrapRows(wEm.map((w) => w * em), spaceEm * em, boxW, rows, short, false) ?? vibeyWrapRows(wEm.map((w) => w * em), spaceEm * em, 0.9 * W, rows, short, false);
      if (r) return { em, rows: r };
      em *= 0.94;
    }
  }
  // a single word wider than the frame at the minimum: one word per row at the size that fits
  const widest = Math.max(...wEm, 1e-3);
  return { em: Math.max(minEm, Math.min(em0, (0.9 * W) / widest)), rows: wEm.map((_, i) => [i]) };
}

/** Fade wrap widths tried in turn (em): the reference 4.8, then wider, then the frame (0.86 W) only. */
export const VIBEY_FADE_WRAP_EM = [4.8, 5.6, 6.6, 8, Infinity] as const;

/**
 * Splits a line into two rows of about equal width (word indexes), never ending the first row on a
 * one-letter word when another split exists. Widths and the space in any one unit.
 */
export function vibeySplitTwo(widths: number[], space: number, short: boolean[] = []): number[][] {
  const n = widths.length;
  if (n < 2) return [widths.map((_, i) => i)];
  const total = widths.reduce((a, b) => a + b, 0) + space * (n - 1);
  let bestK = 1;
  let bestCost = Infinity;
  let left = 0;
  for (let k = 1; k < n; k++) {
    left += widths[k - 1] + (k > 1 ? space : 0);
    const right = total - left - space;
    const cost = Math.abs(left - right) + (short[k - 1] ? 1e9 : 0);
    if (cost < bestCost) {
      bestCost = cost;
      bestK = k;
    }
  }
  return [Array.from({ length: bestK }, (_, i) => i), Array.from({ length: n - bestK }, (_, i) => bestK + i)];
}

/**
 * Which row of a typed / italic line is on screen with "one row at a time": the last row whose first
 * word has landed (-1 = none yet). `rowStarts` = each row's first word start.
 */
export function vibeyRowAt(rowStarts: number[], t: number): number {
  let k = -1;
  for (let i = 0; i < rowStarts.length; i++) if (rowStarts[i] <= t + 1e-9) k = i;
  return k;
}

/** Tilt time (s) of the italic evx rows: as evxlyrics v1's turn, a little quicker for a single row. */
export const VIBEY_EVX_TILT_SEC = 0.9;

/**
 * Italic "evx" alternation: does row `row` of an italic line tilt? A line split into rows alternates
 * flat, tilted, flat...; a one-row line alternates with the italic lines before it (`alt`).
 */
export function vibeyItalicRowTilts(row: number, rows: number, alt: number): boolean {
  return rows > 1 ? row % 2 === 1 : alt % 2 === 1;
}

/**
 * The size unit of the lyric faces: the short side (the reference is 4:3), except in a portrait frame,
 * where it grows to 3/4 of the height so lines stay readable (they wrap into rows instead).
 */
export function vibeyFontPxScale(W: number, H: number): number {
  return Math.min(H, Math.max(W, H * 0.75));
}

/**
 * The smallest a lyric letter may be drawn once it has landed: its cap / ascender height at least
 * 5 % of the size unit (vibeyFontPxScale: 5 % of the height in 4:3 and 16:9, 3.75 % of the height
 * = 6.7 % of the width in 9:16). Every effect sizes itself to stay at or above this.
 */
export const VIBEY_MIN_TEXT = 0.05;
export function vibeyMinTextPx(W: number, H: number): number {
  return VIBEY_MIN_TEXT * vibeyFontPxScale(W, H);
}

/** Every face vibey v1 draws with (the preview, the library and the export wait for these). */
export const VIBEY_V1_FONT_LOADS: readonly string[] = [
  '400 96px "OPB Bebas Neue"',
  '400 96px "Thunder Script"',
  '800 48px "Onest"',
  '600 48px "Onest"',
  '700 48px "VibeyV1 Italic"',
  '400 96px "League Gothic"',
  '700 48px "VibeyV1 Fade"',
  // Random words (natlusmd): Arial Narrow where the device has it, else the bundled look-alike
  '400 96px "Liberation Sans Narrow"',
  '400 96px "VibeyV1 Serif"',
];

/** Font loads for a style's chosen script face (an uploaded one included). */
export function vibeyV1FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'vibeyV1'> | null | undefined): string[] {
  if (style?.animationStyle !== 'vibey-v1') return [];
  const s = vibeyV1Settings(style);
  const extra = s.scriptFont === 'allison' ? ['400 96px "Allison"'] : s.scriptFont === 'sacramento' ? ['400 96px "Thunder1 Hand"'] : s.scriptFont.startsWith('custom:') ? [`400 96px "${s.scriptFont.slice(7).replace(/"/g, '')}"`] : [];
  return [...VIBEY_V1_FONT_LOADS, ...extra];
}

// ---- word entries ------------------------------------------------------------------------------------------

export interface VibeyWordInPose {
  /** Offset in word heights. */
  dx: number;
  dy: number;
  scale: number;
  sx: number;
  sy: number;
  /** Radians. */
  rot: number;
  alpha: number;
  /** Blur, in word heights. */
  blur: number;
  /** Share of the word shown from the left (wipe), 1 = all. */
  reveal: number;
  /** Colour-split offset, in word heights (glitch). */
  split: number;
}

export const VIBEY_POSE_REST: VibeyWordInPose = { dx: 0, dy: 0, scale: 1, sx: 1, sy: 1, rot: 0, alpha: 1, blur: 0, reveal: 1, split: 0 };

/**
 * A word's pose `dt` seconds after it lands, for the chosen entry (`sec` long). Pure: the same time
 * gives the same pose; every entry is exactly at rest from `sec` on, and none moves before the word.
 * `n` = the word's own index (seeds the flicker and glitch).
 */
export function vibeyWordInAt(kind: VibeyWordIn | string, dt: number, sec: number, n = 0): VibeyWordInPose {
  if (kind === 'cut' || dt >= sec || dt < 0) return VIBEY_POSE_REST;
  const u = clamp01(dt / Math.max(0.01, sec));
  const out = (p: Partial<VibeyWordInPose>): VibeyWordInPose => ({ ...VIBEY_POSE_REST, ...p });
  const eo = 1 - Math.pow(1 - u, 3);
  switch (kind) {
    case 'fadeUp':
      return out({ dy: 0.25 * (1 - eo), alpha: smoothstep(u * 1.3) });
    case 'pop': {
      const k = 2.2;
      const v = u - 1;
      return out({ scale: Math.max(0, 1 + (k + 1) * v * v * v + k * v * v), alpha: smoothstep(u * 5) });
    }
    case 'blur':
      return out({ blur: 0.12 * (1 - eo), alpha: 0.6 * eo + 0.4 * smoothstep(u * 2), scale: 1.06 - 0.06 * eo });
    case 'zoomFar':
      return out({ scale: 0.15 + 0.85 * eo, alpha: smoothstep(u * 3) });
    case 'drop': {
      // ball bounce down into place (three hops)
      const n2 = 7.5625;
      const d = 2.75;
      let b: number;
      if (u < 1 / d) b = n2 * u * u;
      else if (u < 2 / d) b = n2 * (u - 1.5 / d) * (u - 1.5 / d) + 0.75;
      else if (u < 2.5 / d) b = n2 * (u - 2.25 / d) * (u - 2.25 / d) + 0.9375;
      else b = n2 * (u - 2.625 / d) * (u - 2.625 / d) + 0.984375;
      return out({ dy: -1.2 * (1 - b) });
    }
    case 'rise':
      return out({ dy: 1.1 * (1 - eo), reveal: 1, alpha: smoothstep(u * 2.5) });
    case 'spin':
      return out({ rot: -Math.PI * 0.9 * (1 - eo), scale: 0.3 + 0.7 * eo, alpha: smoothstep(u * 3) });
    case 'slideL':
      return out({ dx: -2.2 * (1 - eo), alpha: smoothstep(u * 3) });
    case 'slideR':
      return out({ dx: 2.2 * (1 - eo), alpha: smoothstep(u * 3) });
    case 'stretch': {
      // tall and thin, squashes past rest, settles
      const w = Math.exp(-5 * u) * Math.cos(u * 3 * Math.PI) * (1 - u);
      const sy = 1 + 0.55 * w;
      return out({ sy, sx: 1 / Math.max(0.4, sy) });
    }
    case 'elastic': {
      const c = (2 * Math.PI) / 3;
      const e = Math.pow(2, -10 * u) * Math.sin((u * 10 - 0.75) * c) + 1 - Math.pow(2, -10) * Math.sin(9.25 * c) * u;
      return out({ scale: Math.max(0, e) });
    }
    case 'flicker': {
      const f = Math.floor(dt * 30 + 1e-6);
      const on = vibeyHash(n + 1, 97, f) < 0.25 + 0.75 * u;
      return out({ alpha: on ? 1 : 0.12 });
    }
    case 'glitch': {
      const f = Math.floor(dt * 30 + 1e-6);
      const a = (1 - u) * 0.12;
      return out({ dx: (vibeyHash(n + 1, 101, f) - 0.5) * a, split: a * (0.5 + vibeyHash(n + 1, 103, f)), sx: 1 + (vibeyHash(n + 1, 107, f) - 0.5) * a });
    }
    case 'wipe':
      return out({ reveal: eo });
    default:
      return VIBEY_POSE_REST;
  }
}

// ---- Random words (natlusmd) ---------------------------------------------------------------------------------

/** Where a natlusmd-style word slides in from: 0 left, 1 right, 2 top, 3 bottom. */
export type VibeyNatDir = 0 | 1 | 2 | 3;

/** px at 720p a word starts away from its spot at Movement 100 (it then settles, no bounce). */
export const VIBEY_NAT_SLIDE_PX = 46;
/** Seconds a word takes to settle into its spot. */
export const VIBEY_NAT_SLIDE_SEC = 0.42;
/** Seconds a word takes to fade up. */
export const VIBEY_NAT_FADE_SEC = 0.12;
/** The whole cluster glides together at this many px/s at 720p (natlusmd v1's ~11 px/s). */
export const VIBEY_NAT_GLIDE = 11;

/**
 * Direction a word of a random-words line slides in from: random per word (seeded), never the same
 * as the word before, so the line reads as words arriving from every side.
 */
export function vibeyNatDir(seed: number, seg: number, word: number): VibeyNatDir {
  const pick = (w: number) => Math.floor(vibeyHash(seed, seg * 977 + w, 431) * 4) as VibeyNatDir;
  // walk the line from its first word so a word is compared with the side the word before really took
  let prev = pick(0);
  for (let w = 1; w <= word; w++) {
    const d = pick(w);
    prev = d !== prev ? d : (((d + 1 + Math.floor(vibeyHash(seed, seg * 977 + w, 433) * 3)) % 4) as VibeyNatDir);
  }
  return prev;
}

/**
 * Offset (px at 720p) of a word `age` s after it was sung: it starts VIBEY_NAT_SLIDE_PX out on its
 * side and eases onto its spot (quintic ease-out: fast start, long soft landing, no stop).
 */
export function vibeyNatSlide(dir: VibeyNatDir, age: number, drift: number): { dx: number; dy: number } {
  if (age < 0) return { dx: 0, dy: 0 };
  const k = Math.min(1, age / VIBEY_NAT_SLIDE_SEC);
  const d = VIBEY_NAT_SLIDE_PX * (drift / 100) * Math.pow(1 - k, 4);
  return dir === 0 ? { dx: -d || 0, dy: 0 } : dir === 1 ? { dx: d, dy: 0 } : dir === 2 ? { dx: 0, dy: -d || 0 } : { dx: 0, dy: d };
}

/** The cluster's glide never goes further than this (px at 720p at Movement 100): the safe area keeps that much room. */
export const VIBEY_NAT_GLIDE_MAX = 26;

/**
 * The cluster's shared glide (px at 720p) `age` s into the line: one seeded direction (sideways 3
 * lines in 4) for the whole line, so the words keep their spacing; ~11 px/s at first (natlusmd v1),
 * easing off so it never travels more than VIBEY_NAT_GLIDE_MAX (the layout keeps that room free).
 */
export function vibeyNatGlide(seed: number, seg: number, age: number, drift: number): { dx: number; dy: number } {
  const a = Math.max(0, age);
  const cap = (VIBEY_NAT_GLIDE_MAX * Math.max(0, drift)) / 100;
  const dist = cap > 0 ? cap * Math.tanh((a * VIBEY_NAT_GLIDE) / VIBEY_NAT_GLIDE_MAX) : 0;
  const horiz = vibeyHash(seed, seg, 441) < 0.75;
  const sign = vibeyHash(seed, seg, 443) < 0.5 ? -1 : 1;
  const v = sign * dist || 0; // never -0
  return horiz ? { dx: v, dy: 0 } : { dx: 0, dy: v };
}

/**
 * Size unit of the random words: natlusmd v1's (the height of a 16:9 frame); in a portrait frame it
 * grows to 42 % of the height so the words fill the tall frame and stay readable.
 */
export function vibeyNatUnit(W: number, H: number): number {
  return Math.min(H, Math.max(W * 0.5625, H * 0.42));
}

/** A placed word of a random-words line (frame px, glide and slide not applied). */
export interface VibeyNatBox {
  word: number;
  text: string;
  /** Font px. */
  px: number;
  /** Left of the text and its baseline. */
  x: number;
  y: number;
  w: number;
  /** Ink above / below the baseline. */
  asc: number;
  desc: number;
  /** Side it slides in from. */
  dir: VibeyNatDir;
}

export interface VibeyNatLayout {
  boxes: VibeyNatBox[];
  /** The safe area every settled word sits inside (frame px). */
  safe: { x0: number; y0: number; x1: number; y1: number };
  /** Size factor the layout settled on (1 = the wanted sizes; smaller when the line had to shrink to fit). */
  k: number;
}

/** Ascent / descent per em of Arial Narrow (natlusStyle's NAT_ASC / NAT_XH / NAT_DESC). */
const NAT_A = 0.73;
const NAT_X = 0.519;
const NAT_D = 0.21;
/** Safe-area margins (fraction of the width / height) before the glide room. */
export const VIBEY_NAT_SAFE_X = 0.07;
export const VIBEY_NAT_SAFE_Y = 0.08;
/** Clear gap between two words, x the smaller word's px. */
export const VIBEY_NAT_GAP = 0.14;

const NAT_SMALL = new Set(
  "a an the and or but so of to in on at by for with from up is am are was were be i i'm im me my it it's its we you your our us he she his her they them this that as if oh just no not do".split(' ')
);

/**
 * Relative size of a word (1 = a big word), natlusmd v1's contrast: small function words ~0.35-0.5,
 * "I" ~0.55, content words 0.6-1.15 (seeded, so some are big and some small), the last a touch bigger.
 */
export function vibeyNatWordScale(text: string, seed: number, seg: number, i: number, isLast: boolean): number {
  const bare = text.toLowerCase().replace(/[\u2019`]/g, "'").replace(/[^\p{L}\p{N}']/gu, '');
  const letters = Array.from(bare.replace(/'/g, '')).length;
  const j = vibeyHash(seed, seg * 37 + i, 701);
  if (bare === 'i') return 0.5 + 0.12 * j;
  if (NAT_SMALL.has(bare)) return 0.34 + 0.18 * j;
  let f = 1 - 0.045 * Math.max(0, letters - 4);
  f = Math.min(1, Math.max(0.6, f));
  f *= 0.56 + 0.64 * j;
  if (isLast) f *= 1.1;
  return Math.min(1.15, Math.max(0.45, f));
}

/** Where the word sits when it starts its slide (its settled box moved `d` px towards its side). */
function natSlideStart(b: Pick<VibeyNatBox, 'x' | 'y' | 'dir'>, d: number): { x: number; y: number } {
  return b.dir === 0 ? { x: b.x - d, y: b.y } : b.dir === 1 ? { x: b.x + d, y: b.y } : b.dir === 2 ? { x: b.x, y: b.y - d } : { x: b.x, y: b.y + d };
}

/** Do two word boxes come closer than `gap` px? */
export function vibeyNatOverlap(a: Pick<VibeyNatBox, 'x' | 'y' | 'w' | 'asc' | 'desc'>, b: Pick<VibeyNatBox, 'x' | 'y' | 'w' | 'asc' | 'desc'>, gap = 0): boolean {
  return a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y - a.asc < b.y + b.desc + gap && b.y - b.asc < a.y + a.desc + gap;
}

/**
 * natlusmd v1 for one vibey line: every word gets its own size (big and small words mixed, never
 * under the readable minimum) and the best of many seeded random spots: inside the safe area (with
 * room for the glide), never overlapping or touching another word (also not while it slides in past
 * the words already there), spread out but held together around the middle. When a line will not
 * fit, all its words shrink a step and it is laid out again; at the smallest size the words fall back
 * to rows. Pure: the text measurer is passed in, so the preview and the export get the same layout.
 */
export function vibeyNatLayout(
  texts: readonly string[],
  o: { W: number; H: number; seed: number; seg: number; size: number; spread: number; drift: number; minPx: number; cy?: number; measure: (text: string, px: number) => number }
): VibeyNatLayout {
  const { W, H, seed, seg, measure } = o;
  const u = vibeyNatUnit(W, H);
  const k720 = u / 720;
  const glide = VIBEY_NAT_GLIDE_MAX * (Math.max(0, o.drift) / 100) * k720;
  const slide = VIBEY_NAT_SLIDE_PX * (Math.max(0, o.drift) / 100) * k720;
  const safe = {
    x0: W * VIBEY_NAT_SAFE_X + glide,
    x1: W * (1 - VIBEY_NAT_SAFE_X) - glide,
    y0: H * VIBEY_NAT_SAFE_Y + glide,
    y1: H * (1 - VIBEY_NAT_SAFE_Y) - glide,
  };
  const n = texts.length;
  if (!n) return { boxes: [], safe, k: 1 };
  // natlusmd v1: a big word is 25 % of the unit; short lines are set bigger
  const boost = n <= 1 ? 1.4 : n === 2 ? 1.3 : n === 3 ? 1.12 : 1;
  const big = (183 / 720) * u * (o.size / 100) * boost;
  const want = texts.map((t, i) => big * vibeyNatWordScale(t, seed, seg, i, i === n - 1 && n > 1));
  const minPx = Math.max(1, o.minPx);
  const spread = Math.max(0.6, Math.min(1.6, o.spread / 100));
  const cx = (safe.x0 + safe.x1) / 2;
  const cy = Math.max(safe.y0, Math.min(safe.y1, o.cy ?? H / 2));
  const mk = (i: number, px: number): VibeyNatBox => {
    const t = texts[i];
    return {
      word: i,
      text: t,
      px,
      x: 0,
      y: 0,
      w: measure(t, px),
      asc: px * (/[A-Zbdfhklt0-9'\u2019?!]/.test(t) ? NAT_A : NAT_X),
      desc: px * (/[gjpqy,;]/.test(t) ? NAT_D : 0.02),
      dir: vibeyNatDir(seed, seg, i),
    };
  };
  const inSafe = (b: VibeyNatBox) => b.x >= safe.x0 - 1e-6 && b.x + b.w <= safe.x1 + 1e-6 && b.y - b.asc >= safe.y0 - 1e-6 && b.y + b.desc <= safe.y1 + 1e-6;
  const inFrame = (b: VibeyNatBox) => b.x >= 0 && b.x + b.w <= W && b.y - b.asc >= 0 && b.y + b.desc <= H;
  const tries = 64;
  const place = (k: number): VibeyNatBox[] | null => {
    const out: VibeyNatBox[] = [];
    for (let i = 0; i < n; i++) {
      const b = mk(i, Math.max(minPx, want[i] * k));
      const spanX = safe.x1 - safe.x0 - b.w;
      const spanY = safe.y1 - safe.y0 - b.asc - b.desc;
      if (spanX < 0 || spanY < 0) return null;
      let best: { x: number; y: number; score: number } | null = null;
      for (let c = 0; c < tries; c++) {
        const x = safe.x0 + vibeyHash(seed, seg * 4099 + i * 131 + c, 761) * spanX;
        const y = safe.y0 + b.asc + vibeyHash(seed, seg * 4099 + i * 131 + c, 762) * spanY;
        const cand = { ...b, x, y };
        // never touching a word already there, and not crossing one while it slides in
        const gapOf = (o2: VibeyNatBox) => VIBEY_NAT_GAP * Math.min(cand.px, o2.px) * spread;
        if (out.some((o2) => vibeyNatOverlap(cand, o2, gapOf(o2)))) continue;
        const st = { ...cand, ...natSlideStart(cand, slide) };
        if (!inFrame(st) || out.some((o2) => vibeyNatOverlap(st, o2, 0))) continue;
        // score: clear of the others (spread out, capped so words do not run to the corners), held
        // around the middle, the next word not too far from the one before (it reads as a phrase)
        let clear = Infinity;
        for (const o2 of out) {
          const dx = Math.max(0, o2.x - (x + cand.w), x - (o2.x + o2.w));
          const dy = Math.max(0, o2.y - o2.asc - (y + cand.desc), y - cand.asc - (o2.y + o2.desc));
          clear = Math.min(clear, Math.hypot(dx, dy));
        }
        const cap = 0.55 * big * spread;
        const clearScore = out.length ? Math.min(clear, cap) / cap : 1;
        const mx = x + cand.w / 2;
        const my = y - cand.asc / 2;
        const centre = Math.hypot((mx - cx) / (safe.x1 - safe.x0), (my - cy) / (safe.y1 - safe.y0));
        const prev = out[i - 1];
        const near = prev ? Math.hypot((mx - (prev.x + prev.w / 2)) / W, (my - (prev.y - prev.asc / 2)) / H) : 0;
        const score = clearScore * 1.2 - centre * (1.4 / spread) - near * 0.5 + 0.15 * vibeyHash(seed, seg * 4099 + i * 131 + c, 763);
        if (!best || score > best.score) best = { x, y, score };
      }
      if (!best) return null;
      b.x = best.x;
      b.y = best.y;
      out.push(b);
    }
    return out;
  };
  let k = 1;
  for (let step = 0; step < 14; step++) {
    const got = place(k);
    if (got) return { boxes: got, safe, k };
    if (Math.max(...want) * k <= minPx) break;
    k *= 0.88;
  }
  // fallback: rows (left to right, top to bottom), shrunk until they fit the safe area
  for (let kk = k; kk > 0.05; kk *= 0.9) {
    const boxes = texts.map((_, i) => mk(i, Math.max(minPx * Math.min(1, kk / k), want[i] * kk)));
    const rows: VibeyNatBox[][] = [[]];
    let x = 0;
    for (const b of boxes) {
      const row = rows[rows.length - 1];
      const gap = row.length ? VIBEY_NAT_GAP * 2 * Math.min(b.px, row[row.length - 1].px) : 0;
      if (row.length && x + gap + b.w > safe.x1 - safe.x0) {
        rows.push([b]);
        x = b.w;
      } else {
        x += gap + b.w;
        row.push(b);
      }
    }
    const heights = rows.map((r) => ({ asc: Math.max(...r.map((b) => b.asc)), desc: Math.max(...r.map((b) => b.desc)), gap: 0.25 * Math.max(...r.map((b) => b.px)) }));
    const total = heights.reduce((a, h, i) => a + h.asc + h.desc + (i ? h.gap : 0), 0);
    const widest = Math.max(...rows.map((r) => r.reduce((a, b, j) => a + b.w + (j ? VIBEY_NAT_GAP * 2 * Math.min(b.px, r[j - 1].px) : 0), 0)));
    if (total > safe.y1 - safe.y0 || widest > safe.x1 - safe.x0) continue;
    let y = cy - total / 2;
    rows.forEach((r, ri) => {
      const h = heights[ri];
      if (ri) y += h.gap;
      const rw = r.reduce((a, b, j) => a + b.w + (j ? VIBEY_NAT_GAP * 2 * Math.min(b.px, r[j - 1].px) : 0), 0);
      let xx = cx - rw / 2;
      r.forEach((b, j) => {
        if (j) xx += VIBEY_NAT_GAP * 2 * Math.min(b.px, r[j - 1].px);
        b.x = xx;
        b.y = y + h.asc;
        xx += b.w;
      });
      y += h.asc + h.desc;
    });
    const top = Math.max(safe.y0, Math.min(rows[0][0].y - heights[0].asc, safe.y1 - total)) - (rows[0][0].y - heights[0].asc);
    for (const b of boxes) b.y += top;
    return { boxes, safe, k: kk };
  }
  return { boxes: texts.map((_, i) => mk(i, minPx)), safe, k: 0 };
}

/** Strength of the blurred echo copies (natlusmd v1 uses 0.75 on a compact cluster; the spread words here would read through that). */
export const VIBEY_NAT_ECHO_ALPHA = 0.4;
/** Echo blur, x natlusmd v1's (the words are spread wider here, so the copies stay softer). */
export const VIBEY_NAT_ECHO_BLUR_K = 2.5;

/** Seconds a random-words word takes to fade up (natlusmd v1's fadeMs 160, smooth slide entry). */
export const VIBEY_NAT_IN_SEC = 0.16;

/** One word of a random-words line at time t: whether it shows, how much, and where (frame px). */
export interface VibeyNatWordState {
  word: number;
  visible: boolean;
  alpha: number;
  /** Left / baseline with the glide and the slide applied. */
  x: number;
  y: number;
  px: number;
  /** Long words come in by syllables: letters of the word showing (all when not split), and the second chunk's alpha. */
  head: number;
  tailAlpha: number;
}

/**
 * Every word of a random-words line at time t (pure, preview == export): a word shows from its start
 * until the line ends (all the words of the line stay), fades up over VIBEY_NAT_IN_SEC while it slides
 * in from its side, and the whole cluster glides together. Long words come in by syllables
 * ("cour" -> "courtney"), timed like natlusmd v1.
 */
export function vibeyNatFrame(
  lay: VibeyNatLayout,
  words: readonly Pick<VibeyWord, 'start' | 'end'>[],
  t: number,
  o: { seed: number; seg: number; segStart: number; until: number; drift: number; k720: number; syllables: boolean; splitAt?: (text: string, start: number, end: number) => { delay: number; split: number } }
): VibeyNatWordState[] {
  const glide = vibeyNatGlide(o.seed, o.seg, t - o.segStart, o.drift);
  const live = t >= o.segStart && t < o.until;
  return lay.boxes.map((b) => {
    const w = words[b.word];
    const age = w ? t - w.start : -1;
    const visible = live && !!w && age >= 0;
    const alpha = visible ? smoothstep(age / VIBEY_NAT_IN_SEC) : 0;
    const sl = vibeyNatSlide(b.dir, Math.max(0, age), o.drift);
    let head = Array.from(b.text).length;
    let tailAlpha = 1;
    if (visible && o.syllables && o.splitAt && w) {
      const sp = o.splitAt(b.text, w.start, w.end);
      if (sp.delay > 0 && sp.split > 0) {
        const a2 = age - sp.delay;
        if (a2 < VIBEY_NAT_IN_SEC) {
          head = sp.split;
          tailAlpha = a2 < 0 ? 0 : smoothstep(a2 / VIBEY_NAT_IN_SEC);
        }
      }
    }
    return {
      word: b.word,
      visible,
      alpha,
      x: b.x + (glide.dx + sl.dx) * o.k720,
      y: b.y + (glide.dy + sl.dy) * o.k720,
      px: b.px,
      head,
      tailAlpha,
    };
  });
}

// ---- Camera focus --------------------------------------------------------------------------------------------

/** A word the camera can focus on: its centre (frame px with the camera at rest), when it is sung, and the most zoom that keeps it on screen. */
export interface VibeyCamPoint {
  x: number;
  y: number;
  start: number;
  maxZoom: number;
}

/** smootherstep (C2): the camera never jerks when it starts or stops. */
export function vibeySmoother(u: number): number {
  const x = clamp01(u);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/**
 * The virtual camera at time `t` of a camera-focus line: the point it centres (`x`, `y`, frame px)
 * and its zoom (`zoom`, 1 = at rest). It glides to each next word so it arrives as the word is sung
 * (leaving 40 % of the glide before the word's start), zooms in over 1.4 glides at the line's start
 * (`camIn`) and eases back out to the whole frame over `outSec` before the line ends (`camOut`).
 * Frame point p shows at  C + (p - focus) * zoom, with focus = C + (target - C) * focusAmount, so a
 * zoom of 1 is exactly the plain layout. Pure in time (preview == export).
 */
export function vibeyCameraAt(
  pts: readonly VibeyCamPoint[],
  t: number,
  seg: { start: number; until: number; camIn?: boolean; camOut?: boolean },
  o: { zoom: number; panSec: number; outSec: number; W: number; H: number; cy?: number }
): { x: number; y: number; zoom: number; focus: number } {
  const C = { x: o.W / 2, y: o.cy ?? o.H / 2 };
  if (!pts.length) return { x: C.x, y: C.y, zoom: 1, focus: 0 };
  const pan = Math.max(0.05, o.panSec);
  const lead = 0.4 * pan;
  // which word the camera is heading for, and how far along the glide it is
  let k = 0;
  for (let i = 1; i < pts.length; i++) if (t >= pts[i].start - lead) k = i;
  const from = pts[Math.max(0, k - 1)];
  const to = pts[k];
  const u = k === 0 ? 1 : vibeySmoother((t - (to.start - lead)) / pan);
  const tx = from.x + (to.x - from.x) * u;
  const ty = from.y + (to.y - from.y) * u;
  const zWant = Math.max(1, Math.min(o.zoom, from.maxZoom + (to.maxZoom - from.maxZoom) * u));
  // focus amount: in at the start, out at the end
  let f = 1;
  if (seg.camIn !== false) f = Math.min(f, vibeySmoother((t - seg.start + 0.1 * pan) / (1.4 * pan)));
  if (seg.camOut !== false) {
    const out = Math.max(0.05, o.outSec);
    f = Math.min(f, vibeySmoother((seg.until - t) / out));
  }
  const zoom = 1 + (zWant - 1) * f;
  return { x: C.x + (tx - C.x) * f, y: C.y + (ty - C.y) * f, zoom, focus: f };
}

// ---- red / black reference effects (clip 1000032824, 720x405 inside a 720x1280 frame, 30 fps) --------------
//
// Measured frame by frame (sizes are fractions of the 405 px picture height H unless said otherwise):
//  - Background 96 / 22 (red channel), text 23 on red and ~92 on black; a frame-to-frame flicker of
//    the red (90..101). Intro: an upright regular five-point star (inner radius 0.38) on black, tip
//    radius 55 px at the first frame, growing 1.1x, 1.4x, then ~1.3x a frame until it covers the
//    frame in red at 0.37 s; the first word fades in at 0.47 s.
//  - WORD-BY-WORD LINE: a small bold grotesk (Arial / Helvetica Bold look) centred at 0.53 H,
//    ascender 0.08 H, words landing one by one (the first fading in over 0.1 s); "breaking" lands
//    stretched ~7x tall for two frames, then snaps. A repeated line comes back in CAPS and two of its
//    words flash for ONE frame as a giant condensed serif word on the other colour ("FIGHT", "MAN").
//    The colours hold through the line. Short lines set bigger ("i see", ascender 0.23 H).
//  - OUTLINE + FILLED: "DISHES" outline-only (stroke 0.009 H), cap 0.35 H, centred at 0.30 H; then
//    "BREAKING" filled, cap 0.47 H under it, coming down with a vertical smear (2-3 frames); then a
//    band across the middle (0.39..0.62 H, dark, thin red rules drawing in from the left in 2 frames)
//    with the next word sliding in from the left, blurred, in 3 frames.
//  - SCATTERED WORDS: "i'm / breaking / dishes / up / in / here" one at a time, each alone where it
//    sits in the line laid across ~75 % of the width (centres 0.15 .. 0.80 W), colours swapping on
//    every word.
//  - BIG SERIF WORDS: heavy condensed serif capitals (Abril Fatface squeezed to ~55 %), cap 0.70 H,
//    centred at 0.49 H, at most ~0.9 W wide; in by a blur + small zoom (0.8 -> 1, 4 frames, "ALL") or
//    a vertical smear dropping from above (5 frames, "NIGHT"), colours swapping per word.
//  - LEFT STACK: soft bold serif rows from the top left ("I ain't / gon / STOP"), words fading in
//    (0.2 s), a later row rising in blurred, the last row in CAPS ~1.9x; the final word ("until") turned
//    90° in a dark panel (the right 18 %) sliding in from the right with a smear (4 frames); at the
//    end the panel sweeps across the whole frame (3 frames) into the next line.
//  - LETTER STUTTER: a held word ("MAN") cuts to parts of itself ("A", "MA", "A", "AN") every ~0.3 s,
//    re-centred, colours swapping each beat. Ends by fading to black over the last 1.7 s.

/** Duration of the one-frame flash and the stretch-snap (s). */
export const VIBEY_FLASH_SEC = 1 / 30;
export const VIBEY_STRETCH_SEC = 2 / 30;

/** Vertical stretch of a "stretch-snap" word dt s after it lands (1 = at rest). */
export function vibeyStretchAt(dt: number): number {
  if (dt < 0 || dt >= VIBEY_STRETCH_SEC) return 1;
  // reference "breaking": about 12x tall about its middle, top at the frame's top edge
  return dt < VIBEY_STRETCH_SEC / 2 ? 12 : 11;
}

/** Word fade-in (0..1) of the word-by-word line; the first word only (later words cut in). */
export function vibeyWordsAlpha(dt: number, sec: number): number {
  if (dt < 0) return 0;
  if (sec <= 0 || dt >= sec) return 1;
  return smoothstep(dt / sec);
}

export interface VibeySerifPose {
  /** Offset (fraction of the frame height) and scale. */
  dy: number;
  scale: number;
  /** Gaussian blur as a fraction of the cap height. */
  blur: number;
  /** Vertical smear: the word is drawn from dy to dy + smear (fraction of the frame height). */
  smear: number;
}

/**
 * Big serif word entry `dt` s after it lands. blur: from 0.8x and blurred to sharp (ALL: 0.78, 0.95,
 * 1.02, 1 with blur 6, 5, 3, 0 px at a 282 px cap); smear: dropping from about one frame height
 * above, the motion smeared over the last frame (NIGHT: top third smeared, then most of the word,
 * then sharp by the 5th frame). Exactly at rest from `sec` on.
 */
export function vibeySerifEntry(kind: 'blur' | 'smear' | 'cut', dt: number, sec: number): VibeySerifPose {
  const rest = { dy: 0, scale: 1, blur: 0, smear: 0 };
  if (kind === 'cut' || dt < 0 || dt >= sec) return rest;
  const u = clamp01(dt / Math.max(0.02, sec));
  if (kind === 'blur') {
    const e = 1 - Math.pow(1 - u, 2.2);
    return { dy: 0, scale: 0.78 + 0.22 * e + 0.05 * Math.sin(Math.PI * e) * (1 - u), blur: 0.024 * Math.pow(1 - u, 1.3), smear: 0 };
  }
  // smear: the word comes down from 0.45 H above (bottom edge at 0.40 / 0.62 / 0.82 H on its first
  // three frames, NIGHT) trailing a long streak up towards the top of the frame
  const k = 1 - u;
  return { dy: -0.45 * k * k, scale: 1, blur: 0, smear: 0.6 * Math.pow(k, 1.3) };
}

/** Banner (outline + filled): rule reveal 0..1 and the word's slide offset (fraction of W) at dt s. */
export function vibeyBannerAt(dt: number): { rules: number; dx: number; smear: number } {
  if (dt < 0) return { rules: 0, dx: -1, smear: 0 };
  const r = clamp01(dt / (2 / 30));
  const u = clamp01(dt / 0.09);
  const pos = (x: number) => -0.45 * Math.pow(1 - clamp01(x), 2.6);
  const prev = pos(u - 1 / 30 / 0.09);
  return { rules: 1 - Math.pow(1 - r, 2), dx: u >= 1 ? 0 : pos(u), smear: u >= 1 ? 0 : Math.max(0, pos(u) - prev) };
}

/** Side panel slide (fraction of the panel width still off-screen) and smear, dt s after the word. */
export function vibeyPanelAt(dt: number): { off: number; smear: number } {
  if (dt < 0) return { off: 1, smear: 0 };
  const pos = (x: number) => Math.pow(1 - clamp01(x / 0.13), 2.3);
  return { off: pos(dt), smear: dt >= 0.13 ? 0 : Math.max(0, pos(dt - 1 / 30) - pos(dt)) };
}

/** The panel's sweep across the frame in the last 0.1 s of a left stack (0 = not yet, 1 = covers). */
export const VIBEY_WIPE_SEC = 0.13;
export function vibeyWipeAt(t: number, until: number): number {
  const u = (t - (until - VIBEY_WIPE_SEC)) / VIBEY_WIPE_SEC;
  return u <= 0 ? 0 : u >= 1 ? 1 : u * u;
}

/**
 * Left stack rows: a 1-2 letter word joins the next ("I ain't"), the others one per row; at most
 * `maxRows` rows (4, the reference; later words join the last rows). The renderer allows more rows
 * when a long line would otherwise go below the readable minimum. The side-panel word is left out. Returns word indexes per
 * row; the last row is the big CAPS row.
 */
export function vibeyLeftRows(words: string[], panel: boolean, maxRows = 4): number[][] {
  const n = panel ? words.length - 1 : words.length;
  const len = (w: string) => Array.from(w.replace(/[^\p{L}\p{N}']/gu, '')).length;
  const rows: number[][] = [];
  for (let i = 0; i < n; i++) {
    const cur = rows[rows.length - 1];
    if (cur && cur.length === 1 && len(words[cur[0]]) <= 2 && i < n - 1) cur.push(i);
    else rows.push([i]);
  }
  while (rows.length > Math.max(2, maxRows)) {
    // merge the shortest neighbouring pair (never into the last, big row)
    let best = 0;
    let bestW = Infinity;
    for (let r = 0; r < rows.length - 2; r++) {
      const w = [...rows[r], ...rows[r + 1]].reduce((a, i) => a + len(words[i]) + 1, 0);
      if (w < bestW) {
        bestW = w;
        best = r;
      }
    }
    rows.splice(best, 2, [...rows[best], ...rows[best + 1]]);
  }
  return rows;
}

/** Brightness kept by the ending fade at t (1 = none), over the last `sec` s of the video. */
export function vibeyOutroAt(t: number, durationSec: number, sec: number): number {
  if (sec <= 0 || durationSec <= 0) return 1;
  const end = durationSec - 0.1;
  return clamp01((end - t) / sec);
}

/** The stutter beat on screen at t (-1 = the whole word). */
export function vibeyBeatAt(beats: VibeyBeat[] | undefined, t: number): number {
  if (!beats) return -1;
  let k = -1;
  for (let i = 0; i < beats.length; i++) if (beats[i].t <= t + 1e-9) k = i;
  return k;
}

// ---- presets (Effects picker) --------------------------------------------------------------------------------

export interface VibeyPreset {
  id: string;
  label: string;
  hint: string;
  patch: Partial<VibeyV1Settings>;
}

/** Everything else of the reference look switched off, keeping the given effects on. */
const onlyOn = (ids: VibeyEffect[]): string[] => VIBEY_EFFECTS.filter((e) => !ids.includes(e));

export const VIBEY_PRESETS: VibeyPreset[] = [
  { id: 'default', label: 'Full mix (default)', hint: 'Every effect, picked per line.', patch: {} },
  { id: 'original', label: 'vibey original', hint: 'The first reference: espresso / greige, big, script, typed, stacks, fades.', patch: { fxOff: onlyOn([...VIBEY_ORIG_EFFECTS]) } },
  {
    id: 'red',
    label: 'Red night (red / black video)',
    hint: 'The red / black reference: star zoom, word-by-word lines, outline + filled serif, scattered words, left stack, held-word stutter, in turn.',
    patch: {
      combo: 'blood-black',
      startLight: true,
      lineHold: true,
      introAnim: 'zoomStar',
      introSymbols: ['star5sharp'],
      introSec: 0.46,
      flicker: 300,
      fxOff: onlyOn([...VIBEY_RED_EFFECTS]),
      director: 'custom',
      order: ['words', 'redOutline', 'walk', 'serif', 'left', 'words', 'serif', 'words', 'words', 'words', 'redStutter'],
      outroSec: 1.7,
      maxWords: 8,
    },
  },
  {
    id: 'bold',
    label: 'Big & bold',
    hint: 'Only giant words: big, serif, script, slam, both outline looks and both stutters.',
    patch: { fxOff: onlyOn(['big', 'serif', 'script', 'slam', 'outline', 'redOutline', 'stutter', 'redStutter']) },
  },
  {
    id: 'lines',
    label: 'Calm lines',
    hint: 'Whole lines only: word-by-word, word build, typed, italic and fading rows, no colour swap per word.',
    patch: { fxOff: onlyOn(['words', 'build', 'type', 'italic', 'fade']), lineHold: true, flicker: 30 },
  },
  { id: 'words', label: 'One word at a time', hint: 'Scattered, single, big and serif words, swapping colours on every word.', patch: { fxOff: onlyOn(['walk', 'scatter', 'single', 'big', 'serif']) } },
];

/** Settings kept when a preset or Reset is applied (what the user typed or uploaded). */
const KEEP: Array<keyof VibeyV1Settings> = ['wmText', 'wmShow', 'wmSize', 'scriptFont', 'pins'];

/** The settings with a preset applied: every effect setting back to the defaults, then the preset. */
export function vibeyApplyPreset(cur: VibeyV1Settings, id: string): VibeyV1Settings {
  const p = VIBEY_PRESETS.find((x) => x.id === id) ?? VIBEY_PRESETS[0];
  const keep: Partial<VibeyV1Settings> = {};
  for (const k of KEEP) (keep as Record<string, unknown>)[k] = cur[k];
  return { ...VIBEY_V1_DEFAULTS, ...p.patch, ...keep, v: VIBEY_V1_VERSION };
}

/** Which preset the settings match exactly (effect-wise), or null. */
export function vibeyPresetOf(cur: VibeyV1Settings): string | null {
  for (const p of VIBEY_PRESETS) {
    const want = vibeyApplyPreset(cur, p.id);
    if (JSON.stringify(want) === JSON.stringify(cur)) return p.id;
  }
  return null;
}
