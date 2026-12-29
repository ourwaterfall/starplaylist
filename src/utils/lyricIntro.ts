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
/** The outro after the last lyric (riri v4): off, the same design as the intro, or its own design. */
export type LyricIntroOutroMode = 'off' | 'same' | 'own';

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
  /** Outro after the last lyric (riri v4 only): off, same as the intro, or its own design. */
  outro: LyricIntroOutroMode;
  /** The outro design when outro = 'own' (a riri4 design id). */
  outroPick: string;
  /** Outro length (s), 0.6 .. 8. */
  outroSec: number;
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
  outro: 'off',
  outroPick: 'riri4-rise-fill',
  outroSec: 2.4,
};

/** Outro length limits (s). */
export const RIRI4_OUTRO_MIN = 0.6;
export const RIRI4_OUTRO_MAX = 8;

/** Styles that have the intro (its settings live in style.lyricIntro). */
export const LYRIC_INTRO_STYLES: readonly string[] = ['editorial', 'kinetic-flip', 'riri-v4'];
export function hasLyricIntro(styleId: string | undefined): boolean {
  return LYRIC_INTRO_STYLES.includes(String(styleId || 'kinetic-flip'));
}

export interface LyricIntroDef {
  id: string;
  label: string;
  /** Which group the picker lists it under. */
  group: 'reference' | 'design' | 'symbol' | 'riri4';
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

/**
 * riri v4 symbol intro & outro designs (2026-12-29, the user: "add 12+ the best symbol video intro and
 * outro for riri v4"). Each design is written twice: as an intro (the symbol plays on the cream, then
 * fills the frame with the forest green) and as an outro (the symbol plays on the green after the last
 * lyric, then the green closes over it and the bottom symbol returns).
 * `nIn` / `nOut` are the natural lengths (s); both end 0.45 s after the frame is covered so the bottom
 * symbol has scaled back in by the hand-over.
 */
interface Riri4Design {
  id: string;
  label: string;
  hint: string;
  nIn: number;
  nOut: number;
}
/** The 0.45 s tail every riri4 design keeps after the frame is covered (the bottom symbol scales in). */
const R4_TAIL = 0.45;
export const RIRI4_DESIGNS: readonly Riri4Design[] = [
  { id: 'riri4-rise-fill', label: 'Rise & fill', hint: 'The symbol rises from the bottom, turning, then grows until it fills the frame.', nIn: 2.75, nOut: 2.4 },
  { id: 'riri4-draw-on', label: 'Draw & fill', hint: 'The symbol draws itself on as an outline, fills in with a glow, then grows to fill the frame.', nIn: 2.85, nOut: 2.5 },
  { id: 'riri4-spin-trail', label: 'Spin & trails', hint: 'The symbol spins in with soft motion trails, lands with a squash, then spins out to fill the frame.', nIn: 2.8, nOut: 2.45 },
  { id: 'riri4-sparkle-burst', label: 'Sparkle burst', hint: 'The symbol pops in and throws a ring of sparkles and a shock ring, then grows to fill the frame.', nIn: 2.7, nOut: 2.5 },
  { id: 'riri4-flip-3d', label: '3D flip', hint: 'The symbol flips in like a turning card, settles, then grows to fill the frame.', nIn: 2.8, nOut: 2.5 },
  { id: 'riri4-ring-pulse', label: 'Ring pulse', hint: 'The symbol pops in and sends three rings out, then grows to fill the frame.', nIn: 2.75, nOut: 2.5 },
  { id: 'riri4-drop-bounce', label: 'Drop & bounce', hint: 'The symbol drops in from above, squashes, hops once and settles, then grows to fill the frame.', nIn: 2.9, nOut: 2.55 },
  { id: 'riri4-portal', label: 'Portal', hint: 'Rings stream in towards the symbol like a tunnel, then the symbol turns and grows to fill the frame.', nIn: 2.85, nOut: 2.55 },
  { id: 'riri4-stardust', label: 'Stardust', hint: 'Stardust swirls in and gathers into the symbol, then it grows to fill the frame.', nIn: 2.85, nOut: 2.55 },
  { id: 'riri4-orbit', label: 'Orbit & moons', hint: 'Two small moons circle the symbol on a fine orbit, spiral in, then it grows to fill the frame.', nIn: 2.85, nOut: 2.55 },
  { id: 'riri4-rays', label: 'Sunburst rays', hint: 'Rays breathe out from behind the symbol, then it grows to fill the frame.', nIn: 2.75, nOut: 2.55 },
  { id: 'riri4-glow-pulse', label: 'Glow pulse', hint: 'The symbol breathes with a soft glow, then grows to fill the frame.', nIn: 2.75, nOut: 2.5 },
  { id: 'riri4-bloom-petals', label: 'Bloom petals', hint: 'Eight petals open around the symbol like a flower, fold back, then it grows to fill the frame.', nIn: 2.9, nOut: 2.55 },
  { id: 'riri4-comet', label: 'Comet', hint: 'The symbol sweeps in on a curve with a comet trail, then grows to fill the frame.', nIn: 2.85, nOut: 2.55 },
];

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
  // ---- riri v4: symbol intro & outro designs --------------------------------------------------------------
  ...RIRI4_DESIGNS.map(
    (d): LyricIntroDef => ({ id: d.id, label: d.label, group: 'riri4', natural: d.nIn, symbol: 'bottom', start: 'fg', hint: d.hint, hold: d.nIn - R4_TAIL })
  ),
  // ---- vibey v1's symbol intros ---------------------------------------------------------------------------
  ...VIBEY_INTRO_ANIMS.map(
    (a): LyricIntroDef => ({ id: `symbol-${a.id}`, label: `Symbol: ${a.label}`, group: 'symbol', natural: 2.4, symbol: 'bottom', start: 'black', hold: 2.4 * 0.88, hint: 'One of the vibey v1 symbol intros: the symbol plays in, then grows until it covers the frame.' })
  ),
];

export const LYRIC_INTRO_IDS: readonly string[] = LYRIC_INTROS.map((d) => d.id);
export const LYRIC_INTRO_PICK_OPTIONS: Array<[string, string]> = [['random', 'Random (per video)'], ...LYRIC_INTROS.map((d): [string, string] => [d.id, d.label])];

/** riri v4's own symbol intro / outro designs (each one has an intro and an outro). */
export const RIRI4_INTROS: LyricIntroDef[] = LYRIC_INTROS.filter((d) => d.group === 'riri4');
export const RIRI4_IDS: readonly string[] = RIRI4_INTROS.map((d) => d.id);
/** The outro a riri v4 video plays when its intro is not one of the riri4 designs (and the default own pick). */
export const RIRI4_OUTRO_DEFAULT = 'riri4-rise-fill';
/** riri v4's Intro picker: Random, its own 14 designs first, then every other intro. */
export const RIRI4_INTRO_PICK_OPTIONS: Array<[string, string]> = [
  ['random', 'Random (per video)'],
  ...RIRI4_INTROS.map((d): [string, string] => [d.id, d.label]),
  ...LYRIC_INTROS.filter((d) => d.group !== 'riri4').map((d): [string, string] => [d.id, d.label]),
];
/** riri v4's Outro design picker. */
export const RIRI4_OUTRO_OPTIONS: Array<[string, string]> = RIRI4_INTROS.map((d): [string, string] => [d.id, d.label]);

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
  const outro = r.outro === 'same' || r.outro === 'own' || r.outro === 'off' ? r.outro : D.outro;
  const outroPick = typeof r.outroPick === 'string' && RIRI4_IDS.includes(r.outroPick) ? r.outroPick : D.outroPick;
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
    outro,
    outroPick,
    outroSec: clampN(r.outroSec, RIRI4_OUTRO_MIN, RIRI4_OUTRO_MAX, D.outroSec),
  };
}

// ---- timing ----------------------------------------------------------------------------------------------

export interface LyricIntroSong {
  title?: string;
  artist?: string;
  /** Video time (s) the first lyric line starts (offset applied); undefined / NaN = no lyrics. */
  firstLyricSec?: number;
  /** Video time (s) the last lyric line (and its last word) ends (offset applied); for the riri v4 outro. */
  lastLyricEndSec?: number;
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

// ---- riri v4 symbol intro / outro kit ---------------------------------------------------------------------

const TAU = Math.PI * 2;
/** Progress of T through [a, b], clamped to 0..1. */
const seg = (T: number, a: number, b: number) => clamp01((T - a) / Math.max(1e-6, b - a));
const easeInQuad = (x: number) => {
  const u = clamp01(x);
  return u * u;
};
const easeOutQuad = (x: number) => 1 - (1 - clamp01(x)) * (1 - clamp01(x));

/** Any symbol (the design's own, or an accent like a sparkle, moon or leaf) with its visual middle on (px, py). */
function symOf(c: Ctx, sym: string, px: number, py: number, scale: number, rot: number, extra: Partial<IntroSymItem> = {}): IntroSymItem {
  if (sym === c.sym) return symAt(c, px, py, scale, rot, extra);
  const g = introSymbolGeo(sym);
  const sx = extra.sx ?? 1;
  const sy = extra.sy ?? 1;
  const kk = smooth((scale * g.inR) / c.S / 0.5 - 0.3);
  const ax = g.ax * scale * sx * kk;
  const ay = g.ay * scale * sy * kk;
  const co = Math.cos(rot);
  const si = Math.sin(rot);
  return { k: 'sym', sym, x: px - (ax * co - ay * si), y: py - (ax * si + ay * co), rot, scale, sx, sy, alpha: 1, role: 'bg', blur: 0, ...extra };
}

/** A filled disc. */
const disc = (x: number, y: number, r: number, role: IntroRole, alpha: number, extra: Partial<IntroFillItem> = {}): IntroFillItem => ({
  k: 'fill',
  shape: { t: 'circle', cx: x, cy: y, r: Math.max(0, r) },
  role,
  alpha,
  ...extra,
});

/** A ring (an outlined circle) of line width `w`. */
const ring = (x: number, y: number, r: number, w: number, role: IntroRole, alpha: number, extra: Partial<IntroFillItem> = {}): IntroFillItem => ({
  k: 'fill',
  shape: { t: 'circle', cx: x, cy: y, r: Math.max(0.01, r) },
  role,
  alpha,
  stroke: Math.max(0.5, w),
  ...extra,
});

/** A tapered ray from (x, y) along `ang`, `len` long, `w` wide at its base. */
function rayPts(x: number, y: number, ang: number, len: number, w: number): number[] {
  const co = Math.cos(ang);
  const si = Math.sin(ang);
  return [x - si * w * 0.5, y + co * w * 0.5, x + co * len, y + si * len, x + si * w * 0.5, y - co * w * 0.5];
}

/**
 * An outro's close: the background irises shut over the motif from the centre (a fine rim of the text
 * colour rides its edge). By Tc the disc holds the whole frame, which is the plain background.
 */
function irisClose(c: Ctx, T: number, T0: number, Tc: number, edge: IntroRole): IntroItem[] {
  if (T < T0) return [];
  const u = seg(T, T0, Tc);
  const R = Math.pow(u, 2.2) * c.halfDiag * 1.12;
  const w = Math.max(1.5, 0.007 * c.S);
  return [disc(c.cx, c.cy, R, 'bg', 1), ring(c.cx, c.cy, R + w * 0.5, w, edge, 0.85 * (1 - 0.85 * u))];
}

/**
 * An outro frame before it closes: the plain background, with the style's bottom symbol fading out over
 * the first 0.22 s (the gap frame the last lyric faded into), then the motif's items on top.
 */
function oframe(c: Ctx, items: IntroItem[]): LyricIntroFrame {
  const fade = 1 - smooth(c.T / 0.22);
  return frame('bg', items, fade > 0.01 ? { scale: 1, alpha: fade } : null, 1);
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

  // ---- riri v4 symbol intros (2026-12-29): the symbol in the background colour on the start colour,
  // growing until the background fills the frame, then the bottom symbol scales back in ---------------

  /** Rises from the bottom, turning, then grows until it fills the frame. */
  'riri4-rise-fill': (c) => {
    const { T, k, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('base', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.12;
    const Tr = 1.15;
    const rot = (T - T0) * 110 * DEG;
    if (T >= T0) {
      const e = easeOutCubic(seg(T, T0, Tr));
      if (T < Tr) {
        const y = lerp(0.94, 0.5, e) * c.H;
        const r = lerp(0.05, 0.12, e) * S;
        if (k > 0) items.push(disc(c.cx, y, r * 1.9, 'bg', 0.08 * smooth(seg(T, T0, T0 + 0.4)) * Math.min(1.5, k)));
        items.push(symAt(c, c.cx, y, r, rot));
      } else {
        items.push(symAt(c, c.cx, c.cy, introGrow(T, Tr, 0.12 * S, 0.9 * S, Tc, visualCoverScale(c, (Tc - T0) * 110 * DEG)), rot));
      }
    }
    return frame('base', items);
  },

  /** Draws itself on as an outline, fills in with a glow, then grows to fill the frame. */
  'riri4-draw-on': (c) => {
    const { T, k, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('base', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const Td = 0.12;
    const Tf = 1.25;
    const Tg = 1.62;
    const r0 = 0.15 * S;
    const rot = (T - Td) * 45 * DEG;
    if (T >= Td) {
      if (T < Tg) {
        const glow = 0.05 * S * k * smooth(seg(T, Td, Td + 0.4)) * (1 - 0.4 * smooth(seg(T, Tg - 0.3, Tg)));
        items.push(
          symAt(c, c.cx, c.cy, r0 * (1 + 0.03 * Math.sin(seg(T, Td, Tg) * Math.PI)), rot, {
            trace: smooth(seg(T, Td, Tf)),
            fill: smooth(seg(T, Tf, Tg)),
            glow: glow > 0.5 ? glow : undefined,
            glowRole: 'bg',
          })
        );
      } else {
        items.push(symAt(c, c.cx, c.cy, introGrow(T, Tg, r0, 0.8 * S, Tc, visualCoverScale(c, (Tc - Td) * 45 * DEG)), rot));
      }
    }
    return frame('base', items);
  },

  /** Spins in with soft motion trails, lands with a squash, then spins out to fill the frame. */
  'riri4-spin-trail': (c) => {
    const { T, k, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('base', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.1;
    const Tl = 1.25;
    const Tg = 1.45;
    const r0 = 0.13 * S;
    const ang = (tt: number) => (1 - Math.pow(1 - seg(tt, T0, Tl), 2.2)) * 720 * DEG + Math.max(0, tt - Tl) * 160 * DEG;
    if (T >= T0) {
      if (T < Tg) {
        const e = easeOutCubic(seg(T, T0, Tl));
        const r = lerp(0.03, r0, e);
        const sq = T < Tl ? Math.pow(seg(T, Tl - 0.12, Tl), 2) : Math.exp(-(T - Tl) / 0.1);
        for (let i = 3; i >= 1; i--) {
          const dt = i * 0.055;
          if (T - dt < T0) continue;
          items.push(symAt(c, c.cx, c.cy, r * (1 - 0.07 * i), ang(T - dt), { alpha: 0.22 / i, blur: k > 0 ? 1.6 * i * k : 0 }));
        }
        items.push(symAt(c, c.cx, c.cy, r, ang(T), { sx: 1 + 0.14 * sq, sy: 1 - 0.16 * sq }));
      } else {
        items.push(symAt(c, c.cx, c.cy, introGrow(T, Tg, r0, 1.0 * S, Tc, visualCoverScale(c, ang(Tc))), ang(T)));
      }
    }
    return frame('base', items);
  },

  /** Pops in and throws a ring of sparkles and a shock ring, then grows to fill the frame. */
  'riri4-sparkle-burst': (c) => {
    const { T, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('base', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.1;
    const Tp = 0.55;
    const Tg = 1.35;
    const r0 = 0.13 * S;
    const bu = seg(T, Tp - 0.05, Tg);
    if (T > Tp - 0.05 && bu < 1) {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU + 0.26 + vibeyHash(c.seed, 701, i) * 0.5;
        const d = lerp(0.14, 0.44 + 0.12 * vibeyHash(c.seed, 703, i), easeOutCubic(bu)) * S;
        const sz = (0.016 + 0.012 * vibeyHash(c.seed, 707, i)) * S * (1 - 0.4 * bu);
        items.push(symOf(c, 'sparkle', c.cx + Math.cos(a) * d, c.cy + Math.sin(a) * d, sz, a, { alpha: (1 - smooth(bu)) * 0.95 }));
      }
      const rr = lerp(r0, 0.44 * S, easeOutCubic(bu));
      items.push(ring(c.cx, c.cy, rr, Math.max(1.5, 0.01 * S * (1 - 0.6 * bu)), 'bg', 0.5 * (1 - smooth(bu))));
    }
    if (T >= T0) {
      if (T < Tg) {
        const r = r0 * Math.max(0, introEaseOutBack(seg(T, T0, Tp), 1.6)) * (1 + 0.03 * Math.sin(seg(T, Tp, Tg) * TAU));
        items.push(symAt(c, c.cx, c.cy, r, 0));
      } else {
        items.push(symAt(c, c.cx, c.cy, introGrow(T, Tg, r0, 0.9 * S, Tc, visualCoverScale(c, 0)), 0));
      }
    }
    return frame('base', items);
  },

  /** Flips in like a turning card, settles, then grows to fill the frame. */
  'riri4-flip-3d': (c) => {
    const { T, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('base', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.1;
    const Tf = 1.15;
    const Tg = 1.45;
    const r0 = 0.14 * S;
    if (T >= T0) {
      if (T < Tg) {
        const u = seg(T, T0, Tf);
        const flip = (1 - easeOutCubic(u)) * 540 * DEG;
        const sx = Math.cos(flip);
        items.push(symAt(c, c.cx, c.cy, r0, 0, { sx: Math.abs(sx) < 0.03 ? 0.03 : sx, sy: 1 + 0.06 * Math.abs(Math.sin(flip)), alpha: smooth(seg(T, T0, T0 + 0.22)) }));
      } else {
        items.push(symAt(c, c.cx, c.cy, introGrow(T, Tg, r0, 0.9 * S, Tc, visualCoverScale(c, 0)), 0));
      }
    }
    return frame('base', items);
  },

  /** Pops in and sends three rings out, then grows to fill the frame. */
  'riri4-ring-pulse': (c) => {
    const { T, k, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('base', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.12;
    const Tg = 1.45;
    const r0 = 0.13 * S;
    for (let i = 0; i < 3; i++) {
      const t0 = T0 + 0.1 + i * 0.34;
      const u = seg(T, t0, t0 + 0.95);
      if (T > t0 && u < 1) {
        items.push(ring(c.cx, c.cy, lerp(r0, 0.62 * S, easeOutCubic(u)), Math.max(1.5, 0.012 * S * (1 - 0.5 * u)), 'bg', 0.7 * (1 - smooth(u)) * (0.6 + 0.4 * Math.min(1.5, k))));
      }
    }
    if (T >= T0) {
      if (T < Tg) {
        const r = r0 * Math.max(0.02, introEaseOutBack(seg(T, T0, 0.62), 1.8)) * (1 + 0.025 * Math.sin(seg(T, 0.62, Tg) * TAU));
        items.push(symAt(c, c.cx, c.cy, r, 0));
      } else {
        items.push(symAt(c, c.cx, c.cy, introGrow(T, Tg, r0, 0.9 * S, Tc, visualCoverScale(c, 0)), 0));
      }
    }
    return frame('base', items);
  },

  /** Drops in from above, squashes, hops once and settles, then grows to fill the frame. */
  'riri4-drop-bounce': (c) => {
    const { T, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('base', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.08;
    const Tl = 1.15;
    const Tg = Tl + 0.4;
    const r0 = 0.13 * S;
    if (T >= T0) {
      if (T < Tl) {
        const u = seg(T, T0, Tl);
        items.push(symAt(c, c.cx, lerp(-0.12, 0.5, easeInQuad(u)) * c.H, r0, 0, { sx: 1 - 0.08 * u, sy: 1 + 0.12 * u }));
      } else {
        const s = T - Tl;
        if (T < Tg) {
          const sq = Math.exp(-s / 0.09);
          const hop = Math.sin(clamp01(s / 0.4) * Math.PI) * 0.05 * c.H;
          items.push(symAt(c, c.cx, c.cy - hop, r0, 0, { sx: 1 + 0.16 * sq, sy: 1 - 0.18 * sq }));
        } else {
          items.push(symAt(c, c.cx, c.cy, introGrow(T, Tg, r0, 0.9 * S, Tc, visualCoverScale(c, 0)), 0));
        }
      }
    }
    return frame('base', items);
  },

  /** Rings stream in towards the symbol like a tunnel, then the symbol turns and grows to fill the frame. */
  'riri4-portal': (c) => {
    const { T, k, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('base', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const Tg = 1.5;
    const r0 = 0.11 * S;
    if (T > 0.1) {
      for (let i = 0; i < 6; i++) {
        const ph = (T / 1.1 + i / 6) % 1;
        const rr = lerp(0.68, r0, easeInQuad(ph)) * S;
        items.push(ring(c.cx, c.cy, rr, Math.max(1.2, 0.008 * S * (1 - ph * 0.5)), 'bg', Math.sin(ph * Math.PI) * 0.55 * (0.6 + 0.4 * Math.min(1.5, k))));
      }
    }
    if (T < Tg) {
      const r = r0 * Math.max(0.02, introEaseOutBack(seg(T, 0.1, 0.7), 1.5)) * (1 + 0.03 * Math.sin(T * 6));
      items.push(symAt(c, c.cx, c.cy, r, T * 0.6));
    } else {
      items.push(symAt(c, c.cx, c.cy, introGrow(T, Tg, r0, 0.9 * S, Tc, visualCoverScale(c, Tc * 0.6)), T * 0.6));
    }
    return frame('base', items);
  },

  /** Stardust swirls in and gathers into the symbol, then it grows to fill the frame. */
  'riri4-stardust': (c) => {
    const { T, k, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('base', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const Ta = 0.1;
    const Tb = 1.2;
    for (let i = 0; i < 30; i++) {
      const a = vibeyHash(c.seed, 901, i) * TAU;
      const d0 = (0.32 + 0.5 * vibeyHash(c.seed, 903, i)) * S;
      const delay = 0.28 * vibeyHash(c.seed, 905, i);
      const u = seg(T, Ta + delay, Tb + delay * 0.5);
      if (u <= 0 || u >= 1) continue;
      const e = easeInCubic(u);
      const d = lerp(d0, 0.03 * S, e);
      const sz = (0.01 + 0.012 * vibeyHash(c.seed, 907, i)) * S * (0.6 + 0.4 * (1 - u));
      const sw = (1 - e) * 0.9;
      items.push(symOf(c, 'sparkle', c.cx + Math.cos(a + sw) * d, c.cy + Math.sin(a + sw) * d, sz, a + sw, { alpha: Math.sin(Math.PI * Math.pow(u, 0.7)) * 0.9 }));
    }
    const Tg = 1.4;
    const r0 = 0.12 * S;
    if (T >= 0.85) {
      const gl = k > 0 ? (0.05 * S * k * (1 - smooth(seg(T, 0.9, 1.6))) + 0.012 * S * k) : 0;
      if (T < Tg) {
        const r = r0 * Math.max(0.02, introEaseOutBack(seg(T, 0.85, Tg), 1.7)) * (1 + 0.03 * Math.sin(seg(T, 0.85, Tg) * TAU));
        items.push(symAt(c, c.cx, c.cy, r, 0, { glow: gl > 0.5 ? gl : undefined, glowRole: 'bg' }));
      } else {
        items.push(symAt(c, c.cx, c.cy, introGrow(T, Tg, r0, 0.9 * S, Tc, visualCoverScale(c, 0)), 0));
      }
    }
    return frame('base', items);
  },

  /** Two small moons circle the symbol on a fine orbit, spiral in, then it grows to fill the frame. */
  'riri4-orbit': (c) => {
    const { T, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('base', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const Tg = 1.5;
    const r0 = 0.11 * S;
    const orb = 0.24 * S;
    const ra = smooth(seg(T, 0.35, 0.9)) * (1 - smooth(seg(T, Tg - 0.15, Tg + 0.1)));
    if (ra > 0.01) items.push(ring(c.cx, c.cy, orb, Math.max(1.2, 0.005 * S), 'bg', 0.45 * ra));
    for (let i = 0; i < 2; i++) {
      const t0 = 0.3 + i * 0.18;
      if (T < t0) continue;
      const a = (T - t0) * (2.4 + i * 0.5) + i * Math.PI;
      const rr = orb * lerp(0.4, 1, easeOutCubic(seg(T, t0, t0 + 0.45))) * (1 - easeInCubic(seg(T, Tg - 0.55, Tg)));
      const al = smooth(seg(T, t0, t0 + 0.3)) * (1 - smooth(seg(T, Tg - 0.2, Tg)));
      if (al > 0.01) items.push(symOf(c, 'moon', c.cx + Math.cos(a) * rr, c.cy + Math.sin(a) * rr, (0.035 - 0.008 * i) * S, a * 0.5, { alpha: al }));
    }
    if (T < Tg) {
      const r = r0 * Math.max(0.02, introEaseOutBack(seg(T, 0.1, 0.65), 1.6)) * (1 + 0.025 * Math.sin(seg(T, 0.65, Tg) * TAU));
      items.push(symAt(c, c.cx, c.cy, r, 0));
    } else {
      items.push(symAt(c, c.cx, c.cy, introGrow(T, Tg, r0, 0.9 * S, Tc, visualCoverScale(c, 0)), 0));
    }
    return frame('base', items);
  },

  /** Rays breathe out from behind the symbol, then it grows to fill the frame. */
  'riri4-rays': (c) => {
    const { T, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('base', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const Tg = 1.45;
    const r0 = 0.12 * S;
    const grow = smooth(seg(T, 0.2, 0.95));
    const fade = 1 - smooth(seg(T, Tg - 0.35, Tg + 0.05));
    if (grow > 0.001 && fade > 0.001) {
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * TAU + T * 0.35;
        const long = i % 2 === 0;
        const len = lerp(r0 * 1.5, (long ? 0.44 : 0.3) * S, easeOutCubic(grow)) * (0.85 + 0.3 * Math.abs(Math.sin(T * 2.2 + i * 0.8)));
        items.push({ k: 'fill', shape: { t: 'poly', pts: rayPts(c.cx, c.cy, a, len, (long ? 0.05 : 0.03) * S * grow) }, role: 'bg', alpha: 0.85 * fade });
      }
    }
    if (T < Tg) {
      const r = r0 * Math.max(0.02, introEaseOutBack(seg(T, 0.1, 0.65), 1.6)) * (1 + 0.025 * Math.sin(seg(T, 0.65, Tg) * TAU));
      // the symbol sits on a disc of the start colour so the rays stay behind it
      if (T >= 0.1 && fade > 0.01) items.push(disc(c.cx, c.cy, r * 1.32, 'base', 1));
      items.push(symAt(c, c.cx, c.cy, r, 0));
    } else {
      items.push(symAt(c, c.cx, c.cy, introGrow(T, Tg, r0, 0.9 * S, Tc, visualCoverScale(c, 0)), 0));
    }
    return frame('base', items);
  },

  /** The symbol breathes with a soft glow, then grows to fill the frame. */
  'riri4-glow-pulse': (c) => {
    const { T, k, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('base', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const Tg = 1.5;
    const r0 = 0.13 * S;
    const env = 1 - smooth(seg(T, Tg - 0.3, Tg));
    const beat = (0.5 - 0.5 * Math.cos((T * TAU) / 0.55)) * env;
    const a = smooth(seg(T, 0.08, 0.5));
    if (a > 0.01) {
      if (k > 0) items.push(disc(c.cx, c.cy, r0 * (1.9 + 0.35 * beat), 'bg', 0.1 * a * (0.6 + 0.4 * Math.min(1.5, k)) * env));
      const gl = (0.05 + 0.045 * beat) * S * a * k;
      if (T < Tg) items.push(symAt(c, c.cx, c.cy, r0 * a * (1 + 0.05 * beat), 0, { glow: gl > 0.5 ? gl : undefined, glowRole: 'bg' }));
      else items.push(symAt(c, c.cx, c.cy, introGrow(T, Tg, r0, 0.9 * S, Tc, visualCoverScale(c, 0)), 0, { glow: gl > 0.5 ? gl : undefined, glowRole: 'bg' }));
    }
    return frame('base', items);
  },

  /** Eight petals open around the symbol like a flower, fold back, then it grows to fill the frame. */
  'riri4-bloom-petals': (c) => {
    const { T, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('base', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const Tg = 1.55;
    const r0 = 0.115 * S;
    const open = easeOutCubic(seg(T, 0.15, 1.05));
    const close = smooth(seg(T, Tg - 0.4, Tg));
    const fold = open * (1 - close);
    if (fold > 0.01) {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU + (1 - open) * 0.9 + T * 0.12;
        const d = lerp(r0 * 0.8, r0 * 2.35, fold);
        items.push(
          symOf(c, 'leaf', c.cx + Math.cos(a) * d, c.cy + Math.sin(a) * d, 0.085 * S * (0.55 + 0.45 * fold), a + Math.PI / 2, {
            alpha: 0.9 * smooth(seg(T, 0.15, 0.4)) * (1 - close),
          })
        );
      }
    }
    if (T < Tg) {
      const r = r0 * Math.max(0.02, introEaseOutBack(seg(T, 0.1, 0.6), 1.6)) * (1 + 0.025 * Math.sin(seg(T, 0.6, Tg) * TAU));
      items.push(symAt(c, c.cx, c.cy, r, 0));
    } else {
      items.push(symAt(c, c.cx, c.cy, introGrow(T, Tg, r0, 0.9 * S, Tc, visualCoverScale(c, 0)), 0));
    }
    return frame('base', items);
  },

  /** The symbol sweeps in on a curve with a comet trail, then grows to fill the frame. */
  'riri4-comet': (c) => {
    const { T, k, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('base', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.1;
    const Ta = 1.25;
    const Tg = 1.5;
    const r0 = 0.12 * S;
    const rot = (T - T0) * 4.2;
    const p0 = { x: -0.12 * c.W, y: 1.08 * c.H };
    const p1 = { x: 0.2 * c.W, y: 0.85 * c.H };
    const at = (u: number) => {
      const v = 1 - u;
      return { x: v * v * p0.x + 2 * v * u * p1.x + u * u * c.cx, y: v * v * p0.y + 2 * v * u * p1.y + u * u * c.cy };
    };
    if (T >= T0) {
      if (T < Tg) {
        const e = easeOutCubic(seg(T, T0, Ta));
        for (let i = 4; i >= 1; i--) {
          const uu = Math.max(0, e - i * 0.04);
          const pt = at(uu);
          items.push(symAt(c, pt.x, pt.y, r0 * (1 - 0.06 * i), rot - i * 0.16, { alpha: 0.24 / i, blur: k > 0 ? 1.5 * i * k : 0 }));
        }
        const head = at(e);
        items.push(symAt(c, head.x, head.y, r0, rot));
      } else {
        items.push(symAt(c, c.cx, c.cy, introGrow(T, Tg, r0, 0.9 * S, Tc, visualCoverScale(c, (Tc - T0) * 4.2)), rot));
      }
    }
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
 * riri v4 symbol outros (2026-12-29): each design's outro. It starts on the plain background with the
 * style's bottom symbol fading out (the frame the last lyric faded into), plays the symbol in the text
 * colour on the background, then the background closes over it from the centre and the bottom symbol
 * scales back in — the video ends on the plain background, like the intro hands over to the lyrics.
 */
const OUTRO_BUILDERS: Record<string, Builder> = {
  /** Rises from the bottom symbol's spot to the centre, turning, then lifts away as the background closes. */
  'riri4-rise-fill': (c) => {
    const { T, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('bg', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.15;
    const Tr = 1.0;
    const rot = -(T - T0) * 120 * DEG;
    if (T >= T0) {
      const e = easeOutCubic(seg(T, T0, Tr));
      const out = smooth(seg(T, Tr, Tc - 0.25));
      items.push(symAt(c, c.cx, lerp(0.93, 0.5, e) * c.H - out * 0.06 * c.H, lerp(0.055, 0.13, e) * S * (1 - 0.25 * out), rot, { role: 'fg', alpha: 1 - out }));
    }
    items.push(...irisClose(c, T, Tc - 0.6, Tc, 'fg'));
    return oframe(c, items);
  },

  /** Draws itself on as an outline, fills in with a glow, then shrinks away as the background closes. */
  'riri4-draw-on': (c) => {
    const { T, k, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('bg', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const Td = 0.12;
    const Tf = 1.0;
    const Tg = 1.35;
    const r0 = 0.16 * S;
    const rot = -(T - Td) * 40 * DEG;
    if (T >= Td && T < Tg + 0.25) {
      const fade = 1 - smooth(seg(T, Tg, Tg + 0.25));
      const glow = 0.05 * S * k * smooth(seg(T, Td, Td + 0.35)) * fade;
      items.push(
        symAt(c, c.cx, c.cy, r0 * (1 - 0.2 * smooth(seg(T, Tg, Tg + 0.25))), rot, {
          role: 'fg',
          trace: smooth(seg(T, Td, Tf)),
          fill: smooth(seg(T, Tf, Tg)),
          alpha: fade,
          glow: glow > 0.5 ? glow : undefined,
          glowRole: 'fg',
        })
      );
    }
    items.push(...irisClose(c, T, Tc - 0.55, Tc, 'fg'));
    return oframe(c, items);
  },

  /** Spins up with motion trails, then shrinks into the centre as the background closes. */
  'riri4-spin-trail': (c) => {
    const { T, k, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('bg', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.12;
    const Tp = 1.15;
    const r0 = 0.07 * S;
    const ang = (tt: number) => Math.pow(seg(tt, T0, Tp), 1.6) * 1080 * DEG + Math.max(0, tt - Tp) * 420 * DEG;
    const rad = (tt: number) => lerp(r0, 0.14 * S, easeOutCubic(seg(tt, T0, Tp))) * (1 - 0.65 * smooth(seg(tt, Tp, Tc - 0.1)));
    if (T >= T0) {
      const al = smooth(seg(T, T0, T0 + 0.18)) * (1 - smooth(seg(T, Tp, Tc - 0.15)));
      if (al > 0.01) {
        for (let i = 3; i >= 1; i--) {
          const tt = T - i * 0.05;
          if (tt < T0) continue;
          items.push(symAt(c, c.cx, c.cy, rad(tt), ang(tt), { role: 'fg', alpha: (0.2 / i) * al, blur: k > 0 ? 1.5 * i * k : 0 }));
        }
        items.push(symAt(c, c.cx, c.cy, rad(T), ang(T), { role: 'fg', alpha: al }));
      }
    }
    items.push(...irisClose(c, T, Tc - 0.55, Tc, 'fg'));
    return oframe(c, items);
  },

  /** Pops in, then throws a ring of sparkles and a shock ring as it shrinks away. */
  'riri4-sparkle-burst': (c) => {
    const { T, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('bg', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.12;
    const Tp = 0.55;
    const Tb = 0.8;
    const Te = 1.5;
    const r0 = 0.14 * S;
    if (T >= T0 && T < Tp) items.push(symAt(c, c.cx, c.cy, r0 * Math.max(0.02, introEaseOutBack(seg(T, T0, Tp), 1.6)), 0, { role: 'fg' }));
    if (T >= Tp && T < Tb) items.push(symAt(c, c.cx, c.cy, r0 * (1 + 0.02 * Math.sin(seg(T, Tp, Tb) * TAU)), 0, { role: 'fg' }));
    const bu = seg(T, Tb, Te);
    if (T >= Tb && bu < 1) {
      const gone = smooth(seg(T, Tb, Tb + 0.25));
      if (gone < 1) items.push(symAt(c, c.cx, c.cy, r0 * (1 - 0.5 * gone), 0, { role: 'fg', alpha: 1 - gone }));
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU + 0.26 + vibeyHash(c.seed, 701, i) * 0.5;
        const d = lerp(0.12, 0.46 + 0.12 * vibeyHash(c.seed, 703, i), easeOutCubic(bu)) * S;
        const sz = (0.016 + 0.012 * vibeyHash(c.seed, 707, i)) * S * (1 - 0.4 * bu);
        items.push(symOf(c, 'sparkle', c.cx + Math.cos(a) * d, c.cy + Math.sin(a) * d, sz, a, { role: 'fg', alpha: (1 - smooth(bu)) * 0.95 }));
      }
      items.push(ring(c.cx, c.cy, lerp(r0, 0.46 * S, easeOutCubic(bu)), Math.max(1.5, 0.01 * S * (1 - 0.6 * bu)), 'fg', 0.5 * (1 - smooth(bu))));
    }
    items.push(...irisClose(c, T, Tc - 0.55, Tc, 'fg'));
    return oframe(c, items);
  },

  /** Flips in like a turning card, rests, then flips out and shrinks away. */
  'riri4-flip-3d': (c) => {
    const { T, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('bg', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.12;
    const Tf = 0.8;
    const To = 0.95;
    const Te = 1.55;
    const r0 = 0.15 * S;
    if (T >= T0 && T < Te) {
      const flip = (1 - easeOutCubic(seg(T, T0, Tf))) * 90 * DEG + easeInCubic(seg(T, To, Te)) * 90 * DEG;
      const sx = Math.cos(flip);
      const gone = smooth(seg(T, To, Te));
      items.push(
        symAt(c, c.cx, c.cy, r0 * (1 - 0.3 * gone), 0, {
          role: 'fg',
          sx: Math.abs(sx) < 0.03 ? 0.03 : sx,
          sy: 1 + 0.06 * Math.abs(Math.sin(flip)),
          alpha: smooth(seg(T, T0, T0 + 0.2)) * (1 - gone),
        })
      );
    }
    items.push(...irisClose(c, T, Tc - 0.55, Tc, 'fg'));
    return oframe(c, items);
  },

  /** Three rings fall in towards the symbol, then it shrinks away as the background closes. */
  'riri4-ring-pulse': (c) => {
    const { T, k, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('bg', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.12;
    const Tp = 0.62;
    const r0 = 0.14 * S;
    for (let i = 0; i < 3; i++) {
      const t0 = 0.3 + i * 0.3;
      const u = seg(T, t0, t0 + 0.85);
      if (T > t0 && u < 1) {
        items.push(ring(c.cx, c.cy, lerp(0.64 * S, r0, easeInCubic(u)), Math.max(1.5, 0.012 * S * (0.6 + 0.4 * u)), 'fg', 0.7 * Math.sin(Math.PI * Math.pow(u, 0.7)) * (0.6 + 0.4 * Math.min(1.5, k))));
      }
    }
    if (T >= T0) {
      const out = smooth(seg(T, 1.35, 1.75));
      const r = r0 * Math.max(0.02, introEaseOutBack(seg(T, T0, Tp), 1.7)) * (1 - 0.6 * out);
      items.push(symAt(c, c.cx, c.cy, r, 0, { role: 'fg', alpha: 1 - out }));
    }
    items.push(...irisClose(c, T, Tc - 0.55, Tc, 'fg'));
    return oframe(c, items);
  },

  /** Drops in from above, squashes, hops once, then shrinks away as the background closes. */
  'riri4-drop-bounce': (c) => {
    const { T, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('bg', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.12;
    const Tl = 0.85;
    const Tg = Tl + 0.45;
    const r0 = 0.14 * S;
    if (T >= T0) {
      if (T < Tl) {
        const u = seg(T, T0, Tl);
        items.push(symAt(c, c.cx, lerp(-0.1, 0.5, easeInQuad(u)) * c.H, r0, 0, { role: 'fg', sx: 1 - 0.08 * u, sy: 1 + 0.12 * u }));
      } else {
        const s = T - Tl;
        const hop = Math.sin(clamp01(s / 0.45) * Math.PI) * 0.045 * c.H;
        const sq = Math.exp(-s / 0.09);
        const out = smooth(seg(T, Tg, Tg + 0.3));
        if (out < 1) {
          items.push(symAt(c, c.cx, c.cy - hop, r0 * (1 - 0.3 * out), 0, { role: 'fg', sx: 1 + 0.16 * sq * (1 - out), sy: 1 - 0.18 * sq * (1 - out), alpha: 1 - out }));
        }
      }
    }
    items.push(...irisClose(c, T, Tc - 0.6, Tc, 'fg'));
    return oframe(c, items);
  },

  /** Rings stream out from the symbol like a tunnel opening, then it shrinks away as the background closes. */
  'riri4-portal': (c) => {
    const { T, k, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('bg', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.12;
    const Tg = 1.4;
    const r0 = 0.12 * S;
    if (T > 0.15) {
      for (let i = 0; i < 6; i++) {
        const ph = (T / 1.0 + i / 6) % 1;
        items.push(ring(c.cx, c.cy, lerp(r0, 0.7, easeOutCubic(ph)) * S, Math.max(1.2, 0.008 * S * (0.5 + 0.5 * ph)), 'fg', Math.sin(ph * Math.PI) * 0.55 * (0.6 + 0.4 * Math.min(1.5, k))));
      }
    }
    if (T >= T0) {
      const out = smooth(seg(T, Tg - 0.25, Tg + 0.15));
      const r = r0 * Math.max(0.02, introEaseOutBack(seg(T, T0, 0.65), 1.5)) * (1 + 0.03 * Math.sin(T * 6)) * (1 - 0.7 * out);
      items.push(symAt(c, c.cx, c.cy, r, T * 0.7, { role: 'fg', alpha: 1 - out }));
    }
    items.push(...irisClose(c, T, Tc - 0.55, Tc, 'fg'));
    return oframe(c, items);
  },

  /** The symbol pops in and breathes while stardust spirals in and gathers into it, then the background closes. */
  'riri4-stardust': (c) => {
    const { T, k, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('bg', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.12;
    const Tp = 0.6;
    const r0 = 0.13 * S;
    if (T >= T0) {
      const e = Math.max(0.02, introEaseOutBack(seg(T, T0, Tp), 1.7));
      const beat = Math.sin(Math.max(0, T - Tp) * (TAU / 0.75));
      const gl = k > 0 ? 0.035 * S * k * (0.65 + 0.35 * beat) : 0;
      items.push(symAt(c, c.cx, c.cy, r0 * e * (1 + 0.035 * beat), 0, { role: 'fg', glow: gl > 0.5 ? gl : undefined, glowRole: 'fg' }));
    }
    // 34 sparkles spiral in to the symbol in a loop: each has its own radius, period and start
    const PER = 1.2;
    for (let i = 0; i < 34; i++) {
      const a = vibeyHash(c.seed, 901, i) * TAU;
      const d0 = (0.3 + 0.5 * vibeyHash(c.seed, 903, i)) * S;
      const off = 0.6 * vibeyHash(c.seed, 905, i);
      const tt = T - 0.3 - off;
      if (tt < 0) continue;
      const u = (tt / PER) % 1;
      const e = easeInCubic(u);
      const d = lerp(d0, 0.02 * S, e);
      const sz = (0.01 + 0.012 * vibeyHash(c.seed, 907, i)) * S * (0.6 + 0.4 * (1 - u));
      const sw = (1 - e) * 1.1;
      items.push(symOf(c, 'sparkle', c.cx + Math.cos(a + sw) * d, c.cy + Math.sin(a + sw) * d, sz, a + sw, { role: 'fg', alpha: Math.sin(Math.PI * Math.pow(u, 0.7)) * 0.85 }));
    }
    items.push(...irisClose(c, T, Tc - 0.55, Tc, 'fg'));
    return oframe(c, items);
  },

  /** Two moons circle the symbol on a fine orbit while it fades away. */
  'riri4-orbit': (c) => {
    const { T, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('bg', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.12;
    const Tp = 0.65;
    const Tg = 1.45;
    const r0 = 0.12 * S;
    const orb = 0.24 * S;
    const out = smooth(seg(T, Tg - 0.3, Tg + 0.15));
    const ra = smooth(seg(T, 0.4, 0.95)) * (1 - out);
    if (ra > 0.01) items.push(ring(c.cx, c.cy, orb, Math.max(1.2, 0.005 * S), 'fg', 0.45 * ra));
    for (let i = 0; i < 2; i++) {
      const t0 = 0.35 + i * 0.16;
      if (T < t0) continue;
      const a = (T - t0) * (2.2 + i * 0.5) + i * Math.PI;
      const rr = orb * lerp(0.35, 1, easeOutCubic(seg(T, t0, t0 + 0.5)));
      const al = smooth(seg(T, t0, t0 + 0.3)) * (1 - out);
      if (al > 0.01) items.push(symOf(c, 'moon', c.cx + Math.cos(a) * rr, c.cy + Math.sin(a) * rr, (0.035 - 0.008 * i) * S, a * 0.5, { role: 'fg', alpha: al }));
    }
    if (T >= T0 && out < 1) {
      const r = r0 * Math.max(0.02, introEaseOutBack(seg(T, T0, Tp), 1.6)) * (1 + 0.025 * Math.sin(seg(T, Tp, Tg) * TAU)) * (1 - 0.55 * out);
      items.push(symAt(c, c.cx, c.cy, r, 0, { role: 'fg', alpha: 1 - out }));
    }
    items.push(...irisClose(c, T, Tc - 0.55, Tc, 'fg'));
    return oframe(c, items);
  },

  /** Rays breathe out from behind the symbol, then retract as it shrinks away. */
  'riri4-rays': (c) => {
    const { T, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('bg', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.12;
    const Tp = 0.6;
    const Tg = 1.45;
    const r0 = 0.13 * S;
    const out = smooth(seg(T, Tg - 0.3, Tg + 0.1));
    const grow = smooth(seg(T, 0.2, 0.95)) * (1 - out);
    if (grow > 0.001) {
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * TAU - T * 0.35;
        const long = i % 2 === 0;
        const len = lerp(r0 * 1.5, (long ? 0.44 : 0.3) * S, easeOutCubic(grow)) * (0.85 + 0.3 * Math.abs(Math.sin(T * 2.2 + i * 0.8)));
        items.push({ k: 'fill', shape: { t: 'poly', pts: rayPts(c.cx, c.cy, a, len, (long ? 0.05 : 0.03) * S * grow) }, role: 'fg', alpha: 0.85 * Math.min(1, grow * 1.5) * (1 - out) });
      }
    }
    if (T >= T0 && out < 1) {
      const r = r0 * Math.max(0.02, introEaseOutBack(seg(T, T0, Tp), 1.6)) * (1 + 0.025 * Math.sin(seg(T, Tp, Tg) * TAU)) * (1 - 0.6 * out);
      if (grow > 0.01) items.push(disc(c.cx, c.cy, r * 1.32, 'bg', 1));
      items.push(symAt(c, c.cx, c.cy, r, 0, { role: 'fg', alpha: 1 - out }));
    }
    items.push(...irisClose(c, T, Tc - 0.55, Tc, 'fg'));
    return oframe(c, items);
  },

  /** The symbol breathes with a soft glow, then shrinks away as the background closes. */
  'riri4-glow-pulse': (c) => {
    const { T, k, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('bg', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.1;
    const Tp = 0.55;
    const Tg = 1.4;
    const r0 = 0.14 * S;
    const a = smooth(seg(T, T0, Tp));
    const env = 1 - smooth(seg(T, Tg, Tg + 0.3));
    const beat = (0.5 - 0.5 * Math.cos((T * TAU) / 0.6)) * env;
    if (a > 0.01 && env > 0.01) {
      if (k > 0) items.push(disc(c.cx, c.cy, r0 * (1.8 + 0.4 * beat) * (0.5 + 0.5 * env), 'fg', 0.1 * a * (0.6 + 0.4 * Math.min(1.5, k)) * env));
      const gl = (0.05 + 0.05 * beat) * S * a * k * env;
      items.push(symAt(c, c.cx, c.cy, r0 * a * (1 + 0.06 * beat) * (0.45 + 0.55 * env), 0, { role: 'fg', alpha: Math.min(1, env * 1.5), glow: gl > 0.5 ? gl : undefined, glowRole: 'fg' }));
    }
    items.push(...irisClose(c, T, Tc - 0.6, Tc, 'fg'));
    return oframe(c, items);
  },

  /** Petals open around the symbol like a flower, fold shut, then it shrinks away. */
  'riri4-bloom-petals': (c) => {
    const { T, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('bg', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.12;
    const Tp = 0.6;
    const Tg = 1.45;
    const r0 = 0.12 * S;
    const open = easeOutCubic(seg(T, 0.15, 0.9));
    const shut = smooth(seg(T, 0.95, Tg + 0.1));
    const fold = open * (1 - shut);
    if (fold > 0.01) {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU + (1 - open) * 0.9 - T * 0.12;
        const d = lerp(r0 * 0.8, r0 * 2.35, fold);
        items.push(
          symOf(c, 'leaf', c.cx + Math.cos(a) * d, c.cy + Math.sin(a) * d, 0.085 * S * (0.55 + 0.45 * fold), a + Math.PI / 2, {
            role: 'fg',
            alpha: 0.9 * smooth(seg(T, 0.15, 0.4)) * (1 - shut),
          })
        );
      }
    }
    if (T >= T0) {
      const out = smooth(seg(T, Tg - 0.25, Tg + 0.15));
      if (out < 1) {
        const r = r0 * Math.max(0.02, introEaseOutBack(seg(T, T0, Tp), 1.6)) * (1 + 0.025 * Math.sin(seg(T, Tp, Tg) * TAU)) * (1 - 0.6 * out);
        items.push(symAt(c, c.cx, c.cy, r, 0, { role: 'fg', alpha: 1 - out }));
      }
    }
    items.push(...irisClose(c, T, Tc - 0.55, Tc, 'fg'));
    return oframe(c, items);
  },

  /** The symbol sweeps in from the right on a curve with a comet trail, then flies away up and left. */
  'riri4-comet': (c) => {
    const { T, k, S } = c;
    const Tc = c.N - R4_TAIL;
    if (T >= Tc) return frame('bg', [full('bg')], bottomIn(T, Tc + 0.03, 0.4));
    const items: IntroItem[] = [];
    const T0 = 0.12;
    const Ta = 0.95;
    const Te = 1.6;
    const r0 = 0.13 * S;
    const rot = (T - T0) * 4.0;
    const pin = [
      { x: 1.1 * c.W, y: 0.12 * c.H },
      { x: 0.62 * c.W, y: 0.28 * c.H },
      { x: c.cx, y: c.cy },
    ];
    const pout = [
      { x: c.cx, y: c.cy },
      { x: 0.3 * c.W, y: 0.7 * c.H },
      { x: -0.12 * c.W, y: 0.18 * c.H },
    ];
    const bez = (p: Array<{ x: number; y: number }>, u: number) => {
      const v = 1 - u;
      return { x: v * v * p[0].x + 2 * v * u * p[1].x + u * u * p[2].x, y: v * v * p[0].y + 2 * v * u * p[1].y + u * u * p[2].y };
    };
    const pathAt = (tt: number) => (tt < Ta ? { p: bez(pin, easeOutCubic(seg(tt, T0, Ta))), gone: 0 } : { p: bez(pout, easeInQuad(seg(tt, Ta, Te))), gone: seg(tt, Ta, Te) });
    if (T >= T0 && T < Te) {
      for (let i = 4; i >= 1; i--) {
        const tt = T - i * 0.045;
        if (tt < T0) continue;
        const g = pathAt(tt);
        items.push(symAt(c, g.p.x, g.p.y, r0 * (1 - 0.06 * i), rot - i * 0.18, { role: 'fg', alpha: (0.24 / i) * (1 - g.gone), blur: k > 0 ? 1.5 * i * k : 0 }));
      }
      const h = pathAt(T);
      items.push(symAt(c, h.p.x, h.p.y, r0, rot, { role: 'fg', alpha: 1 - smooth(seg(T, Te - 0.2, Te)) }));
    }
    items.push(...irisClose(c, T, Tc - 0.6, Tc, 'fg'));
    return oframe(c, items);
  },
};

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

// ---- riri v4 outro ---------------------------------------------------------------------------------------

/** The riri4 design whose outro follows each older intro for "Same as the intro" (anything else: Rise & fill). */
export const INTRO_TO_OUTRO: Record<string, string> = {
  'star-rise': 'riri4-rise-fill',
  'sparkle-bloom': 'riri4-sparkle-burst',
  'sparkle-flicker': 'riri4-sparkle-burst',
  'star-bounce': 'riri4-drop-bounce',
  'spin-in': 'riri4-spin-trail',
  'pop-glow': 'riri4-glow-pulse',
  iris: 'riri4-ring-pulse',
  'ink-spread': 'riri4-portal',
  'focus-pull': 'riri4-portal',
  'light-sweep': 'riri4-glow-pulse',
  'split-reveal': 'riri4-bloom-petals',
};

/** A riri4 outro design (its intro and outro are the same design). */
export function riri4OutroDef(id: string): LyricIntroDef {
  return RIRI4_INTROS.find((d) => d.id === id) ?? RIRI4_INTROS.find((d) => d.id === RIRI4_OUTRO_DEFAULT) ?? LYRIC_INTROS[0];
}

/** The riri4 design that plays as the outro for a given intro pick ("Same as the intro"). */
export function riri4OutroForIntro(id: string): string {
  if (RIRI4_IDS.includes(id)) return id;
  return INTRO_TO_OUTRO[id] ?? RIRI4_OUTRO_DEFAULT;
}

export interface Riri4OutroPlan {
  def: LyricIntroDef;
  /** Real length (s): the outro runs over [start, end). */
  dur: number;
  /** Video time (s) the outro starts: right after the last lyric (and its fade-out). */
  start: number;
  /** Video time (s) the outro ends: the end of the clip. */
  end: number;
  /** Natural length (s) of its clock. */
  natural: number;
  seed: number;
}

/**
 * The riri v4 outro this video plays, or null (off, no lyrics, or less than 0.6 s between the last lyric
 * and the end of the clip). It always ends on the end of the clip, starts at least a frame after the last
 * lyric's end (so it never overlaps the lyrics), and is 0.6 .. 8 s long.
 */
export function riri4OutroPlan(s: LyricIntroSettings, song: LyricIntroSong, durationSec: number): Riri4OutroPlan | null {
  if (!s.enabled || s.outro === 'off') return null;
  const last = Number(song.lastLyricEndSec);
  const dur = Number(durationSec);
  if (!Number.isFinite(last) || !Number.isFinite(dur) || dur <= 0) return null;
  // a frame of margin after the last sung word (its fade-out lands on the plain background)
  const available = dur - (last + 1 / 30);
  if (available < RIRI4_OUTRO_MIN) return null;
  const len = Math.min(Math.max(s.outroSec, RIRI4_OUTRO_MIN), RIRI4_OUTRO_MAX, available);
  const introDef = lyricIntroPickFor(song, s);
  const id = s.outro === 'own' ? s.outroPick : riri4OutroForIntro(introDef.id);
  const def = riri4OutroDef(id);
  // the outro's own natural length (the intro's is def.natural)
  const natural = RIRI4_DESIGNS.find((d) => d.id === def.id)?.nOut ?? def.natural;
  return { def, dur: len, start: dur - len, end: dur, natural, seed: lyricIntroSeed(song, s) };
}

/**
 * The outro frame at video time `t` (null before / after it, or none). `bottomSymbol` is the style's
 * bottom symbol id (for 'Same as bottom symbol').
 */
export function riri4OutroFrame(
  plan: Riri4OutroPlan | null,
  s: LyricIntroSettings,
  song: LyricIntroSong,
  t: number,
  W: number,
  H: number,
  bottomSymbol?: string
): LyricIntroFrame | null {
  if (!plan || !(t >= plan.start) || t >= plan.end) return null;
  const sym = introSymbolFor(plan.def, s, bottomSymbol);
  const T = ((t - plan.start) / plan.dur) * plan.natural;
  const c: Ctx = {
    W,
    H,
    S: Math.min(W, H),
    cx: W / 2,
    cy: H / 2,
    halfDiag: Math.hypot(W, H) / 2,
    T,
    t: t - plan.start,
    N: plan.natural,
    D: plan.dur,
    k: s.intensity / 100,
    seed: plan.seed,
    sym,
    geo: introSymbolGeo(sym),
    title: '',
    artist: '',
    beats: [],
  };
  const build = OUTRO_BUILDERS[plan.def.id] ?? OUTRO_BUILDERS[RIRI4_OUTRO_DEFAULT];
  const f = build(c);
  // a solid symbol in the background colour that already holds the frame: just the background
  const items: IntroItem[] = [];
  for (const it of f.items) {
    if (it.k === 'sym' && it.role === 'bg' && introCovers(it, W, H)) {
      items.length = 0;
      items.push(full());
      continue;
    }
    items.push(it);
  }
  return { ...f, items };
}
