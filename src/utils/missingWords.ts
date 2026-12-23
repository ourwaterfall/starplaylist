/**
 * Add missing words (2026-12-23, the user: "sometimes there's a lot of missing lyrics ... it does
 * half ... any of the models generate the missing words ... auto and all the available models").
 *
 * 1. findMissingSpans: where the audio has singing but no timed WORD sits on it (word level, so
 *    the missing half of a line is found too, not only whole missing lines).
 * 2. Each stretch is sent to the server's /api/fill-missing, which runs every model it has a key
 *    for at once (Gemini Transcribe 1, Groq Whisper, OpenRouter Whisper, WhisperX) and answers
 *    with each model's lines; on-device Whisper is the backup when none answers.
 * 3. pickBestFill: the answer the other models agree with most wins (made-up captions removed).
 * 4. mergeFilledLines: words inside an existing line's time join that line (the missing half);
 *    others become new lines. Existing words are never moved or removed.
 */
import { findUncoveredVocalSpans, wordOverlap, type Span } from './lyricCoverage';
import { tokenMatch } from './lyricReconcile';
import { dropHallucinatedWords, isHallucinationText } from './whisperHallucination';

export interface FillWord {
  text: string;
  start: number;
  end: number;
}
export interface FillLine {
  text?: string;
  start?: number;
  end?: number;
  words?: FillWord[];
}
export interface ExistingLine {
  id: string;
  text: string;
  start: number;
  end: number;
  words: FillWord[];
  locked?: boolean;
  section?: string;
}

/** Singing with no timed word on it (missing lines and missing halves of lines). */
export function findMissingSpans(lines: ReadonlyArray<ExistingLine>, vocalPhrases: ReadonlyArray<Span> | undefined, durationSec: number, maxSpans = 12): Span[] {
  const wordSpans = lines.flatMap((l) =>
    l.words?.length ? l.words.map((w) => ({ start: w.start, end: w.end })) : [{ start: l.start, end: l.end }]
  );
  return findUncoveredVocalSpans(wordSpans, vocalPhrases, durationSec, {
    pad: 0.35,
    joinGap: 2.5,
    minVocalSec: 1.2,
    context: 2,
    maxSpans,
    maxSpanSec: 45,
  });
}

const flatWords = (ls: ReadonlyArray<FillLine>): FillWord[] =>
  ls.flatMap((l) => {
    if (Array.isArray(l.words) && l.words.length) return l.words.filter((w) => w && String(w.text || '').trim() && Number.isFinite(w.start)).map((w) => ({ text: String(w.text).trim(), start: Number(w.start), end: Number(w.end) }));
    const toks = String(l.text || '').split(/\s+/).filter(Boolean);
    const s = Number(l.start) || 0;
    const e = Math.max(s + 0.2, Number(l.end) || s + 0.2);
    return toks.map((t, k) => ({ text: t, start: s + ((e - s) * k) / toks.length, end: s + ((e - s) * (k + 1)) / toks.length }));
  });

/** The answer the other models agree with most (a lone answer is taken as is). */
export function pickBestFill(results: ReadonlyArray<{ source: string; lines: FillLine[] }>): { source: string; lines: FillLine[]; agreed: number } | null {
  const usable = results
    .map((r) => ({ source: r.source, lines: (r.lines || []).filter((l) => !isHallucinationText(String(l.text || ''))) }))
    .map((r) => ({ ...r, words: dropHallucinatedWords(flatWords(r.lines)) }))
    .filter((r) => r.words.length > 0);
  if (!usable.length) return null;
  let best: { source: string; lines: FillLine[]; agreed: number; score: number } | null = null;
  for (const r of usable) {
    const others = usable.filter((o) => o !== r);
    const agreed = others.length
      ? r.words.filter((w) => others.some((o) => o.words.some((x) => Math.abs(x.start - w.start) <= 1.2 && tokenMatch(x.text, w.text) >= 0.6))).length
      : r.words.length;
    const score = agreed + 0.25 * r.words.length;
    if (!best || score > best.score) best = { source: r.source, lines: r.lines, agreed, score };
  }
  return best ? { source: best.source, lines: best.lines, agreed: best.agreed } : null;
}

let idSeq = 0;
const newId = () => `fill-${Date.now().toString(36)}-${(idSeq++).toString(36)}`;

/**
 * Puts the heard lines (already on the song's timeline) into the lyrics. Inside an existing line's
 * time, words not already there join it in time order (that line's missing half); a locked line is
 * never touched. Elsewhere a new line is added. Returns the lyrics and how many words were added.
 */
export function mergeFilledLines<T extends ExistingLine>(existing: ReadonlyArray<T>, heard: ReadonlyArray<FillLine>, durationSec: number): { lines: Array<T | ExistingLine>; wordsAdded: number; linesAdded: number } {
  const out: Array<T | ExistingLine> = existing.map((l) => ({ ...l, words: [...(l.words || [])] }));
  let wordsAdded = 0;
  let linesAdded = 0;
  for (const h of heard) {
    const ws = dropHallucinatedWords(flatWords([h])).filter((w) => w.start >= 0 && w.start < durationSec);
    if (!ws.length) continue;
    const fresh: FillWord[] = [];
    for (const w of ws) {
      // already sung there (same word within 0.6 s) - never doubled
      const dup = out.some((l) => l.words.some((x) => Math.abs(x.start - w.start) <= 0.6 && tokenMatch(x.text, w.text) >= 0.7));
      if (!dup) fresh.push({ ...w, end: Math.min(durationSec, Math.max(w.end, w.start + 0.08)) });
    }
    if (!fresh.length) continue;
    // a word inside an existing line's time (or just past its edges) joins it
    const leftover: FillWord[] = [];
    for (const w of fresh) {
      const host = out.find((l) => w.start >= l.start - 0.4 && w.start <= l.end + 0.4 && l.words.length);
      if (host?.locked) continue; // a locked line is never touched
      if (host) {
        host.words = [...host.words, w].sort((a, b) => a.start - b.start);
        host.text = host.words.map((x) => x.text).join(' ');
        host.start = Math.min(host.start, host.words[0].start);
        host.end = Math.max(host.end, host.words[host.words.length - 1].end);
        wordsAdded++;
      } else leftover.push(w);
    }
    if (leftover.length) {
      // the rest as new line(s), split at pauses over 1.2 s
      let cur: FillWord[] = [];
      const flush = () => {
        if (!cur.length) return;
        const text = cur.map((x) => x.text).join(' ');
        const near = out.filter((l) => Math.abs((l.start + l.end) / 2 - (cur[0].start + cur[cur.length - 1].end) / 2) < 4);
        if (!near.some((l) => wordOverlap(text, l.text) >= 0.8)) {
          out.push({ id: newId(), text, start: cur[0].start, end: cur[cur.length - 1].end, words: cur });
          linesAdded++;
          wordsAdded += cur.length;
        }
        cur = [];
      };
      for (const w of leftover) {
        if (cur.length && w.start - cur[cur.length - 1].end > 1.2) flush();
        cur.push(w);
      }
      flush();
    }
  }
  out.sort((a, b) => a.start - b.start);
  return { lines: out, wordsAdded, linesAdded };
}
