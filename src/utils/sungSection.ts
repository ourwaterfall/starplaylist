/**
 * Only what is sung (2026-12-23, the user: "it should finish it so it's complete like in the audio
 * and the length of the audio not the rest of the song"). Two exports showed a 25 s sped-up clip
 * with the WHOLE song's lyrics crammed into it: the song's official lyrics were used as if every
 * line were sung in the clip (the server skipped listening when it had lyrics, and later steps used
 * the full text). Every step now cuts the official lyrics down to the part the audio actually sings
 * and refuses a result that grew far past what was heard.
 */
import { findSungSection, lyricLines } from './instantSync.ts';

const nWords = (t: string) => String(t || '').split(/\s+/).filter(Boolean).length;

/**
 * The part of `official` sung in the clip, judged from what was `heard` (a transcript, or the heard
 * lines' text). The whole text is kept when the clip is the whole song (heard about as many words).
 * Null when it cannot tell: then the official lyrics must not be used as the clip's lines.
 */
export function sungPartOfLyrics(official: string | null | undefined, heard: string | null | undefined): string | null {
  const off = String(official || '').trim();
  const h = String(heard || '').trim();
  if (!off) return null;
  if (!h) return null;
  const sec = findSungSection(off, h, { minMatched: 0.5 });
  const offWords = lyricLines(off).reduce((n, l) => n + nWords(l), 0);
  const heardWords = lyricLines(h).reduce((n, l) => n + nWords(l), 0);
  if (sec) {
    const secWords = sec.lines.reduce((n, l) => n + nWords(l), 0);
    // never more than the clip can hold: well past what was heard means a wrong mapping
    if (secWords <= Math.max(heardWords * 1.6, heardWords + 12)) return sec.lines.join('\n');
  }
  if (offWords && heardWords >= offWords * 0.7) return off;
  return null;
}

type LineLike = { text?: string; words?: ReadonlyArray<unknown> };
export const countWords = (ls: ReadonlyArray<LineLike>) =>
  ls.reduce((n, l) => n + (Array.isArray(l.words) && l.words.length ? l.words.length : nWords(String(l.text || ''))), 0);

/** True when `result` holds far more words than what was heard (`heard`): lyrics crammed in. */
export function grewPastHeard(heard: ReadonlyArray<LineLike>, result: ReadonlyArray<LineLike>): boolean {
  const h = countWords(heard);
  const r = countWords(result);
  return h >= 4 && r > h * 1.4 + 8;
}
