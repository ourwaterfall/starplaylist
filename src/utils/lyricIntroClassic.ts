/**
 * The lyric intro and the bottom symbol in the app's classic renderer (canvasRenderer.ts): Primo v1
 * (editorial), Primo v2 (kinetic-flip) and riri v4 (which also has the symbol outro after the last lyric).
 * Pure; canvasRenderer paints what this returns.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  hasLyricIntro,
  lyricIntroFrame,
  lyricIntroPlan,
  lyricIntroSettings,
  riri4OutroFrame,
  riri4OutroPlan,
  type LyricIntroFrame,
  type LyricIntroPlan,
  type LyricIntroSettings,
  type LyricIntroSong,
  type Riri4OutroPlan,
} from './lyricIntro';
import { introPalette, outroPalette, type IntroPalette } from './lyricIntroRender';

/**
 * Whether the classic styles draw their bottom symbol: only its own Bottom symbol switch decides.
 * (Before 2026-12-28 Watermark v3's "Hide the old handle and symbol", on by default and forced on for
 * old saves, also removed the symbol on Primo v1 / v2, so the Bottom symbol effect showed "on" in the
 * Effects list and never drew.)
 */
export function classicBottomSymbolShown(style: Pick<LyricStyleConfig, 'bottomSymbol'>): boolean {
  return (style.bottomSymbol ?? 'star') !== 'none';
}

/** Video time (s) the first lyric line starts, and its text. */
export function firstLyricOf(lyrics: readonly LyricLine[], timingOffsetMs: number): { sec: number; text: string } | null {
  let best: LyricLine | null = null;
  for (const l of lyrics) {
    if (!l || !Number.isFinite(l.start) || !String(l.text || '').trim()) continue;
    if (!best || l.start < best.start) best = l;
  }
  if (!best) return null;
  return { sec: best.start + (timingOffsetMs || 0) / 1000, text: String(best.text || '') };
}

/** Video time (s) the last lyric line (and its last word) ends, offset applied; null = no lyrics. */
export function lastLyricEndOf(lyrics: readonly LyricLine[], timingOffsetMs: number): number | null {
  let last = -Infinity;
  for (const l of lyrics) {
    if (!l || !Number.isFinite(l.start) || !Number.isFinite(l.end) || !String(l.text || '').trim()) continue;
    let e = Math.max(l.start, l.end);
    const words = Array.isArray(l.words) ? l.words : [];
    for (const w of words) if (w && Number.isFinite(w.end)) e = Math.max(e, w.end);
    last = Math.max(last, e);
  }
  return Number.isFinite(last) ? last + (timingOffsetMs || 0) / 1000 : null;
}

export interface ClassicIntroInput {
  lyrics: readonly LyricLine[];
  timingOffsetMs: number;
  timeSec: number;
  title?: string;
  artist?: string;
  beats?: readonly number[] | null;
  width: number;
  height: number;
  /** Export, or the live preview while playing (a paused editor frame never sits on the intro's black). */
  show: boolean;
  bg: string;
  fg: string;
}

let planCache: { key: string; plan: LyricIntroPlan | null; s: LyricIntroSettings; song: LyricIntroSong } | null = null;

/** The intro's settings, plan and song for a style (cached on everything they depend on). */
export function classicIntroPlan(style: LyricStyleConfig, inp: Pick<ClassicIntroInput, 'lyrics' | 'timingOffsetMs' | 'title' | 'artist' | 'beats'>) {
  const s = lyricIntroSettings(style.lyricIntro);
  const first = firstLyricOf(inp.lyrics, inp.timingOffsetMs);
  const beats = Array.isArray(inp.beats) ? (inp.beats as number[]).filter((b) => b < (first?.sec ?? 0) + 0.5).slice(0, 64) : [];
  const key = JSON.stringify([s, first?.sec ?? null, first?.text ?? '', inp.title || '', inp.artist || '', beats]);
  if (planCache && planCache.key === key) return planCache;
  const song: LyricIntroSong = { title: inp.title, artist: inp.artist, firstLyricSec: first?.sec, firstLine: first?.text, beats };
  planCache = { key, plan: lyricIntroPlan(s, song), s, song };
  return planCache;
}

/** The intro frame to paint now with its colours, or null (no intro on screen). */
export function classicIntroFrame(style: LyricStyleConfig, animStyle: string, inp: ClassicIntroInput): { frame: LyricIntroFrame; palette: IntroPalette; plan: LyricIntroPlan } | null {
  if (!inp.show || !hasLyricIntro(animStyle)) return null;
  const raw = style.lyricIntro as { enabled?: boolean } | undefined;
  if (raw && raw.enabled === false) return null;
  const { plan, s, song } = classicIntroPlan(style, inp);
  if (!plan || inp.timeSec >= plan.dur) return null;
  const frame = lyricIntroFrame(plan, s, song, inp.timeSec, inp.width, inp.height, style.bottomSymbol);
  if (!frame) return null;
  return { frame, palette: introPalette(plan.def, s, inp.bg, inp.fg), plan };
}

// ---- riri v4 outro ---------------------------------------------------------------------------------------

export type ClassicOutroPlanInput = Pick<ClassicIntroInput, 'lyrics' | 'timingOffsetMs' | 'title' | 'artist'> & {
  /** Length of the video / clip (s): the outro ends on it. */
  durationSec: number;
};
export type ClassicOutroInput = ClassicIntroInput & { durationSec: number };

let outroCache: { key: string; val: { plan: Riri4OutroPlan; s: LyricIntroSettings; song: LyricIntroSong } | null } | null = null;

/**
 * The outro's settings, plan and song for riri v4 (cached on everything they depend on); null for any
 * other style, when it is off, or when there is no room after the last lyric.
 */
export function classicOutroPlan(style: LyricStyleConfig, animStyle: string, inp: ClassicOutroPlanInput): { plan: Riri4OutroPlan; s: LyricIntroSettings; song: LyricIntroSong } | null {
  if (animStyle !== 'riri-v4') return null;
  const s = lyricIntroSettings(style.lyricIntro);
  const last = lastLyricEndOf(inp.lyrics, inp.timingOffsetMs);
  if (last === null) return null;
  const first = firstLyricOf(inp.lyrics, inp.timingOffsetMs);
  const key = JSON.stringify([s, last, first?.sec ?? null, first?.text ?? '', inp.title || '', inp.artist || '', inp.durationSec]);
  if (outroCache && outroCache.key === key) return outroCache.val;
  const song: LyricIntroSong = { title: inp.title, artist: inp.artist, firstLyricSec: first?.sec, firstLine: first?.text, lastLyricEndSec: last };
  const plan = riri4OutroPlan(s, song, inp.durationSec);
  const val = plan ? { plan, s, song } : null;
  outroCache = { key, val };
  return val;
}

/** The outro frame to paint now with its colours, or null (no outro on screen). */
export function classicOutroFrame(style: LyricStyleConfig, animStyle: string, inp: ClassicOutroInput): { frame: LyricIntroFrame; palette: IntroPalette; plan: Riri4OutroPlan } | null {
  if (!inp.show) return null;
  const raw = style.lyricIntro as { enabled?: boolean } | undefined;
  if (raw && raw.enabled === false) return null;
  const got = classicOutroPlan(style, animStyle, inp);
  if (!got) return null;
  const { plan, s, song } = got;
  const frame = riri4OutroFrame(plan, s, song, inp.timeSec, inp.width, inp.height, style.bottomSymbol);
  if (!frame) return null;
  return { frame, palette: outroPalette(inp.bg, inp.fg), plan };
}

/**
 * Video time (s) the last lyric's display hold ends for riri v4: the start of the outro, so the last
 * line fades out on the plain background before the outro plays. Null when no outro plays.
 */
export function riri4OutroHoldEnd(
  style: LyricStyleConfig,
  animStyle: string,
  inp: Pick<ClassicOutroPlanInput, 'lyrics' | 'timingOffsetMs' | 'title' | 'artist' | 'durationSec'>
): number | null {
  const raw = style.lyricIntro as { enabled?: boolean } | undefined;
  if (raw && raw.enabled === false) return null;
  const got = classicOutroPlan(style, animStyle, inp);
  return got ? got.plan.start : null;
}
