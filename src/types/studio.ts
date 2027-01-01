import type { MotionBlurSettings } from '../utils/motionBlur';
import type { FractalWarpV2Settings } from '../utils/fractalWarpV2';
import type { FractalRidgesSettings } from '../utils/fractalRidges';
import type { OurplaylistSettings } from '../utils/ourplaylistStyle';
import type { KennSettings } from '../utils/kennStyle';
import type { NatlusSettings } from '../utils/natlusStyle';
import type { EvxSettings } from '../utils/evxStyle';
import type { Evx2Settings } from '../utils/evx2Style';

import type { PrimoSettings } from '../utils/primoStyle';
import type { Ourplaylist2Settings } from '../utils/ourplaylist2Style';
import type { Ourplaylist4Settings } from '../utils/ourplaylist4Style';
import type { Thunder2Settings } from '../utils/thunder2Style';
import type { Riri3Settings } from '../utils/riri3Style';
import type { Thunder1Settings } from '../utils/thunder1Style';
import type { VibeyV1Settings } from '../utils/vibeyV1Style';
import type { RincvzV1Settings } from '../utils/rincvzV1Style';
import type { EzretV1Settings } from '../utils/ezretV1Style';
import type { SirErokV1Settings } from '../utils/sirErokV1Style';
import type { SirErokV2Settings } from '../utils/sirErokV2Style';
import type { RainLyricsV1Settings } from '../utils/rainLyricsV1Style';
import type { IlhamV3Settings } from '../utils/ilhamV3Style';
import type { IlhamV5Settings } from '../utils/ilhamV5Style';
import type { Ourplaylist3Settings } from '../utils/ourplaylist3Style';
import type { TypographyEditV1Settings } from '../utils/typographyEditV1Style';
import type { TypographyEditV2Settings } from '../utils/typographyEditV2Style';
import type { TypographyEditV3Settings } from '../utils/typographyEditV3Style';
import type { TypographyEditV4Settings } from '../utils/typographyEditV4Style';
import type { TypographyEditV5Settings } from '../utils/typographyEditV5Style';
export type { AccentThemeId as ThemeId } from '../theme/accentThemes';
import type { AccentThemeId as ThemeId, ThemeGroup } from '../theme/accentThemes';

export type AspectRatio = '16:9' | '4:3' | '9:16' | '1:1';

export type BottomSymbolId =
  | 'star'
  | 'sparkle'
  | 'heart'
  | 'diamond'
  | 'music-note'
  | 'flower'
  | 'bolt'
  | 'moon'
  | 'vinyl'
  | 'cross'
  | 'crown'
  | 'sun'
  | 'butterfly'
  | 'flame'
  | 'infinity'
  // 2026-12-29: shared symbol shapes (vibeySymbols.ts) drawn as bottom symbols — one per drawing
  | 'planet'
  | 'rose'
  | 'tulip'
  | 'lotus'
  | 'blossom'
  | 'leaf'
  | 'palm'
  | 'cactus'
  | 'mushroom'
  | 'sprout'
  | 'shell'
  | 'starfish'
  | 'wave'
  | 'moonphases'
  | 'eclipse'
  | 'galaxy'
  | 'shootingstar'
  | 'constellation'
  | 'rocket'
  | 'ufo'
  | 'atom'
  | 'cupid'
  | 'bow'
  | 'key'
  | 'lock'
  | 'tiara'
  | 'diamondring'
  | 'hourglass'
  | 'watch'
  | 'compass'
  | 'anchor'
  | 'helm'
  | 'sailboat'
  | 'lighthouse'
  | 'balloon'
  | 'gift'
  | 'champagne'
  | 'cocktail'
  | 'teacup'
  | 'icecream'
  | 'lollipop'
  | 'strawberry'
  | 'peach'
  | 'lemon'
  | 'macaron'
  | 'cupcake'
  | 'headphones'
  | 'mic'
  | 'cassette'
  | 'pick'
  | 'speaker'
  | 'signal'
  | 'wand'
  | 'potion'
  | 'crystalball'
  | 'candle'
  | 'lantern'
  | 'bulb'
  | 'sparkles'
  | 'brokenheart'
  | 'rainbow'
  | 'feather'
  | 'swan'
  | 'note'
  | 'drop'
  | 'gem'
  | 'twinkle'
  | 'wing'
  | 'ankh'
  | 'horus'
  | 'daisy'
  | 'arrow'
  | 'ring'
  | 'star6'
  | 'star8'
  | 'rays'
  | 'hexagram'
  | 'starburst'
  | 'asterisk'
  | 'none';
export type ColorPaletteCategory = 'All' | 'Editorial' | 'Cinema' | 'Pop & Y2K' | 'Pastel' | 'Earth' | 'Mono' | 'Jewel' | 'Sunset' | 'Ocean' | 'Neon' | 'Candy' | 'Luxury' | 'Vintage' | 'Botanical' | 'Dreamy';

export interface ColorPair {
  id: string;
  label: string;
  category: Exclude<ColorPaletteCategory, 'All'>;
  bg: string;
  fg: string;
}

export type LyricAnimationStyle =
  | 'kinetic-flip'
  | 'boxed-narrow'
  | 'karaoke'
  | 'spotlight'
  | 'fade'
  | 'editorial'
  | 'riri-v4'
  | 'typewriter'
  | 'subtitle'
  | 'ilham-v1'
  | 'ilham-v1-glow'
  /** removed style: old projects draw as ilham v1 glow */
  | 'ilham-v2'
  | 'ilham-v3'
  | 'ilham-v5'
  | 'ourplaylist-v3'
  | 'typography-edit-v1'
  | 'typography-edit-v2'
  | 'typography-edit-v3'
  | 'typography-edit-v4'
  | 'typography-edit-v5'
  | 'riri-v1'
  | 'riri-v2'
  | 'riri-v3'
  | 'ourplaylist-v1'
  | 'kenn-v1'
  | 'natlusmd-v1'
  | 'evxlyrics-v1'
  | 'evxlyrics-v2'
  | 'primo-v1'
  | 'ourplaylist-v2'
  | 'ourplaylist-v4'
  | 'thunderclouds-v2'
  | 'thunderclouds-v1'
  | 'vibey-v1'
  | 'rincvz-v1'
  | 'sir-erok-v1'
  | 'sir-erok-v2'
  | 'rain-lyrics-v1'
  | 'ezret-v1';

export type BackdropMode = 'image' | 'gradient' | 'solid' | 'video';

export type TextAlignMode = 'left' | 'center' | 'right';

export type TextCaseMode = 'none' | 'upper' | 'title' | 'lower';

export type InvertMode = 'line' | 'word';

export type BlackFlashPattern = 'word' | 'line' | 'beat' | 'strobe';

export type WatermarkMode = 'off' | 'always' | 'big' | 'normal' | 'every' | 'random';

export type WatermarkMotionBlurDirection = 'backward' | 'forward' | 'both';

export type WatermarkPosition =
  // Around the lyric block
  | 'block-below'
  | 'block-above'
  | 'follow'
  // Fixed spots in the frame
  | 'frame-bottom-center'
  | 'frame-top-center'
  | 'frame-top-left'
  | 'frame-top-right'
  | 'frame-bottom-left'
  | 'frame-bottom-right'
  // riri v1: vertical, reading top to bottom, just right of the CD player
  | 'player-right'
  // Legacy "hug the text" spawn positions (classic styles)
  | 'near-auto'
  | 'above'
  | 'below'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right';

export type LyricFontFamily =
  | 'Coolvetica'
  | 'Arial'
  | 'Arial Narrow'
  | 'Plus Jakarta Sans'
  | 'Fraunces'
  | 'DM Sans'
  | 'Syne'
  | 'Oswald'
  | 'JetBrains Mono'
  | 'Playfair Display'
  | 'Berkshire Swash'
  | 'Mickten'
  | 'Vogue'
  // 2026-12-29 lyric font library (lyricFontLibrary.ts; Bebas Neue SIL OFL, the other five personal use)
  | 'Bebas Neue'
  | 'Victory Striker Sans'
  | 'Might'
  | 'Breaking'
  | 'Marathon'
  | 'Biscora';

export interface LyricWord {
  text: string;
  start: number;
  end: number;
  /**
   * Display only (never saved): the full word while a word finisher shows part of it ("per-"), so a
   * style can keep the layout of the finished line and words do not jump when the word completes.
   */
  layoutText?: string;
  /**
   * Display only (never saved): when each step of a word finisher ("per-", "perfect-", "perfection")
   * starts, exactly the times the shown text changes. Auto invert counts these, so the colours (and
   * the symbol) flip on the same frame as the text.
   */
  finisherSteps?: readonly number[];
  /**
   * Display only (never saved): the word's sung end when the display hold (displayHold.ts) keeps it
   * on screen longer; syllable typing and syllable splits follow the sung time, not the hold.
   */
  sungEnd?: number;
  /**
   * Saved: a backing vocal / ad-lib the published lyrics or the AI wrote in brackets ("(oh-oh)").
   * The brackets themselves are never kept (lyricClean.ts); styles that place backing vocals apart
   * (ilham) read this instead.
   */
  backing?: boolean;
}

/**
 * One song inside a multi-song audio file (2026-12-31): a medley / mashup such as Macarena then
 * Heart Attack. `start` / `end` are audio seconds; the lines of this song carry `songSectionId`.
 */
export interface SongSectionInfo {
  id: string;
  start: number;
  end: number;
  title: string;
  artist: string;
  /** 0..1 consensus confidence (never shown as 100 % unless the user pinned the name). */
  confidence: number;
  /** Engines that agreed on this song (ids from utils/songEnsemble.ts). */
  engines: string[];
  coverArt?: string;
  lyricsProvider?: string;
}
export interface LyricLine {
  id: string;
  text: string;
  section?: string;
  start: number;
  end: number;
  words: LyricWord[];
  /** Multi-song audio: which detected song this line belongs to (utils/multiSong.ts). */
  songTitle?: string;
  songArtist?: string;
  songSectionId?: string;
  /** Checked by the user: AI Resync keeps its words and timing exactly. */
  locked?: boolean;
  /**
   * Heard in the audio but not in the song's official lyrics (a spoken intro, an ad-lib, a voice-over
   * in an edit): added from the transcription and tagged "heard" in the editor so it can be deleted.
   */
  heard?: boolean;
  /** "Translate lyrics": this line in `translationLang` (display only; `text` stays the original). */
  translation?: string;
  translationLang?: string;
}

/** "Translate lyrics" (per project; carried across style switches). */
export interface LyricsTranslateSettings {
  on: boolean;
  /** Target language (ISO 639-1, e.g. "en"). */
  to: string;
  /** What the video shows. */
  show: 'original' | 'translated' | 'both';
}

/**
 * riri v1: which CD-player artwork carries the spinning disc. discman / crystal / jewel / deck are
 * the photo-real players; classic is the clear moulded Discman of the reference clips (the default).
 * (Saved settings that name a removed CD case design open on the nearest realistic player.)
 */
export type RiriPlayerStyle = 'discman' | 'crystal' | 'jewel' | 'deck' | 'classic';
/** riri v1: colour grade of the player + disc (applied once to the cached bitmaps). */
export type RiriTint = 'none' | 'purple' | 'gold' | 'mono-red' | 'custom';
/** riri v1: decoration around the player. */
export type RiriOrnament = 'ornate' | 'sleigh' | 'crown' | 'none';

/**
 * riri v1 settings, kept NESTED in one field: the Firestore rules cap a style map at 80 keys and
 * the style already has ~77, so new per-style knobs must not add top-level keys.
 */
export interface RiriSettings {
  /** Settings version (2 = measured per-frame camera; older saves are migrated on read). */
  camV: number;
  player: RiriPlayerStyle;
  tint: RiriTint;
  /** Custom tint colour (#RRGGBB), used when tint = 'custom'. */
  tintColor: string;
  /** Disc spin speed in revolutions per minute (reference: 4.45). */
  spinRpm: number;
  spinDirection: 'cw' | 'ccw';
  ornament: RiriOrnament;
  /** Camera intensity: 0-200 % of the measured loop's zoom / tilt / drift (100 = the reference). */
  cameraMotion: number;
  /** Ring + flash + scan-bar intro at the start, reversed at the end. */
  intro: boolean;
  /** Camera speed: 25-200 % of the measured loop's tempo (100 = the reference, 5.65 s loop). */
  cameraSpeed: number;
  /** 0-100: the player and the text brighten and bloom on every camera move (50 = the reference). */
  cameraGlow: number;
  /** Glow on the lyrics (0-100): a soft steady halo that swells with the CD camera glow. */
  textGlow: number;
  /** 0-100: blur along the camera's motion (directional + zoom), proportional to its velocity. */
  motionBlur: number;
  /** 0-100: small zoom pulse on every beat (0 = off). */
  beatPulse: number;
  /** Beats per minute for the pulse. */
  beatBpm: number;
  /** Watermark: beside the player, on the lyrics, or both. */
  wmPlace: RiriWatermarkPlace;
  /** Beside the player: which side, and which way the text reads. */
  wmSide: 'right' | 'left' | 'above' | 'below';
  wmOrient: 'vertical' | 'horizontal';
  /** On the lyrics: shown under the last row of every Nth phrase (1-6), from phrase `wmStart` (0-5). */
  wmEvery: number;
  wmStart: number;
  /** On the lyrics: typed letter by letter, or faded in. */
  wmAnim: 'type' | 'fade';
  /** Lyric reveal: words fade in, or each word appears at once when sung ("Word type"). */
  reveal: 'fade' | 'type';
  /** Dedicated CD image (asset id of a photo stored on this device), printed on the spinning disc. '' = none (falls back, see cdImage.ts). */
  cdImageId: string;
}

export type RiriWatermarkPlace = 'player' | 'lyrics' | 'both';

/** Word finisher: how the symbol is used (off by default, so existing looks never change). */
export type WordFinisherMode = 'none' | 'typing' | 'line-end';
export type WordFinisherSymbol = '-' | '~' | '…' | '—' | 'custom';

/**
 * Word finisher settings (every style, nested in the style's single `finisher` field). "typing":
 * a word being sung finishes in 1-4 syllable steps with the symbol ("per-" -> "perfect-" ->
 * "perfection"); "line-end": the symbol follows the last word of every line.
 */
export interface WordFinisherSettings {
  mode: WordFinisherMode;
  symbol: WordFinisherSymbol;
  /** Text used when symbol = 'custom' (max 4 characters). */
  custom: string;
  /** While typing: the finished word keeps the mark ("perfection-"). Off by default. */
  keepMark?: boolean;
}

export type DeepGlowColorMode = 'original' | 'custom';

/** ilham v1 glow / ilham v2 settings, nested in `style.ilhamFx`. Missing fields use the style's defaults. */
export interface IlhamFxSettings {
  /** Top row / v2 text colour. */
  textColor: string;
  /** v1: colour of the bottom row and its glow. v2: accent colour when the palette is off. */
  accentColor: string;
  /** 0-100: strength of the lyric glow. */
  glow: number;
  /** 0-100: size of the lyric glow. */
  glowSize: number;
  /** 0-100: v1 letter-spacing expansion amount. */
  expand: number;
  /** 50-200 %: ilham v2 bounce / sway speed. */
  speed: number;
  /** 0-100: v1 fractal ridges (seams through the text); also used lightly on v2. */
  ridges: number;
  /** 0-100: v1 light particles drifting inside the letters of the colour (second) row. */
  particles: number;
  /** 0-100: v1 float / sway of the text block (bob + sideways drift + tilt). 50 = the reference, 0 = still. */
  float: number;
  /** 0-0.8 s: how long a phrase's text and glow take to fade out when it leaves (0 = hard cut). */
  fadeOut: number;
  /** v1: Alight Motion style "Fractal Ridges" (ridges2) inside the colour row's letters. */
  fractal: FractalRidgesSettings;
  /** Moving background (video or GIF) chosen for these styles: local asset id, '' = none. */
  bgMediaId: string;
  bgMediaKind: 'video' | 'gif' | '';
  /** Name of the moving background file (shown in the inspector). */
  bgMediaName: string;
  /** 0-100: how much the background video / photo is darkened. */
  bgDim: number;
  /** 0-100: how much colour is taken out of the background. */
  bgDesat: number;
  /** ilham v2: cycle the accent through a colour palette, one colour per phrase (off = accentColor). */
  palette: boolean;
  /** ilham v2: the colours the text cycles through (one per phrase pair), editable, in order. */
  textColors: string[];
  /** ilham v2: walk `textColors` in order, or pick randomly (never the same colour twice in a row). */
  colorOrder: 'order' | 'random';
  /** Background colour from a colour combo ('' = the style's own background). */
  bgColor: string;
  /** ilham v1: 0-100 background camera motion intensity (50 = default look, 0 = still). */
  bgMotion: number;
  /** ilham v2: every Nth phrase flashes white (white frame, dark text); 0 = never. */
  invertEvery: number;
  /** ilham v2: 0-100 wave warp of the text. */
  warp: number;
  /** ilham v2: 0-100 zoom in / out of the text block. */
  zoom: number;
  /** ilham v2: 0-100 visibility of the HUD (digits, brackets) and particles in the background. */
  hud: number;
  /**
   * ilham v2: 0-100 smooth bounce of the lyrics with side-to-side sway, tilt and roll (60 = the
   * earlier ilham v2 motion, 0 = still). Settings saved by the old flower style (flower, flowerSize,
   * flowerCount, flowerWarp, flowerSide) are ignored when they load.
   */
  bounce: number;
  /**
   * Settings revision (2 = lyrics still by default). Saves without it come from before
   * 2026-12-20; their untouched motion sliders migrate to the still defaults.
   */
  motionRev?: number;
}

/**
 * Deep Glow settings, kept NESTED in one field (`style.deepGlow`) so Firestore's
 * 80-key style map limit is strictly respected across all 5 styles.
 */
/** Galaxy particles: natural star colours (hue shift + saturation) or a palette of up to 4 colours. */
export type GalaxyColorMode = 'natural' | 'palette';
/** Galaxy particles: fly into the galaxy ('forward') or out of it ('backward'). */
export type GalaxyDirection = 'forward' | 'backward';
/** Galaxy particles: see-through stars over the video, or a solid background colour behind the stars. */
export type GalaxyBackdrop = 'transparent' | 'solid';
/** Galaxy particles: where the stars sit, behind the lyrics or over everything. */
export type GalaxyLayer = 'behind' | 'over';
/** Galaxy particles: how the stars mix with the frame. */
export type GalaxyBlend = 'normal' | 'screen' | 'add' | 'lighten';
/**
 * Galaxy particles: the source's mouse interaction, made a function of the video time (a video has no
 * mouse): 'centre' = auto-centre repulsion, 'orbit' = a repel point circling the focal point.
 */
export type GalaxyRepel = 'off' | 'centre' | 'orbit';
/** Galaxy particles: the source's click warp, made time based (every lyric line, or every N seconds). */
export type GalaxyWarp = 'off' | 'lines' | 'interval';
/** Galaxy particles: render resolution (pixel budget; 'full' = the frame size). */
export type GalaxyQuality = 'low' | 'medium' | 'high' | 'full';

/**
 * Galaxy particles (every style): a port of the React Bits "Galaxy" WebGL2 shader, kept NESTED in one
 * field (`style.galaxy`) for the Firestore 80-key style map cap. Missing fields use GALAXY_DEFAULTS
 * (galaxy.ts); off by default. Each style keeps its own copy (it lives in that style's settings).
 */
export interface GalaxySettings {
  enabled: boolean;
  /** 0.1 - 3: how many stars (uDensity). */
  density: number;
  /** 0 - 3: twinkle / drift / flight speed (speed). */
  speed: number;
  /** 0 - 3: how fast the camera flies through the layers (starSpeed). */
  starSpeed: number;
  direction: GalaxyDirection;
  /** Off = stars hold still (disableAnimation). */
  animate: boolean;
  /** 0 - 360 deg (uHueShift). */
  hueShift: number;
  /** 0 - 3 (uSaturation; 0 = white stars, like the source default). */
  saturation: number;
  /** 0 - 2 (glowIntensity: star glow and flare gain). */
  glow: number;
  /** 0 - 3 (starSize). */
  starSize: number;
  /** 0 - 3 (flareIntensity: the cross-shaped rays on the biggest stars). */
  flare: number;
  /** 0 - 1 (uTwinkleIntensity). */
  twinkle: number;
  /** -2 - 2 rad / s (rotationSpeed). */
  rotationSpeed: number;
  /** -180 - 180 deg: fixed turn of the whole field (the source's rotation vector). */
  tilt: number;
  /** 0 - 100 %: the focal point (uFocal), from the left. */
  focalX: number;
  /** 0 - 100 %: the focal point (uFocal), from the top. */
  focalY: number;
  /** 2 - 8 star layers (uLayers). */
  layers: number;
  colorMode: GalaxyColorMode;
  /** 1 - 4 palette colours used (uColorCount). */
  colorCount: number;
  color1: string;
  color2: string;
  color3: string;
  color4: string;
  repel: GalaxyRepel;
  /** 0 - 10 (repulsionStrength / autoCenterRepulsion). */
  repelStrength: number;
  /** 0 - 1 turns / s: how fast the 'orbit' repel point circles. */
  orbitSpeed: number;
  /** 0 - 50 %: radius of the orbit. */
  orbitSize: number;
  /** 0 - 100 %: slow drift of the whole field (the source's mouse-follow parallax, on a timer). */
  sway: number;
  warp: GalaxyWarp;
  /** 1 - 30 s between warp bursts ('interval'). */
  warpEvery: number;
  /** 0.2 - 1.6: warp burst strength (the source's click adds 1). */
  warpStrength: number;
  /** Warp-in reveal at the start of the video (intro). */
  intro: boolean;
  /** 0.3 - 8 s (the source: 2.2 s). */
  introSec: number;
  /** 0 - 100 % (uOpacity). */
  opacity: number;
  backdrop: GalaxyBackdrop;
  /** Light mode: dark ink stars (uMode 2 / 3). */
  light: boolean;
  /** Solid background colour (#RRGGBB, uBackground). */
  background: string;
  layer: GalaxyLayer;
  blend: GalaxyBlend;
  quality: GalaxyQuality;
}

export type RaindropQuality = 'half' | 'full';
/** v1: shader rain on glass (the original effect). v2: big lens drops with trails (KiraKiraAyu/RainEffect look). v3: raindrop-fx (SardineFish). */
export type RaindropVersion = 'v1' | 'v2' | 'v3';
/**
 * 'auto' (default) = the drops bend the lyrics like everything else (on misted glass the lyrics
 * stay sharp between the drops); 'on' = the lyrics are kept out of the rain entirely; 'off' = the
 * rain is laid over the lyrics too (misted glass blurs them).
 */
export type RaindropLyricsSharp = 'auto' | 'on' | 'off';
/** 'clear' (default): water drops on clear glass, only the drops change the picture. 'misted': the original fogged / blurred glass. */
export type RaindropGlass = 'clear' | 'misted';

/**
 * Raindrops v1 / v2 / v3 (every style; v1 was called "Raindrops on glass"), kept NESTED in one field (`style.raindrops`) for the
 * Firestore 80-key style map cap. Missing fields use RAINDROP_DEFAULTS (raindrops.ts); off by default.
 */
export interface RaindropSettings {
  enabled: boolean;
  /** 0 - 100: how much rain (also brings in the second, smaller drop layer). */
  amount: number;
  /** 0 - 300 %: how fast drops run. */
  speed: number;
  /** 0 - 100 %: share of drops that stick to the glass, then slide. */
  stick: number;
  /** 40 - 250 %: drop size. */
  size: number;
  /** 0 - 300 %: how strongly drops bend the picture behind them. */
  refraction: number;
  /** 0 - 100 %: light on the drops' upper-left rims. */
  rim: number;
  /** 0 - 100 %: specular highlight on each drop. */
  specular: number;
  /** 0 - 100: blur seen through the drops. */
  blurMin: number;
  /** 0 - 100: blur of the misted glass between drops. */
  blurMax: number;
  /** 0 - 100 %: how clear the streaks behind sliding drops are. */
  trailClarity: number;
  /** 0 - 100 %: small still condensation drops. */
  condensation: number;
  /** 0 - 100 %: lightning flash strength (0 = off). */
  lightning: number;
  /** 0 - 100 %: how often lightning strikes. */
  lightningRate: number;
  /** 0 - 100 %: fog tint on the misted glass. */
  fog: number;
  /** Fog tint colour (#RRGGBB). */
  tint: string;
  /** Drop field resolution: 'half' is faster on phones. */
  quality: RaindropQuality;
  /** 0 - 999: a different drop pattern. */
  seed: number;
  /** A wiper clears the glass every `wipeEvery` seconds. */
  autoWipe: boolean;
  /** 2 - 30 s between wipes. */
  wipeEvery: number;
  /** 0.5 - 20 s for the drops to come back after a wipe. */
  wipeFade: number;
  /** Which rain: 'v1' (default; every save from before versions existed), 'v2' or 'v3'. */
  version: RaindropVersion;
  /** Keep the lyrics out of the rain (never blurred, bent or covered). */
  lyricsSharp: RaindropLyricsSharp;
  /** Clear glass (only the drops change the picture) or the original misted / blurred glass. */
  glass: RaindropGlass;
  /** 0 - 300 %: how strongly each drop magnifies / flips what is behind it (lens). */
  magnify: number;
  /** 0 - 100 %: darker rim around each drop's edge. */
  rimDark: number;
  /** 0 - 100 %: the bright specular highlight on each drop. */
  highlight: number;
  /** 0 - 100 %: soft shadow just under each drop. */
  dropShadow: number;
  /** 0 - 100 %: how visible a drop is over a flat colour (where there is nothing to bend). */
  flatVisible: number;
  /** Raindrops v2: how much rain 0 - 100. */
  v2Amount: number;
  /** Raindrops v2: drop size 40 - 250 %. */
  v2Size: number;
  /** Raindrops v2: rain speed 10 - 300 %. */
  v2Speed: number;
  /** Raindrops v2: background blur 0 - 100. */
  v2Blur: number;
  /** Raindrops v2: refraction through the drops 0 - 300 %. */
  v2Refraction: number;
  /** Raindrops v2: fine drizzle 0 - 100. */
  v2Drizzle: number;
  /** Raindrops v2: rainy colour grade 0 - 100. */
  v2Mood: number;
  /** Raindrops v3: how much rain 0 - 100. */
  v3Amount: number;
  /** Raindrops v3: drop size 40 - 250 %. */
  v3Size: number;
  /** Raindrops v3: rain speed 10 - 300 %. */
  v3Speed: number;
  /** Raindrops v3: background blur 0 - 100 (60 = raindrop-fx's 3 steps). */
  v3Blur: number;
  /** Raindrops v3: refraction through the drops 0 - 300 %. */
  v3Refraction: number;
  /** Raindrops v3: mist on the glass 0 - 100. */
  v3Mist: number;
  /** Raindrops v3: tiny droplets 0 - 100. */
  v3Droplets: number;
}

export interface DeepGlowSettings {
  enabled: boolean;
  /** 0 - 2000: tight clean halo at low values, full-frame soft bloom at high values. */
  radius: number;
  /** 0 - 10: multiplies brightness of pixels past the threshold without lighting dark pixels. */
  exposure: number;
  /** 0 - 200: brightness cutoff (>100 acts as HDR highlight-only glow). */
  threshold: number;
  /** 0 - 100: feathers the cutoff smoothly so edges fade in gently without popping. */
  thresholdSmooth: number;
  /** Prevents light near canvas borders from cutting off into a dark edge (default true). */
  repeatEdgePixels: boolean;
  /** 'original' preserves source pixel colors; 'custom' tints the glow using glowColor. */
  colorMode: DeepGlowColorMode;
  /** Hex tint color (#RRGGBB) when colorMode is 'custom'. */
  glowColor: string;
  /**
   * 0 - 100: how the light falls off with distance. 0 = tight, fast falloff; 50 = physically
   * plausible inverse-square tail (After Effects Deep Glow look); 100 = very long, hazy tail.
   */
  falloff?: number;
  /** 0 - 200 %: glow saturation (100 = the source colour; 0 = white light; 200 = richer colour). */
  saturation?: number;
  /** -100 - 100: anamorphic stretch (positive = horizontal streak, negative = vertical). */
  aspect?: number;
  /** 0 - 100: chromatic fringe (red spreads wider than blue, like a real lens). */
  chromatic?: number;
}

export interface LyricStyleConfig {
  animationStyle: LyricAnimationStyle;
  fontFamily: LyricFontFamily;
  fontSize: number; // relative base px on 1080p height (28 - 110)
  fontWeight: 400 | 500 | 600 | 700 | 800;
  textAlign: TextAlignMode;
  textCase: TextCaseMode;
  lineSpacing: number; // 1.1 - 1.8
  verticalPosition: number; // 15 - 88 (% of frame height)
  activeColor: string;
  inactiveColor: string;
  accentColor: string;
  glowIntensity: number; // 0 - 100
  shadowStrength: number; // 0 - 100
  blurInactive: boolean;
  showContextLines: boolean;
  showTitleOverlay: boolean;
  showProgressBar: boolean;
  showVisualizer: boolean;
  visualizerStyle: 'bars' | 'wave' | 'minimal';
  backdropMode: BackdropMode;
  backdropPresetId: string;
  customBackdropDataUrl?: string;
  gradientFrom: string;
  gradientTo: string;
  solidColor: string;
  backdropDim: number; // 0 - 90 (% overlay)
  backdropBlur: number; // 0 - 30 px
  subtleMotion: boolean;
  filmGrain?: boolean;
  bottomSymbol?: BottomSymbolId;
  symbolSize?: number; // 16 - 68
  symbolSpin?: boolean;
  symbolBeatBounce?: boolean;
  /** Bottom symbol mirrors on every word and word-finisher step (default on; false = off). */
  symbolMirrorOnSteps?: boolean;
  autoInvertEnabled?: boolean;
  invertMode?: InvertMode;
  blackFlashEnabled?: boolean;
  blackFlashPattern?: BlackFlashPattern;
  blackFlashIntensity?: number; // 0 - 100
  blackFlashSpeed?: number; // 10 - 100
  normalTextSize?: number; // 24 - 110
  bigWordSize?: number; // 35 - 100 (% max frame fit)
  /** The user's own watermark text. Blank / unset = the style's creator handle (see watermarkCreator.ts). */
  watermarkText?: string;
  /**
   * Handle of whoever made this style's settings (set when the style is loaded from a community
   * preset: '@' + the uploader's name). Blank watermarks draw it instead of the family creator.
   * Optional and absent by default, so it only adds a Firestore key to styles that came from someone.
   */
  watermarkCreator?: string;
  watermarkMode?: WatermarkMode;
  watermarkPosition?: WatermarkPosition;
  watermarkMotion?: boolean;
  watermarkMotionIntensity?: number; // 0 - 100
  watermarkEveryLines?: number; // 1 - 6
  watermarkOpacity?: number; // 15 - 100
  watermarkSize?: number; // 12 - 42
  /** Typewriter animation: types the text letter by letter with a blinking cursor, holds, erases, loops. */
  watermarkTyping?: boolean;
  /** Family name of a font the user uploaded (registered via FontFace); overrides fontFamily when set. */
  customFontFamily?: string;
  /** Horizontal glyph width in % (100 = the font as designed; lower squeezes the text). */
  textWidthPct?: number; // 60 - 100
  /** Aspect ratio this style uses (restored when switching to it); unset = keep the project's. */
  aspectRatio?: AspectRatio;
  /** Local photo asset ids (IndexedDB) used as the moving background, in order. */
  backgroundPhotoIds?: string[];
  boxedNarrowMotionBlurEnabled?: boolean;
  boxedNarrowMotionBlur?: number; // 0 - 100
  boxedNarrowMotionBlurBlend?: number; // 0 - 100
  boxedNarrowMotionBlurDirection?: WatermarkMotionBlurDirection;
  boxedNarrowMotionBlurSamples?: 1 | 2 | 4 | 6;
  textSheen?: boolean;
  /** Automatically visually blur out curse words across all lyric styles (default true). */
  blurProfanity?: boolean;
  fractalWarpEnabled?: boolean;
  fractalWarpPosXEnabled?: boolean;
  fractalWarpPosYEnabled?: boolean;
  fractalWarpParallaxXEnabled?: boolean;
  fractalWarpParallaxYEnabled?: boolean;
  fractalWarpPosX?: number; // -200 - 200
  fractalWarpPosY?: number; // -200 - 200
  fractalWarpPosXSpeed?: number; // -300 - 300 (displayed -3.0x - 3.0x)
  fractalWarpPosYSpeed?: number; // -300 - 300 (displayed -3.0x - 3.0x)
  fractalWarpParallaxX?: number; // -200 - 200
  fractalWarpParallaxY?: number; // -200 - 200
  fractalWarpParallaxXSpeed?: number; // 0 - 300 (displayed 0.0x - 3.0x)
  fractalWarpParallaxYSpeed?: number; // 0 - 300 (displayed 0.0x - 3.0x)
  fractalWarpMagnitude?: number; // 0 - 100
  fractalWarpDetail?: number; // 10 - 400 (displayed 0.10 - 4.00)
  fractalWarpLacunarity?: number; // 100 - 400 (displayed 1.00 - 4.00)
  fractalWarpOctaves?: number; // 1 - 9
  fractalWarpScreenSpace?: boolean;
  /** Fractal warp v2 (nested in ONE field for the Firestore 80-key cap; see fractalWarpV2.ts). */
  fractalWarpV2?: Partial<FractalWarpV2Settings>;
  /** riri v1 settings (nested on purpose, see RiriSettings). Missing fields use the defaults. */
  riri?: Partial<RiriSettings>;
  /** "Translate lyrics" (a project setting kept in the style map, one nested key; see lyricTranslate.ts). */
  lyricsTranslate?: LyricsTranslateSettings;
  /** riri v3 settings (nested in ONE field for the Firestore 80-key cap; see riri3Style.ts). */
  riri3?: Partial<Riri3Settings>;
  /** vibey v1 settings (nested in ONE field for the Firestore 80-key cap; see vibeyV1Style.ts). */
  vibeyV1?: Partial<VibeyV1Settings>;
  /** rincvz v1 settings (nested in ONE field for the Firestore 80-key cap; see rincvzV1Style.ts). */
  rincvzV1?: Partial<RincvzV1Settings>;
  /** ezret v1 settings (nested in ONE field for the Firestore 80-key cap; see ezretV1Style.ts). */
  ezretV1?: Partial<EzretV1Settings>;
  /** sir.erok v1 settings (nested in ONE field for the Firestore 80-key cap; see sirErokV1Style.ts). */
  sirErokV1?: Partial<SirErokV1Settings>;
  /** sir.erok v2 settings (nested in ONE field for the Firestore 80-key cap; see sirErokV2Style.ts). */
  sirErokV2?: Partial<SirErokV2Settings>;
  /** rain lyrics v1 settings (nested in ONE field for the Firestore 80-key cap; see rainLyricsV1Style.ts). */
  rainLyricsV1?: Partial<RainLyricsV1Settings>;
  /** ilham v3 settings (nested in ONE field for the Firestore 80-key cap; see ilhamV3Style.ts). */
  ilhamV3?: Partial<IlhamV3Settings>;
  /** ilham v5 settings (nested in ONE field for the Firestore 80-key cap; see ilhamV5Style.ts). */
  ilhamV5?: Partial<IlhamV5Settings>;
  /** ourplaylist v3 (music-player UI) settings (nested in ONE field for the Firestore 80-key cap; see ourplaylist3Style.ts). */
  ourplaylist3?: Partial<Ourplaylist3Settings>;
  /** typography edit v1 settings (nested in ONE field for the Firestore 80-key cap; see typographyEditV1Style.ts). */
  typographyEditV1?: Partial<TypographyEditV1Settings>;
  /** typography edit v2 settings (nested in ONE field for the Firestore 80-key cap; see typographyEditV2Style.ts). */
  typographyEditV2?: Partial<TypographyEditV2Settings>;
  /** typography edit v3 settings (nested in ONE field for the Firestore 80-key cap; see typographyEditV3Style.ts). */
  typographyEditV3?: Partial<TypographyEditV3Settings>;
  /** typography edit v4 settings (nested in ONE field for the Firestore 80-key cap; see typographyEditV4Style.ts). */
  typographyEditV4?: Partial<TypographyEditV4Settings>;
  /** typography edit v5 settings (nested in ONE field for the Firestore 80-key cap; see typographyEditV5Style.ts). */
  typographyEditV5?: Partial<TypographyEditV5Settings>;
  /** Word finisher (nested in one field, see WordFinisherSettings). Missing = off. */
  finisher?: Partial<WordFinisherSettings>;
  /** Deep Glow settings for all 5 styles (nested on purpose, see DeepGlowSettings). */
  deepGlow?: Partial<DeepGlowSettings>;
  /** Raindrops v1 / v2 / v3 over the frame, every style (nested on purpose, see RaindropSettings). */
  raindrops?: Partial<RaindropSettings>;
  /** Motion blur (every style; frame blending after f0e/blur), nested in ONE field; see motionBlur.ts. Off by default. */
  motionBlur?: Partial<MotionBlurSettings>;
  /** Galaxy particles (every style; a layered starfield galaxy, see galaxy.ts), nested in ONE field. Off by default. */
  galaxy?: Partial<GalaxySettings>;
  /** Instrumental beat invert (every style that inverts: beat flips + a centred symbol in the gaps; beatInvert.ts), nested in ONE field. */
  beatInvert?: Partial<import('../utils/beatInvert').BeatInvertSettings>;
  /** TikTok watermark (glass circle + note + @username) on the styles in TIKTOK_WM_STYLES (nested, see tiktokWatermark.ts). */
  tiktokWm?: Partial<import('../utils/tiktokWatermark').TikTokWmSettings>;
  /** Lyric intro before the first line (Primo v1 / v2; lyricIntro.ts). */
  lyricIntro?: Partial<import('../utils/lyricIntro').LyricIntroSettings>;
  /** 2026-12-29 Primo v1 / riri v4 effects: fade in, fill in, light sweep, emboss, fonts A / B, capital first word, symbol 3D (editorialFx.ts). */
  editorialFx?: Partial<import('../utils/editorialFx').EditorialFxSettings>;
  /** Word explode + Vertical bars + 'Hide symbols while on' (Primo v2; ourplaylist v2 keeps its own in ourplaylist2.wordFx; wordFx.ts). */
  wordFx?: Partial<import('../utils/wordFx').WordFxSettings>;
  /** 2026-12-29 Text size alternator (Primo v2; ourplaylist v2 keeps its own in ourplaylist2.sizeAlt; sizeAlternator.ts). */
  sizeAlt?: Partial<import('../utils/sizeAlternator').SizeAltSettings>;
  /** 2026-12-29 Moving line (Primo v2; ourplaylist v2 keeps its own in ourplaylist2.movingLine; movingLineFx.ts). */
  movingLine?: Partial<import('../utils/movingLineFx').MovingLineSettings>;
  /**
   * 2026-12-29 Primo v2 "Big words font": the big-word screens' face. 'same' / missing = the Normal
   * words font (fontFamily + an uploaded font, the old single setting); a LyricFontFamily name; or
   * 'custom:<uploaded family>'. See primoFonts.ts.
   */
  bigWordFont?: string;
  /** ilham v1 glow / ilham v2 settings (nested on purpose, see IlhamFxSettings). */
  ilhamFx?: Partial<IlhamFxSettings>;
  /** ourplaylist v1 settings (nested in ONE field for the Firestore 80-key cap; see ourplaylistStyle.ts). */
  ourplaylist?: Partial<OurplaylistSettings>;
  /** kenn v1 settings (nested in ONE field for the Firestore 80-key cap; see kennStyle.ts). */
  kenn?: Partial<KennSettings>;
  /** natlusmd v1 settings (nested in ONE field for the Firestore 80-key cap; see natlusStyle.ts). */
  natlus?: Partial<NatlusSettings>;
  /** evxlyrics v1 settings (nested in ONE field for the Firestore 80-key cap; see evxStyle.ts). */
  evx?: Partial<EvxSettings>;
  /** evxlyrics v2 settings (nested in ONE field for the Firestore 80-key cap; see evx2Style.ts). */
  evx2?: Partial<Evx2Settings>;

  /** primo v1 (CD case) settings (nested in ONE field for the Firestore 80-key cap; see primoStyle.ts). */
  primo?: Partial<PrimoSettings>;
  /** ourplaylist v2 settings (nested in ONE field for the Firestore 80-key cap; see ourplaylist2Style.ts). */
  ourplaylist2?: Partial<Ourplaylist2Settings>;
  /** ourplaylist v4 settings (nested in ONE field for the Firestore 80-key cap; see ourplaylist4Style.ts). */
  ourplaylist4?: Partial<Ourplaylist4Settings>;
  /** thunderclouds v2 settings (nested in ONE field for the Firestore 80-key cap; see thunder2Style.ts). */
  thunder2?: Partial<Thunder2Settings>;
  /** thunderclouds v1 (night drive + CD case) settings (nested in ONE field for the Firestore 80-key cap; see thunder1Style.ts). */
  thunder1?: Partial<Thunder1Settings>;
}

export interface LyricProject {
  id: string;
  ownerId: string;
  title: string;
  artist: string;
  album?: string;
  genre?: string;
  language: string;
  mood?: string;
  bpm?: number;
  durationSec: number;
  sourceFileName?: string;
  sourceType: 'demo' | 'audio' | 'video';
  hasLocalAudio?: boolean;
  publicSongId?: string;
  mediaId?: string;
  mediaMimeType?: string;
  /**
   * Content key of this project's song file (see utils/audioKey.ts and utils/audioIdentity.ts).
   * A local, cached or server blob may be played for this project only when its key equals this.
   */
  audioKey?: string;
  aspectRatio: AspectRatio;
  timingOffsetMs: number;
  lyrics: LyricLine[];
  /** Songs found in this audio when it holds more than one (utils/multiSong.ts). */
  songSections?: SongSectionInfo[];
  waveformPeaks: number[];
  style: LyricStyleConfig;
  /**
   * Each video style's own saved settings, keyed by preset id. `style` is always the active
   * style's settings; switching styles stores `style` here and loads the target's own entry.
   */
  styleSettings?: Partial<Record<LyricAnimationStyle, LyricStyleConfig>>;
  /** True while this video is wearing the pinned current style (see utils/currentStyle.ts). */
  usingCurrentStyle?: boolean;
  /** This video's own style before the current style was applied to it, restored when it is turned off. */
  styleBeforeCurrent?: { style: LyricStyleConfig; aspectRatio?: AspectRatio };
  /**
   * Set when the AI could not fully transcribe the song and a fallback made the lyrics (partial
   * transcription, LRCLIB lyrics, estimated timing, or an empty timeline to fill in). See
   * src/utils/transcribeRescue.ts. Absent for a normal, full-quality result.
   */
  transcriptQuality?: { level: 'partial' | 'lrclib' | 'low' | 'placeholder'; source: string; note: string; reason?: string; tried?: string[] };
  /** Which speech model made the lyrics, e.g. "Whisper (Cloudflare)" (shown as a small badge). */
  transcribedBy?: string;
  createdAt: number;
  updatedAt: number;
}

export interface SavedStylePreset {
  id: string;
  ownerId: string;
  /** Display name of the account that saved it (shared presets only). */
  ownerName?: string;
  /**
   * Where the preset was read from (client only, never saved): 'cloud' is the app's database
   * (Postgres, through /api/presets); 'local' is saved on this device and still uploading;
   * 'shared' / 'legacy' are copies read from Firestore by older versions of the app (only read
   * once, to copy them into the database).
   */
  source?: 'cloud' | 'shared' | 'legacy' | 'local';
  name: string;
  styleId: LyricAnimationStyle;
  aspectRatio: AspectRatio;
  style: LyricStyleConfig;
  createdAt: number;
  updatedAt: number;
}

/** A preset someone uploaded to the community library (top-level `communityPresets`, read by every account). */
export interface CommunityPreset {
  id: string;
  ownerId: string;
  ownerName?: string;
  name: string;
  /** Optional note from the uploader (at most 140 characters). */
  description?: string;
  styleId: LyricAnimationStyle;
  aspectRatio: AspectRatio;
  style: LyricStyleConfig;
  /** The uploader's own saved preset this came from (re-uploading it updates this entry). */
  sourcePresetId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface PublicSong {
  id: string;
  visibility: 'public';
  createdBy: string;
  creatorName: string;
  title: string;
  artist: string;
  album?: string;
  genre?: string;
  language: string;
  mood?: string;
  bpm?: number;
  durationSec: number;
  sourceFileName?: string;
  sourceType: 'audio' | 'video';
  mediaId: string;
  mediaMimeType: string;
  mediaSizeBytes?: number;
  /** Content key of the uploaded song file; lets a project verify a local copy against it. */
  audioKey?: string;
  lyrics: LyricLine[];
  waveformPeaks: number[];
  createdAt: number;
  updatedAt: number;
}

export interface UserPreferences {
  ownerId: string;
  theme: ThemeId;
  defaultAspectRatio: AspectRatio;
  defaultTimingOffsetMs: number;
  autoSaveEnabled: boolean;
  defaultExportResolution: '720p' | '1080p';
  defaultExportFps: 24 | 30 | 60;
  defaultStyle: LyricStyleConfig;
  /**
   * "Set as current style": every video opens in `defaultStyle` when switching between songs.
   * Off = each video keeps its own per-song style.
   */
  currentStylePinned?: boolean;
  /** Song / lyrics providers and transcription model picked in the app (older saves: none = Auto + Gemini). */
  songProviders?: import('../utils/songProviders').SongProviderPrefs;
  updatedAt: number;
}

export type AppSection = 'studio' | 'projects' | 'settings' | 'export' | 'batch';

export type LeftInspectorTab = 'lyrics' | 'style' | 'track';

export type CloudSyncState = 'local' | 'saving' | 'saved' | 'error';

export type ExportFormat = 'webm' | 'srt' | 'lrc' | 'elrc' | 'vtt' | 'txt' | 'json';

export interface ThemeMeta {
  id: ThemeId;
  label: string;
  description: string;
  isDark: boolean;
  swatches: [string, string, string];
  group: ThemeGroup;
  /** second hue of a two-colour theme (Aurora, Sunset...) */
  second?: string;
}

export interface BackdropPreset {
  id: string;
  name: string;
  url: string;
  mood: string;
  defaultAccent: string;
}
