/**
 * The lyric intro and the bottom symbol in the app's classic renderer (canvasRenderer.ts): Primo v1
 * (editorial) and Primo v2 (kinetic-flip). Pure; canvasRenderer paints what this returns.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { hasLyricIntro, lyricIntroFrame, lyricIntroPlan, lyricIntroSettings, type LyricIntroFrame, type LyricIntroPlan, type LyricIntroSettings, type LyricIntroSong } from './lyricIntro';
import { introPalette, type IntroPalette } from './lyricIntroRender';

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
