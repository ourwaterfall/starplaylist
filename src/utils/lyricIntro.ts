/**
 * Lyric intros (shared, 2026-12-28; first used by Primo v1 / editorial and Primo v2 / kinetic-flip).
 * The user: "add those symbol intros to primo v1 and v2 ... make those intros the next 5 videos I sent
 * and make a whole variety of complete and professional intros before the lyrics hit".
 *
 * An intro plays from the start of the video until the first lyric line, then hands over to the style:
 * every intro ends on the style's own background colour (the frame the first lyric lands on), and the
 * style's bottom symbol scales in after the hand-over the way the references do.
 *
 * Everything here is PURE (no DOM): the intro at a time is a function of the video time, the settings,
 * the first lyric's start and the song's title / artist, so the preview and the export draw exactly the
 * same frame. lyricIntroRender.ts paints a frame on a canvas.
 *
 * Intros:
 *  - five recreations of the reference clips (files/uploads/1000039749..53, measured frame by frame:
 *    work/primo-intros/MEASUREMENTS.md),
 *  - twelve more designs (title card, light sweep, ink spread, ...),
 *  - vibey v1's twenty symbol intros ("those symbol intros"), reused through vibeyIntroFrame.
 *
 * Each intro is written on its own natural clock T (seconds, as measured on the reference), and played
 * over the real intro length D: T = t * N / D (N = its natural length).
 */
import { vibeySymbol, vibeySymbolGeo, vibeyComputeSymbolGeo, vibeyInside, vibeySymbolPolys, VIBEY_SYMBOL_IDS, type VibeySymbolDef, type VibeySymbolGeo } from './vibeySymbols';
import { LEGACY_BOTTOM_SYMBOLS } from './canvasSymbols';
import { vibeyIntroFrame, VIBEY_INTRO_ANIMS } from './vibeyIntro';
import { vibeyHash } from './vibeyV1Style';

// ---- settings --------------------------------------------------------------------------------------------

export type LyricIntroDurationMode = 'natural' | 'fit' | 'fixed';
export type LyricIntroColourMode = 'style' | 'black' | 'inverted' | 'custom';

export interface LyricIntroSettings {
  v: 1;
  enabled: boolean;
  /** An intro id (LYRIC_INTROS) or 'random' (a seeded pick per video). */
  pick: string;
  /** 'auto' = the intro's own symbol, 'bottom' = the style's bottom symbol, or a symbol id (vibeySymbols). */
  symbol: string;
  durationMode: LyricIntroDurationMode;
  /** Fixed length (s), durationMode 'fixed'. */
  seconds: number;
  /** No intro when the space before the first lyric is shorter than this (s). */
  minSec: number;
  /** Longest intro (s); 'Fill the gap' never runs longer. */
  maxSec: number;
  /** Speed, % (100 = as designed / as measured). */
  speed: number;
  /** Strength of glow, blur, flicker, overshoot and shake, % (100 = as designed). */
  intensity: number;
  /** Colour the intro starts on: its own (mostly black), black, the text colour, or a custom colour. */
  colour: LyricIntroColourMode;
  customColor: string;
  /** Song title / artist in the intros that write words. */
  showTitle: boolean;
  showArtist: boolean;
  /** Random pick variation (0..99): a different intro for the same song. */
  seed: number;
}

export const LYRIC_INTRO_DEFAULTS: LyricIntroSettings = {
  v: 1,
  enabled: true,
  pick: 'star-rise',
  symbol: 'auto',
  durationMode: 'natural',
  seconds: 3,
  minSec: 0.8,
  maxSec: 6,
  speed: 100,
  intensity: 100,
  colour: 'style',
  customColor: '#000000',
  showTitle: true,
  showArtist: true,
  seed: 0,
};

/** Styles that have the intro (its settings live in style.lyricIntro). */
export const LYRIC_INTRO_STYLES: readonly string[] = ['editorial', 'kinetic-flip', 'riri-v4'];
export function hasLyricIntro(styleId: string | undefined): boolean {
  return LYRIC_INTRO_STYLES.includes(String(styleId || 'kinetic-flip'));
}

export interface LyricIntroDef {
  id: string;
  label: string;
  /** Which group the picker lists it under. */
  group: 'reference' | 'design' | 'symbol';
  /** Natural length (s): the measured reference, or as designed. */
  natural: number;
  /** Its own symbol when the setting is 'auto'. */
  symbol: string;
  /** Uses the song title / artist. */
  words?: boolean;
  /** Its own start colour ('base' = black, 'bg' = the style background, 'fg' = the text colour). */
  start: 'black' | 'bg' | 'fg';
  hint: string;
  /**
   * Natural time it may hold on when it gets more room than it needs ('Fill the gap' / a long fixed
   * length): it plays at its speed up to here, holds, and plays the rest just before the first lyric.
   * Default: its end.
   */
  hold?: number;
}

/** Hold points (natural s): the frame is full / the title is up. */
const HOLDS: Record<string, number> = {'star-rise': 2.37, 'sparkle-bloom': 3.0, 'sparkle-flicker': 2.3, 'star-bounce': 3.77, 'pop-glow': 2.15, 'title-card': 2.3, 'mask-wipe': 1.5, 'focus-pull': 2.45, 'letter-cascade': 1.9, 'light-sweep': 2.7, 'glitch-in': 1.95, 'spin-in': 2.25, 'ink-spread': 2.1, 'split-reveal': 1.65, 'iris': 1.3};

const REF = (id: string, label: string, natural: number, symbol: string, hint: string, words = false): LyricIntroDef => ({ id, label, group: 'reference', natural, symbol, start: 'black', hint, words, hold: HOLDS[id] });
const DES = (id: string, label: string, natural: number, symbol: string, start: LyricIntroDef['start'], hint: string, words = false): LyricIntroDef => ({ id, label, group: 'design', natural, symbol, start, hint, words, hold: HOLDS[id] });

/** The bottom-symbol ids (canvasSymbols) and the intro shapes that draw them. */
export const BOTTOM_TO_INTRO_SYMBOL: Record<string, string> = {
  'star': 'star5',
  'moon': 'moon',
  'sparkle': 'sparkle',
  'bolt': 'bolt',
  'heart': 'heart',
  'music-note': 'note',
  'cross': 'cross',
  'flame': 'flame',
  'diamond': 'diamond',
  'flower': 'flower',
  'sun': 'sun',
  'crown': 'crown',
  'butterfly': 'butterfly',
  'infinity': 'infinity',
  'vinyl': 'circle',
  'planet': 'planet',
  // 2026-12-29: the new bottom symbols are shared shapes, so their intro shape has the same id
  rose: 'rose',
  tulip: 'tulip',
  lotus: 'lotus',
  blossom: 'blossom',
  leaf: 'leaf',
  palm: 'palm',
  cactus: 'cactus',
  mushroom: 'mushroom',
  sprout: 'sprout',
  shell: 'shell',
  starfish: 'starfish',
  wave: 'wave',
  moonphases: 'moonphases',
  eclipse: 'eclipse',
  galaxy: 'galaxy',
  shootingstar: 'shootingstar',
  constellation: 'constellation',
  rocket: 'rocket',
  ufo: 'ufo',
  atom: 'atom',
  cupid: 'cupid',
  bow: 'bow',
  key: 'key',
  lock: 'lock',
  tiara: 'tiara',
  diamondring: 'diamondring',
  hourglass: 'hourglass',
  watch: 'watch',
  compass: 'compass',
  anchor: 'anchor',
  helm: 'helm',
  sailboat: 'sailboat',
  lighthouse: 'lighthouse',
  balloon: 'balloon',
  gift: 'gift',
  champagne: 'champagne',
  cocktail: 'cocktail',
  teacup: 'teacup',
  icecream: 'icecream',
  lollipop: 'lollipop',
  strawberry: 'strawberry',
  peach: 'peach',
  lemon: 'lemon',
  macaron: 'macaron',
  cupcake: 'cupcake',
  headphones: 'headphones',
  mic: 'mic',
  cassette: 'cassette',
  pick: 'pick',
  speaker: 'speaker',
  signal: 'signal',
  wand: 'wand',
  potion: 'potion',
  crystalball: 'crystalball',
  candle: 'candle',
  lantern: 'lantern',
  bulb: 'bulb',
  sparkles: 'sparkles',
  brokenheart: 'brokenheart',
  rainbow: 'rainbow',
  feather: 'feather',
  swan: 'swan',
  note: 'note',
  drop: 'drop',
  gem: 'gem',
  twinkle: 'twinkle',
  wing: 'wing',
  ankh: 'ankh',
  horus: 'horus',
  daisy: 'daisy',
  arrow: 'arrow',
  ring: 'ring',
  star6: 'star6',
  star8: 'star8',
  rays: 'rays',
  hexagram: 'hexagram',
  starburst: 'starburst',
  asterisk: 'asterisk',
  // old ids that were removed from the picker still resolve to the closest shape for saved projects
  moonstar: 'moon',
  star4: 'sparkle',
  clover: 'flower',
  cherry: 'cherry',
  cloud: 'cloud',
  snowflake: 'snowflake',
  lips: 'lips',
  eye: 'eye',
  smiley: 'smiley',
  spiral: 'spiral',
  peace: 'peace',
  comet: 'comet',
  yinyang: 'yinyang',
};
export const LYRIC_INTROS: LyricIntroDef[] = [
  // ---- the five reference clips (measured) -------------------------------------------------------------
  REF('star-rise', 'Star rise', 3.08, 'star5', 'A small star rises from the bottom, spinning, then grows until it fills the frame (ref 1).'),
  REF('sparkle-bloom', 'Sparkle bloom', 3.25, 'sparkleRef', 'A four-point sparkle opens from the centre and slowly fills the frame (ref 2).'),
  REF('sparkle-flicker', 'Sparkle film flicker', 3.0, 'sparkleRef', 'A sparkle grows faster and faster with a film flicker that keeps going after it fills (ref 3).'),
  REF('flash-cut', 'Flash cut title', 2.5, 'star5', 'The title types on word by word while the frame flips colours, then the artist punches in big (ref 4).', true),
  REF('star-bounce', 'Star rise & bounce zoom', 4.6, 'star5', 'A star rises, grows, shrinks back, then bursts to fill the frame (ref 5).'),
  // ---- designs -------------------------------------------------------------------------------------------
  DES('pop-glow', 'Symbol pop + glow', 2.4, 'bottom', 'black', 'The symbol pops in with a glow and a shock ring, then zooms through the frame.'),
  DES('title-card', 'Title card', 3.2, 'bottom', 'bg', 'Song title rises in letter by letter, the artist tracks in under a drawn line, then it all lifts away.', true),
  DES('mask-wipe', 'Diagonal wipe', 2.0, 'bottom', 'black', 'A diagonal wipe with a bright edge sweeps the background in over the title.', true),
  DES('focus-pull', 'Focus pull', 2.6, 'bottom', 'black', 'Symbol and title start huge and blurred, pull into focus, then the symbol flies through.', true),
  DES('letter-cascade', 'Letter cascade', 3.0, 'bottom', 'bg', 'Title letters drop in one by one with a bounce, then fall away.', true),
  DES('light-sweep', 'Light sweep', 2.8, 'bottom', 'black', 'A light band sweeps across the symbol and the title, then an iris opens to the background.', true),
  DES('glitch-in', 'Glitch in', 2.0, 'bottom', 'black', 'Sliced RGB-split glitches lock into the symbol and title, then a hard flash cut.', true),
  DES('spin-in', 'Spin in', 2.4, 'bottom', 'black', 'The symbol spins in with motion trails, lands with a squash, then spins out to fill the frame.'),
  DES('ink-spread', 'Ink spread', 2.4, 'bottom', 'black', 'Blots of colour bloom and merge like ink until the frame is covered.'),
  DES('split-reveal', 'Split reveal', 2.0, 'bottom', 'black', 'A glowing seam draws across, the frame splits open and the title grows in the gap.', true),
  DES('beat-flash', 'Flash on the beat', 2.0, 'bottom', 'black', 'Hard flash cuts on the beat, the symbol stepping bigger each time.'),
  DES('iris', 'Iris open', 1.6, 'bottom', 'black', 'A ringed iris opens from the centre onto the background, the title fading in.', true),
  // ---- vibey v1's symbol intros ---------------------------------------------------------------------------
  ...VIBEY_INTRO_ANIMS.map(
    (a): LyricIntroDef => ({ id: `symbol-${a.id}`, label: `Symbol: ${a.label}`, group: 'symbol', natural: 2.4, symbol: 'bottom', start: 'black', hold: 2.4 * 0.88, hint: 'One of the vibey v1 symbol intros: the symbol plays in, then grows until it covers the frame.' })
  ),
];

export const LYRIC_INTRO_IDS: readonly string[] = LYRIC_INTROS.map((d) => d.id);
export const LYRIC_INTRO_PICK_OPTIONS: Array<[string, string]> = [['random', 'Random (per video)'], ...LYRIC_INTROS.map((d): [string, string] => [d.id, d.label])];

export function lyricIntroDef(id: string): LyricIntroDef {
  return LYRIC_INTROS.find((d) => d.id === id) ?? LYRIC_INTROS[0];
}

const clampN = (v: unknown, lo: number, hi: number, d: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.min(hi, Math.max(lo, n));
};

/** The settings, normalised (old saves without any get the defaults). */
export function lyricIntroSettings(raw: unknown): LyricIntroSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<LyricIntroSettings>;
  const D = LYRIC_INTRO_DEFAULTS;
  const pick = typeof r.pick === 'string' && (r.pick === 'random' || LYRIC_INTRO_IDS.includes(r.pick)) ? r.pick : D.pick;
  const symbol = typeof r.symbol === 'string' && (r.symbol === 'auto' || r.symbol === 'bottom' || r.symbol === 'sparkleRef' || VIBEY_SYMBOL_IDS.includes(r.symbol)) ? r.symbol : D.symbol;
  const minSec = clampN(r.minSec, 0.3, 5, D.minSec);
  return {
    v: 1,
    enabled: typeof r.enabled === 'boolean' ? r.enabled : D.enabled,
    pick,
    symbol,
    durationMode: r.durationMode === 'fit' || r.durationMode === 'fixed' || r.durationMode === 'natural' ? r.durationMode : D.durationMode,
    seconds: clampN(r.seconds, 0.5, 12, D.seconds),
    minSec,
    maxSec: Math.max(minSec, clampN(r.maxSec, 0.5, 15, D.maxSec)),
    speed: clampN(r.speed, 25, 300, D.speed),
    intensity: clampN(r.intensity, 0, 200, D.intensity),
    colour: r.colour === 'black' || r.colour === 'inverted' || r.colour === 'custom' || r.colour === 'style' ? r.colour : D.colour,
    customColor: typeof r.customColor === 'string' && /^#[0-9a-f]{6}$/i.test(r.customColor) ? r.customColor : D.customColor,
    showTitle: typeof r.showTitle === 'boolean' ? r.showTitle : D.showTitle,
    showArtist: typeof r.showArtist === 'boolean' ? r.showArtist : D.showArtist,
    seed: Math.round(clampN(r.seed, 0, 99, D.seed)),
  };
}

// ---- timing ----------------------------------------------------------------------------------------------

export interface LyricIntroSong {
  title?: string;
  artist?: string;
  /** Video time (s) the first lyric line starts (offset applied); undefined / NaN = no lyrics. */
  firstLyricSec?: number;
  /** The first lyric line's text (seeds the random pick when there is no title). */
  firstLine?: string;
  /** Song beat times (s), for the beat intro; optional. */
  beats?: readonly number[] | null;
}

/** 32-bit string hash (FNV-1a). */
export function introStrHash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The video's seed: the song (title | artist, else the first line) and the variation setting. */
export function lyricIntroSeed(song: LyricIntroSong, s: LyricIntroSettings): number {
  const key = `${(song.title || '').trim().toLowerCase()}|${(song.artist || '').trim().toLowerCase()}|${song.title || song.artist ? '' : (song.firstLine || '').trim().toLowerCase()}`;
  return (introStrHash(key) ^ Math.imul(s.seed + 1, 0x9e3779b1)) >>> 0;
}

/** Which intro plays (Random: a seeded pick among the reference recreations and the designs). */
export function lyricIntroPickFor(song: LyricIntroSong, s: LyricIntroSettings): LyricIntroDef {
  if (s.pick !== 'random') return lyricIntroDef(s.pick);
  const pool = LYRIC_INTROS.filter((d) => d.group !== 'symbol');
  const seed = lyricIntroSeed(song, s);
  return pool[Math.floor(vibeyHash(seed, 4021) * pool.length) % pool.length];
}

export interface LyricIntroPlan {
  def: LyricIntroDef;
  /** Real length (s); the intro runs over [0, dur). */
  dur: number;
  /** Natural length (s) of its clock. */
  natural: number;
  /** Speed (1 = as designed). */
  speed: number;
  seed: number;
  /** Video time of the first lyric. */
  firstLyricSec: number;
}

/**
 * The intro this video plays, or null (off, no lyrics, or too little room before the first lyric).
 * Natural: the intro's own length at Speed; Fill the gap: the whole space before the first lyric;
 * Fixed: the chosen seconds. Always within [Shortest, Longest] and never past the first lyric.
 */
export function lyricIntroPlan(s: LyricIntroSettings, song: LyricIntroSong): LyricIntroPlan | null {
  if (!s.enabled) return null;
  const first = Number(song.firstLyricSec);
  if (!Number.isFinite(first)) return null;
  // the intro hands over a frame before the line so its first word lands on the plain background
  const gap = first - 1 / 30;
  if (gap < s.minSec) return null;
  const def = lyricIntroPickFor(song, s);
  const speed = s.speed / 100;
  let want = s.durationMode === 'fixed' ? s.seconds : s.durationMode === 'fit' ? gap : def.natural / speed;
  want = Math.min(Math.max(want, s.minSec), s.maxSec);
  const dur = Math.min(want, gap);
  if (!(dur > 0.2)) return null;
  return { def, dur, natural: def.natural, speed, seed: lyricIntroSeed(song, s), firstLyricSec: first };
}

// ---- frame model -----------------------------------------------------------------------------------------

/** Colour roles: the start colour, the style background (the hand-over frame), the text colour, white, RGB split tints. */
export type IntroRole = 'base' | 'bg' | 'fg' | 'white' | 'accentA' | 'accentB' | 'dark';

export interface IntroSymItem {
  k: 'sym';
  sym: string;
  x: number;
  y: number;
  rot: number;
  scale: number;
  sx: number;
  sy: number;
  alpha: number;
  role: IntroRole;
  /** Blend towards this colour by `mix` (0..1): a symbol shown in the text colour turning into the background as it flies through. */
  role2?: IntroRole;
  mix?: number;
  blur: number;
  /** Soft glow around it (px radius), in `glowRole`. */
  glow?: number;
  glowRole?: IntroRole;
  /** Outline only (line width px). */
  stroke?: number;
  /** "Draw on": share traced, fill share. */
  trace?: number;
  fill?: number;
}

export interface IntroLetterPose {
  dx: number;
  dy: number;
  rot: number;
  scale: number;
  alpha: number;
  blur?: number;
}

export interface IntroTextItem {
  k: 'text';
  text: string;
  x: number;
  y: number;
  /** Font size (px). */
  size: number;
  alpha: number;
  role: IntroRole;
  caps?: boolean;
  /** Letter spacing (em). */
  tracking?: number;
  blur?: number;
  rot?: number;
  sx?: number;
  sy?: number;
  /** Per-letter poses (letter cascade / title rise), laid out centred. */
  letters?: IntroLetterPose[];
  /** Reveal: only the part left of x0 + share * width is drawn (0..1). */
  reveal?: number;
  /** Only this band (y0..y1 px) of the frame shows it (glitch slices). */
  band?: [number, number];
  dxBand?: number;
  /** Light sweep: centre of a bright band across the text (share of its width), and its strength. */
  sheen?: number;
  sheenAlpha?: number;
  weightBoost?: boolean;
}

export type IntroShape =
  | { t: 'rect'; x: number; y: number; w: number; h: number }
  | { t: 'full' }
  | { t: 'circle'; cx: number; cy: number; r: number }
  | { t: 'poly'; pts: number[] }
  | { t: 'blob'; cx: number; cy: number; r: number; seed: number; wobble: number };

export interface IntroFillItem {
  k: 'fill';
  shape: IntroShape;
  role: IntroRole;
  alpha: number;
  blur?: number;
  /** Outline instead of fill (px). */
  stroke?: number;
  glow?: number;
}

/** Soft dark film blot (ref 3). */
export interface IntroBlotItem {
  k: 'blot';
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  alpha: number;
}

/** Vertical streak grain (ref 4). */
export interface IntroStreakItem {
  k: 'streaks';
  alpha: number;
  seed: number;
}

export type IntroItem = IntroSymItem | IntroTextItem | IntroFillItem | IntroBlotItem | IntroStreakItem;

export interface LyricIntroFrame {
  /** The colour the frame starts on. */
  base: IntroRole;
  /** Back to front. */
  items: IntroItem[];
  /** Exposure: 1 = as drawn, < 1 darker (film flicker), > 1 brighter. */
  exposure: number;
  /** The style's bottom symbol entering (scale 0..1, alpha), or null = not yet / hidden. */
  bottomSymbol: { scale: number; alpha: number } | null;
}

// ---- shapes ----------------------------------------------------------------------------------------------

/** The reference sparkle (refs 2 and 3): four tips, sides bowing in; fitted to the clips (controls 0.06 / 0.52). */
export const SPARKLE_REF: VibeySymbolDef = (() => {
  const a = 0.06;
  const b = 0.52;
  const cmds: VibeySymbolDef['cmds'] = [['M', 0, -1]];
  const quads: Array<[number, number, number, number, number, number]> = [
    [a, -b, b, -a, 1, 0],
    [b, a, a, b, 0, 1],
    [-a, b, -b, a, -1, 0],
    [-b, -a, -a, -b, 0, -1],
  ];
  for (const q of quads) cmds.push(['C', ...q]);
  cmds.push(['Z']);
  return { id: 'sparkleRef', label: 'Sparkle (reference)', rule: 'nonzero', cmds };
})();

let sparkleGeo: VibeySymbolGeo | null = null;
export function introSymbolDef(id: string): VibeySymbolDef {
  return id === 'sparkleRef' ? SPARKLE_REF : vibeySymbol(id);
}
export function introSymbolGeo(id: string): VibeySymbolGeo {
  if (id === 'sparkleRef') return (sparkleGeo ??= vibeyComputeSymbolGeo(SPARKLE_REF));
  return vibeySymbolGeo(vibeySymbol(id));
}

/** The symbol an intro draws: the setting, else the intro's own, with 'bottom' = the style's bottom symbol. */
export function introSymbolFor(def: LyricIntroDef, s: LyricIntroSettings, bottomSymbol: string | undefined): string {
  const pick = s.symbol === 'auto' ? def.symbol : s.symbol;
  if (pick !== 'bottom') return pick;
  let b = bottomSymbol && bottomSymbol !== 'none' ? bottomSymbol : 'star';
  // a removed picker id (clover, cloud, smiley...) maps to its closest remaining bottom symbol first
  b = LEGACY_BOTTOM_SYMBOLS[b] ?? b;
  return BOTTOM_TO_INTRO_SYMBOL[b] ?? 'star5';
}

// ---- maths -----------------------------------------------------------------------------------------------

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const smooth = (x: number) => {
  const u = clamp01(x);
  return u * u * (3 - 2 * u);
};
const easeOutCubic = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
const easeInCubic = (x: number) => Math.pow(clamp01(x), 3);
const easeInOutCubic = (x: number) => {
  const u = clamp01(x);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
};
const easeOutExpo = (x: number) => (clamp01(x) >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp01(x)));
export function introEaseOutBack(x: number, k = 1.70158): number {
  const u = clamp01(x) - 1;
  return 1 + (k + 1) * u * u * u + k * u * u;
}
const DEG = Math.PI / 180;

/**
 * Growth measured on the references: radius r0 at T0 growing at v0 (px/s) at first (measured), with a
 * cubic boost so the symbol covers the frame exactly at Tc (the measured moment the frame is full).
 */
export function introGrow(T: number, T0: number, r0: number, v0: number, Tc: number, rCover: number): number {
  const tau = Math.max(0, T - T0);
  const span = Math.max(1e-3, Tc - T0);
  const linEnd = r0 + v0 * span;
  const extra = Math.max(0, rCover - linEnd);
  return r0 + v0 * tau + extra * Math.pow(tau / span, 3);
}

interface Ctx {
  W: number;
  H: number;
  S: number;
  cx: number;
  cy: number;
  halfDiag: number;
  /** Natural clock (s) and the real time since the intro started (s). */
  T: number;
  t: number;
  N: number;
  D: number;
  k: number;
  seed: number;
  sym: string;
  geo: VibeySymbolGeo;
  title: string;
  artist: string;
  beats: number[];
}

/** Scale (px per unit) at which the symbol's covering circle, centred on (px, py), holds the frame. */
function coverScale(c: Ctx, px = c.cx, py = c.cy): number {
  const far = Math.max(Math.hypot(px, py), Math.hypot(c.W - px, py), Math.hypot(px, c.H - py), Math.hypot(c.W - px, c.H - py));
  return (far / Math.max(0.05, c.geo.inR)) * 1.04;
}

const polyCache = new Map<string, Array<Array<[number, number]>>>();
function introPolys(id: string) {
  let p = polyCache.get(id);
  if (!p) {
    p = vibeySymbolPolys(introSymbolDef(id), 6) as Array<Array<[number, number]>>;
    polyCache.set(id, p);
  }
  return p;
}

/** Is the frame's whole border inside the symbol (unit shape at (px, py), `scale` px/unit, turned `rot`)? */
export function introBorderInside(id: string, W: number, H: number, px: number, py: number, scale: number, rot: number): boolean {
  const polys = introPolys(id);
  const rule = introSymbolDef(id).rule;
  const co = Math.cos(-rot);
  const si = Math.sin(-rot);
  const n = 16;
  for (let side = 0; side < 4; side++) {
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const x = side === 0 ? u * W : side === 1 ? W : side === 2 ? (1 - u) * W : 0;
      const y = side === 0 ? 0 : side === 1 ? u * H : side === 2 ? H : (1 - u) * H;
      const dx = (x - px) / scale;
      const dy = (y - py) / scale;
      if (!vibeyInside(polys, rule, dx * co - dy * si, dx * si + dy * co)) return false;
    }
  }
  return true;
}

/**
 * The scale at which the symbol (centred on the frame, turned `rot`) first covers the whole frame
 * visually: its edges pass every corner. The references' "frame is full" moments are this, so a
 * growth curve aimed at it lands the cover on the measured frame.
 */
function visualCoverScale(c: Ctx, rot: number): number {
  let lo = c.S * 0.05;
  let hi = coverScale(c);
  if (introBorderInside(c.sym, c.W, c.H, c.cx, c.cy, lo, rot)) return lo;
  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) / 2;
    if (introBorderInside(c.sym, c.W, c.H, c.cx, c.cy, mid, rot)) hi = mid;
    else lo = mid;
  }
  return hi * 1.01;
}

/**
 * A symbol centred on (px, py): small, its visual middle sits there; as it grows past the frame its
 * covering point slides onto that spot (vibey's rule), so even a thin shape covers cleanly.
 */
function symAt(c: Ctx, px: number, py: number, scale: number, rot: number, extra: Partial<IntroSymItem> = {}): IntroSymItem {
  const g = c.geo;
  const sx = extra.sx ?? 1;
  const sy = extra.sy ?? 1;
  const kk = smooth((scale * g.inR) / c.S / 0.5 - 0.3);
  const ax = g.ax * scale * sx * kk;
  const ay = g.ay * scale * sy * kk;
  const co = Math.cos(rot);
  const si = Math.sin(rot);
  return { k: 'sym', sym: c.sym, x: px - (ax * co - ay * si), y: py - (ax * si + ay * co), rot, scale, sx, sy, alpha: 1, role: 'bg', blur: 0, ...extra };
}

/** Does this item's covering circle hold the whole frame (solid, unblurred)? */
export function introCovers(it: IntroSymItem, W: number, H: number): boolean {
  if (it.alpha < 0.999 || it.blur > 0.5 || it.stroke || (it.fill !== undefined && it.fill < 1)) return false;
  const g = introSymbolGeo(it.sym);
  const co = Math.cos(it.rot);
  const si = Math.sin(it.rot);
  const ax = g.ax * it.scale * it.sx;
  const ay = g.ay * it.scale * it.sy;
  const px = it.x + ax * co - ay * si;
  const py = it.y + ax * si + ay * co;
  const r = g.inR * it.scale * Math.min(Math.abs(it.sx), Math.abs(it.sy));
  const far = Math.max(Math.hypot(px, py), Math.hypot(W - px, py), Math.hypot(px, H - py), Math.hypot(W - px, H - py));
  return r >= far;
}

/** Bottom symbol entrance after the frame is full (refs 1, 3, 5: it scales in over ~0.45 s, ~0.3 s after the cover). */
function bottomIn(T: number, Tin: number, len = 0.45): { scale: number; alpha: number } | null {
  if (T < Tin) return null;
  const u = clamp01((T - Tin) / len);
  return { scale: Math.max(0.02, introEaseOutBack(u, 1.4)), alpha: smooth(u * 1.6) };
}

/** The words an intro writes: title (big) and artist (small), with fallbacks. */
function words(c: Ctx): { title: string; artist: string } {
  return { title: c.title, artist: c.artist };
}

/** Font size that fits `text` across `share` of the width (approximate: ~0.55 em per letter). */
function fitSize(c: Ctx, text: string, share: number, maxPx: number, em = 0.56): number {
  const n = Math.max(1, text.length);
  return Math.max(10, Math.min(maxPx, (c.W * share) / (n * em)));
}

// ---- the intros ------------------------------------------------------------------------------------------

type Builder = (c: Ctx) => LyricIntroFrame;

const frame = (base: IntroRole, items: IntroItem[], bottomSymbol: LyricIntroFrame['bottomSymbol'] = null, exposure = 1): LyricIntroFrame => ({ base, items, exposure, bottomSymbol });

/** Covered-frame shortcut: everything is the style background. */
const full = (role: IntroRole = 'bg', alpha = 1): IntroFillItem => ({ k: 'fill', shape: { t: 'full' }, role, alpha });

const BUILDERS: Record<string, Builder> = {
  /**
   * Ref 1 (1000039749): black 0-0.35 s; a star appears at the bottom centre (y 97.4 % of the frame, tip
   * radius 1.67 % of the short side) and rises straight up at a steady rate to the centre by 1.40 s,
   * growing to 6.2 % and turning clockwise ~142 deg/s; from 1.42 s it grows ~1.40 short sides per second
   * (still turning) until the frame is full at 2.37 s; the bottom star scales in 2.63-3.10 s; lyrics 3.13 s.
   */
  'star-rise': (c) => {
    const { T } = c;
    const Tc = 2.37;
    if (T < 0.35) return frame('base', []);
    const rot = (T - 0.35) * 142 * DEG;
    if (T < 1.42) {
      const u = clamp01((T - 0.367) / (1.4 - 0.367));
      const y = lerp(0.974, 0.5, u) * c.H;
      const r = lerp(0.0167, 0.0623, clamp01((T - 0.367) / (1.4 - 0.367))) * c.S;
      return frame('base', [symAt(c, c.cx, y, r, rot)]);
    }
    if (T >= Tc) return frame('base', [full()], bottomIn(T, 2.6, 0.45));
    const r = introGrow(T, 1.42, 0.0623 * c.S, 1.4 * c.S, Tc, visualCoverScale(c, (Tc - 0.35) * 142 * DEG));
    return frame('base', [symAt(c, c.cx, c.cy, r, rot)]);
  },

  /**
   * Ref 2 (1000039750): the sparkle opens from the centre at t = 0, tip radius growing ~0.577 short
   * sides per second, no turn, and covers the frame at 3.0 s; lyrics at 3.30 s.
   */
  'sparkle-bloom': (c) => {
    const { T } = c;
    const Tc = 3.0;
    if (T >= Tc) return frame('base', [full()], bottomIn(T, 3.05, 0.25));
    const r = introGrow(T, 0, 0.004 * c.S, 0.577 * c.S, Tc, visualCoverScale(c, 0));
    return frame('base', [symAt(c, c.cx, c.cy, r, 0)]);
  },

  /**
   * Ref 3 (1000039751): the sparkle grows from 0.07 s as r = 0.554 (T - 0.07)^2.1 short sides (a
   * power curve: slow, then fast), turning -10 deg early and back +35 deg, full at 2.20 s. The whole
   * picture flickers like film: every 2 frames at 30 fps (15 Hz) it steps between full and 84 %
   * brightness, with faint dark blots drifting; the bottom asterisk scales in 4.17-4.6 s (lyrics 4.57).
   */
  'sparkle-flicker': (c) => {
    const { T, t } = c;
    const Tc = 2.2;
    const dim = 0.16 * clamp01(c.k);
    // 15 Hz steps on the real clock (it is a frame-rate texture, it does not speed up)
    const step = Math.floor(t * 15 + 1e-6);
    const fadeOut = 1 - smooth((T - (c.N - 0.4)) / 0.35);
    const exposure = step % 2 === 1 ? 1 : 1 - dim * fadeOut;
    const items: IntroItem[] = [];
    if (T >= Tc) items.push(full());
    else if (T >= 0.07) {
      // measured: a power curve until ~1.1 s (tip radius 0.60 short sides), then about steady growth
      // to the visual cover at 2.2 s (cubic Hermite, velocity kept at both ends)
      const pw = (x: number) => 0.554 * Math.pow(Math.max(0, x - 0.07), 2.1) * c.S;
      const Tk = 1.1;
      const rot = (-10 * smooth(T / 0.35) + 35 * smooth((T - 1.15) / 1.05)) * DEG;
      let r: number;
      if (T <= Tk) r = pw(T);
      else {
        const r0 = pw(Tk);
        const v0 = 2.1 * 0.554 * Math.pow(Tk - 0.07, 1.1) * c.S;
        const r1 = visualCoverScale(c, 25 * DEG);
        const h = Tc - Tk;
        const v1 = Math.min(v0, (r1 - r0) / h) * 0.55;
        const u = (T - Tk) / h;
        const h00 = 2 * u * u * u - 3 * u * u + 1;
        const h10 = u * u * u - 2 * u * u + u;
        const h01 = -2 * u * u * u + 3 * u * u;
        const h11 = u * u * u - u * u;
        r = h00 * r0 + h10 * h * v0 + h01 * r1 + h11 * h * v1;
      }
      items.push(symAt(c, c.cx, c.cy, r, rot));
    }
    // dark blots: a soft ellipse every ~0.4 s at a seeded spot (most visible on the filled frame)
    // (ref: a tall soft oval, ~17 % x 37 % of the short side, near the middle, most of the time)
    if (T > 0.9 && c.k > 0) {
      const slot = Math.floor(t / 0.4);
      const h = vibeyHash(c.seed, 311, slot);
      if (h < 0.8) {
        const u = (t / 0.4) % 1;
        const a = Math.min(1, Math.sin(Math.PI * u) * 1.6) * 0.14 * Math.min(1.5, c.k) * fadeOut;
        items.push({ k: 'blot', cx: c.W * (0.44 + 0.1 * vibeyHash(c.seed, 313, slot)), cy: c.H * (0.42 + 0.08 * vibeyHash(c.seed, 317, slot)), rx: c.S * 0.085, ry: c.S * 0.185, alpha: a });
      }
    }
    return frame('base', items, bottomIn(T, 2.55, 0.45), exposure);
  },

  /**
   * Ref 4 (1000039752): no symbol. The frame flips between the two colours on every word (about every
   * 0.2 s: 0.233, 0.433, 0.617, 0.867, 1.083, ...), a small lowercase line typing on word by word in the
   * middle, then single huge capital words punching in; an 8 Hz exposure dip (to ~71 %, two frames of
   * every eight) and vertical streak grain run through it. Here: the title types on small, then the
   * artist (or the title's last word) punches in big, and the last flip lands on the background.
   */
  'flash-cut': (c) => {
    const { T, t } = c;
    const w = words(c);
    const small = (w.title || '').split(/\s+/).filter(Boolean).slice(0, 6);
    const punch = (w.artist || '').split(/\s+/).filter(Boolean).slice(0, 3);
    if (!punch.length && small.length > 1) punch.push(small.pop() as string);
    const words2 = [...small.map((x) => ({ x, big: false })), ...punch.map((x) => ({ x, big: true }))];
    const nW = words2.length || 4;
    // measured rhythm: first flip at 0.233 s, then a flip about every 0.2-0.24 s; one word per flip,
    // and one last flip onto the background before 2.4 s
    const spacing = Math.min(0.24, (2.3 - 0.233) / nW);
    const flipAt = (i: number) => 0.233 + i * spacing;
    let idx = -1;
    for (let i = 0; i < nW; i++) if (T >= flipAt(i)) idx = i;
    const lastFlip = flipAt(nW);
    // background flips: even = the text colour (light), odd = the background; the end lands on bg
    const items: IntroItem[] = [];
    let baseRole: IntroRole = 'bg';
    if (T >= lastFlip) {
      items.push(full('bg'));
      return frame('bg', items, bottomIn(T, lastFlip + 0.02, 0.18));
    }
    if (idx >= 0) baseRole = idx % 2 === 0 ? 'fg' : 'bg';
    const textRole: IntroRole = baseRole === 'fg' ? 'bg' : 'fg';
    if (!words2.length) {
      // no title / artist: the symbol flashes at the centre on each flip, a step bigger each time
      if (idx >= 0) items.push(symAt(c, c.cx, c.cy, c.S * (0.08 + 0.035 * idx), idx * 0.4, { role: textRole }));
    } else if (idx >= 0) {
      const cur = words2[idx];
      if (!cur.big) {
        // the small line types on word by word (ref: ~75 % of the width, x-height ~4 % of the frame)
        const shown = small.slice(0, idx + 1).join(' ');
        items.push({ k: 'text', text: shown, x: c.cx, y: c.cy, size: fitSize(c, small.join(' '), 0.8, c.S * 0.085, 0.47), alpha: 1, role: textRole });
      } else {
        // a punch word: capitals ~60-70 % of the width, cap height ~25 % of the short side
        items.push({ k: 'text', text: cur.x, x: c.cx, y: c.cy, size: fitSize(c, cur.x, 0.72, c.S * 0.34, 0.5), alpha: 1, role: textRole, caps: true, weightBoost: true });
      }
    }
    // 8 Hz exposure dip, two frames of every eight at 60 fps (real clock), and streak grain
    const ph = (t * 8) % 1;
    const exposure = ph < 0.25 ? 1 - 0.29 * clamp01(c.k) : 1;
    if (c.k > 0) items.push({ k: 'streaks', alpha: 0.05 * Math.min(2, c.k) * (0.4 + 0.6 * clamp01(T / 2)), seed: c.seed });
    return frame(baseRole, items, null, exposure);
  },

  /**
   * Ref 5 (1000039753): a star enters from the bottom edge at 0.2 s, rises steadily to the centre by
   * 1.93 s (tip radius 4.7 % -> 14.8 % of the short side) turning ~180 deg/s; grows 0.65 short sides/s
   * to 77 % by 2.9 s; shrinks back to 14 % by 3.43 s; then bursts to fill the frame by 3.77 s; the
   * bottom star scales in 4.2-4.6 s (lyrics 4.97 s).
   */
  'star-bounce': (c) => {
    const { T } = c;
    if (T < 0.2) return frame('base', []);
    const rot = (T - 0.2) * 180 * DEG;
    if (T >= 3.77) return frame('base', [full()], bottomIn(T, 4.2, 0.4));
    let y = c.cy;
    let r: number;
    // rise: y = 102 % - 29.8 % per s (centre at 1.945 s), r = 3.35 % + 6.73 % per s of the short side
    const Tm = 1.945;
    if (T < Tm) {
      y = (1.02 - 0.298 * (T - 0.2)) * c.H;
      r = (0.0335 + 0.0673 * (T - 0.2)) * c.S;
    } else if (T < 2.9) {
      r = (0.151 + 0.68 * (T - Tm)) * c.S;
    } else if (T < 3.43) {
      const u = (T - 2.9) / (3.43 - 2.9);
      r = lerp(0.151 + 0.68 * (2.9 - Tm), 0.143, u) * c.S;
    } else {
      r = introGrow(T, 3.43, 0.143 * c.S, 3.0 * c.S, 3.77, visualCoverScale(c, (3.77 - 0.2) * 180 * DEG));
    }
    return frame('base', [symAt(c, c.cx, y, r, rot)]);
  },

  // ---- designs -----------------------------------------------------------------------------------------

  /** Symbol pops (overshoot) with a glow and an expanding shock ring, breathes once, then zooms through. */
  'pop-glow': (c) => {
    const { T, k, S } = c;
    const s0 = 0.2 * S;
    const items: IntroItem[] = [];
    const Tz = 1.35;
    const Tc = 2.15;
    if (T >= Tc) return frame('base', [full()], bottomIn(T, 2.18, 0.22));
    let sc: number;
    if (T < 0.15) sc = 0;
    else if (T < 0.65) sc = s0 * Math.max(0, introEaseOutBack((T - 0.15) / 0.5, 1.7 + 1.2 * clamp01(k)));
    else if (T < Tz) sc = s0 * (1 + 0.04 * k * Math.sin(((T - 0.65) / (Tz - 0.65)) * Math.PI));
    else sc = s0 * Math.pow(coverScale(c) / s0, easeInCubic((T - Tz) / (Tc - Tz)));
    // shock ring from the landing
    if (T > 0.38 && T < 1.2 && k > 0) {
      const u = (T - 0.38) / 0.82;
      items.push({ k: 'fill', shape: { t: 'circle', cx: c.cx, cy: c.cy, r: s0 * (1.1 + 2.6 * easeOutCubic(u)) }, role: 'fg', alpha: (1 - u) * 0.55 * Math.min(1, k), stroke: Math.max(1, S * 0.006 * (1 - u * 0.6)), glow: S * 0.02 * k });
    }
    const glow = T < Tz ? S * 0.06 * k * (0.6 + 0.4 * Math.sin(T * 5)) * smooth((T - 0.3) / 0.3) : S * 0.06 * k * (1 - smooth((T - Tz) / 0.4));
    if (sc > 0.5) items.push(symAt(c, c.cx, c.cy, sc, -0.25 * (1 - smooth((T - 0.15) / 0.6)), { glow, glowRole: 'fg', role: 'fg', role2: 'bg', mix: smooth((T - Tz) / 0.4) }));
    return frame('base', items);
  },

  /** Title letters rise in (blur to sharp, staggered), artist tracks in under a drawn line, then it lifts away. */
  'title-card': (c) => {
    const { T, k, S } = c;
    const w = words(c);
    const title = w.title || '';
    const artist = w.artist || '';
    const items: IntroItem[] = [];
    const outU = smooth((T - 2.5) / 0.55);
    const lift = -outU * S * 0.12;
    const fade = 1 - outU;
    if (!title && !artist) {
      // no words: the symbol rises in and lifts away
      const u = easeOutCubic((T - 0.2) / 0.8);
      if (fade > 0.01) items.push(symAt(c, c.cx, c.cy + (1 - u) * S * 0.1 + lift, S * 0.13, 0, { role: 'fg', alpha: u * fade, blur: (1 - u) * S * 0.03 * k }));
      return frame('bg', items, bottomIn(T, 2.85, 0.35));
    }
    const tSize = fitSize(c, title || artist, 0.82, S * 0.16);
    const yT = c.cy - (artist && title ? tSize * 0.35 : 0) + lift;
    if (title) {
      const n = title.length;
      const letters: IntroLetterPose[] = [];
      for (let i = 0; i < n; i++) {
        const u = easeOutCubic((T - 0.15 - (i / Math.max(1, n - 1)) * 0.7) / 0.55);
        letters.push({ dx: 0, dy: (1 - u) * tSize * 0.6, rot: 0, scale: 1, alpha: u * fade, blur: (1 - u) * tSize * 0.25 * k });
      }
      items.push({ k: 'text', text: title, x: c.cx, y: yT, size: tSize, alpha: 1, role: 'fg', letters });
    }
    // line drawing out from the centre
    const lu = easeInOutCubic((T - 0.9) / 0.6);
    const yL = yT + tSize * 0.62;
    if (lu > 0 && fade > 0.01) items.push({ k: 'fill', shape: { t: 'rect', x: c.cx - lu * c.W * 0.22, y: yL, w: lu * c.W * 0.44, h: Math.max(1, S * 0.004) }, role: 'fg', alpha: 0.85 * fade });
    if (artist) {
      const au = easeOutCubic((T - 1.1) / 0.9);
      const aSize = Math.min(tSize * 0.36, fitSize(c, artist, 0.6, S * 0.05, 0.75));
      items.push({ k: 'text', text: artist, x: c.cx, y: yL + aSize * 1.25, size: aSize, alpha: au * fade, role: 'fg', caps: true, tracking: 0.55 - 0.3 * au });
    }
    return frame('bg', items, bottomIn(T, 2.85, 0.35));
  },

  /** A diagonal band of the background sweeps in with a bright edge; the title rides inside it. */
  'mask-wipe': (c) => {
    const { T, k, S, W, H } = c;
    const u = easeInOutCubic((T - 0.2) / 1.3);
    const items: IntroItem[] = [];
    if (T >= 1.5) items.push(full());
    else if (u > 0) {
      // the wipe edge: a line at 60 degrees moving from left beyond the frame to right beyond it
      const slope = Math.tan(30 * DEG) * H;
      const x = lerp(-slope - 4, W + 4, u);
      items.push({ k: 'fill', shape: { t: 'poly', pts: [-10, -10, x + slope, -10, x, H + 10, -10, H + 10] }, role: 'bg', alpha: 1 });
      if (k > 0) items.push({ k: 'fill', shape: { t: 'poly', pts: [x + slope, -10, x + slope + S * 0.012, -10, x + S * 0.012, H + 10, x, H + 10] }, role: 'fg', alpha: 0.9 * Math.min(1, k), glow: S * 0.03 * k });
    }
    const w = words(c);
    const txt = w.title || w.artist;
    if (txt) {
      const a = smooth((T - 0.5) / 0.4) * (1 - smooth((T - 1.6) / 0.3));
      items.push({ k: 'text', text: txt, x: c.cx, y: c.cy, size: fitSize(c, txt, 0.8, S * 0.13), alpha: a, role: 'fg', caps: true, tracking: 0.08, reveal: clamp01(u * 1.15) });
    } else {
      const a = smooth((T - 0.4) / 0.3) * (1 - smooth((T - 1.55) / 0.3));
      items.push(symAt(c, c.cx, c.cy, S * 0.12, 0, { role: 'fg', alpha: a }));
    }
    return frame('base', items, bottomIn(T, 1.6, 0.35));
  },

  /** Symbol and title start oversized and blurred, rack into focus, then the symbol flies through. */
  'focus-pull': (c) => {
    const { T, k, S } = c;
    const items: IntroItem[] = [];
    const Tz = 1.75;
    const Tc = 2.45;
    if (T >= Tc) return frame('base', [full()], bottomIn(T, 2.48, 0.12));
    const e = easeOutCubic(T / 1.1);
    const s0 = S * 0.15;
    const sc = T < Tz ? s0 * (1.9 - 0.9 * e) : s0 * Math.pow(coverScale(c) / s0, easeInCubic((T - Tz) / (Tc - Tz)));
    const blur = T < Tz ? (1 - e) * S * 0.07 * k : 0;
    items.push(symAt(c, c.cx, c.cy - S * 0.08 * (T < Tz ? 1 : 1 - smooth((T - Tz) / 0.3)), sc, 0, { alpha: Math.min(1, 0.15 + e * 1.2), blur, role: 'fg', role2: 'bg', mix: smooth((T - Tz) / 0.4) }));
    const w = words(c);
    const txt = w.title || w.artist;
    if (txt && T < Tz + 0.3) {
      const sz = fitSize(c, txt, 0.8, S * 0.085);
      items.push({ k: 'text', text: txt, x: c.cx, y: c.cy + S * 0.16, size: sz * (1.5 - 0.5 * e), alpha: smooth((T - 0.15) / 0.5) * (1 - smooth((T - Tz) / 0.3)), role: 'fg', blur: (1 - easeOutCubic((T - 0.2) / 1.1)) * S * 0.05 * k, caps: true, tracking: 0.12 });
    }
    return frame('base', items);
  },

  /** Title letters drop in one at a time with a bounce, hold, then tumble away. */
  'letter-cascade': (c) => {
    const { T, k, S } = c;
    const w = words(c);
    const txt = (w.title || w.artist || '').slice(0, 24);
    const items: IntroItem[] = [];
    if (!txt) {
      const u = T < 0.9 ? bounceEase((T - 0.1) / 0.8) : 1;
      const y = lerp(-S * 0.2, c.cy, u) + (T > 2.2 ? easeInCubic((T - 2.2) / 0.6) * c.H * 0.7 : 0);
      items.push(symAt(c, c.cx, y, S * 0.13, T > 2.2 ? (T - 2.2) * 2 : 0, { role: 'fg', alpha: 1 - smooth((T - 2.4) / 0.4) }));
      return frame('bg', items, bottomIn(T, 2.65, 0.35));
    }
    const n = txt.length;
    const size = fitSize(c, txt, 0.84, S * 0.15);
    const letters: IntroLetterPose[] = [];
    for (let i = 0; i < n; i++) {
      const tin = 0.1 + (i / Math.max(1, n - 1)) * 0.9;
      const u = (T - tin) / 0.6;
      const b = u <= 0 ? 0 : bounceEase(u);
      const tout = 2.05 + (i / Math.max(1, n - 1)) * 0.45;
      const o = easeInCubic((T - tout) / 0.45);
      const h = vibeyHash(c.seed, 701, i) - 0.5;
      letters.push({ dx: o * h * size * 1.2, dy: -(1 - b) * (c.H * 0.55) + o * c.H * 0.6, rot: (1 - smooth(u)) * h * 0.6 * k + o * h * 2.4, scale: 1, alpha: u <= 0 ? 0 : 1 - smooth((T - tout - 0.15) / 0.3) });
    }
    items.push({ k: 'text', text: txt, x: c.cx, y: c.cy, size, alpha: 1, role: 'fg', letters, caps: true });
    if (w.title && w.artist) {
      const a = smooth((T - 1.2) / 0.4) * (1 - smooth((T - 2.0) / 0.3));
      items.push({ k: 'text', text: w.artist, x: c.cx, y: c.cy + size * 0.95, size: Math.min(size * 0.32, S * 0.045), alpha: a, role: 'fg', tracking: 0.35, caps: true });
    }
    return frame('bg', items, bottomIn(T, 2.65, 0.35));
  },

  /** The symbol shows as a faint outline, a light band sweeps it into a glossy fill with a glow, title follows; then an iris opens. */
  'light-sweep': (c) => {
    const { T, k, S } = c;
    const items: IntroItem[] = [];
    const Ti = 1.95;
    const sc = S * 0.15;
    const sym = symAt(c, c.cx, c.cy - S * 0.06, sc, 0, { role: 'fg' });
    const appear = smooth(T / 0.35);
    const sweep = clamp01((T - 0.35) / 0.9);
    items.push({ ...sym, alpha: 0.28 * appear, stroke: Math.max(1, S * 0.004), fill: 0 });
    if (sweep > 0) items.push({ ...sym, alpha: smooth(sweep * 1.3), glow: S * 0.04 * k * (1 - Math.abs(sweep - 0.55) * 1.4), glowRole: 'fg' });
    const w = words(c);
    const txt = w.title || w.artist;
    if (txt) {
      const ts = (T - 0.75) / 0.9;
      items.push({ k: 'text', text: txt, x: c.cx, y: c.cy + S * 0.14, size: fitSize(c, txt, 0.8, S * 0.075), alpha: smooth(ts * 2), role: 'fg', caps: true, tracking: 0.2, sheen: lerp(-0.3, 1.3, clamp01(ts)), sheenAlpha: 0.9 * Math.min(1, k) });
    }
    if (T > Ti) {
      const u = easeInOutCubic((T - Ti) / 0.75);
      const r = u * Math.hypot(c.W, c.H) * 0.55;
      items.push({ k: 'fill', shape: { t: 'circle', cx: c.cx, cy: c.cy, r }, role: 'bg', alpha: 1 });
      if (k > 0 && u < 1) items.push({ k: 'fill', shape: { t: 'circle', cx: c.cx, cy: c.cy, r }, role: 'fg', alpha: 0.7 * (1 - u), stroke: Math.max(1, S * 0.006), glow: S * 0.02 * k });
    }
    if (T >= Ti + 0.75) return frame('base', [full()], bottomIn(T, Ti + 0.78, 0.07));
    return frame('base', items);
  },

  /** RGB-split, sliced glitches (stepped at 15 fps) lock into the symbol and title, then a hard flash cut. */
  'glitch-in': (c) => {
    const { T, t, k, S } = c;
    const items: IntroItem[] = [];
    const f = Math.floor(t * 15 + 1e-6);
    const settle = 1 - smooth((T - 0.2) / 1.1);
    const on = T > 0.12 && (T > 0.9 || vibeyHash(c.seed, 501, f) < 0.35 + 0.6 * clamp01(T / 0.9));
    if (T >= 1.72) {
      const flash = 1 - smooth((T - 1.72) / 0.22);
      const it: IntroItem[] = [full()];
      if (flash > 0.01) it.push(full('white', flash * Math.min(1, 0.5 + 0.5 * k)));
      return frame('base', it, bottomIn(T, 1.8, 0.2));
    }
    if (!on) return frame('base', items);
    const amp = S * 0.04 * k * settle;
    const sym = symAt(c, c.cx, c.cy - S * 0.07, S * 0.13, 0, { role: 'fg' });
    const w = words(c);
    const txt = w.title || w.artist;
    const txtItem: IntroTextItem | null = txt ? { k: 'text', text: txt, x: c.cx, y: c.cy + S * 0.13, size: fitSize(c, txt, 0.82, S * 0.08), alpha: 1, role: 'fg', caps: true, weightBoost: true } : null;
    if (amp > 0.5) {
      const jx = (vibeyHash(c.seed, 503, f) - 0.5) * 2 * amp;
      items.push({ ...sym, x: sym.x - amp + jx, role: 'accentA', alpha: 0.85 });
      items.push({ ...sym, x: sym.x + amp - jx, role: 'accentB', alpha: 0.85 });
      if (txtItem) {
        items.push({ ...txtItem, x: txtItem.x - amp * 0.8, role: 'accentA', alpha: 0.85 });
        items.push({ ...txtItem, x: txtItem.x + amp * 0.8, role: 'accentB', alpha: 0.85 });
      }
    }
    items.push(sym);
    if (txtItem) {
      // a few horizontal slices shifted sideways
      const slices = amp > 0.5 ? 3 : 0;
      if (!slices) items.push(txtItem);
      else {
        let y0 = 0;
        for (let i = 0; i < 6; i++) {
          const y1 = i === 5 ? c.H : y0 + c.H * (0.08 + 0.25 * vibeyHash(c.seed, 509 + i, f));
          const shift = i % 2 === 0 ? (vibeyHash(c.seed, 521 + i, f) - 0.5) * amp * 3 : 0;
          items.push({ ...txtItem, band: [y0, y1], dxBand: shift });
          y0 = y1;
        }
      }
    }
    // blocky colour bars
    if (amp > 1 && vibeyHash(c.seed, 531, f) < 0.5) {
      const by = c.H * vibeyHash(c.seed, 533, f);
      items.push({ k: 'fill', shape: { t: 'rect', x: 0, y: by, w: c.W, h: S * 0.012 * (1 + 3 * vibeyHash(c.seed, 537, f)) }, role: vibeyHash(c.seed, 539, f) < 0.5 ? 'accentA' : 'bg', alpha: 0.55 });
    }
    return frame('base', items);
  },

  /** Three turns in from tiny with ghost trails, a squash on landing, then it spins out to fill the frame. */
  'spin-in': (c) => {
    const { T, k, S } = c;
    const items: IntroItem[] = [];
    const s0 = S * 0.16;
    const Tz = 1.5;
    const Tc = 2.25;
    if (T >= Tc) return frame('base', [full()], bottomIn(T, 2.27, 0.13));
    const pose = (tt: number) => {
      const e = easeOutCubic((tt - 0.1) / 0.85);
      const rot = -3 * 2 * Math.PI * (1 - e);
      let sc = s0 * e;
      let sx = 1;
      let sy = 1;
      if (tt > 0.95 && tt < 1.3) {
        const u = (tt - 0.95) / 0.35;
        const sq = Math.sin(u * Math.PI) * 0.16 * k * (1 - u);
        sx = 1 + sq;
        sy = 1 - sq;
      }
      if (tt >= Tz) {
        const u = easeInCubic((tt - Tz) / (Tc - Tz));
        sc = s0 * Math.pow(coverScale(c) / s0, u);
        return { rot: u * 1.6 * Math.PI, sc, sx, sy };
      }
      return { rot, sc, sx, sy };
    };
    // ghosts: the pose a little earlier, fading
    if (T < 1.0 && k > 0) {
      for (let g = 4; g >= 1; g--) {
        const p = pose(T - g * 0.03);
        if (p.sc > 0.5) items.push(symAt(c, c.cx, c.cy, p.sc, p.rot, { role: 'fg', alpha: 0.13 * (5 - g) * Math.min(1, k) * 0.5 }));
      }
    }
    const p = pose(T);
    if (p.sc > 0.5) items.push(symAt(c, c.cx, c.cy, p.sc, p.rot, { sx: p.sx, sy: p.sy, role: 'fg', role2: 'bg', mix: smooth((T - Tz) / 0.4) }));
    return frame('base', items);
  },

  /** Organic blots of colour bloom from a few points and merge until the frame is covered. */
  'ink-spread': (c) => {
    const { T, k, S, W, H } = c;
    const items: IntroItem[] = [];
    const Tc = 2.1;
    if (T >= Tc) return frame('base', [full()], bottomIn(T, 2.15, 0.25));
    const R = Math.hypot(W, H);
    const pts = [
      [0.5, 0.5, 0.0],
      [0.25 + 0.1 * vibeyHash(c.seed, 41), 0.28, 0.25],
      [0.72, 0.7 + 0.1 * vibeyHash(c.seed, 43), 0.4],
      [0.68, 0.22, 0.55],
      [0.3, 0.78, 0.65],
    ];
    pts.forEach(([px, py, delay], i) => {
      const u = (T - 0.1 - delay) / (Tc - 0.1 - delay);
      if (u <= 0) return;
      const r = R * (i === 0 ? 0.62 : 0.4) * Math.pow(clamp01(u), 1.6) * 1.05;
      items.push({ k: 'fill', shape: { t: 'blob', cx: W * px, cy: H * py, r, seed: c.seed + i * 97, wobble: 0.16 * Math.min(1.6, 0.3 + k) }, role: 'bg', alpha: 1 });
    });
    // the symbol in the first blot's colour, sitting in it at first
    const a = smooth((T - 0.05) / 0.25) * (1 - smooth((T - 0.7) / 0.4));
    if (a > 0.01) items.push(symAt(c, c.cx, c.cy, S * 0.1 * (1 + 0.2 * smooth(T / 0.7)), 0, { role: 'fg', alpha: a }));
    return frame('base', items);
  },

  /** A seam of light draws across the middle, the frame splits open on it and the title grows in the gap. */
  'split-reveal': (c) => {
    const { T, k, S, W, H } = c;
    const items: IntroItem[] = [];
    const seam = easeInOutCubic((T - 0.1) / 0.5);
    const open = easeInOutCubic((T - 0.75) / 0.85);
    // the background behind the doors
    items.push(full('bg'));
    const w = words(c);
    const txt = w.title || w.artist;
    if (txt) {
      const sz = fitSize(c, txt, 0.8, S * 0.12);
      items.push({ k: 'text', text: txt, x: c.cx, y: c.cy, size: sz * (0.75 + 0.25 * open), alpha: smooth(open * 1.4) * (1 - smooth((T - 1.7) / 0.25)), role: 'fg', caps: true, tracking: 0.25 - 0.17 * open });
    } else items.push(symAt(c, c.cx, c.cy, S * 0.11 * (0.6 + 0.4 * open), 0, { role: 'fg', alpha: smooth(open * 1.4) * (1 - smooth((T - 1.7) / 0.25)) }));
    const gap = open * H * 0.52;
    if (gap < H * 0.52) {
      items.push({ k: 'fill', shape: { t: 'rect', x: -2, y: -2, w: W + 4, h: H / 2 - gap + 2 }, role: 'base', alpha: 1 });
      items.push({ k: 'fill', shape: { t: 'rect', x: -2, y: H / 2 + gap, w: W + 4, h: H / 2 - gap + 2 }, role: 'base', alpha: 1 });
      const lineA = (open < 0.02 ? 1 : 1 - smooth(open / 0.4)) * Math.min(1, 0.4 + k);
      if (seam > 0 && lineA > 0.01) {
        const lw = seam * W;
        items.push({ k: 'fill', shape: { t: 'rect', x: c.cx - lw / 2, y: H / 2 - gap - S * 0.003, w: lw, h: Math.max(1.5, S * 0.006) }, role: 'fg', alpha: lineA, glow: S * 0.025 * k });
        if (gap > 1) items.push({ k: 'fill', shape: { t: 'rect', x: c.cx - lw / 2, y: H / 2 + gap - S * 0.003, w: lw, h: Math.max(1.5, S * 0.006) }, role: 'fg', alpha: lineA, glow: S * 0.025 * k });
      }
    }
    return frame('base', items, bottomIn(T, 1.6, 0.35));
  },

  /** Hard cuts on the beat (the song's own beats when they fit, else an even grid ending on the first lyric). */
  'beat-flash': (c) => {
    const { T, t, k, S } = c;
    // beat times on the natural clock
    let cuts = c.beats.filter((b) => b > 0.15 && b < c.D - 0.15).map((b) => (b * c.N) / c.D);
    if (cuts.length < 3 || cuts.length > 10) cuts = [0.3, 0.7, 1.1, 1.5];
    cuts = cuts.filter((b) => b <= c.N - 0.3).slice(-6);
    if (cuts.length < 2) cuts = [0.3, 0.7, 1.1, 1.5];
    let n = -1;
    for (let i = 0; i < cuts.length; i++) if (T >= cuts[i]) n = i;
    const items: IntroItem[] = [];
    const last = cuts[cuts.length - 1];
    if (T >= last + 0.25) return frame('base', [full()], bottomIn(T, last + 0.28, 0.2));
    if (n < 0) return frame('base', []);
    const since = T - cuts[n];
    const flash = (1 - smooth(since / 0.12)) * Math.min(1, 0.4 + 0.6 * k);
    const isLast = n === cuts.length - 1;
    const roleBg: IntroRole = isLast ? 'bg' : n % 2 === 0 ? 'bg' : 'base';
    items.push(full(roleBg));
    const step = (n + 1) / cuts.length;
    const sc = S * (0.08 + 0.2 * step) * (1 + 0.12 * (1 - smooth(since / 0.15)));
    if (!isLast) items.push(symAt(c, c.cx, c.cy, sc, n * 0.3 * k, { role: 'fg', glow: roleBg === 'base' ? S * 0.03 * k : 0, glowRole: 'fg' }));
    if (flash > 0.01) items.push(full('white', flash));
    void t;
    return frame('base', items);
  },

  /** A ringed iris opens from the centre onto the background, the title fading in inside it. */
  iris: (c) => {
    const { T, k, S, W, H } = c;
    const u = easeInOutCubic((T - 0.15) / 1.15);
    const r = u * Math.hypot(W, H) * 0.52;
    const items: IntroItem[] = [];
    if (u >= 1) return frame('base', [full()], bottomIn(T, 1.3, 0.3));
    if (r > 0) {
      items.push({ k: 'fill', shape: { t: 'circle', cx: c.cx, cy: c.cy, r }, role: 'bg', alpha: 1 });
      if (k > 0) items.push({ k: 'fill', shape: { t: 'circle', cx: c.cx, cy: c.cy, r: r + S * 0.012 }, role: 'fg', alpha: 0.8 * (1 - u), stroke: Math.max(1, S * 0.008), glow: S * 0.02 * k });
    }
    const w = words(c);
    const txt = w.title || w.artist;
    if (txt) items.push({ k: 'text', text: txt, x: c.cx, y: c.cy, size: fitSize(c, txt, 0.7, S * 0.1), alpha: smooth((T - 0.45) / 0.4) * (1 - smooth((T - 1.25) / 0.25)), role: 'fg', caps: true, tracking: 0.18 });
    return frame('base', items);
  },
};

function bounceEase(x: number): number {
  const u = clamp01(x);
  const n = 7.5625;
  const d = 2.75;
  if (u < 1 / d) return n * u * u;
  if (u < 2 / d) {
    const v = u - 1.5 / d;
    return n * v * v + 0.75;
  }
  if (u < 2.5 / d) {
    const v = u - 2.25 / d;
    return n * v * v + 0.9375;
  }
  const v = u - 2.625 / d;
  return n * v * v + 0.984375;
}

/** vibey's symbol intros: their items with ink = the style background, paper = the start colour. */
function vibeyBuilder(anim: string): Builder {
  return (c) => {
    const u = c.T / c.N;
    // vibey's intros cover the frame at their end; the last 12 % holds the background for the hand-over
    const vd = c.N * 0.88;
    const vt = u * c.N;
    if (vt >= vd) return frame('base', [full()], bottomIn(vt, vd + 0.05, 0.22));
    const f = vibeyIntroFrame({ anim, symbols: [c.sym === 'sparkleRef' ? 'sparkle' : c.sym], mix: 'cycle', seed: c.seed & 0x7fffffff, size: 100 }, vt, vd, c.W, c.H);
    if (f.covered) return frame('base', [full()]);
    const items: IntroItem[] = f.items.map((it) => ({
      k: 'sym',
      sym: it.sym,
      x: it.x,
      y: it.y,
      rot: it.rot,
      scale: it.scale,
      sx: it.sx,
      sy: it.sy,
      alpha: it.alpha,
      role: it.ink === 'paper' ? 'base' : it.ink === 'accentA' ? 'accentA' : it.ink === 'accentB' ? 'accentB' : 'bg',
      blur: it.blur * Math.min(2, c.k),
      trace: it.trace,
      fill: it.fill,
    }));
    return frame('base', items);
  };
}

for (const a of VIBEY_INTRO_ANIMS) BUILDERS[`symbol-${a.id}`] = vibeyBuilder(a.id);

/**
 * Natural clock T for real time t: squeezed evenly when the intro has less room than it needs; with
 * more room it plays at its speed up to its hold point, holds, and plays the rest just before the end.
 */
export function lyricIntroClock(plan: Pick<LyricIntroPlan, 'dur' | 'natural' | 'speed' | 'def'>, t: number): number {
  const N = plan.natural;
  const sf = Math.max(0.05, plan.speed);
  const A = N / sf;
  if (plan.dur <= A + 1e-6) return (t * N) / plan.dur;
  const h = Math.min(N, Math.max(0, plan.def.hold ?? N));
  const a = h / sf;
  const tail = (N - h) / sf;
  if (t < a) return t * sf;
  if (t > plan.dur - tail) return Math.min(N, h + (t - (plan.dur - tail)) * sf);
  return h;
}

/**
 * The intro frame at video time `t` (null when no intro is on screen: before / after it, or none).
 * `bottomSymbol` is the style's bottom symbol id (for 'Same as bottom symbol').
 */
export function lyricIntroFrame(
  plan: LyricIntroPlan | null,
  s: LyricIntroSettings,
  song: LyricIntroSong,
  t: number,
  W: number,
  H: number,
  bottomSymbol?: string
): LyricIntroFrame | null {
  if (!plan || !(t >= 0) || t >= plan.dur) return null;
  const sym = introSymbolFor(plan.def, s, bottomSymbol);
  const showT = s.showTitle ? (song.title || '').trim() : '';
  const showA = s.showArtist ? (song.artist || '').trim() : '';
  const c: Ctx = {
    W,
    H,
    S: Math.min(W, H),
    cx: W / 2,
    cy: H / 2,
    halfDiag: Math.hypot(W, H) / 2,
    T: lyricIntroClock(plan, t),
    t,
    N: plan.natural,
    D: plan.dur,
    k: s.intensity / 100,
    seed: plan.seed,
    sym,
    geo: introSymbolGeo(sym),
    title: showT,
    artist: showA,
    beats: Array.isArray(song.beats) ? (song.beats as number[]).filter((b) => Number.isFinite(b)) : [],
  };
  const build = BUILDERS[plan.def.id] ?? BUILDERS['star-rise'];
  const f = build(c);
  // a solid symbol that already holds the frame: just the background (cheaper, and exact)
  const items: IntroItem[] = [];
  for (const it of f.items) {
    if (it.k === 'sym' && (it.role === 'bg' || (it.role2 === 'bg' && (it.mix ?? 0) >= 1)) && introCovers(it, W, H)) {
      items.length = 0;
      items.push(full());
      continue;
    }
    items.push(it);
  }
  return { ...f, items };
}

/** Real time (s) the intro has covered the frame with the style background (for tests / the hand-over). */
export function lyricIntroCoveredFrom(plan: LyricIntroPlan, s: LyricIntroSettings, song: LyricIntroSong, W: number, H: number, fps = 30): number | null {
  for (let i = 0; i * (1 / fps) < plan.dur; i++) {
    const f = lyricIntroFrame(plan, s, song, i / fps, W, H);
    if (f && f.items.length && f.items[0].k === 'fill' && f.items[0].shape.t === 'full' && f.items[0].role === 'bg' && f.items[0].alpha >= 1) return i / fps;
  }
  return null;
}
