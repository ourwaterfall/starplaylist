export type ThemeId = 'obsidian' | 'paper' | 'midnight' | 'amber';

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
  | 'none';

export type ColorPaletteCategory = 'All' | 'Editorial' | 'Cinema' | 'Pop & Y2K' | 'Pastel' | 'Earth' | 'Mono';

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
  | 'typewriter'
  | 'subtitle'
  | 'ilham-v1';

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
  | 'JetBrains Mono';

export interface LyricWord {
  text: string;
  start: number;
  end: number;
}

export interface LyricLine {
  id: string;
  text: string;
  section?: string;
  start: number;
  end: number;
  words: LyricWord[];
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
  autoInvertEnabled?: boolean;
  invertMode?: InvertMode;
  blackFlashEnabled?: boolean;
  blackFlashPattern?: BlackFlashPattern;
  blackFlashIntensity?: number; // 0 - 100
  blackFlashSpeed?: number; // 10 - 100
  normalTextSize?: number; // 24 - 110
  bigWordSize?: number; // 35 - 100 (% max frame fit)
  watermarkText?: string;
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
  fractalWarpOctaves?: number; // 1 - 4
  fractalWarpScreenSpace?: boolean;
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
  aspectRatio: AspectRatio;
  timingOffsetMs: number;
  lyrics: LyricLine[];
  waveformPeaks: number[];
  style: LyricStyleConfig;
  /**
   * Each video style's own saved settings, keyed by preset id. `style` is always the active
   * style's settings; switching styles stores `style` here and loads the target's own entry.
   */
  styleSettings?: Partial<Record<LyricAnimationStyle, LyricStyleConfig>>;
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
  updatedAt: number;
}

export type AppSection = 'studio' | 'projects' | 'settings' | 'export';

export type LeftInspectorTab = 'lyrics' | 'style' | 'track';

export type CloudSyncState = 'local' | 'saving' | 'saved' | 'error';

export type ExportFormat = 'webm' | 'srt' | 'lrc' | 'elrc' | 'vtt' | 'txt' | 'json';

export interface ThemeMeta {
  id: ThemeId;
  label: string;
  description: string;
  isDark: boolean;
  swatches: [string, string, string];
}

export interface BackdropPreset {
  id: string;
  name: string;
  url: string;
  mood: string;
  defaultAccent: string;
}
