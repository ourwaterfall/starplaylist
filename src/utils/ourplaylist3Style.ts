/**
 * "ourplaylist v3" lyric style: a black minimal music-player screen (pure, DOM-free, unit-tested
 * settings, timing and layout logic). Drawing lives in ourplaylist3Renderer.ts. Every setting is
 * nested in `style.ourplaylist3` (one Firestore field).
 *
 * Measured frame by frame on the reference clip 1000039939 (1166x720, 30 fps, 25.8 s). Sizes below
 * are at 720p (the reference's 1166x720 frame); `U = height / 720` scales them to any frame and the
 * whole screen is centred on `width / 2`. The reference's own layout centre is x = 583 (its W/2),
 * so every offset below is "reference x - 583".
 *
 *  - Page: flat #0a0a0a. Fade in from black over the first 0.52 s, fade to black over the last 0.6 s.
 *  - Cover art: a dark square (156 px, radius 20) centred at (0, 131.5), with a white rounded-square
 *    outline around it (half 79.25, radius 21.5, stroke 3.8) that has one 24.5 % gap turning clockwise
 *    every 2.0 s; a 3-bar pause glyph sits inside the cover at the bottom left.
 *  - Title (bold white, cap height 24 -> 33.5 px Onest 700, baseline y 271) and artist (grey #969696,
 *    baseline y 325, 35 px Onest 400), both centred on the frame.
 *  - Controls row at y 369.5: repeat circle with a lemniscate at -382, a 568 px progress line
 *    (#424242, 7 px, round ends) at 0, three dots (#5b5b5b, r 7) at -246.5 / -54.5 / +241.5, a light
 *    pill (#bdbdbd, 88x9.5, r 4.75) at -189..-101, and a white stop button (r 39.5) with a black
 *    rounded square at +378. Nothing in the row moves in the reference.
 *  - Outer waveform: 42 rounded white bars (pitch 27.48, tall 46 / short 34, widths 12 / 11,
 *    alternating from tall, centred on y 533), static.
 *  - Card: 386 x 144.5 rounded rect (radius 19.5) at y 464.5, filled with a diagonal grey gradient
 *    G(x + 0.338 y) (flat #c6c6c6 at the left, dipping to #585858 near the middle, rising to #848484,
 *    ending #5d5d5d), with a 11.2 px border ring and a white interior (radius 8.5). 14 rounded bars
 *    (pitch 25.1, tall 67 / short 37, #d8d8d8) sit on it, with two dark vertical-gradient bars (the
 *    one at +46 and a tall sliver clipped by the left interior edge). A white rounded-rect wipe
 *    sweeps left -> right across the interior over the clip (x = 411.2 + 12.63 t at the reference:
 *    2 % + 90 % of the song), leaving a 2 px shadow at its leading edge. The card geometry is static.
 *  - Home indicator: a white pill (427 x 13.5, r 6.75) centred on y 695.5.
 *  - Handle (top centre, baseline y 46, #d0d0d0, 19.5 px): a blinking caret from 4.5 s types the
 *    handle one character every 0.07 s from 5.4 s, holds with the caret blinking, then the text is
 *    wiped away from the left (0.7 s) and the caret blinks alone for 0.7 s. Blank by default (the
 *    reference's "@ourplaylist" is never filled in).
 *  - Lyrics: the reference clip shows no words; the line is shown in the empty band between the card
 *    and the home indicator (baseline y 654), word-by-word karaoke (sung words white, the rest dim),
 *    one line at a time. It can be switched off, or moved into the title spot.
 *
 * Everything is a pure function of the lyric clock, so preview and export draw the same frame.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';

/** saved-settings version marker */
export const OURPLAYLIST3_VERSION = 1;

export type Op3LyricReveal = 'word' | 'line';
export type Op3SweepDir = 'ltr' | 'rtl';
export type Op3LyricPos = 'band' | 'title';

export interface Ourplaylist3Settings {
  v: number;
  /** Page colour. */
  bg: string;

  // ---- the player ----
  /** Draw the player (cover, title, controls, waveform, card, home bar) at all. */
  playerOn: boolean;
  /** Draw the cover art (the background image when there is one). */
  coverOn: boolean;
  /** Cover size, % (100 = 156 px). */
  coverSize: number;
  /** Cover centre height, px at 720p (reference 131.5). */
  coverY: number;
  /** Cover corner radius, px (reference 20). */
  coverRadius: number;
  /** The turning rounded-square outline around the cover. */
  coverOutlineOn: boolean;
  /** Outline thickness, px (reference 3.8). */
  outlineWidth: number;
  /** Outline gap, % of the perimeter (reference 24.5). */
  outlineGap: number;
  /** Seconds for one turn of the gap (reference 2.0; 0 = still). */
  outlineSpin: number;
  /** The 3-bar pause glyph inside the cover. */
  pauseGlyphOn: boolean;
  /** Uploaded cover photo (asset id in the local store; '' = none). Wins over the background photo. */
  coverImageId: string;
  /** Uploaded cover video (asset id in the local store; '' = none). Wins over the cover photo. */
  coverVideoId: string;

  // ---- title / artist ----
  titleOn: boolean;
  artistOn: boolean;
  /** Title size, px at 720p (reference 33.5). */
  titleSize: number;
  /** Artist size, px at 720p (reference 35). */
  artistSize: number;
  /** Title baseline, px (reference 271). */
  titleY: number;
  /** Artist baseline, px (reference 325). */
  artistY: number;
  titleColor: string;
  artistColor: string;

  // ---- controls ----
  controlsOn: boolean;
  /** Controls row centre, px (reference 369.5). */
  controlsY: number;

  // ---- outer waveform ----
  waveOn: boolean;
  /** Number of bars (reference 42). */
  waveBars: number;
  /** Bar height, % (100 = 46 / 34 px). */
  waveScale: number;
  /** Bar thickness, % (100 = 12 / 11 px). */
  waveWidth: number;

  // ---- the card ----
  cardOn: boolean;
  /** Number of bars inside the card (reference 14). */
  cardBars: number;
  /** Card bar height, % (100 = 67 / 37 px). */
  cardBarScale: number;
  /** Card bar thickness, % (100 = 11.7 px). */
  cardBarWidth: number;
  /** The white wipe across the card. */
  sweepOn: boolean;
  /** Wipe speed, % (100 = it crosses 90 % of the card over the song). */
  sweepSpeed: number;
  /** Wipe direction. */
  sweepDir: Op3SweepDir;
  /** Where the wipe starts, % of the interior (reference 2). */
  sweepStart: number;

  // ---- home indicator ----
  homeBarOn: boolean;

  // ---- lyrics ----
  lyricsOn: boolean;
  lyricReveal: Op3LyricReveal;
  /** Where the lyric line sits: the empty band under the card, or the title spot. */
  lyricPos: Op3LyricPos;
  /** Lyric size, px at 720p (reference band: 30). */
  lyricSize: number;
  /** Lyric baseline, px (band 654). */
  lyricY: number;
  lyricColor: string;
  /** How dim the not-yet-sung words are, % (0 = invisible). */
  lyricDim: number;
  /** How long a line stays after its last word, s. */
  lyricHold: number;

  // ---- intro / outro ----
  /** Fade in from black, s (reference 0.52). */
  fadeInSec: number;
  /** Fade to black at the end, s (reference 0.6). */
  fadeOutSec: number;

  // ---- handle (the typed watermark at the top) ----
  handleOn: boolean;
  /** The handle text; blank by default (nothing is drawn). */
  handleText: string;
  /** Handle size, px at 720p (reference 19.5). */
  handleSize: number;
  /** Handle baseline, px (reference 46). */
  handleY: number;
  handleColor: string;
  /** When the caret appears, s (reference 4.5). */
  handleStart: number;
  /** Caret alone before typing starts, s (reference 0.9). */
  handleLead: number;
  /** Seconds per typed character (reference 0.07). */
  handleCharSec: number;
  /** Hold after the last character, s (reference 2.6). */
  handleHold: number;
  /** Left-to-right wipe of the text, s (reference 0.7). */
  handleWipeSec: number;
  /** Blinking caret. */
  handleCursor: boolean;
  /** Caret blink period, s (reference 1.0). */
  handleBlinkSec: number;
}

export const OURPLAYLIST3_DEFAULTS: Ourplaylist3Settings = {
  v: OURPLAYLIST3_VERSION,
  bg: '#0a0a0a',
  playerOn: true,
  coverOn: true,
  coverSize: 100,
  coverY: 131.5,
  coverRadius: 20,
  coverOutlineOn: true,
  outlineWidth: 3.8,
  outlineGap: 24.5,
  outlineSpin: 2,
  pauseGlyphOn: true,
  coverImageId: '',
  coverVideoId: '',
  titleOn: true,
  artistOn: true,
  titleSize: 33.5,
  artistSize: 35,
  titleY: 271,
  artistY: 325,
  titleColor: '#ffffff',
  artistColor: '#969696',
  controlsOn: true,
  controlsY: 369.5,
  waveOn: true,
  waveBars: 42,
  waveScale: 100,
  waveWidth: 100,
  cardOn: true,
  cardBars: 14,
  cardBarScale: 100,
  cardBarWidth: 100,
  sweepOn: true,
  sweepSpeed: 100,
  sweepDir: 'ltr',
  sweepStart: 2,
  homeBarOn: true,
  lyricsOn: true,
  lyricReveal: 'word',
  lyricPos: 'band',
  lyricSize: 30,
  lyricY: 654,
  lyricColor: '#ffffff',
  lyricDim: 35,
  lyricHold: 0.3,
  fadeInSec: 0.52,
  fadeOutSec: 0.6,
  handleOn: true,
  handleText: '',
  handleSize: 19.5,
  handleY: 46,
  handleColor: '#d0d0d0',
  handleStart: 4.5,
  handleLead: 0.9,
  handleCharSec: 0.07,
  handleHold: 2.6,
  handleWipeSec: 0.7,
  handleCursor: true,
  handleBlinkSec: 1,
};

/** Slider ranges for the panel and the Effects adapter (the same numbers in both). */
export const OURPLAYLIST3_SPEC = {
  coverSize: { min: 50, max: 140, step: 1 },
  coverY: { min: 90, max: 200, step: 0.5 },
  coverRadius: { min: 0, max: 40, step: 0.5 },
  outlineWidth: { min: 0.5, max: 10, step: 0.1 },
  outlineGap: { min: 0, max: 80, step: 0.5 },
  outlineSpin: { min: 0, max: 8, step: 0.1 },
  titleSize: { min: 16, max: 60, step: 0.5 },
  artistSize: { min: 16, max: 60, step: 0.5 },
  titleY: { min: 200, max: 320, step: 0.5 },
  artistY: { min: 220, max: 360, step: 0.5 },
  controlsY: { min: 300, max: 440, step: 0.5 },
  waveBars: { min: 10, max: 70, step: 1 },
  waveScale: { min: 20, max: 180, step: 1 },
  waveWidth: { min: 40, max: 250, step: 1 },
  cardBars: { min: 6, max: 24, step: 1 },
  cardBarScale: { min: 20, max: 180, step: 1 },
  cardBarWidth: { min: 40, max: 250, step: 1 },
  sweepSpeed: { min: 10, max: 300, step: 5 },
  sweepStart: { min: 0, max: 100, step: 1 },
  lyricSize: { min: 16, max: 60, step: 0.5 },
  lyricY: { min: 560, max: 700, step: 0.5 },
  lyricDim: { min: 0, max: 100, step: 1 },
  lyricHold: { min: 0, max: 3, step: 0.05 },
  fadeInSec: { min: 0, max: 3, step: 0.02 },
  fadeOutSec: { min: 0, max: 3, step: 0.02 },
  handleSize: { min: 10, max: 40, step: 0.5 },
  handleY: { min: 20, max: 90, step: 0.5 },
  handleStart: { min: 0, max: 20, step: 0.1 },
  handleLead: { min: 0, max: 3, step: 0.05 },
  handleCharSec: { min: 0.01, max: 0.5, step: 0.01 },
  handleHold: { min: 0, max: 10, step: 0.1 },
  handleWipeSec: { min: 0.05, max: 3, step: 0.05 },
  handleBlinkSec: { min: 0.2, max: 3, step: 0.05 },
} as const;

export type Op3NumKey = keyof typeof OURPLAYLIST3_SPEC;

/** The font this style draws with (bundled Onest, SIL OFL). */
export const OURPLAYLIST3_FONT = '"Onest", "Helvetica Neue", Arial, sans-serif';
export const OURPLAYLIST3_FONT_LOADS = ['400 48px "Onest"', '600 48px "Onest"', '700 48px "Onest"'] as const;

export function ourplaylist3FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'ourplaylist3'> | null | undefined): string[] {
  if (style?.animationStyle !== 'ourplaylist-v3') return [];
  return [...OURPLAYLIST3_FONT_LOADS];
}

const num = (v: unknown, k: Op3NumKey, d: number): number => {
  const sp = OURPLAYLIST3_SPEC[k];
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.min(sp.max, Math.max(sp.min, n));
};
const hex = (v: unknown, d: string): string => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);

/** Defaults filled in and clamped; never throws on old / partial saves. */
export function ourplaylist3Settings(style: Pick<LyricStyleConfig, 'ourplaylist3'> | null | undefined): Ourplaylist3Settings {
  const r = (style?.ourplaylist3 && typeof style.ourplaylist3 === 'object' ? style.ourplaylist3 : {}) as Record<string, unknown>;
  const D = OURPLAYLIST3_DEFAULTS;
  const n = (k: Op3NumKey) => num(r[k], k, D[k] as number);
  const b = (k: keyof Ourplaylist3Settings) => (typeof r[k] === 'boolean' ? (r[k] as boolean) : (D[k] as boolean));
  return {
    v: OURPLAYLIST3_VERSION,
    bg: hex(r.bg, D.bg),
    playerOn: b('playerOn'),
    coverOn: b('coverOn'),
    coverSize: n('coverSize'),
    coverY: n('coverY'),
    coverRadius: n('coverRadius'),
    coverOutlineOn: b('coverOutlineOn'),
    outlineWidth: n('outlineWidth'),
    outlineGap: n('outlineGap'),
    outlineSpin: n('outlineSpin'),
    pauseGlyphOn: b('pauseGlyphOn'),
    coverImageId: typeof r.coverImageId === 'string' ? r.coverImageId.slice(0, 80) : D.coverImageId,
    coverVideoId: typeof r.coverVideoId === 'string' ? r.coverVideoId.slice(0, 80) : D.coverVideoId,
    titleOn: b('titleOn'),
    artistOn: b('artistOn'),
    titleSize: n('titleSize'),
    artistSize: n('artistSize'),
    titleY: n('titleY'),
    artistY: n('artistY'),
    titleColor: hex(r.titleColor, D.titleColor),
    artistColor: hex(r.artistColor, D.artistColor),
    controlsOn: b('controlsOn'),
    controlsY: n('controlsY'),
    waveOn: b('waveOn'),
    waveBars: Math.round(n('waveBars')),
    waveScale: n('waveScale'),
    waveWidth: n('waveWidth'),
    cardOn: b('cardOn'),
    cardBars: Math.round(n('cardBars')),
    cardBarScale: n('cardBarScale'),
    cardBarWidth: n('cardBarWidth'),
    sweepOn: b('sweepOn'),
    sweepSpeed: n('sweepSpeed'),
    sweepDir: r.sweepDir === 'rtl' ? 'rtl' : 'ltr',
    sweepStart: n('sweepStart'),
    homeBarOn: b('homeBarOn'),
    lyricsOn: b('lyricsOn'),
    lyricReveal: r.lyricReveal === 'line' ? 'line' : 'word',
    lyricPos: r.lyricPos === 'title' ? 'title' : 'band',
    lyricSize: n('lyricSize'),
    lyricY: n('lyricY'),
    lyricColor: hex(r.lyricColor, D.lyricColor),
    lyricDim: n('lyricDim'),
    lyricHold: n('lyricHold'),
    fadeInSec: n('fadeInSec'),
    fadeOutSec: n('fadeOutSec'),
    handleOn: b('handleOn'),
    handleText: typeof r.handleText === 'string' ? r.handleText.slice(0, 64) : D.handleText,
    handleSize: n('handleSize'),
    handleY: n('handleY'),
    handleColor: hex(r.handleColor, D.handleColor),
    handleStart: n('handleStart'),
    handleLead: n('handleLead'),
    handleCharSec: n('handleCharSec'),
    handleHold: n('handleHold'),
    handleWipeSec: n('handleWipeSec'),
    handleCursor: b('handleCursor'),
    handleBlinkSec: n('handleBlinkSec'),
  };
}

/** Everything back to the reference look (the handle text and the uploaded cover are kept: they are the user's own). */
export function ourplaylist3ResetToReference(s: Ourplaylist3Settings): Ourplaylist3Settings {
  return { ...OURPLAYLIST3_DEFAULTS, handleText: s.handleText, coverImageId: s.coverImageId, coverVideoId: s.coverVideoId };
}

/** The uploaded cover asset ids stored in an ourplaylist v3 style (any project style, whether or not it is active). */
export function op3MediaIdsIn(style: Partial<LyricStyleConfig> | null | undefined): string[] {
  const nested = (style as Record<string, unknown> | null | undefined)?.ourplaylist3 as { coverImageId?: unknown; coverVideoId?: unknown } | undefined;
  const out: string[] = [];
  if (typeof nested?.coverImageId === 'string' && nested.coverImageId) out.push(nested.coverImageId);
  if (typeof nested?.coverVideoId === 'string' && nested.coverVideoId) out.push(nested.coverVideoId);
  return out;
}

/** Photos to load for an ourplaylist v3 project: the uploaded cover photo, else the background photos. */
export function op3PhotoIds(style: Partial<LyricStyleConfig> | null | undefined): string[] {
  if (style?.animationStyle !== 'ourplaylist-v3') return [];
  const nested = (style as Record<string, unknown>).ourplaylist3 as { coverImageId?: unknown } | undefined;
  if (typeof nested?.coverImageId === 'string' && nested.coverImageId) return [nested.coverImageId];
  return (style.backgroundPhotoIds ?? []).slice();
}

/** The uploaded cover video asset id of an ourplaylist v3 style ('' when none). */
export function op3CoverVideoId(style: Partial<LyricStyleConfig> | null | undefined): string {
  if (style?.animationStyle !== 'ourplaylist-v3') return '';
  const nested = (style as Record<string, unknown>).ourplaylist3 as { coverVideoId?: unknown } | undefined;
  return typeof nested?.coverVideoId === 'string' ? nested.coverVideoId : '';
}

// ---- geometry (reference px at 720p, x relative to the frame centre) ---------------------------------

export const OP3 = {
  // cover
  coverSide: 156,
  coverOutlineHalf: 79.25,
  coverOutlineRadius: 21.5,
  coverOutlineGap: 24.5,
  coverOutlineSpin: 2,
  coverOutlineStart: 0.6,
  pauseX: [-53, -47, -41],
  pauseTop: 173,
  pauseBottom: 184.5,
  pauseW: 3.2,
  // title / artist
  titleY: 271,
  artistY: 325,
  // controls
  controlsY: 369.5,
  repeatX: -382,
  repeatR: 39.5,
  repeatStroke: 3.8,
  infHalfW: 19,
  infHalfH: 10,
  infStroke: 3.5,
  lineHalf: 284,
  lineH: 7,
  dotX: [-246.5, -54.5, 241.5],
  dotR: 7,
  pillX0: -189,
  pillX1: -101,
  pillH: 9.5,
  stopX: 378,
  stopR: 39.5,
  stopSquare: 23,
  stopSquareR: 2.5,
  // outer waveform
  waveX0: -560.5,
  wavePitch: 27.48,
  waveTall: 46,
  waveShort: 34,
  waveTallW: 12,
  waveShortW: 11,
  waveY: 533,
  // card
  cardX0: -190.3,
  cardX1: 195.3,
  cardY0: 464.5,
  cardY1: 609,
  cardRadius: 19.5,
  cardInset: 11.2,
  cardInnerRadius: 8.5,
  cardBarX0: -155,
  cardBarPitch: 25.115,
  cardBarW: 11.7,
  cardBarTall: 67,
  cardBarShort: 37,
  cardBarY: 537,
  cardBarDark: 8,
  cardSliverX: -180.1,
  cardGradSlope: 0.338,
  cardSweepStart: 2,
  cardSweepSpan: 90,
  // home indicator
  homeX0: -214,
  homeX1: 213,
  homeY0: 689,
  homeH: 13.5,
  // handle
  handleY: 46,
  handleCaretW: 2,
  handleCaretH: 16,
  handleCaretGap: 3,
  handleTail: 0.7,
} as const;

/** Height unit: 1 at 720p. */
export const op3Unit = (height: number) => height / 720;

/** The card's grey gradient G(u) sampled from the reference, u = x + 0.338 * y (reference px, relative
 * to the frame centre). [du, grey 0-255] pairs, linearly interpolated. */
export const OP3_CARD_GRADIENT: ReadonlyArray<readonly [number, number]> = [
  [-40, 199], [-23, 199], [37, 198], [47, 191], [57, 182], [67, 173], [77, 165], [87, 158], [97, 147],
  [107, 140], [117, 134], [127, 126], [137, 120], [147, 112], [157, 106], [167, 99], [177, 91],
  [187, 88], [197, 92], [207, 97], [217, 105], [227, 111], [237, 115], [247, 122], [257, 127],
  [267, 132], [277, 130], [287, 125], [297, 117], [307, 110], [317, 104], [327, 97], [337, 93],
  [387, 93], [420, 93],
];

/** G(u) in 0-255 grey at du (reference px). */
export function op3CardGray(du: number): number {
  const T = OP3_CARD_GRADIENT;
  if (du <= T[0][0]) return T[0][1];
  for (let i = 1; i < T.length; i++) {
    if (du <= T[i][0]) {
      const [u0, v0] = T[i - 1];
      const [u1, v1] = T[i];
      return v0 + ((du - u0) / (u1 - u0)) * (v1 - v0);
    }
  }
  return T[T.length - 1][1];
}

// ---- timing helpers --------------------------------------------------------------------------------

/** Fade in from black / fade to black: 0..1. */
export function op3Fade(t: number, durationSec: number, fadeInSec: number, fadeOutSec: number): number {
  const D = Math.max(0.001, durationSec);
  let a = 1;
  if (fadeInSec > 0.001 && t < fadeInSec) a = Math.min(a, Math.pow(Math.max(0, t / fadeInSec), 1.35));
  const outStart = D - Math.max(0, fadeOutSec);
  if (fadeOutSec > 0.001 && t > outStart) a = Math.min(a, Math.max(0, 1 - (t - outStart) / fadeOutSec));
  return Math.max(0, Math.min(1, a));
}

/** Where the outline's gap starts, as a fraction of the perimeter (0 = top edge, left end), clockwise. */
export function op3OutlineGapStart(t: number, spinSec: number, startFrac = OP3.coverOutlineStart): number {
  const f = spinSec > 0.01 ? startFrac + t / spinSec : startFrac;
  return ((f % 1) + 1) % 1;
}

/**
 * The card wipe: 0 = the interior is all grey, 1 = all white. Starts at `startPct` % and moves
 * `speedPct` % of the 90 % span per song (100 % = the reference: 2 % -> 92 % over the clip).
 */
export function op3SweepProgress(t: number, durationSec: number, s: Pick<Ourplaylist3Settings, 'sweepOn' | 'sweepSpeed' | 'sweepStart' | 'sweepDir'>): number {
  if (!s.sweepOn) return 0;
  const D = Math.max(0.001, durationSec);
  const p = s.sweepStart / 100 + (OP3.cardSweepSpan / 100) * (s.sweepSpeed / 100) * (t / D);
  const c = Math.max(0, Math.min(1, p));
  return s.sweepDir === 'rtl' ? 1 - c : c;
}

// ---- handle (typed watermark) -----------------------------------------------------------------------

export interface Op3HandleState {
  /** Text still on screen. */
  text: string;
  /** Fraction of the text wiped away from the left (0..1). */
  wipe: number;
  /** Caret visible this frame. */
  caret: boolean;
  /** 0..1 opacity (fades in at the start). */
  alpha: number;
}

/** The typed handle choreography: caret -> types -> holds -> wipes away from the left -> caret -> gone. */
export function op3HandleAt(t: number, s: Ourplaylist3Settings): Op3HandleState | null {
  const text = s.handleOn ? s.handleText : '';
  if (!text || !s.handleOn) return null;
  const t0 = s.handleStart;
  const typeStart = t0 + s.handleLead;
  const typeEnd = typeStart + text.length * s.handleCharSec;
  const wipeStart = typeEnd + s.handleHold;
  const wipeEnd = wipeStart + s.handleWipeSec;
  const tEnd = wipeEnd + OP3.handleTail;
  if (t < t0 || t > tEnd) return null;
  let shown: string;
  let wipe = 0;
  if (t < typeStart) shown = '';
  else if (t < typeEnd) shown = text.slice(0, Math.max(0, Math.min(text.length, Math.floor((t - typeStart) / Math.max(0.001, s.handleCharSec)) + 1)));
  else if (t < wipeStart) shown = text;
  else {
    wipe = Math.min(1, (t - wipeStart) / Math.max(0.001, s.handleWipeSec));
    shown = text;
  }
  // the caret: solid while typing, blinking otherwise
  let caret = false;
  if (s.handleCursor) {
    if (t >= typeStart && t < typeEnd) caret = true;
    else {
      const period = Math.max(0.05, s.handleBlinkSec);
      caret = (t - t0) % period < period * 0.55;
    }
  }
  const alpha = Math.min(1, Math.max(0, (t - t0) / 0.06));
  return { text: shown, wipe, caret, alpha };
}

// ---- lyrics -------------------------------------------------------------------------------------------

export interface Op3Word {
  text: string;
  start: number;
  end: number;
}
export interface Op3Line {
  text: string;
  start: number;
  end: number;
  words: Op3Word[];
}

/** Words with timings for a line (splits the text evenly by length when the line has none). */
function lineWords(l: LyricLine): Op3Word[] {
  const ws = (l.words ?? []).filter((w) => w && typeof w.text === 'string' && w.text.length > 0);
  if (ws.length > 0) {
    return ws.map((w, i) => ({
      text: w.text,
      start: Number.isFinite(w.start) ? w.start : l.start,
      end: Number.isFinite(w.end) ? w.end : i === ws.length - 1 ? l.end : w.start,
    }));
  }
  const parts = String(l.text ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return [];
  const total = parts.reduce((a, p) => a + p.length, 0);
  const span = Math.max(0.05, l.end - l.start);
  let acc = 0;
  return parts.map((p) => {
    const a = l.start + (acc / total) * span;
    acc += p.length;
    const b = l.start + (acc / total) * span;
    return { text: p, start: a, end: b };
  });
}

export function op3LyricPlan(lyrics: LyricLine[] | null | undefined): Op3Line[] {
  const out: Op3Line[] = [];
  for (const l of lyrics ?? []) {
    if (!l || typeof l.text !== 'string' || !l.text.trim()) continue;
    const start = Number.isFinite(l.start) ? l.start : 0;
    const end = Number.isFinite(l.end) && l.end > start ? l.end : start + 1;
    const words = lineWords({ ...l, start, end });
    if (words.length === 0) continue;
    out.push({ text: l.text.trim(), start, end, words });
  }
  out.sort((a, b) => a.start - b.start);
  return out;
}

export interface Op3ActiveLyric {
  index: number;
  line: Op3Line;
  words: Array<Op3Word & { on: boolean; now: boolean }>;
  alpha: number;
}

/**
 * The lyric line on screen at `t`: the last line that has started, held until the next line starts or
 * `holdSec` after its last word (whichever comes first); 0.12 s fades at both ends.
 */
export function op3ActiveLyric(plan: Op3Line[], t: number, s: Pick<Ourplaylist3Settings, 'lyricHold' | 'lyricReveal'>): Op3ActiveLyric | null {
  let idx = -1;
  for (let i = 0; i < plan.length; i++) if (plan[i].start - 0.06 <= t) idx = i;
  if (idx < 0) return null;
  const line = plan[idx];
  const next = plan[idx + 1];
  const lastEnd = line.words.reduce((m, w) => Math.max(m, w.end), line.end);
  const end = Math.min(next ? next.start : Infinity, Math.max(line.end, lastEnd) + s.lyricHold);
  const tIn = line.start - 0.06;
  if (t > end) return null;
  const fin = Math.max(0, Math.min(1, (t - tIn) / 0.06));
  const fout = Math.max(0, Math.min(1, (end - t) / 0.12));
  const alpha = Math.min(fin, fout);
  if (alpha <= 0.001) return null;
  const words = line.words.map((w) => ({
    ...w,
    on: s.lyricReveal === 'line' ? true : w.start <= t,
    now: s.lyricReveal === 'word' && w.start <= t && t < w.end,
  }));
  return { index: idx, line, words, alpha };
}

// ---- bars ---------------------------------------------------------------------------------------------

export interface Op3Bar {
  /** Centre x, reference px relative to the frame centre. */
  dx: number;
  w: number;
  h: number;
  dark: boolean;
}

/** The 42 static outer waveform bars (tall / short alternating from tall). */
export function op3WaveBars(count: number, scalePct: number, widthPct = 100): Op3Bar[] {
  const n = Math.max(0, Math.round(count));
  const k = scalePct / 100;
  const kw = widthPct / 100;
  const out: Op3Bar[] = [];
  for (let i = 0; i < n; i++) {
    const tall = i % 2 === 0;
    out.push({ dx: OP3.waveX0 + i * OP3.wavePitch, w: (tall ? OP3.waveTallW : OP3.waveShortW) * kw, h: (tall ? OP3.waveTall : OP3.waveShort) * k, dark: false });
  }
  return out;
}

/** The card's bars: the dark sliver at the left interior edge, then `count` bars (every 8th dark). */
export function op3CardBars(count: number, scalePct: number, widthPct = 100): Op3Bar[] {
  const n = Math.max(0, Math.round(count));
  const k = scalePct / 100;
  const kw = widthPct / 100;
  const out: Op3Bar[] = [{ dx: OP3.cardSliverX, w: OP3.cardBarW * kw, h: OP3.cardBarTall * k, dark: true }];
  for (let i = 0; i < n; i++) {
    const tall = i % 2 === 0;
    out.push({
      dx: OP3.cardBarX0 + i * OP3.cardBarPitch,
      w: OP3.cardBarW * kw,
      h: (tall ? OP3.cardBarTall : OP3.cardBarShort) * k,
      dark: i === OP3.cardBarDark || (n !== 14 && i === Math.min(OP3.cardBarDark, n - 1)),
    });
  }
  return out;
}

// ---- colour palettes (panel shortcuts: page colour + title / artist / lyric / handle colours) --------

export interface Op3Palette {
  id: string;
  label: string;
  bg: string;
  title: string;
  artist: string;
  lyric: string;
  handle: string;
}

export const OP3_PALETTES: Op3Palette[] = [
  { id: 'midnight', label: 'Midnight (reference)', bg: '#0a0a0a', title: '#ffffff', artist: '#969696', lyric: '#ffffff', handle: '#d0d0d0' },
  { id: 'ocean', label: 'Ocean', bg: '#05121f', title: '#eaf6ff', artist: '#7fb3d9', lyric: '#d6efff', handle: '#9fd0f0' },
  { id: 'sunset', label: 'Sunset', bg: '#1a0a10', title: '#fff0e0', artist: '#e0906e', lyric: '#ffd9b0', handle: '#f2b9a2' },
  { id: 'forest', label: 'Forest', bg: '#07140e', title: '#eef9ef', artist: '#84b890', lyric: '#d9f6dd', handle: '#aed8b5' },
  { id: 'violet', label: 'Violet', bg: '#120a20', title: '#f3e9ff', artist: '#a98cd8', lyric: '#e9d8ff', handle: '#cbb5f2' },
  { id: 'rose', label: 'Rose', bg: '#1c0a14', title: '#ffe8f1', artist: '#d98caa', lyric: '#ffd2e2', handle: '#f0b8ce' },
  { id: 'amber', label: 'Amber', bg: '#17110a', title: '#fff4da', artist: '#c9a86c', lyric: '#ffe8b0', handle: '#e8d29e' },
  { id: 'ice', label: 'Ice', bg: '#0a1418', title: '#ffffff', artist: '#8fb9c6', lyric: '#e4fbff', handle: '#b8dde7' },
  { id: 'ember', label: 'Ember', bg: '#160b08', title: '#fff0e6', artist: '#cf8a63', lyric: '#ffd8b8', handle: '#eab79b' },
  { id: 'mint', label: 'Mint', bg: '#061514', title: '#eafffb', artist: '#7fc4bb', lyric: '#d2fff6', handle: '#a2e0d6' },
];

/** The settings patch a palette writes (only the colours). */
export function op3PalettePatch(p: Op3Palette): Partial<Ourplaylist3Settings> {
  return { bg: p.bg, titleColor: p.title, artistColor: p.artist, lyricColor: p.lyric, handleColor: p.handle };
}

/** The palette matching the current colours, or 'custom'. */
export function op3PaletteId(s: Pick<Ourplaylist3Settings, 'bg' | 'titleColor' | 'artistColor' | 'lyricColor' | 'handleColor'>): string {
  const up = (v: string) => v.toUpperCase();
  const hit = OP3_PALETTES.find((p) => up(p.bg) === up(s.bg) && up(p.title) === up(s.titleColor) && up(p.artist) === up(s.artistColor) && up(p.lyric) === up(s.lyricColor) && up(p.handle) === up(s.handleColor));
  return hit ? hit.id : 'custom';
}
