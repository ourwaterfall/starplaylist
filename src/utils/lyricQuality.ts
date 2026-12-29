/**
 * Lyric quality gate (2026-12-24, the user: "it finds the song but returns with lyrics that's one
 * line and says [music] or random stuff and doesn't generate the actual lyrics").
 *
 * Root cause: every step treated ANY non-empty answer as lyrics. A listen that came back as
 * "[Music]", "(instrumental)", "♪", "Thanks for watching" or one repeated word was:
 *   - sent to the sync as the "draft" lyrics (it is not empty), and the alignment model copied it;
 *   - used to cut the official lyrics down to "the part that is sung" - nothing matched "[Music]",
 *     so the official lyrics were thrown away;
 *   - accepted as the result (one line is "at least one line"), so the fallbacks never ran.
 *
 * This module decides what counts as real lyrics, cleans non-lyric tokens out of text and timed
 * lines, and (verified song) puts the official words onto whatever timing the audio gave, so the
 * words shown are exactly the published ones and the AI only decides WHEN they are sung.
 * Pure: no DOM, no network (shared by the browser and server.ts).
 */
import { allowedScripts, textFitsScripts } from './lyricLanguage.ts';
import { findSungSection, lyricLines } from './instantSync.ts';
import { isNonLyricTag, tagWordIndexes } from './lyricTags.ts';
import { alignTokenSequences } from './lyricReconcile.ts';
import { dropHallucinatedWords, isHallucinationText } from './whisperHallucination.ts';
import { expandRepeatMarks } from './lyricRepeats.ts';
import { parseSyncedLrc } from './syncCore.ts';
import { placeLrcOnClip } from './excerptAlign.ts';

/** Fewer real words than this is never a song's lyrics. */
export const MIN_REAL_WORDS = 4;
/** Fewer different words than this ("la la la la", "yeah yeah yeah") is not usable lyrics. */
export const MIN_DISTINCT_WORDS = 3;

/** Whole answers that say there are no lyrics (providers and models write these instead of lyrics). */
const NO_LYRICS = [
  /^\s*(?:this\s+(?:song|track)\s+is\s+(?:an\s+)?)?instrumental\.?\s*$/i,
  /\b(?:no|without)\s+(?:sung\s+|audible\s+|discernible\s+)?(?:lyrics|vocals|singing|words)\b/i,
  /\blyrics?\s+(?:are\s+)?(?:not\s+(?:available|found)|unavailable)\b/i,
  /\bwe\s+(?:are|'re)\s+sorry\b.*\blyrics\b/i,
  /\b(?:lyrics|this song)\b.*\b(?:yet\s+to\s+be\s+(?:released|transcribed)|not\s+been\s+(?:released|transcribed))\b/i,
  /\bunfortunately\b.*\blicens/i,
  /^\s*(?:\(?\s*)?(?:inaudible|unintelligible|indistinct|vocalizing|humming)(?:\s*\)?)\s*$/i,
];

const normWord = (w: string) =>
  String(w || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}']/gu, '')
    .replace(/'/g, '');

const wordsOf = (t: string) => String(t || '').split(/\s+/).map(normWord).filter(Boolean);

/** One line of text without its non-lyric tags ("[Music]", "(applause)", "♪"); '' when nothing sung is left. */
export function cleanLyricLine(line: string): string {
  const t = String(line || '')
    .replace(/^\s*\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]\s*/g, '') // LRC time stamp
    .trim();
  if (!t) return '';
  if (isNonLyricTag(t) || isHallucinationText(t)) return '';
  if (NO_LYRICS.some((re) => re.test(t)) && wordsOf(t).length <= 12) return '';
  const parts = t.split(/\s+/);
  const tags = tagWordIndexes(parts.map((p) => ({ text: p })));
  const kept = tags.size ? parts.filter((_, i) => !tags.has(i)) : parts;
  const out = kept.join(' ').trim();
  return /[\p{L}\p{N}]/u.test(out) ? out : '';
}

/** Lyrics text without tag lines, section headers, time stamps and made-up captions. */
export function cleanLyricsText(text: string | null | undefined): string {
  return String(text || '')
    .split(/\r?\n/)
    .map(cleanLyricLine)
    .filter((l) => l && !/^\(?(?:instrumental|intro|outro|chorus|verse|bridge|hook|refrain)(?:\s*\d+)?\)?:?$/i.test(l))
    .join('\n');
}

export interface LyricsAssessment {
  ok: boolean;
  /** Real (sung) words after cleaning. */
  words: number;
  distinct: number;
  lines: number;
  /** Why it is not usable (empty when ok). */
  reason: string;
}

function assessWords(words: string[], lines: number, opts: { durationSec?: number; expectedWords?: number }): LyricsAssessment {
  const distinct = new Set(words).size;
  const base = { words: words.length, distinct, lines };
  if (words.length < MIN_REAL_WORDS) return { ...base, ok: false, reason: words.length ? `only ${words.length} real ${words.length === 1 ? 'word' : 'words'}` : 'no sung words (only tags like [Music])' };
  if (distinct < MIN_DISTINCT_WORDS) return { ...base, ok: false, reason: 'the same word over and over' };
  if (opts.expectedWords && opts.expectedWords >= 12 && words.length < opts.expectedWords * 0.3) {
    return { ...base, ok: false, reason: `${words.length} words where the song has about ${opts.expectedWords}` };
  }
  const dur = Number(opts.durationSec) || 0;
  // a whole minute or more of audio with one or two short lines: the listen failed
  if (dur >= 45 && lines <= 2 && words.length < dur * 0.08) return { ...base, ok: false, reason: `${words.length} words for ${Math.round(dur)} s of audio` };
  return { ...base, ok: true, reason: '' };
}

/** Is this text (a transcript, a provider's lyrics) real lyrics? */
export function assessLyricsText(text: string | null | undefined, opts: { durationSec?: number; expectedWords?: number } = {}): LyricsAssessment {
  const clean = cleanLyricsText(text);
  const lines = clean ? clean.split('\n').length : 0;
  return assessWords(wordsOf(clean), lines, opts);
}

/** True for answers like "[Music]", "(instrumental)", "♪♪", "Thanks for watching", "la la la". */
export function isPlaceholderLyrics(text: string | null | undefined): boolean {
  return !assessLyricsText(text).ok;
}

type WordLike = { text: string; start: number; end: number };
type LooseWord = { text?: string; start?: number; end?: number };
type TimedLike = { text?: string; start?: number; end?: number; words?: LooseWord[] };

/**
 * Timed lines without tags, made-up captions and empty lines. Word times are kept exactly; a line
 * keeps its own fields (ids, section, locked).
 */
export function cleanTimedLines<T extends TimedLike>(lines: ReadonlyArray<T> | null | undefined): T[] {
  const out: T[] = [];
  for (const l of lines || []) {
    if (!l) continue;
    const text = String(l.text || '');
    if (isHallucinationText(text)) continue;
    const ws = (Array.isArray(l.words) ? l.words : []).filter((w): w is LooseWord & { text: string } => Boolean(w) && typeof w.text === 'string' && w.text.trim() !== '');
    if (ws.length) {
      const tags = tagWordIndexes(ws);
      const kept = dropHallucinatedWords(ws.filter((_, i) => !tags.has(i))).filter((w) => /[\p{L}\p{N}]/u.test(w.text));
      if (!kept.length) continue;
      if (kept.length === ws.length) {
        out.push(l);
        continue;
      }
      const start = Math.min(...kept.map((w) => Number(w.start)));
      const end = Math.max(...kept.map((w) => Number(w.end)));
      out.push({ ...l, words: kept, text: kept.map((w) => w.text).join(' '), start: Number.isFinite(start) ? start : l.start, end: Number.isFinite(end) ? end : l.end });
      continue;
    }
    const clean = cleanLyricLine(text);
    if (!clean) continue;
    out.push(clean === text.trim() ? l : { ...l, text: clean });
  }
  return out;
}

/** Are these timed lines real lyrics for this audio? */
export function assessTimedLyrics(lines: ReadonlyArray<TimedLike> | null | undefined, opts: { durationSec?: number; expectedWords?: number } = {}): LyricsAssessment {
  const clean = cleanTimedLines(lines || []);
  const words = clean.flatMap((l) => (Array.isArray(l.words) && l.words.length ? l.words.map((w) => normWord(String(w.text || ''))) : wordsOf(String(l.text || '')))).filter(Boolean);
  return assessWords(words, clean.length, opts);
}

/** Official lyrics as clean lines (tags, headers and time stamps removed); [] when not real lyrics. */
export function officialLines(text: string | null | undefined): string[] {
  // "(x2)" / "[Chorus x2]" / an empty "[Chorus]" are written out first: the cleaner drops the marks,
  // and a repeat the sheet only marked used to vanish from the reference (and from the result)
  const clean = cleanLyricsText(expandRepeatMarks(text));
  if (!assessLyricsText(clean).ok) return [];
  return lyricLines(clean);
}

export interface VerifiedChoice {
  lines: string[];
  /** 'sung-part': the part of the song this clip sings; 'whole-song': the whole lyrics. */
  how: 'sung-part' | 'whole-song';
}

/**
 * Which official lines to time for this audio (verified song). Uses what was heard to find the
 * part a clip sings; when the listen gave nothing usable, the whole lyrics are used only when the
 * audio is the whole song (its length is near the official track's, sped-up / slowed edits
 * included). Null: the official words cannot be placed safely (the transcript path decides).
 */
export function chooseVerifiedLines(p: {
  official: string | null | undefined;
  heard?: string | null;
  durationSec: number;
  officialDurationSec?: number | null;
  syncedLyrics?: string | null;
  songSecAtClipStart?: number | null;
  speedHint?: number | null;
}): VerifiedChoice | null {
  const lines = officialLines(p.official);
  if (lines.length < 2) return null;
  const od = Number(p.officialDurationSec) || 0;
  const ratio = od > 0 ? p.durationSec / od : 0;
  const isWholeLength = ratio >= 0.68 && ratio <= 1.38;
  // For a clip whose exact start in the song is known (Shazam) and we have synced LRC, slice the
  // exact sung lines directly instead of guessing via line-overlap (which picks the first repeat).
  if (!isWholeLength && p.syncedLyrics && typeof p.songSecAtClipStart === 'number' && Number.isFinite(p.songSecAtClipStart)) {
    const entries = parseSyncedLrc(p.syncedLyrics);
    if (entries.some((e) => e.text)) {
      const placed = placeLrcOnClip({ entries, durationSec: p.durationSec, songSecAtClipStart: p.songSecAtClipStart, speed: p.speedHint ?? 1 });
      const placedLines = placed?.lines.map((l) => cleanLyricLine(l.text)).filter(Boolean) || [];
      if (placedLines.length >= 2) {
        const placedWords = placedLines.reduce((n, l) => n + wordsOf(l).length, 0);
        const offWords0 = lines.reduce((n, l) => n + wordsOf(l).length, 0);
        return { lines: placedLines, how: placedWords >= offWords0 * 0.9 ? 'whole-song' : 'sung-part' };
      }
    }
  }
  const heard = cleanLyricsText(p.heard);
  const heardOk = assessLyricsText(heard).ok;
  const offWords = lines.reduce((n, l) => n + wordsOf(l).length, 0);
  if (heardOk) {
    const sec = findSungSection(lines.join('\n'), heard, { minMatched: 0.5 });
    const heardWords = wordsOf(heard).length;
    if (sec && sec.lines.length >= 2) {
      const secWords = sec.lines.reduce((n, l) => n + wordsOf(l).length, 0);
      if (secWords <= Math.max(heardWords * 1.6, heardWords + 12)) return { lines: sec.lines, how: secWords >= offWords * 0.9 ? 'whole-song' : 'sung-part' };
    }
    if (heardWords >= offWords * 0.7) return { lines, how: 'whole-song' };
  }
  // the whole song, at its own speed or as a sped-up (to ~0.7x length) / slowed (~1.35x) edit
  if (isWholeLength) return { lines, how: 'whole-song' };
  return null;
}

export interface EnforceResult {
  lines: Array<{ text: string; start: number; end: number; words: WordLike[] }>;
  /** Share of official words that got a time from the audio (the rest are placed between them). */
  matched: number;
  /** Official words that replaced a different heard word. */
  respelled: number;
  /** Heard words kept that the sheet does not have (a repeat it wrote once, an echoed word). */
  added?: number;
}

/**
 * Official words on the audio's timing (verified song: the published words, never the AI's
 * guesses). The heard / timed words are aligned onto the official words in order (sound-alike and
 * split / merged words match); each official word takes the time of the word it matched, and words
 * nobody timed are spread between their timed neighbours. Lines follow the official line breaks.
 * Null when too few words match to trust the mapping (under 35 %).
 *
 * `opts.exactSheet` (manual lyrics): the caller's lines ARE the full lyrics in singing order, so
 * they are used exactly as given (never re-ordered / lengthened from the heard text) and
 * `opts.keepExtras === false` drops heard words the sheet does not have (the user pasted every word).
 */
export function enforceOfficialWords(
  timed: ReadonlyArray<TimedLike>,
  officialIn: ReadonlyArray<string>,
  durationSec: number,
  opts: { exactSheet?: boolean; keepExtras?: boolean } = {}
): EnforceResult | null {
  const dur = Math.max(0.5, Number(durationSec) || 0);
  const official = opts.exactSheet ? officialIn : sungOrderOfficial(timed, officialIn);
  const heard: WordLike[] = cleanTimedLines(timed)
    .flatMap((l) => (Array.isArray(l.words) && l.words.length ? l.words : []))
    .map((w) => ({ text: String(w.text || ''), start: Number(w.start), end: Number(w.end) }))
    .filter((w) => w.text && Number.isFinite(w.start) && Number.isFinite(w.end))
    .sort((a, b) => a.start - b.start);
  const refTok: Array<{ text: string; line: number }> = [];
  official.forEach((line, li) => {
    for (const t of String(line || '').split(/\s+/).filter(Boolean)) refTok.push({ text: t, line: li });
  });
  if (!heard.length || !refTok.length) return null;
  const { ops } = alignTokenSequences(
    heard.map((w) => w.text),
    refTok.map((r) => r.text),
    undefined,
    { fuzzy: true }
  );
  const starts: Array<number | null> = refTok.map(() => null);
  const ends: Array<number | null> = refTok.map(() => null);
  const splitOf = new Map<number, number[]>();
  let respelled = 0;
  for (const op of ops) {
    if (op.a < 0 || op.r < 0) continue;
    const w = heard[op.a];
    if (op.part === 'split') {
      const g = splitOf.get(op.a) || [];
      g.push(op.r);
      splitOf.set(op.a, g);
      continue;
    }
    starts[op.r] = starts[op.r] === null ? w.start : Math.min(starts[op.r] as number, w.start);
    ends[op.r] = ends[op.r] === null ? w.end : Math.max(ends[op.r] as number, w.end);
    if (normWord(w.text) !== normWord(refTok[op.r].text)) respelled++;
  }
  for (const [a, rs] of splitOf) {
    const w = heard[a];
    const sorted = rs.slice().sort((x, y) => x - y);
    const step = (w.end - w.start) / sorted.length;
    sorted.forEach((r, k) => {
      starts[r] = w.start + step * k;
      ends[r] = w.start + step * (k + 1);
    });
  }
  const timedIdx = starts.map((s, i) => (s === null ? -1 : i)).filter((i) => i >= 0);
  const matched = timedIdx.length / refTok.length;
  if (matched < 0.35) return null;
  // (2026-12-28) a heard word in another script than the official lyrics (English song, Chinese words) is
  // a speech model's translation of a sung line, not an ad-lib the sheet left out: never kept
  const allowed = allowedScripts(official.join('\n'));
  const heardExtras = opts.keepExtras === false ? [] : keptHeardExtras(heard, ops, refTok, starts, ends).filter((run) => run.words.every((w) => textFitsScripts(w.text, allowed)));
  // words nobody timed: spread between their timed neighbours (edges: ~0.3 s a word, inside the audio)
  const WORD = 0.3;
  for (let i = 0; i < refTok.length; ) {
    if (starts[i] !== null) {
      i++;
      continue;
    }
    let j = i;
    while (j < refTok.length && starts[j] === null) j++;
    const n = j - i;
    const prevEnd = i > 0 ? (ends[i - 1] as number) : null;
    const nextStart = j < refTok.length ? (starts[j] as number) : null;
    let a: number;
    let b: number;
    if (prevEnd !== null && nextStart !== null) {
      a = prevEnd;
      b = Math.max(nextStart, prevEnd + 0.04 * n);
    } else if (nextStart !== null) {
      b = nextStart;
      a = Math.max(0, nextStart - WORD * n);
    } else {
      a = prevEnd ?? 0;
      b = Math.min(dur, a + WORD * n);
      if (b - a < 0.04 * n) b = a + 0.04 * n;
    }
    const step = (b - a) / n;
    for (let k = 0; k < n; k++) {
      starts[i + k] = a + step * k;
      ends[i + k] = a + step * (k + 1);
    }
    i = j;
  }
  // keep word order (a sound-alike match can land slightly out of order)
  let last = -Infinity;
  for (let i = 0; i < refTok.length; i++) {
    let s = starts[i] as number;
    if (s < last + 0.01) s = last + 0.01;
    const e = Math.max(s + 0.04, ends[i] as number);
    starts[i] = s;
    ends[i] = e;
    last = s;
  }
  const lines: EnforceResult['lines'] = [];
  official.forEach((text, li) => {
    const idx = refTok.map((r, i) => (r.line === li ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) return;
    const words = idx.map((i) => ({ text: refTok[i].text, start: round3(starts[i] as number), end: round3(ends[i] as number) }));
    // a word never runs into the next word of its line
    for (let k = 0; k < words.length - 1; k++) if (words[k].end > words[k + 1].start) words[k].end = Math.max(words[k].start + 0.02, words[k + 1].start);
    lines.push({ text: String(text).trim(), start: words[0].start, end: words[words.length - 1].end, words });
  });
  // heard words the sheet does not have (a repeat it only wrote once, an echoed word): kept on
  // their own heard times - a short echo joins the line it follows, a run becomes its own line
  let added = 0;
  for (const run of heardExtras) {
    const words = run.words.map((w) => ({ text: w.text, start: round3(w.start), end: round3(Math.max(w.start + 0.04, w.end)) }));
    added += words.length;
    const prev = run.prevRef >= 0 ? lines.find((l) => l.words.some((w) => Math.abs(w.start - round3(starts[run.prevRef] as number)) < 0.0015 && w.text === refTok[run.prevRef].text)) : undefined;
    if (prev && words.length <= 2 && words[0].start - prev.words[prev.words.length - 1].end < 0.6) {
      prev.words = [...prev.words, ...words].sort((a, b) => a.start - b.start);
      prev.text = prev.words.map((w) => w.text).join(' ');
      prev.start = prev.words[0].start;
      prev.end = Math.max(...prev.words.map((w) => w.end));
      continue;
    }
    lines.push({ text: words.map((w) => w.text).join(' '), start: words[0].start, end: words[words.length - 1].end, words });
  }
  if (added) lines.sort((a, b) => a.start - b.start);
  return { lines, matched: Number(matched.toFixed(3)), respelled, ...(added ? { added } : {}) };
}

/**
 * The official lines in the order they were heard, repeats included, when the heard lines sing some
 * official line(s) more often than the sheet writes them (a chorus written once, sung twice) and every
 * official line is still in it. Otherwise the official lines as given.
 */
function sungOrderOfficial(timed: ReadonlyArray<TimedLike>, official: ReadonlyArray<string>): ReadonlyArray<string> {
  if (official.length < 2) return official;
  const heardText = cleanTimedLines(timed)
    .map((l) => String(l.text || ''))
    .filter(Boolean)
    .join('\n');
  const offWords = official.reduce((n, l) => n + wordsOf(l).length, 0);
  if (wordsOf(heardText).length < offWords * 1.15) return official;
  const sec = findSungSection(official.join('\n'), heardText, { minMatched: 0.6 });
  if (!sec || sec.lines.length <= official.length) return official;
  const count = new Map<string, number>();
  for (const l of sec.lines) count.set(l, (count.get(l) || 0) + 1);
  for (const l of official) {
    const n = count.get(l) || 0;
    if (n <= 0) return official;
    count.set(l, n - 1);
  }
  return sec.lines;
}

/**
 * Heard words the official sheet does not have, worth keeping (root cause of "missing words", Dec
 * 2026): sheets write a repeated line / chorus once ("(x2)", "[Chorus]") or an echoed word once
 * ("so far, far away" -> "so far away"). The aligner maps the official words onto ONE hearing and the
 * other hearing used to be thrown away. A run of unmatched heard words is kept only when it is
 * really sung on its own: it lies in a hole between two consecutive official words that both got a
 * heard time (so it cannot be official words that were misheard), it does not overlap them, and it is
 * either 2+ words, or one word that echoes the word sung right before / after it. A run of 3+ words
 * that matches an official line is written in the official spelling.
 */
function keptHeardExtras(
  heard: ReadonlyArray<WordLike>,
  ops: ReadonlyArray<{ a: number; r: number }>,
  refTok: ReadonlyArray<{ text: string; line: number }>,
  starts: ReadonlyArray<number | null>,
  ends: ReadonlyArray<number | null>
): Array<{ words: WordLike[]; prevRef: number }> {
  const unmatched = new Set<number>();
  const used = new Set<number>();
  for (const op of ops) {
    if (op.a < 0) continue;
    if (op.r < 0) unmatched.add(op.a);
    else used.add(op.a);
  }
  for (const a of used) unmatched.delete(a);
  if (!unmatched.size) return [];
  const runs: number[][] = [];
  for (let a = 0; a < heard.length; a++) {
    if (!unmatched.has(a)) continue;
    const r = runs[runs.length - 1];
    if (r && r[r.length - 1] === a - 1 && heard[a].start - heard[a - 1].end < 1.2) r.push(a);
    else runs.push([a]);
  }
  const timed = refTok.map((_, i) => starts[i] !== null);
  const out: Array<{ words: WordLike[]; prevRef: number }> = [];
  for (const run of runs) {
    const ws = run.map((a) => heard[a]);
    const s = ws[0].start;
    const e = ws[ws.length - 1].end;
    const per = (e - s) / ws.length;
    if (!(per >= 0.06 && per <= 3)) continue;
    // the timed official words around the run (by time)
    let prev = -1;
    let next = refTok.length;
    for (let i = 0; i < refTok.length; i++) {
      if (!timed[i]) continue;
      if ((ends[i] as number) <= s + 0.15) prev = i;
      else if ((starts[i] as number) >= e - 0.15) {
        next = i;
        break;
      } else {
        prev = -2; // overlaps a timed official word
        break;
      }
    }
    if (prev === -2) continue;
    // nothing official between them: no official word could stand for these heard words
    let between = false;
    for (let i = prev + 1; i < next; i++) if (!timed[i]) between = true;
    if (between) continue;
    if (ws.length === 1) {
      const a = run[0];
      const n = normWord(ws[0].text);
      const echo = (k: number) => k >= 0 && k < heard.length && normWord(heard[k].text) === n && Math.abs(heard[k].start - ws[0].start) < 2.5;
      if (!n || !(echo(a - 1) || echo(a + 1))) continue;
    }
    out.push({ words: respellRun(ws, refTok), prevRef: prev });
  }
  return out;
}

/** A heard run of 3+ words that matches an official line well takes that line's spelling. */
function respellRun(ws: WordLike[], refTok: ReadonlyArray<{ text: string; line: number }>): WordLike[] {
  if (ws.length < 3) return ws.map((w) => ({ ...w }));
  const byLine = new Map<number, string[]>();
  for (const t of refTok) byLine.set(t.line, [...(byLine.get(t.line) || []), t.text]);
  let best: { ops: Array<{ a: number; r: number; sim?: number }>; toks: string[]; score: number } | null = null;
  for (const toks of byLine.values()) {
    const { ops, matched } = alignTokenSequences(ws.map((w) => w.text), toks, undefined, { fuzzy: true });
    const score = matched / Math.max(ws.length, toks.length);
    if (!best || score > best.score) best = { ops, toks, score };
  }
  const out = ws.map((w) => ({ ...w }));
  if (!best || best.score < 0.6) return out;
  for (const op of best.ops) if (op.a >= 0 && op.r >= 0 && (op.sim ?? 1) > 0 && !('part' in op && op.part)) out[op.a].text = best.toks[op.r];
  return out;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Do these lines read exactly as the official lines (same words, same order)? */
export function readsAsOfficial(lines: ReadonlyArray<{ text?: string }>, official: ReadonlyArray<string>): boolean {
  const a = lines.flatMap((l) => wordsOf(String(l.text || '')));
  const b = official.flatMap((l) => wordsOf(l));
  return a.length === b.length && a.every((w, i) => w === b[i]);
}
