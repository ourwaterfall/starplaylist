/**
 * Caption files from the lyric timings (2026-12-24): line SRT / VTT / LRC reuse the app's own
 * exporters (utils/lyrics.ts); word-by-word VTT (karaoke cue timestamps) is added here.
 * Pure (tested in captions.test.ts).
 */
import type { LyricLine, LyricProject } from '../../types/studio';
import { distributeWordsProportionally, exportToEnhancedLRC, exportToLRC, exportToSRT, exportToVTT, formatVttTime } from '../lyrics';

export type CaptionFormat = 'srt' | 'vtt' | 'lrc' | 'enhanced-lrc' | 'word-vtt';
export const CAPTION_FORMATS: readonly CaptionFormat[] = ['srt', 'vtt', 'word-vtt', 'lrc', 'enhanced-lrc'];

export function normalizeCaptionFormat(v: unknown): CaptionFormat {
  const s = String(v ?? '').toLowerCase().replace(/[\s_]+/g, '-');
  if (/word|karaoke/.test(s)) return 'word-vtt';
  if (/enhanced|elrc/.test(s)) return 'enhanced-lrc';
  if (/lrc/.test(s)) return 'lrc';
  if (/vtt|webvtt/.test(s)) return 'vtt';
  return 'srt';
}

/** WebVTT with a timestamp tag before every word: players highlight the words as they are sung. */
export function exportWordVTT(lines: readonly LyricLine[], offsetMs = 0): string {
  const off = offsetMs / 1000;
  const cues = lines
    .filter((l) => l.text.trim())
    .map((line) => {
      const start = Math.max(0, line.start + off);
      const end = Math.max(start + 0.2, line.end + off);
      const words = line.words?.length ? line.words : distributeWordsProportionally(line.text, line.start, line.end);
      const body = words
        .map((w, i) => {
          const t = Math.min(end, Math.max(start, w.start + off));
          return i === 0 ? w.text : `<${formatVttTime(t)}>${w.text}`;
        })
        .join(' ');
      return `${formatVttTime(start)} --> ${formatVttTime(end)}\n${body}`;
    });
  return `WEBVTT\n\n${cues.join('\n\n')}`;
}

export function buildCaptionFile(
  project: Pick<LyricProject, 'title' | 'artist' | 'album' | 'lyrics' | 'timingOffsetMs'>,
  format: CaptionFormat
): { name: string; mime: string; text: string } {
  const base = (project.title || 'lyrics').replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 80) || 'lyrics';
  const lines = project.lyrics.filter((l) => l.text.trim());
  const off = project.timingOffsetMs || 0;
  switch (format) {
    case 'vtt':
      return { name: `${base}.vtt`, mime: 'text/vtt', text: exportToVTT(lines, off) };
    case 'word-vtt':
      return { name: `${base}.words.vtt`, mime: 'text/vtt', text: exportWordVTT(lines, off) };
    case 'lrc':
      return { name: `${base}.lrc`, mime: 'text/plain', text: exportToLRC({ ...project, lyrics: lines }) };
    case 'enhanced-lrc':
      return { name: `${base}.enhanced.lrc`, mime: 'text/plain', text: exportToEnhancedLRC({ ...project, lyrics: lines }) };
    default:
      return { name: `${base}.srt`, mime: 'application/x-subrip', text: exportToSRT(lines, off) };
  }
}
