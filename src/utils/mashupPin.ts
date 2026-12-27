/**
 * Mashups (2026-12-27, the user's "WannaBe x Macarena" recording): Shazam names the mashup itself,
 * and when no source has lyrics for the mashup, its parts' lyrics still do. The title is split into
 * its songs ("A x B", "A / B", "A vs B", "A + B", "mashup of A and B"), each song's official lyrics
 * are fetched, the heard words are aligned to each, and every line is pinned to whichever song its
 * words match. Only lines the heard words clearly support are kept: fewer, correct lines rather than
 * a transcriber's guesses ("She's right now!", "I love you") or another song's chorus.
 * Pure (the lyrics are fetched by the caller).
 */
import { alignExcerpt, heardWordsOf, lineTokens, type TimedWordIn } from './excerptAlign';
import { heardTimesSynthetic, paceLines, type PinnedLine } from './lyricsPin';
import { heardCoverage } from './lyricsSources';
import type { ReferenceLyrics } from './songFinder';
import type { VocalAnalysis } from './audioRefine';

const MASHUP_WORD_RE = /\b(mash-?up|medley|blend|remix of|bootleg)\b/i;
const SPLIT_RE = /\s+(?:x|×|vs\.?|versus|\/|\+|&)\s+/i;

/**
 * The songs a mashup title names, or [] when it is not a mashup title. "WannaBe X Macarena mashup"
 * -> ["WannaBe", "Macarena"]. A plain " x " needs a mashup word somewhere in the title (or the
 * artist) so "Song (feat. A x B)" stays one song.
 */
export function mashupParts(title: string, artist = ''): string[] {
  const raw = String(title || '').trim();
  if (!raw) return [];
  const flagged = MASHUP_WORD_RE.test(raw) || MASHUP_WORD_RE.test(artist);
  const strong = /\s(?:×|vs\.?|versus|\/)\s/i.test(raw);
  if (!flagged && !strong && !/\sx\s/i.test(raw)) return [];
  const t = raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((?:[^)]*\b(?:feat|ft|prod)\b[^)]*)\)/gi, ' ')
    .replace(/\(([^)]*)\)/g, ' $1 ')
    .replace(/\b(?:the\s+)?(?:mash-?up|medley|blend|bootleg)\b(?:\s+of)?/gi, ' ')
    .replace(/\b(?:mix|remix)\s+of\b/gi, ' ')
    .replace(/\s+-\s+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // " x " only splits when the title is flagged as a mashup (or nothing else could split it)
  const parts = t
    .split(flagged || strong ? SPLIT_RE : /\s+x\s+/i)
    .map((p) => p.replace(/^[\s,.:;'"-]+|[\s,.:;'"-]+$/g, '').trim())
    .filter((p) => /[\p{L}\p{N}]{2,}/u.test(p));
  if (parts.length < 2) return [];
  return [...new Set(parts.map((p) => p.slice(0, 80)))].slice(0, 4);
}

/** A part's artist when another vote named that song ("Macarena" -> Los del Rio). */
export function artistForPart(part: string, candidates: ReadonlyArray<{ title: string; artist: string }>): string {
  const k = (s: string) => s.toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, '');
  const want = k(part);
  const hit = candidates.find((c) => c.title && k(c.title) === want && !mashupParts(c.title).length);
  return hit?.artist || '';
}

export interface MashupPin {
  lines: PinnedLine[];
  /** Per kept line, the song it was pinned to. */
  parts: string[];
  heardTimed: number;
}

/**
 * Heard words aligned to each part's lyrics; a line is kept only when at least half of its words
 * (and at least 2) were heard where it is placed. Overlapping lines from two songs: the one with the
 * larger share of heard words wins. Null when nothing is supported (or the heard times were made up).
 */
export function pinMashup(p: { heardLines: unknown; durationSec: number; parts: Array<{ part: string; ref: Pick<ReferenceLyrics, 'entries' | 'plain'> }>; analysis?: VocalAnalysis | null }): MashupPin | null {
  const heard: TimedWordIn[] = heardWordsOf(p.heardLines).filter((w) => w.start < p.durationSec + 0.5);
  if (heard.length < 4 || heardTimesSynthetic(heard)) return null;
  type Cand = { line: PinnedLine; part: string; share: number; heard: number };
  // one song's lines from the heard words still unexplained (a song covering a third of the clip is not
  // "confident" against all of its words, so the songs are taken greedily: best-supported first)
  const linesOf = (part: string, ref: Pick<ReferenceLyrics, 'entries' | 'plain'>, hw: TimedWordIn[]): Cand[] => {
    if (hw.length < 3) return [];
    const hl = [{ text: hw.map((w) => w.text).join(' '), start: hw[0].start, end: hw[hw.length - 1].end, words: hw }];
    const tries: Array<{ entries?: typeof ref.entries; plainLines?: string[] }> = [];
    if (ref.entries) tries.push({ entries: ref.entries });
    if (ref.plain.length) tries.push({ plainLines: ref.plain });
    for (const t of tries) {
      const r = alignExcerpt({ heardLines: hl, durationSec: p.durationSec, entries: t.entries || null, plainLines: t.plainLines || null, analysis: p.analysis || null });
      if (!r) continue;
      const out: Cand[] = [];
      for (const l of r.lines) {
        const n = l.words.length;
        const h = l.words.filter((w) => w.heard).length;
        if (!n || h < 2 || h / n < 0.5) continue;
        const ws = l.words.filter((w) => w.end > 0 && w.start < p.durationSec).map((w) => ({ text: w.text, start: Math.max(0, w.start), end: Math.min(p.durationSec, Math.max(w.start + 0.05, w.end)) }));
        if (ws.length < 2) continue;
        out.push({ line: { text: ws.map((w) => w.text).join(' '), start: ws[0].start, end: ws[ws.length - 1].end, words: ws }, part, share: h / n, heard: h });
      }
      return out; // synced worked: the plain version adds nothing
    }
    return [];
  };
  const cands: Cand[] = [];
  let residual = heard;
  const left = p.parts.slice();
  while (left.length && residual.length >= 3) {
    let best: { i: number; ls: Cand[]; n: number } | null = null;
    left.forEach(({ part, ref }, i) => {
      const ls = linesOf(part, ref, residual);
      const n = ls.reduce((x, c) => x + c.heard, 0);
      if (n && (!best || n > best.n)) best = { i, ls, n };
    });
    if (!best) break;
    const b = best as { i: number; ls: Cand[]; n: number };
    cands.push(...b.ls);
    left.splice(b.i, 1);
    residual = residual.filter((w) => !b.ls.some((c) => w.start >= c.line.start - 0.15 && w.start <= c.line.end + 0.15));
  }
  if (!cands.length) return null;
  cands.sort((a, b) => b.share - a.share || b.heard - a.heard);
  const kept: typeof cands = [];
  for (const c of cands) {
    if (kept.some((k) => c.line.start < k.line.end - 0.1 && k.line.start < c.line.end - 0.1)) continue;
    kept.push(c);
  }
  kept.sort((a, b) => a.line.start - b.line.start);
  return { lines: paceLines(kept.map((k) => k.line), p.durationSec), parts: kept.map((k) => k.part), heardTimed: kept.reduce((n, k) => n + k.heard, 0) };
}

/**
 * Without a pin: the heard lines no part's lyrics support are dropped (a hallucinated "I love you"
 * over a Macarena chant). A line stays when at least 60 % of its words appear, in order, in one
 * part's lyrics. Returns the lines unchanged when no lyrics are known (nothing to check against).
 */
export function dropUnsupportedLines<T extends { text: string }>(lines: T[], refs: ReadonlyArray<Pick<ReferenceLyrics, 'plain'>>): T[] {
  if (!refs.length) return lines;
  const texts = refs.map((r) => r.plain.join('\n'));
  return lines.filter((l) => lineTokens(l.text).length >= 1 && texts.some((t) => heardCoverage(l.text, t) >= 0.6));
}
