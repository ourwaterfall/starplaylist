/**
 * Manual lyrics (Jan 2026, the user: "I paste the actual full lyrics and the ai agent verifies it
 * and puts each lyrics together the words and timing and everything").
 *
 * Pure helpers for the "Paste lyrics" flow in Studio: turn what the user pasted into the exact
 * lines that will be timed (repeat marks written out, section headers used as labels, timestamps
 * from an LRC paste removed), place them on the singing as a starting point, and force those exact
 * words / line breaks onto any timed result the AI returns.
 */
import { createSafeId, MAX_LYRIC_LINES } from './lyrics';
import { placeLinesOnVoice, spreadLinesEvenly, type TimedLine } from './lyricAlign';
import { tokenizeLine } from './syncCore';
import { expandRepeatMarks } from './lyricRepeats';
import { enforceOfficialWords } from './lyricQuality';
import type { ReviewLine, ReviewWord } from './lyricsReview';

/** Vocal analysis of the clip (audioRefine.analyzeVocalOnsets), or anything shaped like it. */
export type ManualVocalAnalysis = NonNullable<Parameters<typeof placeLinesOnVoice>[1]>;
type TimedInput = Parameters<typeof enforceOfficialWords>[0];

/** /api/refine-timing times at most this many lines in one request (the rest stay on-device). */
export const MANUAL_AI_MAX_LINES = 300;

export interface ManualLyricLine {
  text: string;
  section?: string;
}

export interface ManualLyricsStats {
  lines: number;
  words: number;
  sections: number;
  /** Lines written out from "(x2)" / "[Chorus x2]" marks. */
  repeatsExpanded: number;
  /** Section headers ("[Verse 1]", "Chorus:") used as labels instead of sung lines. */
  headersSkipped: number;
  /** LRC timestamps ("[00:12.34]") removed from the text. */
  timestampsStripped: number;
  /** Lines with nothing singable in them (drops, "♪", "---"). */
  dropped: number;
}

export interface ParsedManualLyrics {
  lines: ManualLyricLine[];
  stats: ManualLyricsStats;
  /** Plain text of the parsed lines: the reference the review verifies against. */
  text: string;
  warnings: string[];
}

const LRC_TIME = /^\s*(?:\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]\s*)+/;
const INLINE_TIME = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;
const SECTION_WORD = /^(?:pre[-\s]?chorus|post[-\s]?chorus|chorus|hook|refrain|verse|bridge|intro|outro|interlude|instrumental|breakdown|break|drop|solo|part|section|skit)\b/i;
const BRACKET_LINE = /^[[(]\s*([^\])]{1,60}?)\s*[\])]\s*:?\s*$/;

function sectionLabel(raw: string): string | null {
  const inner = raw.trim().replace(/\s+/g, ' ');
  if (!inner) return null;
  // "[Verse 1: Drake]" -> "Verse 1" (the performer is not part of the label)
  const head = inner.split(':')[0].trim();
  if (!SECTION_WORD.test(head)) return null;
  // drop a repeat mark from the label ("Chorus x2" -> "Chorus")
  const clean = head.replace(/\s*(?:[x×]\s*\d{1,2}|\d{1,2}\s*[x×])\s*$/i, '').trim();
  if (!clean) return null;
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/**
 * What the user pasted -> the lines to time. Their words, punctuation and casing are kept exactly
 * (only runs of spaces are collapsed); nothing is invented, reworded or dropped except section
 * headers, timestamps and lines with no letters or digits.
 */
export function parseManualLyrics(raw: string | null | undefined): ParsedManualLyrics {
  const input = String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u00a0\u2007\u202f]/g, ' ');
  const stats: ManualLyricsStats = { lines: 0, words: 0, sections: 0, repeatsExpanded: 0, headersSkipped: 0, timestampsStripped: 0, dropped: 0 };
  const warnings: string[] = [];
  const lines: ManualLyricLine[] = [];
  if (!input.trim()) return { lines, stats, text: '', warnings };

  // repeat marks first, so "(x2)" lines and "[Chorus x2]" blocks are written out as sung
  const expanded = expandRepeatMarks(input);
  const inLines = input.split('\n').filter((l) => l.trim()).length;
  const outLines = expanded.split('\n').filter((l) => l.trim()).length;
  if (expanded !== input && outLines > inLines) stats.repeatsExpanded = outLines - inLines;

  let section: string | undefined;
  const seenSections = new Set<string>();
  for (const rawLine of expanded.split('\n')) {
    let line = rawLine;
    const lrc = LRC_TIME.exec(line);
    if (lrc) {
      stats.timestampsStripped++;
      line = line.slice(lrc[0].length);
    }
    if (INLINE_TIME.test(line)) {
      stats.timestampsStripped++;
      line = line.replace(INLINE_TIME, '');
    }
    line = line.replace(/[ \t]+/g, ' ').trim();
    if (!line) continue;

    // a header on its own line labels the lines that follow it
    const br = BRACKET_LINE.exec(line);
    if (br) {
      const label = sectionLabel(br[1]);
      if (label) {
        section = label;
        seenSections.add(label);
        stats.headersSkipped++;
        continue;
      }
    }
    const bare = sectionLabel(line.replace(/[:.]\s*$/, ''));
    if (bare && line.length <= 40) {
      section = bare;
      seenSections.add(bare);
      stats.headersSkipped++;
      continue;
    }
    if (!/[\p{L}\p{N}]/u.test(line)) {
      stats.dropped++;
      continue;
    }
    if (lines.length >= MAX_LYRIC_LINES) continue;
    lines.push(section ? { text: line, section } : { text: line });
  }

  stats.lines = lines.length;
  stats.words = lines.reduce((n, l) => n + tokenizeLine(l.text).length, 0);
  stats.sections = seenSections.size;
  if (stats.repeatsExpanded) warnings.push(`${stats.repeatsExpanded} repeated ${stats.repeatsExpanded === 1 ? 'line was' : 'lines were'} written out from repeat marks`);
  if (stats.headersSkipped) warnings.push(`${stats.headersSkipped} section ${stats.headersSkipped === 1 ? 'header was' : 'headers were'} used as labels, not sung lines`);
  if (stats.timestampsStripped) warnings.push(`${stats.timestampsStripped} timestamp${stats.timestampsStripped === 1 ? '' : 's'} removed from the pasted text`);
  if (stats.dropped) warnings.push(`${stats.dropped} ${stats.dropped === 1 ? 'line' : 'lines'} with no words skipped`);
  if (stats.lines > MANUAL_AI_MAX_LINES) warnings.push(`${stats.lines} lines: the AI word-timing pass times the first ${MANUAL_AI_MAX_LINES}; the rest are timed on this device`);
  if (stats.lines >= MAX_LYRIC_LINES) warnings.push(`Only the first ${MAX_LYRIC_LINES} lines were kept`);
  return { lines, stats, text: lines.map((l) => l.text).join('\n'), warnings };
}

export interface ManualSeedOptions {
  /** Stable ids: pass a prefix (default 'ml') for tests. */
  idPrefix?: string;
  /**
   * Where the singing is (vocal phrases of the clip). With no usable vocal-onset analysis the lines
   * are spread evenly across this region instead of the whole clip (intros / outros stay empty).
   */
  vocalPhrases?: ReadonlyArray<{ start: number; end: number }>;
}

/** How a seed timing was made: on the vocal onsets, or spread evenly (over the vocal region). */
export type ManualSeedMethod = 'vocal-onsets' | 'even-vocal-region' | 'even';

/** The vocal region [start, end] from the clip's vocal phrases (null when there are none). */
export function vocalRegion(phrases: ReadonlyArray<{ start: number; end: number }> | null | undefined, durationSec: number): { start: number; end: number } | null {
  const dur = Math.max(0.5, Number(durationSec) || 0.5);
  const ps = (phrases || []).filter((p) => p && Number.isFinite(p.start) && Number.isFinite(p.end) && p.end > p.start);
  if (!ps.length) return null;
  const start = Math.max(0, Math.min(...ps.map((p) => p.start)));
  const end = Math.min(dur, Math.max(...ps.map((p) => p.end)));
  return end - start >= 1 ? { start, end } : null;
}

/**
 * A first full timing for the pasted lines, and how it was made: every line placed on a vocal
 * phrase of the audio (placeLinesOnVoice), every word spread inside its line. With no audio analysis
 * the lines are spread evenly over the vocal region (or the whole clip). Never empty for a non-empty
 * paste: this is the timing the pasted lines always fall back to.
 */
export function manualSeedWithMethod(
  parsed: ParsedManualLyrics | ReadonlyArray<ManualLyricLine>,
  analysis: ManualVocalAnalysis | null | undefined,
  durationSec: number,
  opts: ManualSeedOptions = {}
): { lines: ReviewLine[]; method: ManualSeedMethod } {
  const items: ReadonlyArray<ManualLyricLine> = Array.isArray(parsed) ? (parsed as ReadonlyArray<ManualLyricLine>) : (parsed as ParsedManualLyrics).lines;
  if (!items.length) return { lines: [], method: 'even' };
  const dur = Math.max(0.5, Number(durationSec) || 0.5);
  const texts = items.map((l) => l.text);
  let base: TimedLine[] | null = null;
  let method: ManualSeedMethod = 'even';
  if (analysis) {
    try {
      const placed = placeLinesOnVoice(texts, analysis, dur);
      if (placed.lines.length === items.length && placed.lines.every((l) => Number.isFinite(l.start) && l.words?.length)) {
        base = placed.lines;
        method = 'vocal-onsets';
      }
    } catch {
      base = null;
    }
  }
  if (!base) {
    const region = vocalRegion(opts.vocalPhrases, dur);
    if (region) {
      base = spreadLinesEvenly(texts, region.end - region.start).map((l) => ({
        ...l,
        start: l.start + region.start,
        end: l.end + region.start,
        words: l.words.map((w) => ({ ...w, start: w.start + region.start, end: w.end + region.start })),
      }));
      method = 'even-vocal-region';
    } else {
      base = spreadLinesEvenly(texts, dur);
      method = 'even';
    }
  }
  const prefix = opts.idPrefix ?? 'ml';
  const lines = items.map((item, i) => {
    const t = base![i];
    const words: ReviewWord[] = (t?.words || []).map((w) => ({ text: w.text, start: w.start, end: w.end }));
    const start = Math.max(0, Math.min(dur, t?.start ?? 0));
    const end = Math.max(start + 0.05, Math.min(dur, t?.end ?? start + 0.5));
    return {
      id: createSafeId(prefix),
      text: item.text,
      ...(item.section ? { section: item.section } : {}),
      start,
      end,
      words,
    };
  });
  return { lines, method };
}

/** The seed lines only (see manualSeedWithMethod). */
export function manualSeedLines(
  parsed: ParsedManualLyrics | ReadonlyArray<ManualLyricLine>,
  analysis: ManualVocalAnalysis | null | undefined,
  durationSec: number,
  opts: ManualSeedOptions = {}
): ReviewLine[] {
  return manualSeedWithMethod(parsed, analysis, durationSec, opts).lines;
}

export interface PastedWordsResult {
  lines: Array<{ text: string; start: number; end: number; words: ReviewWord[] }>;
  /** Share of the pasted words that got a time from the audio. */
  matched: number;
  /** Pasted words that replaced a different heard word. */
  respelled: number;
}

/**
 * The user's exact words on the AI's timing: heard words are aligned onto the pasted lines in
 * order, each pasted word takes the time of the word it matched, untimed words are spread between
 * their neighbours. Heard words the pasted sheet does not have are dropped, and the sheet is never
 * re-ordered or lengthened: what the user pasted is what comes out. Null when too few words match.
 */
export function applyPastedWords(
  timed: TimedInput | null | undefined,
  officialTexts: ReadonlyArray<string>,
  durationSec: number
): PastedWordsResult | null {
  if (!timed || !timed.length || !officialTexts.length) return null;
  const r = enforceOfficialWords(timed, officialTexts, durationSec, { exactSheet: true, keepExtras: false });
  if (!r || !r.lines.length) return null;
  return {
    lines: r.lines.map((l) => ({
      text: l.text,
      start: l.start,
      end: l.end,
      words: l.words.map((w) => ({ text: String(w.text), start: Number(w.start), end: Number(w.end) })),
    })),
    matched: r.matched,
    respelled: r.respelled,
  };
}

/**
 * Put the pasted lines' ids, sections and exact text on a timed result with the same number of
 * lines and the same words per line (one pasted word in, one timed word out: the pasted spelling
 * wins, the timed result only gives the times). Null when the counts do not line up.
 */
export function adoptPastedLines(
  timed: ReadonlyArray<{ text?: string; start?: number; end?: number; words?: ReadonlyArray<{ text?: string; start?: number; end?: number }> }>,
  seed: ReadonlyArray<ReviewLine>,
  durationSec: number
): ReviewLine[] | null {
  if (!timed.length || timed.length !== seed.length) return null;
  const dur = Math.max(0.5, Number(durationSec) || 0.5);
  const out: ReviewLine[] = [];
  for (let i = 0; i < seed.length; i++) {
    const s = seed[i];
    const t = timed[i];
    const toks = tokenizeLine(s.text);
    const got = (t.words || [])
      .filter((w) => w && String(w.text || '').trim() && Number.isFinite(Number(w.start)))
      .map((w) => {
        const start = Math.max(0, Math.min(dur, Number(w.start)));
        const end = Math.max(start + 0.02, Math.min(dur, Number.isFinite(Number(w.end)) ? Number(w.end) : start + 0.2));
        return { start, end };
      });
    if (!got.length || got.length !== toks.length) return null;
    const words: ReviewWord[] = toks.map((text, k) => ({ text, start: got[k].start, end: got[k].end }));
    out.push({
      id: s.id,
      text: s.text,
      ...(s.section ? { section: s.section } : {}),
      start: words[0].start,
      end: words[words.length - 1].end,
      words,
    });
  }
  return out;
}
