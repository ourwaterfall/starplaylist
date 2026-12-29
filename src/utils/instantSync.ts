/**
 * Instant sync for a found song (2026-12-22, the user: "once it finds the song it instantly look
 * for that lyrics part then sync those lyrics instantly; sometimes when it has the verified song it
 * doesn't wanna generate the perfectly timed lyrics").
 *
 * When the song is verified / likely and its official lyrics are known, the clip's part of the
 * lyrics is found from what the agent heard (in the order sung, repeats kept), and only those real
 * lines are word-timed against the audio in one request (/api/refine-timing) - no full
 * transcription. Anything that does not check out falls back to the normal path.
 */
import { wordOverlap } from './lyricCoverage.ts';
import { expandRepeatMarks } from './lyricRepeats.ts';

const clean = (t: string) =>
  t
    .replace(/^\s*\[[^\]]{0,40}\]\s*$/g, '')
    .replace(/^\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim();

export function lyricLines(text: string): string[] {
  return expandRepeatMarks(String(text || ''))
    .split(/\r?\n/)
    .map(clean)
    .filter((l) => l && /[a-z0-9\u00c0-\uffff]/i.test(l) && !/^\(?(instrumental|intro|outro|chorus|verse|bridge|hook)[^a-z]*\)?$/i.test(l));
}

const wc = (t: string) => t.split(/\s+/).filter(Boolean).length;

export interface SungSection {
  /** Official lines in the order they are sung in the clip (a repeat appears again). */
  lines: string[];
  /** Share of heard words that landed on an official line. */
  matched: number;
  /** First and last official line index used. */
  from: number;
  to: number;
}

/**
 * Maps what was heard onto the official lines. Each heard line goes to the official line it matches
 * best (most of its words), preferring the line right after the previous match; official lines
 * skipped between two matches (at most 2, e.g. a short line the listener missed) are filled in.
 * Returns null when too little of what was heard is in the official lyrics.
 */
export function findSungSection(officialText: string, heardText: string, opts: { minMatched?: number } = {}): SungSection | null {
  const official = lyricLines(officialText);
  const heard = lyricLines(heardText);
  if (official.length < 2 || heard.length < 2) return null;
  const picks: number[] = [];
  let heardWords = 0;
  let matchedWords = 0;
  let last = -1;
  // words heard so far for the current pick: a line heard in two pieces adds up to about one line
  let pieceWords = 0;
  for (const h of heard) {
    const n = wc(h);
    heardWords += n;
    let best = -1;
    let bestScore = 0;
    for (let i = 0; i < official.length; i++) {
      const s = Math.min(wordOverlap(h, official[i]), 1) * 0.6 + wordOverlap(official[i], h) * 0.4;
      // the line right after the last one wins ties (sung in order)
      const bonus = i === last + 1 ? 0.08 : i === last ? 0.03 : 0;
      if (s + bonus > bestScore) {
        bestScore = s + bonus;
        best = i;
      }
    }
    if (best < 0 || bestScore < 0.55) continue;
    matchedWords += n;
    // One line heard in two pieces ("Everywhere you go" / "you got to know") maps twice onto the same
    // official line: keep it once. A line SUNG twice in a row ("So far away" x3) maps twice too, and
    // used to be dropped whenever the second hearing had one misheard word (overlap < 0.9) - the
    // repeat vanished from the reference and then from the lyrics. It is a piece only while the
    // pieces together still fit in one line; a second full hearing is a repeat.
    if (best === last && picks.length) {
      const lineLen = wc(official[best]);
      const isPiece = pieceWords + n <= Math.max(lineLen * 1.25, lineLen + 1) && wordOverlap(official[best], h) < 0.9;
      if (isPiece) {
        pieceWords += n;
        continue;
      }
    }
    if (last >= 0 && best > last + 1 && best - last <= 3) for (let k = last + 1; k < best; k++) picks.push(k);
    picks.push(best);
    last = best;
    pieceWords = n;
  }
  const matched = heardWords ? matchedWords / heardWords : 0;
  if (picks.length < 2 || matched < (opts.minMatched ?? 0.6)) return null;
  return { lines: picks.map((i) => official[i]), matched, from: Math.min(...picks), to: Math.max(...picks) };
}

export interface TimedLineLike {
  text?: string;
  start?: number;
  end?: number;
  words?: Array<{ text?: string; start?: number; end?: number }>;
}

/**
 * Does a word-timing answer look right? Most lines timed inside the audio, in order, not piled up
 * at one point and not spread evenly by a model that guessed.
 */
export function instantResultOk(lines: ReadonlyArray<TimedLineLike>, expectedLines: number, durationSec: number): boolean {
  if (!lines.length || lines.length < Math.max(1, Math.floor(expectedLines * 0.8))) return false;
  const good = lines.filter((l) => Number.isFinite(l.start) && Number.isFinite(l.end) && Number(l.end) > Number(l.start) && Number(l.start) >= 0 && Number(l.end) <= durationSec + 0.5);
  if (good.length < lines.length * 0.85) return false;
  let back = 0;
  for (let i = 1; i < good.length; i++) if (Number(good[i].start) < Number(good[i - 1].start) - 0.3) back++;
  if (back > Math.max(1, good.length * 0.1)) return false;
  const span = Number(good[good.length - 1].end) - Number(good[0].start);
  if (good.length >= 4 && span < Math.min(durationSec * 0.25, good.length * 0.8)) return false;
  // evenly spaced starts = guessed
  if (good.length >= 6) {
    const gaps = good.slice(1).map((l, i) => Number(l.start) - Number(good[i].start));
    const m = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    const sd = Math.sqrt(gaps.reduce((a, b) => a + (b - m) ** 2, 0) / gaps.length);
    if (m > 0 && sd / m < 0.04) return false;
  }
  return true;
}
