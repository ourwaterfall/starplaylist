/**
 * Word finishers (every style): a symbol added to words as they appear.
 *
 *  - "typing" (While word is typing): a word that is being sung shows only its first letters plus
 *    the symbol, growing letter by letter until it completes ("per-" -> "perf-" -> "perfect"). Words
 *    not reached yet and words already sung are untouched.
 *  - "line-end" (End of line): the symbol follows the last word of every line ("nothing~").
 *
 * Applied to the display lyrics right before a style draws them, so every style (and the preview and
 * the export alike) gets it with no change to its own renderer. Pure and deterministic: the result
 * depends only on the lyrics, the media time and the settings. Lines that do not change keep their
 * identity (renderer caches keyed on line objects stay warm), and the same frame state returns the
 * same array object.
 */
import type { LyricLine, LyricStyleConfig, WordFinisherSettings, WordFinisherSymbol } from '../types/studio';

export const WORD_FINISHER_DEFAULTS: WordFinisherSettings = { mode: 'none', symbol: '-', custom: '' };
export const WORD_FINISHER_SYMBOLS: readonly WordFinisherSymbol[] = ['-', '~', '…', '—', 'custom'];

/** The style's finisher settings, filled in and checked. */
export function wordFinisherSettings(style: Pick<LyricStyleConfig, 'finisher'> | null | undefined): WordFinisherSettings {
  const f = (style?.finisher ?? {}) as Partial<WordFinisherSettings>;
  const D = WORD_FINISHER_DEFAULTS;
  return {
    mode: f.mode === 'typing' || f.mode === 'line-end' ? f.mode : D.mode,
    symbol: WORD_FINISHER_SYMBOLS.includes(f.symbol as WordFinisherSymbol) ? (f.symbol as WordFinisherSymbol) : D.symbol,
    custom: typeof f.custom === 'string' ? Array.from(f.custom.replace(/[\r\n\t]/g, '')).slice(0, 4).join('') : '',
  };
}

/** The text appended ('' when off or when a custom symbol is empty). */
export function finisherText(f: WordFinisherSettings): string {
  if (f.mode === 'none') return '';
  return f.symbol === 'custom' ? f.custom : f.symbol;
}

/** How long a word takes to type out: a share of its sung length, kept between 0.12 s and 0.6 s. */
export function typingDuration(start: number, end: number): number {
  const d = Number.isFinite(end) && end > start ? end - start : 0.3;
  return Math.max(0.12, Math.min(0.6, d * 0.7));
}

const LETTER = /[\p{L}\p{N}]/u;

/**
 * The word as shown at `t` in typing mode: null when it is not being typed (not reached, or done).
 * Short words (3 letters or fewer) are never cut.
 */
export function typingWordText(text: string, start: number, end: number, t: number, sym: string): string | null {
  if (!sym || !Number.isFinite(start) || t < start) return null;
  const chars = Array.from(text);
  const letters = chars.filter((c) => LETTER.test(c)).length;
  if (letters <= 3) return null;
  const k = (t - start) / typingDuration(start, end);
  if (k >= 1) return null;
  // reveal by letters (punctuation rides along with the letter before it)
  const showLetters = Math.max(1, Math.min(letters - 1, Math.floor(k * letters) + 1));
  let seen = 0;
  let cut = 0;
  for (let i = 0; i < chars.length; i++) {
    if (LETTER.test(chars[i])) {
      seen++;
      if (seen > showLetters) break;
    }
    cut = i + 1;
  }
  // a cut right after a hyphen / apostrophe reads badly: drop it ("be-" + "-" -> "be-")
  let head = chars.slice(0, cut).join('').replace(/[-'’]+$/, '');
  if (!head) head = chars[0];
  return head + sym;
}

/** Last word with the symbol: trailing , . ; : are replaced, ! ? … are kept before it. */
export function lineEndWordText(text: string, sym: string): string {
  if (!sym) return text;
  const base = text.replace(/[,.;:]+$/, '');
  return (base || text) + sym;
}

function withWords(line: LyricLine, words: LyricLine['words']): LyricLine {
  return { ...line, words, text: words.map((w) => w.text).join(' ') };
}

const lineEndCache = new WeakMap<LyricLine[], { key: string; out: LyricLine[] }>();
const typingCache = new WeakMap<LyricLine[], { key: string; out: LyricLine[] }>();

/**
 * Lyrics with the finisher applied at media time `t` (timing offset already removed). Returns the
 * input array itself when the finisher is off.
 */
export function applyWordFinisher(lyrics: LyricLine[], t: number, style: Pick<LyricStyleConfig, 'finisher'> | null | undefined): LyricLine[] {
  const f = wordFinisherSettings(style);
  const sym = finisherText(f);
  if (f.mode === 'none' || !sym || !Array.isArray(lyrics) || lyrics.length === 0) return lyrics;
  if (f.mode === 'line-end') {
    const key = sym;
    const hit = lineEndCache.get(lyrics);
    if (hit && hit.key === key) return hit.out;
    const out = lyrics.map((line) => {
      const ws = Array.isArray(line.words) ? line.words : [];
      if (ws.length === 0) {
        const parts = String(line.text || '').trim();
        return parts ? { ...line, text: lineEndWordText(parts, sym) } : line;
      }
      const last = ws.length - 1;
      return withWords(line, ws.map((w, i) => (i === last ? { ...w, text: lineEndWordText(String(w.text ?? ''), sym) } : w)));
    });
    lineEndCache.set(lyrics, { key, out });
    return out;
  }
  // typing: only lines with a word in progress change
  const changes: Array<[number, number, string]> = [];
  for (let li = 0; li < lyrics.length; li++) {
    const line = lyrics[li];
    if (!line || !Array.isArray(line.words)) continue;
    if (Number.isFinite(line.start) && t < line.start - 0.05) continue;
    if (Number.isFinite(line.end) && t > line.end + 0.7) continue;
    line.words.forEach((w, wi) => {
      const shown = typingWordText(String(w.text ?? ''), w.start, w.end, t, sym);
      if (shown !== null) changes.push([li, wi, shown]);
    });
  }
  if (changes.length === 0) return lyrics;
  const key = sym + '|' + changes.map((c) => c.join(':')).join('|');
  const hit = typingCache.get(lyrics);
  if (hit && hit.key === key) return hit.out;
  const out = lyrics.slice();
  const byLine = new Map<number, Map<number, string>>();
  for (const [li, wi, txt] of changes) {
    if (!byLine.has(li)) byLine.set(li, new Map());
    byLine.get(li)!.set(wi, txt);
  }
  byLine.forEach((m, li) => {
    const line = lyrics[li];
    out[li] = withWords(line, line.words.map((w, wi) => (m.has(wi) ? { ...w, text: m.get(wi)!, layoutText: w.layoutText ?? w.text } : w)));
  });
  typingCache.set(lyrics, { key, out });
  return out;
}
