/**
 * "ourplaylist v1": pure (DOM-free, unit-tested) logic.
 *
 * Measured frame by frame on the reference clip (1000032695, 1280x720, 30 fps, 14.3 s):
 *  - Lyrics (v3, 2026-12-20, the user's call): plain FULLY WHITE text in the style's font exactly as
 *    the watermark draws it (Arial Narrow, Liberation Sans Narrow fallback, at its own width, no
 *    outline), centred (case: the style's own Case picker, CAPITALS by default since v4), vertical em 106 px at 720 p. The centre of a tall letter sits on
 *    the frame's middle. (The reference itself reads at ~71 % width and difference-blended; both stay
 *    available: Letter width and Invert sliders.)
 *  - Word type reveal: each word appears on the frame its sound starts at its final size, no fade, no
 *    scale. The reference re-centres the line on every word (default 'recentre'); 'fixed' lays out the
 *    full line so nothing on screen moves. The reference's one overlap frame per word is OFF.
 *  - Last word of a line: the whole line switches instantly to 1.37x taller and 1.045x wider (scaled
 *    about the frame centre). Hard switch, no easing.
 *  - First word of every line (review14, all 9 line flashes): for exactly 2 frames the NEW clip is
 *    washed: wash = 0.37 x clip + 153 (near-white #F3F3F3 at 63 %), and the first word is drawn huge
 *    in white with a difference blend (dark grey = 255 - wash), letters spaced out by 16 % of the
 *    horizontal em. The huge word stays up 16.7 ms longer than the wash (83.3 ms = 2.5 frames from
 *    the word's exact time): at 30 fps it shows a third frame (white over the new clip, the small
 *    line under it turned black) only when the word starts in the first half of a frame interval -
 *    in the reference 4 of 9 lines (you, you, shake, sho). Its sub-frame timing is the only thing
 *    that differs between those lines, so that is what decides it here too. The very first line
 *    shows the huge word over the clip with no wash and no tail.
 *  - Background: a different black & white clip on every line, hard cut on the flash frame. Each
 *    clip keeps playing where it left off.
 *  - Black: no dips between lines (measured: no dark frames mid-clip). End: the whole frame (text and
 *    picture) fades linearly to black over 0.52 s, starting ~0.3 s after the last line.
 *    Between lines with a pause, the text fades out over 0.2 s.
 *
 * Added on top of the reference (2026-12-21, the user's asks): lines in Coolvetica Rg (Onest
 * fallback) and in CAPITALS, a choice of 12 fonts for the huge first word, corner decorations
 * (stay or swap corners) and colour presets.
 *
 * Everything here is a pure function of time, so the preview and the export draw identical frames.
 */
import type { LyricLine, LyricStyleConfig, TextCaseMode } from '../types/studio';
import { splitDisplayLyrics } from './displayLines';
import { OP_DECO_DEFAULTS, sanitizeBigFont, sanitizeDeco, type OpDecoSettings } from './ourplaylistShared';
import { TEXT_SHADOW_DEFAULTS, sanitizeTextShadow, type TextShadowSettings } from './textShadow';

// ---- Settings ----------------------------------------------------------------------------------

export type OurClipKind = 'video' | 'photo';

/** One background clip (stored locally in IndexedDB; only these few fields ride in the project). */
export interface OurClip {
  id: string;
  kind: OurClipKind;
  name: string;
  /** Duration in seconds (videos), measured when uploaded; 0 = unknown / photo. */
  dur: number;
}

export type OurSwitchMode = 'line' | 'lines' | 'interval' | 'beat' | 'manual';
export type OurRevealMode = 'type' | 'fade';
/** v5 and older: where the black dips went ('end' = only the end fade). Kept for the migration. */
export type OurBlackFlashWhere = 'lines' | 'end' | 'both';
/**
 * When the black flash fires. v7: 'continuous' (default) = a hard black strobe the whole time, at
 * Speed flashes per second (optionally locked to the beat); 'beat' = on every beat of the song;
 * 'white' = straight after the white flash (a white-black strobe).
 */
export type OurBlackFlashWhen = 'continuous' | 'lines' | 'words' | 'white' | 'beat';
export const OUR_BLACK_WHENS: readonly OurBlackFlashWhen[] = ['continuous', 'lines', 'words', 'white', 'beat'];
export type OurLineLayout = 'recentre' | 'fixed';

/** Line face: Coolvetica Rg (Onest until it is installed / uploaded), or the Font picked above (Arial Narrow, the reference). */
export type OurLineFont = 'coolvetica' | 'style';
/** Huge first word face: 'line' = the line face's family as the reference measured it, else an OP_BIG_FONTS id / uploaded font. */
export const OUR_BIG_FONT_REFERENCE = 'arial-narrow';

export interface OurplaylistSettings extends OpDecoSettings {
  v: number;
  /** Background clips (videos and photos), in order. */
  clips: OurClip[];
  switchMode: OurSwitchMode;
  /** 'lines': switch every N lines (1-8). */
  switchEvery: number;
  /** 'interval': seconds between switches (0.25-30). */
  switchInterval: number;
  /** 'beat': beats per minute ('0' = the project's BPM, else 120) and beats per switch. */
  switchBpm: number;
  switchBeats: number;
  /** 'manual': cut times in seconds. */
  cutPoints: number[];
  /** Walk the clips in order, or shuffled (never the same clip twice in a row). */
  clipOrder: 'order' | 'shuffle';

  /** Longest on-screen line in words (longer lyric lines are cut into balanced chunks). Reference: 7. */
  maxWords: number;
  /** Text size, 100 = the reference (vertical em 14.3 % of the frame height at 16:9). */
  textSize: number;
  /** Letter width in % of the font's normal width (reference 59). */
  letterWidth: number;
  /** Longest line as % of the frame width (longer lines shrink to fit). */
  maxLineWidth: number;
  textColor: string;
  /**
   * Letter case of every lyric this style draws: the lines, the last-word grow and (with
   * flashFollowsCase) the huge flash word. v5; replaces v4's smallCaps switch, which forced
   * CAPITALS and greyed out the Case picker. Default 'upper' (the reference look).
   */
  textCase: TextCaseMode;
  /** The huge white flash word uses textCase too; off = always CAPITALS (the reference). */
  flashFollowsCase: boolean;
  lineFont: OurLineFont;
  /** Huge first word face: 'arial-narrow' (reference, fitted geometry), an OP_BIG_FONTS id or "user:<family>". */
  bigFont: string;
  /** Resting text brightness 40-100 % (reference ~80; the line goes to 100 % on its last word). */
  restOpacity: number;
  /** 0-100: the whole line grows taller on its last word (37 = reference, 0 = off). Instant switch. */
  lastWordGrow: number;
  /** 0-100 %: how much the text inverts the picture behind it (difference blend mixed with plain text). 0 = plain white (default). */
  invert: number;
  /** 'recentre': the line re-centres on every new word (reference); 'fixed': every word sits where the full line puts it. */
  lineLayout: OurLineLayout;

  /** First-word overlay (white wash + huge first word). */
  flashOn: boolean;
  flashColor: string;
  /** 0-100 opacity of the wash (reference ~72). */
  flashOpacity: number;
  flashWordColor: string;
  /** 0-100 opacity of the huge word (difference-blended, so white reads dark over the wash). */
  flashWordOpacity: number;
  /** Duration of the wash in ms (reference: 2 frames at 30 fps; 65 so a 30 fps export shows exactly 2). */
  flashMs: number;
  /** After the wash, the huge word stays this long over the new clip with the small line (0 = off). */
  flashTailMs: number;
  /** Huge word size, 100 = the reference (fills the frame height). */
  flashWordSize: number;
  /** Letter spacing of the huge word, % of its horizontal em (reference 16). */
  flashTracking: number;
  /** The first line of the song shows the huge word in plain white, no wash (as the reference). */
  firstLinePlain: boolean;

  /** Word reveal: instant "type" (reference) or a quick fade. */
  reveal: OurRevealMode;
  /** 0-40 %: a new word starts this much bigger, then settles. */
  popAmount: number;
  /** Pop settle time in ms (30-600). */
  popMs: number;
  /** Overlap frame: the old layout stays drawn with the new one this long (0 = hard cut, default). */
  ghostMs: number;

  /** Black flash (off by default = the reference). v7: hard-cut strobe frames, never a fade. */
  blackOn: boolean;
  blackWhen: OurBlackFlashWhen;
  /** Continuous: flashes per second (0.5-15; 15/s is 1 frame on, 1 off at 30 fps). */
  blackRate: number;
  /** Continuous: lock the strobe to the song's beats (each beat split into ~Speed flashes). */
  blackSync: boolean;
  /** Flash length in video frames (1-6) at the export / preview frame rate. */
  blackFrames: number;
  /** Intensity: 0-100 opacity of the black frame (100 = pure black). */
  blackIntensity: number;
  /** Lyrics (and corner decorations / watermark) stay visible in white over the black frame. */
  blackKeepText: boolean;
  /** End: picture fades to black over this many seconds after the last line (0 = off). */
  endFadeSec: number;

  /** Background grade. */
  saturation: number; // 0-100, 0 = black & white (default)
  contrast: number; // 50-160
  brightness: number; // 30-150
  bgBlur: number; // 0-10 px at 720 p
  vignette: number; // 0-100

  /** Text glow. */
  glowOn: boolean;
  /** Glow size, px at 720 p. */
  glowRadius: number;
  /** 0-100 glow strength. */
  glowIntensity: number;
  glowColor: string;

  /** Text shadow for the lyrics and the watermark (shared setting, textShadow.ts; None by default). */
  textShadow: TextShadowSettings;
  /**
   * The corner symbols mirror on every step the text takes: each word and each word-finisher step
   * ("per-" -> "perfect~" -> "perfection"), on the frame it shows (default on, 2026-12-23).
   */
  mirrorOnSteps: boolean;
}

export const OURPLAYLIST_VERSION = 7;

export const OURPLAYLIST_DEFAULTS: OurplaylistSettings = {
  v: OURPLAYLIST_VERSION,
  clips: [],
  switchMode: 'line',
  switchEvery: 1,
  switchInterval: 2,
  switchBpm: 0,
  switchBeats: 4,
  cutPoints: [],
  clipOrder: 'order',
  maxWords: 7,
  textSize: 100,
  letterWidth: 100,
  maxLineWidth: 90,
  textColor: '#FFFFFF',
  textCase: 'upper',
  flashFollowsCase: false,
  lineFont: 'coolvetica',
  bigFont: OUR_BIG_FONT_REFERENCE,
  restOpacity: 100,
  lastWordGrow: 37,
  invert: 0,
  lineLayout: 'recentre',
  flashOn: true,
  flashColor: '#F3F3F3',
  flashOpacity: 63,
  flashWordColor: '#FFFFFF',
  flashWordOpacity: 100,
  flashMs: 66.6,
  flashTailMs: 16.7,
  flashWordSize: 100,
  flashTracking: 16,
  firstLinePlain: true,
  reveal: 'type',
  popAmount: 0,
  popMs: 110,
  ghostMs: 0,
  blackOn: false,
  blackWhen: 'continuous',
  blackRate: 3,
  blackSync: false,
  blackFrames: 2,
  blackIntensity: 100,
  blackKeepText: true,
  endFadeSec: 0.52,
  saturation: 0,
  contrast: 100,
  brightness: 100,
  bgBlur: 0,
  vignette: 0,
  glowOn: false,
  glowRadius: 10,
  glowIntensity: 50,
  glowColor: '#FFFFFF',
  textShadow: { ...TEXT_SHADOW_DEFAULTS },
  mirrorOnSteps: true,
  ...OP_DECO_DEFAULTS,
  decoColorMode: 'custom',
};

export const OUR_MAX_CLIPS = 16;

/** One-tap colour looks for the text, the huge word and the corner decorations. */
export interface OurColourPreset {
  id: string;
  label: string;
  textColor: string;
  flashColor: string;
  flashWordColor: string;
  decoColor: string;
  glowColor: string;
}
export const OUR_COLOUR_PRESETS: OurColourPreset[] = [
  { id: 'white', label: 'White (reference)', textColor: '#FFFFFF', flashColor: '#F3F3F3', flashWordColor: '#FFFFFF', decoColor: '#FFFFFF', glowColor: '#FFFFFF' },
  { id: 'cream', label: 'Cream', textColor: '#F2E6C9', flashColor: '#F2E6C9', flashWordColor: '#FFFFFF', decoColor: '#F2E6C9', glowColor: '#F2E6C9' },
  { id: 'red', label: 'Red', textColor: '#FF2D3D', flashColor: '#FF2D3D', flashWordColor: '#FFFFFF', decoColor: '#FF2D3D', glowColor: '#FF2D3D' },
  { id: 'pink', label: 'Pink', textColor: '#FF6FB5', flashColor: '#FF6FB5', flashWordColor: '#FFFFFF', decoColor: '#FF6FB5', glowColor: '#FF6FB5' },
  { id: 'gold', label: 'Gold', textColor: '#FFC93C', flashColor: '#FFC93C', flashWordColor: '#FFFFFF', decoColor: '#FFC93C', glowColor: '#FFC93C' },
  { id: 'lime', label: 'Lime', textColor: '#C6FF2E', flashColor: '#C6FF2E', flashWordColor: '#FFFFFF', decoColor: '#C6FF2E', glowColor: '#C6FF2E' },
  { id: 'sky', label: 'Sky', textColor: '#8EC5FF', flashColor: '#8EC5FF', flashWordColor: '#FFFFFF', decoColor: '#8EC5FF', glowColor: '#8EC5FF' },
  { id: 'lilac', label: 'Lilac', textColor: '#C8A8FF', flashColor: '#C8A8FF', flashWordColor: '#FFFFFF', decoColor: '#C8A8FF', glowColor: '#C8A8FF' },
];

const HEX = /^#[0-9a-fA-F]{6}$/;
function num(v: unknown, lo: number, hi: number, d: number): number {
  const n = typeof v === 'number' ? v : Number.NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
}
function pick<T extends string>(v: unknown, allowed: readonly T[], d: T): T {
  return allowed.includes(v as T) ? (v as T) : d;
}
function hex(v: unknown, d: string): string {
  return typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d;
}

export function sanitizeClips(raw: unknown): OurClip[] {
  if (!Array.isArray(raw)) return [];
  const out: OurClip[] = [];
  const seen = new Set<string>();
  for (const c of raw) {
    if (!c || typeof c !== 'object') continue;
    const r = c as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id || seen.has(r.id)) continue;
    seen.add(r.id);
    out.push({
      id: r.id.slice(0, 80),
      kind: r.kind === 'photo' ? 'photo' : 'video',
      name: typeof r.name === 'string' ? r.name.slice(0, 80) : '',
      dur: num(r.dur, 0, 36000, 0),
    });
    if (out.length >= OUR_MAX_CLIPS) break;
  }
  return out;
}

/**
 * Version-1 defaults (PR #36). Saves from v1 that still hold one of these untouched values move to
 * the re-measured v2 look; anything the user changed is kept.
 */
export const OURPLAYLIST_V1_DEFAULTS: Partial<OurplaylistSettings> & { blackWhere?: OurBlackFlashWhere } = {
  letterWidth: 59,
  restOpacity: 82,
  flashColor: '#FFFFFF',
  flashOpacity: 62,
  flashWordColor: '#000000',
  flashWordOpacity: 44,
  flashMs: 60,
  popAmount: 8,
  ghostMs: 33,
  blackWhere: 'both',
  glowOn: true,
};

/**
 * Version-2 defaults (PR #39). Saves from v2 that still hold one of these untouched values move to
 * the v3 look: plain fully white text (no difference blend), the font at its own width (as the
 * watermark draws it), the re-measured wash and flash timing, the re-measured end fade.
 */
export const OURPLAYLIST_V2_DEFAULTS: Partial<OurplaylistSettings> = {
  letterWidth: 71,
  invert: 100,
  flashColor: '#D7D7D7',
  flashOpacity: 72,
  flashMs: 65,
  flashTailMs: 33,
  endFadeSec: 0.55,
};

function replaceUntouched(r: Record<string, unknown>, olds: Record<string, unknown>): void {
  for (const [k, old] of Object.entries(olds)) {
    const cur = r[k];
    const same = typeof old === 'string' && typeof cur === 'string' ? old.toUpperCase() === cur.toUpperCase() : cur === old;
    if (same || cur === undefined) r[k] = (OURPLAYLIST_DEFAULTS as unknown as Record<string, unknown>)[k];
  }
}

/** Old saves -> v4: replace untouched old defaults (v1: pop, ghost, dim, flash look, black dips; v2: invert, letter width, wash, flash timing). */
export const OUR_TEXT_CASES: readonly TextCaseMode[] = ['none', 'lower', 'upper', 'title'];

/**
 * Brings an old saved block up to date. `globalCase` is the style's shared textCase, which v4 read
 * when its "CAPITALS" switch (smallCaps) was off.
 */
export function migrateOurplaylist(raw: Partial<OurplaylistSettings> | null | undefined, globalCase?: TextCaseMode | null): Partial<OurplaylistSettings> {
  const r = { ...(raw ?? {}) } as Record<string, unknown>;
  const v = typeof r.v === 'number' ? r.v : 1;
  if (v >= OURPLAYLIST_VERSION) return r as Partial<OurplaylistSettings>;
  if (v < 2) replaceUntouched(r, OURPLAYLIST_V1_DEFAULTS);
  if (v < 3) replaceUntouched(r, OURPLAYLIST_V2_DEFAULTS);
  // v3 -> v4 only adds settings (Coolvetica lines, capitals, big-word font, corner decorations)
  if (v < 5) {
    // v4 -> v5: the case is this style's own setting. Keep the look the save had: smallCaps (default
    // on) forced CAPITALS everywhere; off, lines and the flash word both used the shared case (v4
    // fell back to lower case when it was missing).
    const caps = r.smallCaps !== false;
    if (!OUR_TEXT_CASES.includes(r.textCase as TextCaseMode)) r.textCase = caps ? 'upper' : OUR_TEXT_CASES.includes(globalCase as TextCaseMode) ? globalCase : 'lower';
    if (typeof r.flashFollowsCase !== 'boolean') r.flashFollowsCase = !caps;
    delete r.smallCaps;
  }
  if (v < 6) {
    // v5 -> v6: one "Black flash" switch held both the dips (Where: lines / both) and the end fade
    // (Where: end / both, on by default). Split them, keeping the look: the end fade is its own
    // slider (0 = off), the black flash keeps firing between lines only when it did before.
    const on = r.blackOn !== false;
    const where = (['lines', 'end', 'both'] as const).includes(r.blackWhere as OurBlackFlashWhere) ? (r.blackWhere as OurBlackFlashWhere) : 'end';
    if (!on || where === 'lines') r.endFadeSec = 0;
    r.blackOn = on && where !== 'end';
    if (!(['lines', 'words', 'white'] as const).includes(r.blackWhen as 'lines')) r.blackWhen = 'lines';
    if (typeof r.blackMs !== 'number') r.blackMs = 40; // the v5 default length
    delete r.blackWhere;
  }
  if (v < 7) {
    // v6 -> v7: the black flash is a hard-cut strobe measured in frames. A save that had it switched
    // on keeps its When (lines / words / white) and its length (ms -> frames at 30 fps), and gets the
    // hard look: the old untouched 90 % default becomes pure black. Saves with it off move to the new
    // default When (Continuous), so switching it on gives the strobe.
    const wasOn = r.blackOn === true;
    const ms = typeof r.blackMs === 'number' ? r.blackMs : 50;
    if (wasOn) {
      if (!(['lines', 'words', 'white'] as const).includes(r.blackWhen as 'lines')) r.blackWhen = 'lines';
      if (typeof r.blackFrames !== 'number') r.blackFrames = Math.max(1, Math.min(6, Math.round(ms / (1000 / 30))));
      if (r.blackIntensity === undefined || r.blackIntensity === 90) r.blackIntensity = 100;
    } else {
      r.blackWhen = 'continuous';
      if (r.blackIntensity === 90) r.blackIntensity = 100;
    }
    delete r.blackMs;
  }
  r.v = OURPLAYLIST_VERSION;
  return r as Partial<OurplaylistSettings>;
}

/** True when a saved ourplaylist block predates v2 (used to move the old default font Arial -> Arial Narrow). */
export function isLegacyOurplaylist(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const v = (raw as { v?: unknown }).v;
  return !(typeof v === 'number' && v >= 2);
}

/** The style's settings with every field validated; missing fields use the defaults. */
export function ourplaylistSettings(style: (Pick<LyricStyleConfig, 'ourplaylist'> & Partial<Pick<LyricStyleConfig, 'textCase'>>) | null | undefined): OurplaylistSettings {
  const r = migrateOurplaylist(style?.ourplaylist as Partial<OurplaylistSettings> | undefined, style?.textCase);
  const D = OURPLAYLIST_DEFAULTS;
  return {
    v: OURPLAYLIST_VERSION,
    clips: sanitizeClips(r.clips),
    switchMode: pick(r.switchMode, ['line', 'lines', 'interval', 'beat', 'manual'] as const, D.switchMode),
    switchEvery: Math.round(num(r.switchEvery, 1, 8, D.switchEvery)),
    switchInterval: num(r.switchInterval, 0.25, 30, D.switchInterval),
    switchBpm: num(r.switchBpm, 0, 300, D.switchBpm),
    switchBeats: Math.round(num(r.switchBeats, 1, 32, D.switchBeats)),
    cutPoints: Array.isArray(r.cutPoints)
      ? [...new Set(r.cutPoints.filter((x) => typeof x === 'number' && Number.isFinite(x) && x > 0 && x < 7200).map((x) => Math.round(x * 1000) / 1000))]
          .sort((a, b) => a - b)
          .slice(0, 400)
      : [],
    clipOrder: pick(r.clipOrder, ['order', 'shuffle'] as const, D.clipOrder),
    maxWords: Math.round(num(r.maxWords, 2, 12, D.maxWords)),
    textSize: num(r.textSize, 30, 250, D.textSize),
    letterWidth: num(r.letterWidth, 35, 120, D.letterWidth),
    maxLineWidth: num(r.maxLineWidth, 40, 98, D.maxLineWidth),
    textColor: hex(r.textColor, D.textColor),
    textCase: pick(r.textCase, OUR_TEXT_CASES, D.textCase),
    flashFollowsCase: typeof r.flashFollowsCase === 'boolean' ? r.flashFollowsCase : D.flashFollowsCase,
    lineFont: pick(r.lineFont, ['coolvetica', 'style'] as const, D.lineFont),
    bigFont: sanitizeBigFont(r.bigFont, D.bigFont, [OUR_BIG_FONT_REFERENCE]),
    restOpacity: num(r.restOpacity, 40, 100, D.restOpacity),
    lastWordGrow: num(r.lastWordGrow, 0, 100, D.lastWordGrow),
    invert: num(r.invert, 0, 100, D.invert),
    lineLayout: pick(r.lineLayout, ['recentre', 'fixed'] as const, D.lineLayout),
    flashOn: r.flashOn !== false,
    flashColor: hex(r.flashColor, D.flashColor),
    flashOpacity: num(r.flashOpacity, 0, 100, D.flashOpacity),
    flashWordColor: hex(r.flashWordColor, D.flashWordColor),
    flashWordOpacity: num(r.flashWordOpacity, 0, 100, D.flashWordOpacity),
    flashMs: num(r.flashMs, 17, 600, D.flashMs),
    flashTailMs: num(r.flashTailMs, 0, 300, D.flashTailMs),
    flashWordSize: num(r.flashWordSize, 30, 150, D.flashWordSize),
    flashTracking: num(r.flashTracking, 0, 60, D.flashTracking),
    firstLinePlain: r.firstLinePlain !== false,
    reveal: pick(r.reveal, ['type', 'fade'] as const, D.reveal),
    popAmount: num(r.popAmount, 0, 40, D.popAmount),
    popMs: num(r.popMs, 30, 600, D.popMs),
    ghostMs: num(r.ghostMs, 0, 150, D.ghostMs),
    blackOn: typeof r.blackOn === 'boolean' ? r.blackOn : D.blackOn,
    blackWhen: pick(r.blackWhen, OUR_BLACK_WHENS, D.blackWhen),
    blackRate: num(r.blackRate, OUR_BLACK_RATE_MIN, OUR_BLACK_RATE_MAX, D.blackRate),
    blackSync: typeof r.blackSync === 'boolean' ? r.blackSync : D.blackSync,
    blackFrames: Math.round(num(r.blackFrames, 1, 6, D.blackFrames)),
    blackIntensity: num(r.blackIntensity, 0, 100, D.blackIntensity),
    blackKeepText: typeof r.blackKeepText === 'boolean' ? r.blackKeepText : D.blackKeepText,
    endFadeSec: num(r.endFadeSec, 0, 3, D.endFadeSec),
    saturation: num(r.saturation, 0, 100, D.saturation),
    contrast: num(r.contrast, 50, 160, D.contrast),
    brightness: num(r.brightness, 30, 150, D.brightness),
    bgBlur: num(r.bgBlur, 0, 10, D.bgBlur),
    vignette: num(r.vignette, 0, 100, D.vignette),
    glowOn: typeof r.glowOn === 'boolean' ? r.glowOn : D.glowOn,
    glowRadius: num(r.glowRadius, 0, 80, D.glowRadius),
    glowIntensity: num(r.glowIntensity, 0, 100, D.glowIntensity),
    glowColor: hex(r.glowColor, D.glowColor),
    textShadow: sanitizeTextShadow(r.textShadow),
    mirrorOnSteps: r.mirrorOnSteps !== false,
    ...sanitizeDeco(r as Record<string, unknown>, D),
  };
}

/** Index of the last line that started at or before t (-1 before the first): keeps the corner decorations put in gaps. */
export function ourLastLineAt(lines: LyricLine[], t: number): number {
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!validLine(l)) continue;
    if (l.start <= t) idx = i;
    else break;
  }
  return idx;
}

/** The corner decorations' swap count at t: lines so far, or words so far (every word of the song). */
export function ourDecoIndex(lines: LyricLine[], t: number, on: 'line' | 'word'): number {
  const idx = ourLastLineAt(lines, t);
  if (idx < 0) return 0;
  if (on === 'line') return idx;
  let n = 0;
  for (let i = 0; i < idx; i++) if (validLine(lines[i])) n += lineWords(lines[i]).length;
  for (const w of lineWords(lines[idx])) if (w.start <= t) n++;
  return Math.max(0, n - 1);
}

/**
 * On-screen lines for this style. The app shows at most 6 words per line elsewhere; this style's
 * reference shows lines of up to 7 words, so its own "max words" setting (default 7) decides.
 */
export function ourDisplayLines(rawLyrics: LyricLine[] | null | undefined, s: Pick<OurplaylistSettings, 'maxWords'>): LyricLine[] {
  return splitDisplayLyrics(Array.isArray(rawLyrics) ? rawLyrics : [], s.maxWords);
}

// ---- Measured geometry (fractions of the frame height at 16:9) -----------------------------------

/** Resting line: vertical em / frame height (106 px at 720 p, fitted with Arial Narrow at 71 %). */
export const OUR_TEXT_VEM = 0.147;
/** The line's tall-letter centre ("l" from ascender to baseline) sits here (fraction of height). */
export const OUR_ASCENDER_EM = 0.725;
/** Last-word grow: vertical and horizontal factor at grow = 37 (the reference). */
export const OUR_GROW_REF = 37;
export const OUR_GROW_X_PER_Y = 0.045 / 0.37;
/** Huge first word (Arial Narrow / Liberation Sans Narrow), glyph-fitted on the wash frames of
 * let / break / then / shake (IoU 0.80-0.87, review14/fithuge.py): vertical em = 1.257 x height,
 * horizontal em = 0.225 x unit, letters spaced out by 16 % of the horizontal em (flashTracking),
 * baseline at 96.1 % of the height (692 px at 720 p; ink top/bottom matched within 3 px). */
export const OUR_FLASH_VEM = 1.257;
export const OUR_FLASH_HEM = 0.225;
export const OUR_FLASH_BASELINE = 0.961;
/** Descender words are raised by this fraction of their descent (fitted "get", "you": baseline ~566 px). */
export const OUR_FLASH_DESC_LIFT = 0.64;
/** Text fade at the end of a line followed by a pause. */
export const OUR_LINE_FADE_SEC = 0.2;
/** A line stays this long after its end when nothing follows. */
export const OUR_LINE_HOLD_SEC = 0.3;

/** Layout unit: the frame height at 16:9 and wider, scaled down for tall frames. */
export function ourUnit(width: number, height: number): number {
  return Math.min(height, width * 0.5625);
}

export function growFactors(grow: number): { x: number; y: number } {
  const y = 1 + Math.max(0, grow) / 100;
  return { y, x: 1 + (y - 1) * OUR_GROW_X_PER_Y };
}

// ---- Timeline ----------------------------------------------------------------------------------

export function easeOutCubic(x: number): number {
  const c = Math.min(1, Math.max(0, x));
  return 1 - (1 - c) ** 3;
}

function validLine(l: LyricLine | null | undefined): l is LyricLine {
  return Boolean(l && Number.isFinite(l.start) && Number.isFinite(l.end) && typeof l.text === 'string');
}

/** Words of a line with usable times (a line without word timing is spread evenly). */
export function lineWords(line: LyricLine): Array<{ text: string; start: number }> {
  const ws = Array.isArray(line.words) ? line.words.filter((w) => w && typeof w.text === 'string' && w.text.trim()) : [];
  if (ws.length && ws.every((w) => Number.isFinite(w.start))) {
    return ws.map((w) => ({ text: w.text.trim(), start: Math.max(line.start, w.start) }));
  }
  const parts = line.text.split(/\s+/).filter(Boolean);
  const span = Math.max(0.05, line.end - line.start);
  return parts.map((text, i) => ({ text, start: line.start + (span * i) / Math.max(1, parts.length) }));
}

export interface OurTextState {
  lineIndex: number;
  /** 'flash' = huge first word, 'text' = the small line, 'none' = nothing. */
  phase: 'flash' | 'text' | 'none';
  /** Words shown (text phase). */
  visible: number;
  /** Line grown (its last word is shown). */
  grown: boolean;
  /** Huge word drawn without the wash (first line). */
  plain: boolean;
  /** Text phase right after the wash: the huge word is still drawn (no wash) with the small line. */
  tail: boolean;
  /** When this exact state began (seconds). */
  since: number;
  /** Line opacity (end-of-line fade). */
  alpha: number;
}

const NONE: OurTextState = { lineIndex: -1, phase: 'none', visible: 0, grown: false, plain: false, tail: false, since: 0, alpha: 0 };

/** Index of the line on screen at t: from its start until the next line starts (or its end + hold + fade). */
export function ourLineAt(lines: LyricLine[], t: number): number {
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!validLine(l)) continue;
    if (l.start <= t) idx = i;
    else break;
  }
  if (idx < 0) return -1;
  const l = lines[idx];
  const next = lines.slice(idx + 1).find(validLine);
  // the last line stays up: the end fade takes the whole frame (text included) to black, as the reference
  if (!next) return idx;
  const until = Math.min(next.start, l.end + OUR_LINE_HOLD_SEC + OUR_LINE_FADE_SEC);
  return t < until ? idx : -1;
}

function firstValidIndex(lines: LyricLine[]): number {
  return lines.findIndex(validLine);
}

/** What the lyric layer shows at time t. */
export type OurTimingSettings = Pick<OurplaylistSettings, 'flashOn' | 'flashMs' | 'firstLinePlain' | 'lastWordGrow'> & Partial<Pick<OurplaylistSettings, 'flashTailMs'>>;
export function ourTextState(lines: LyricLine[], t: number, s: OurTimingSettings): OurTextState {
  const idx = ourLineAt(lines, t);
  if (idx < 0) return NONE;
  const line = lines[idx];
  const words = lineWords(line);
  if (!words.length) return NONE;
  const flashEnd = line.start + (s.flashOn ? s.flashMs / 1000 : 0);
  const next = lines.slice(idx + 1).find(validLine);
  // end-of-line fade only when the line runs out before the next one starts
  const fadeStart = line.end + OUR_LINE_HOLD_SEC;
  let alpha = 1;
  if (next && next.start > fadeStart && t > fadeStart) alpha = Math.max(0, 1 - (t - fadeStart) / OUR_LINE_FADE_SEC);
  const plain = s.firstLinePlain && idx === firstValidIndex(lines);
  if (s.flashOn && t < flashEnd) {
    return { lineIndex: idx, phase: 'flash', visible: 0, grown: false, plain, tail: false, since: line.start, alpha: 1 };
  }
  let visible = 0;
  for (let i = 0; i < words.length; i++) {
    const ws = i === 0 ? Math.min(words[0].start, line.start) : words[i].start;
    if (ws <= t + 1e-6) visible = i + 1;
    else break;
  }
  visible = Math.max(1, visible);
  const wordStart = visible === 1 ? flashEnd : words[visible - 1].start;
  const since = Math.max(flashEnd, wordStart);
  const grown = s.lastWordGrow > 0 && visible === words.length && words.length > 1;
  const tail = s.flashOn && !plain && (s.flashTailMs ?? 0) > 0 && t < flashEnd + (s.flashTailMs ?? 0) / 1000;
  return { lineIndex: idx, phase: 'text', visible, grown, plain, tail, since, alpha };
}

/**
 * Preview only. A phone preview can draw at 10-20 fps, so a 65 ms flash can fall between two drawn
 * frames and never show. While playing forward, a line whose flash window was skipped gets its flash
 * on the first frame drawn after it. (Export renders every frame at its fps, where 65 ms >= 1 frame.)
 */
export interface OurFlashMemo {
  lastT: number;
  shownStart: number;
}
export function flashCatchUp(lines: LyricLine[], st: OurTextState, t: number, s: Pick<OurplaylistSettings, 'flashOn' | 'flashMs'>, playing: boolean, memo: OurFlashMemo): OurTextState {
  const prevT = memo.lastT;
  memo.lastT = t;
  if (!s.flashOn || st.lineIndex < 0) return st;
  const line = lines[st.lineIndex];
  if (!line) return st;
  if (st.phase === 'flash') {
    memo.shownStart = line.start;
    return st;
  }
  const flashEnd = line.start + s.flashMs / 1000;
  if (playing && st.phase === 'text' && memo.shownStart !== line.start && prevT < flashEnd && prevT >= line.start - 0.5 && t - line.start < 0.25) {
    memo.shownStart = line.start;
    return { ...st, phase: 'flash', visible: 0, grown: false, tail: false, since: line.start, alpha: 1 };
  }
  return st;
}

/** The state right before the current one (for the optional overlap frame), or null. */
export function ourGhostState(lines: LyricLine[], t: number, s: Parameters<typeof ourTextState>[2], ghostSec: number): { prev: OurTextState; k: number } | null {
  if (!(ghostSec > 0)) return null;
  const cur = ourTextState(lines, t, s);
  if (cur.phase === 'none') return null;
  const age = t - cur.since;
  if (age < 0 || age >= ghostSec) return null;
  const prev = ourTextState(lines, cur.since - 1e-4, s);
  if (prev.phase === 'none') return null;
  if (prev.lineIndex === cur.lineIndex && prev.phase === cur.phase && prev.visible === cur.visible && prev.grown === cur.grown) return null;
  return { prev, k: age / ghostSec };
}

/** Pop scale of the newest word: starts at 1 + amount, settles to 1 over popMs (ease-out). */
export function popScale(ageSec: number, amountPct: number, popMs: number): number {
  if (!(amountPct > 0) || ageSec < 0) return 1;
  const p = ageSec / Math.max(0.001, popMs / 1000);
  if (p >= 1) return 1;
  return 1 + (amountPct / 100) * (1 - easeOutCubic(p));
}

/** Fade-in alpha of a new word in 'fade' reveal mode. */
export const OUR_FADE_SEC = 0.18;
export function fadeAlpha(ageSec: number): number {
  if (ageSec <= 0) return 0;
  const x = Math.min(1, ageSec / OUR_FADE_SEC);
  return x * x * (3 - 2 * x);
}

// ---- Black flash (v7: hard-cut strobe) ----------------------------------------------------------

export const OUR_BLACK_RATE_MIN = 0.5;
export const OUR_BLACK_RATE_MAX = 15;
/** Frame grid the preview quantises the strobe to (the export uses its own fps). */
export const OUR_PREVIEW_FPS = 30;
/** Beat grid used when the song's beats are not known (no audio / not analysed yet), s. */
export const OUR_BEAT_FALLBACK_SEC = 0.5;

/** One flash: at time `t`, or (`before`) ending exactly on the frame where `t` lands (a line / word). */
export interface OurStrobeEvent {
  t: number;
  before: boolean;
}

type StrobeSettings = Pick<OurplaylistSettings, 'blackOn' | 'blackWhen' | 'blackRate' | 'blackSync' | 'blackFrames' | 'blackIntensity' | 'endFadeSec'> &
  Partial<Pick<OurplaylistSettings, 'flashOn' | 'flashMs' | 'firstLinePlain'>>;

function lastValid(lines: LyricLine[]): LyricLine | null {
  for (let i = lines.length - 1; i >= 0; i--) if (validLine(lines[i])) return lines[i];
  return null;
}

/** Where the continuous / beat strobe stops: the end fade's start (kept separate), else the song's end. */
export function ourStrobeEnd(lines: LyricLine[], s: Pick<OurplaylistSettings, 'endFadeSec'>, durationSec: number): number {
  const last = lastValid(lines);
  const fadeStart = last ? last.end + OUR_LINE_HOLD_SEC : Number.POSITIVE_INFINITY;
  const songEnd = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : last ? last.end + OUR_LINE_HOLD_SEC : 0;
  return s.endFadeSec > 0 ? Math.min(fadeStart, songEnd) : songEnd;
}

function beatList(beats: number[] | null | undefined, end: number): number[] {
  if (beats && beats.length > 1) return beats.filter((b) => Number.isFinite(b) && b >= 0 && b < end);
  const out: number[] = [];
  for (let i = 0; i * OUR_BEAT_FALLBACK_SEC < end; i++) out.push(Math.round(i * OUR_BEAT_FALLBACK_SEC * 1e6) / 1e6);
  return out;
}

/** Every flash of the song (sorted, pure: identical in the preview and the export). */
export function ourStrobeEvents(lines: LyricLine[], s: StrobeSettings, durationSec: number, beats: number[] | null = null): OurStrobeEvent[] {
  const out: OurStrobeEvent[] = [];
  if (!s.blackOn || !(s.blackIntensity > 0)) return out;
  const first = firstValidIndex(lines);
  const end = ourStrobeEnd(lines, s, durationSec);
  if (s.blackWhen === 'continuous' || s.blackWhen === 'beat') {
    if (!(end > 0)) return out;
    if (s.blackWhen === 'beat' || s.blackSync) {
      const bs = beatList(beats, end);
      const gaps = bs.slice(1).map((b, i) => b - bs[i]).sort((x, y) => x - y);
      const period = gaps.length ? gaps[gaps.length >> 1] : OUR_BEAT_FALLBACK_SEC;
      for (let i = 0; i < bs.length; i++) {
        const gap = (bs[i + 1] ?? bs[i] + period) - bs[i];
        const n = s.blackWhen === 'beat' ? 1 : Math.max(1, Math.round(s.blackRate * gap));
        for (let j = 0; j < n; j++) {
          const t = bs[i] + (j * gap) / n;
          if (t < end) out.push({ t, before: false });
        }
      }
      return out;
    }
    // free-running strobe, phase-locked to the first line so a flash lands on it
    const step = 1 / Math.max(OUR_BLACK_RATE_MIN, Math.min(OUR_BLACK_RATE_MAX, s.blackRate));
    const anchor = first >= 0 ? lines[first].start : 0;
    const k0 = Math.ceil(-anchor / step - 1e-9);
    for (let k = k0; anchor + k * step < end; k++) out.push({ t: Math.max(0, anchor + k * step), before: false });
    return out;
  }
  for (let i = Math.max(0, first); i < lines.length; i++) {
    const l = lines[i];
    if (!validLine(l)) continue;
    if (s.blackWhen === 'lines') {
      if (i !== first) out.push({ t: l.start, before: true });
    } else if (s.blackWhen === 'words') {
      const ws = lineWords(l);
      for (let k = 0; k < ws.length; k++) {
        if (i === first && k === 0) continue;
        out.push({ t: k === 0 ? l.start : ws[k].start, before: true });
      }
    } else {
      const washed = s.flashOn !== false && !(s.firstLinePlain !== false && i === first);
      out.push({ t: washed ? l.start + (s.flashMs ?? 66.6) / 1000 : l.start, before: false });
    }
  }
  return out.sort((x, y) => x.t - y.t);
}

/** The flashes on a frame grid: each flash's first frame and its length in frames. */
export interface OurStrobePlan {
  fps: number;
  shiftSec: number;
  starts: number[];
  lens: number[];
  intensity: number;
}

/** Index of the frame showing time t (lyric time; `shiftSec` = timing offset, so frames follow the video clock). */
export function ourFrameIndex(t: number, fps: number, shiftSec = 0): number {
  return Math.floor((t + shiftSec) * fps + 1e-6);
}

/**
 * Quantise the flashes to frames. A flash at `t` starts on the first frame at or after `t`; a
 * `before` flash fills the frames right before the one where `t` lands. Each flash gets exactly
 * `blackFrames` frames, shortened only when the next flash is closer (at least one clear frame stays
 * between two flashes, so a fast strobe never merges into solid black). Two flashes on one frame merge.
 */
export function ourStrobePlan(events: OurStrobeEvent[], s: Pick<OurplaylistSettings, 'blackFrames' | 'blackIntensity'>, fps: number, shiftSec = 0): OurStrobePlan {
  const n = Math.max(1, Math.min(6, Math.round(s.blackFrames)));
  const raw: number[] = [];
  for (const e of events) {
    const at = Math.ceil((e.t + shiftSec) * fps - 1e-6);
    const f = e.before ? at - n : at;
    if (f + n <= 0) continue;
    raw.push(Math.max(0, f));
  }
  raw.sort((a, b) => a - b);
  const starts: number[] = [];
  for (const f of raw) if (!starts.length || f > starts[starts.length - 1]) starts.push(f);
  const lens = starts.map((f, i) => (i + 1 < starts.length ? Math.max(1, Math.min(n, starts[i + 1] - f - 1)) : n));
  return { fps, shiftSec, starts, lens, intensity: Math.max(0, Math.min(1, s.blackIntensity / 100)) };
}

/** The flash (index into plan.starts) covering frame `f`, or -1. */
export function ourStrobeIndexAt(plan: OurStrobePlan, f: number): number {
  let lo = 0;
  let hi = plan.starts.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (plan.starts[mid] <= f) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best >= 0 && f < plan.starts[best] + plan.lens[best] ? best : -1;
}

/** Black flash opacity of a frame: exactly 0 or the intensity (hard cut, never a fade). */
export function ourStrobeAlpha(plan: OurStrobePlan, t: number): number {
  return ourStrobeIndexAt(plan, ourFrameIndex(t, plan.fps, plan.shiftSec)) >= 0 ? plan.intensity : 0;
}

/**
 * Preview only. A phone can draw the preview at 10-20 fps, so a one-frame flash can fall between two
 * drawn frames. While playing forward, a flash whose frames were all skipped since the last drawn
 * frame shows on this one (once). The export draws every frame, so it never needs this.
 */
export interface OurStrobeMemo {
  lastT: number;
  shown: number;
}
export function ourStrobeCatchUp(plan: OurStrobePlan, t: number, playing: boolean, memo: OurStrobeMemo): number {
  const prevT = memo.lastT;
  memo.lastT = t;
  const f = ourFrameIndex(t, plan.fps, plan.shiftSec);
  const cur = ourStrobeIndexAt(plan, f);
  if (cur >= 0) {
    memo.shown = plan.starts[cur];
    return plan.intensity;
  }
  if (!playing || !(t > prevT) || t - prevT > 0.5) return 0;
  const pf = ourFrameIndex(prevT, plan.fps, plan.shiftSec);
  // the latest flash that started after the previous drawn frame and is already over
  let lo = 0;
  let hi = plan.starts.length - 1;
  let k = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (plan.starts[mid] <= f) {
      k = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (k >= 0 && plan.starts[k] > pf && plan.starts[k] !== memo.shown) {
    memo.shown = plan.starts[k];
    return plan.intensity;
  }
  return 0;
}

/** End fade to black (separate from the black flash): 0 -> 1 over endFadeSec after the last line. */
export function ourEndFadeAlpha(lines: LyricLine[], t: number, s: Pick<OurplaylistSettings, 'endFadeSec'>): number {
  if (!(s.endFadeSec > 0)) return 0;
  const last = lastValid(lines);
  if (!last) return 0;
  const start = last.end + OUR_LINE_HOLD_SEC;
  return t > start ? Math.min(1, (t - start) / s.endFadeSec) : 0;
}

// ---- Background switching ----------------------------------------------------------------------

export interface OurBgSegment {
  start: number;
  end: number;
  /** Index into the clip list. */
  clip: number;
  /** Time inside the clip at the segment start (each clip carries on where it left off). */
  clipStart: number;
}

/** Deterministic PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Cut times (seconds, ascending, > 0) for the chosen switch mode. */
export function bgCutTimes(
  lines: LyricLine[],
  s: Pick<OurplaylistSettings, 'switchMode' | 'switchEvery' | 'switchInterval' | 'switchBpm' | 'switchBeats' | 'cutPoints'>,
  durationSec: number,
  projectBpm = 0
): number[] {
  const dur = Math.max(0, durationSec);
  const out: number[] = [];
  const MAX = 2000;
  if (s.switchMode === 'line' || s.switchMode === 'lines') {
    const n = s.switchMode === 'line' ? 1 : Math.max(1, Math.round(s.switchEvery));
    let k = 0;
    for (const l of lines) {
      if (!validLine(l)) continue;
      // the first line keeps the opening clip (reference: first cut on the second line)
      if (k > 0 && k % n === 0 && l.start > 0) out.push(l.start);
      k++;
    }
  } else if (s.switchMode === 'interval' || s.switchMode === 'beat') {
    const step =
      s.switchMode === 'interval'
        ? Math.max(0.25, s.switchInterval)
        : (60 / (s.switchBpm > 0 ? s.switchBpm : projectBpm > 0 ? projectBpm : 120)) * Math.max(1, s.switchBeats);
    for (let t = step; t < dur && out.length < MAX; t += step) out.push(Math.round(t * 1000) / 1000);
  } else {
    for (const c of s.cutPoints) if (c > 0 && (dur <= 0 || c < dur)) out.push(c);
  }
  const uniq = [...new Set(out)].sort((a, b) => a - b);
  return uniq.slice(0, MAX);
}

/** Clip order: 0,1,2,... or a shuffle that never repeats the same clip back to back. */
export function clipSequence(count: number, segments: number, order: 'order' | 'shuffle', seed = 7): number[] {
  const out: number[] = [];
  if (count <= 0) return out;
  if (order === 'order' || count === 1) {
    for (let i = 0; i < segments; i++) out.push(i % count);
    return out;
  }
  const r = rng(seed + count * 131);
  let bag: number[] = [];
  let prev = -1;
  for (let i = 0; i < segments; i++) {
    if (!bag.length) {
      bag = Array.from({ length: count }, (_, k) => k);
      for (let k = bag.length - 1; k > 0; k--) {
        const j = Math.floor(r() * (k + 1));
        [bag[k], bag[j]] = [bag[j], bag[k]];
      }
      if (bag[0] === prev) bag.push(bag.shift()!);
    }
    const c = bag.shift()!;
    out.push(c);
    prev = c;
  }
  return out;
}

/** The background timeline: which clip plays when, and from where inside it. */
export function buildBgSchedule(
  lines: LyricLine[],
  s: Pick<OurplaylistSettings, 'switchMode' | 'switchEvery' | 'switchInterval' | 'switchBpm' | 'switchBeats' | 'cutPoints' | 'clipOrder' | 'clips'>,
  durationSec: number,
  projectBpm = 0
): OurBgSegment[] {
  const n = s.clips.length;
  if (!n) return [];
  const cuts = bgCutTimes(lines, s, durationSec, projectBpm);
  const bounds = [0, ...cuts];
  const seq = clipSequence(n, bounds.length, s.clipOrder);
  const used = new Array<number>(n).fill(0);
  const segs: OurBgSegment[] = [];
  for (let i = 0; i < bounds.length; i++) {
    const start = bounds[i];
    const end = i + 1 < bounds.length ? bounds[i + 1] : Infinity;
    const clip = seq[i];
    segs.push({ start, end, clip, clipStart: used[clip] });
    if (Number.isFinite(end)) used[clip] += end - start;
  }
  return segs;
}

/** Segment index at time t (binary search), -1 when there is no schedule. */
export function segmentIndexAt(segs: OurBgSegment[], t: number): number {
  if (!segs.length) return -1;
  let lo = 0;
  let hi = segs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segs[mid].start <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Time inside a looping clip of `dur` seconds. */
export function loopClipTime(t: number, dur: number): number {
  if (!(dur > 0) || !Number.isFinite(t)) return 0;
  const r = t % dur;
  return r < 0 ? r + dur : r;
}

/** Which clip shows at t, and the time inside it (looping by the clip's own duration). */
export function bgAt(segs: OurBgSegment[], clips: OurClip[], t: number): { seg: number; clip: number; clipTime: number } | null {
  const i = segmentIndexAt(segs, t);
  if (i < 0) return null;
  const sg = segs[i];
  const c = clips[sg.clip];
  const raw = sg.clipStart + Math.max(0, t - sg.start);
  return { seg: i, clip: sg.clip, clipTime: c && c.dur > 0 ? loopClipTime(raw, c.dur) : raw };
}

/** Clip ids that change between two clip lists (to know what to (re)load). */
export function clipListKey(clips: OurClip[]): string {
  return clips.map((c) => `${c.kind}:${c.id}`).join('|');
}

// ---- Clip list editing (pure, used by the settings panel) ---------------------------------------

export function moveClip(clips: OurClip[], id: string, delta: number): OurClip[] {
  const i = clips.findIndex((c) => c.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= clips.length) return clips;
  const next = [...clips];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

export function removeClip(clips: OurClip[], id: string): OurClip[] {
  return clips.filter((c) => c.id !== id);
}

export function addClips(clips: OurClip[], added: OurClip[]): OurClip[] {
  return sanitizeClips([...clips, ...added]);
}

/** Size to downscale an uploaded clip to (long edge ≤ maxEdge, even numbers, never upscaled). */
export function clipTargetSize(w: number, h: number, maxEdge = 1280): { w: number; h: number; scaled: boolean } {
  const k = Math.min(1, maxEdge / Math.max(1, w, h));
  const even = (x: number) => Math.max(2, Math.round(x / 2) * 2);
  return { w: even(w * k), h: even(h * k), scaled: k < 1 };
}
