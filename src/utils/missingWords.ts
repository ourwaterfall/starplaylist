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

/** Whole-audio windows for the full listen: ~`win` s each, `overlap` s shared at the edges. */
export function listenWindows(durationSec: number, win = 40, overlap = 3): Array<{ start: number; end: number; keepFrom: number; keepTo: number }> {
  const dur = Math.max(0, durationSec);
  if (dur <= win + 5) return [{ start: 0, end: dur, keepFrom: 0, keepTo: dur }];
  const n = Math.ceil((dur - overlap) / (win - overlap));
  const step = (dur - overlap) / n;
  const out: Array<{ start: number; end: number; keepFrom: number; keepTo: number }> = [];
  for (let i = 0; i < n; i++) {
    const start = i * step;
    const end = Math.min(dur, start + step + overlap);
    out.push({ start, end, keepFrom: i === 0 ? 0 : start + overlap / 2, keepTo: i === n - 1 ? dur : end - overlap / 2 });
  }
  return out;
}

/**
 * Every heard word that the lyrics do not have yet, found by lining the heard words up with the
 * lyric words in order (so a word sung twice is added twice, and lyrics timed badly are still
 * recognised). A word is added only where `supported` says enough models heard it (a word in a
 * stretch with no lyric word near it needs one model; one between existing words needs two when
 * two or more answered). Returns the heard words to add, on the song's timeline.
 */
export function wordsToAdd(existing: ReadonlyArray<ExistingLine>, heard: ReadonlyArray<FillWord>, supported: (w: FillWord) => number, modelsAnswered: number): FillWord[] {
  const h = heard.slice().sort((a, b) => a.start - b.start);
  if (!h.length) return [];
  // only lyric words near the heard ones take part (a chorus sung again at the end must not be
  // matched onto the same words earlier in the song)
  const lo = h[0].start - 3;
  const hi = h[h.length - 1].end + 3;
  const have = existing.flatMap((l) => l.words || []).filter((w) => w.start >= lo && w.start <= hi).sort((a, b) => a.start - b.start);
  if (!have.length) return h.filter((w) => supported(w) >= 1);
  const ops = alignWordOps(h.map((w) => w.text), have.map((w) => w.text));
  const out: FillWord[] = [];
  for (const op of ops) {
    // a "match" more than 3 s away is the same word sung another time
    const far = op.kind === 'same' && Math.abs(h[op.h].start - have[op.o].start) > 3;
    if (op.kind !== 'extra' && !far) continue;
    const w = h[op.h];
    // a matching lyric word close in time: already there
    if (have.some((x) => Math.abs(x.start - w.start) <= 0.6 && tokenMatch(x.text, w.text) >= 0.7)) continue;
    const nearest = have.reduce((d, x) => Math.min(d, Math.abs(x.start - w.start), Math.abs(x.end - w.start)), Infinity);
    const need = nearest > 1.2 || modelsAnswered < 2 ? 1 : 2;
    if (supported(w) >= need) out.push(w);
  }
  return out;
}

/** Order-keeping word alignment: 'same' (matched / misspelled) or 'extra' (heard, not in lyrics). */
function alignWordOps(heard: string[], lyric: string[]): Array<{ kind: 'same' | 'extra' | 'missing'; h: number; o: number }> {
  const n = heard.length;
  const m = lyric.length;
  const eq = (a: string, b: string) => tokenMatch(a, b) >= 0.7;
  const D: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = 0; i <= n; i++) D[i][0] = i;
  for (let j = 0; j <= m; j++) D[0][j] = j;
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) D[i][j] = Math.min(D[i - 1][j - 1] + (eq(heard[i - 1], lyric[j - 1]) ? 0 : 1), D[i - 1][j] + 1, D[i][j - 1] + 1);
  const ops: Array<{ kind: 'same' | 'extra' | 'missing'; h: number; o: number }> = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && D[i][j] === D[i - 1][j - 1] + (eq(heard[i - 1], lyric[j - 1]) ? 0 : 1)) {
      ops.push({ kind: 'same', h: i - 1, o: j - 1 });
      i--;
      j--;
    } else if (i > 0 && D[i][j] === D[i - 1][j] + 1) {
      ops.push({ kind: 'extra', h: i - 1, o: -1 });
      i--;
    } else {
      ops.push({ kind: 'missing', h: -1, o: j - 1 });
      j--;
    }
  }
  return ops.reverse();
}

/**
 * Adds words (already chosen by wordsToAdd) to the lyrics: a word inside a line's time joins that
 * line; a lyric word stretched over the new word's time is shortened so words never overlap;
 * the rest become new lines split at pauses. Locked lines are never touched.
 */
export function insertWords<T extends ExistingLine>(existing: ReadonlyArray<T>, add: ReadonlyArray<FillWord>, durationSec: number): { lines: Array<T | ExistingLine>; wordsAdded: number; linesAdded: number } {
  const out: Array<T | ExistingLine> = existing.map((l) => ({ ...l, words: [...(l.words || [])] }));
  let wordsAdded = 0;
  let linesAdded = 0;
  const leftover: FillWord[] = [];
  const joinLine = (host: T | ExistingLine, w: FillWord) => {
    host.words = [...host.words, w].sort((a, b) => a.start - b.start);
    host.text = host.words.map((x) => x.text).join(' ');
    host.start = Math.min(host.start, host.words[0].start);
    host.end = Math.max(...host.words.map((x) => x.end));
    wordsAdded++;
  };
  for (const raw of add.slice().sort((a, b) => a.start - b.start)) {
    const w = { text: raw.text, start: Math.max(0, raw.start), end: Math.min(durationSec, Math.max(raw.end, raw.start + 0.12)) };
    if (w.start >= durationSec) continue;
    // a lyric word held over this time (a stretched last word) ends where the new word starts
    for (const l of out) {
      if (l.locked) continue;
      for (const x of l.words) if (x.start < w.start && x.end > w.start) x.end = Math.max(x.start + 0.08, w.start - 0.02);
      if (l.words.length) l.end = Math.max(...l.words.map((x) => x.end));
    }
    // inside a line (between its first and last word): the missing word of that line
    const host = out.find((l) => l.words.length && w.start > l.words[0].start && w.start < l.words[l.words.length - 1].start);
    if (host?.locked) continue;
    if (host) joinLine(host, w);
    else leftover.push(w);
  }
  // runs of leftover words: one or two right at a line's edge finish that line; longer runs are lines
  const runs: FillWord[][] = [];
  for (const w of leftover) {
    const r = runs[runs.length - 1];
    if (r && w.start - r[r.length - 1].end <= 1.0 && r.length < 9) r.push(w);
    else runs.push([w]);
  }
  for (const r of runs) {
    if (r.length <= 2) {
      const a = r[0];
      const z = r[r.length - 1];
      const edge = out.find((l) => !l.locked && l.words.length && ((a.start - l.words[l.words.length - 1].end <= 0.4 && a.start >= l.words[l.words.length - 1].start) || (l.words[0].start - z.end <= 0.4 && z.start <= l.words[0].start)));
      if (edge) {
        for (const w of r) joinLine(edge, w);
        continue;
      }
    }
    out.push({ id: newId(), text: r.map((x) => x.text).join(' '), start: r[0].start, end: r[r.length - 1].end, words: r });
    linesAdded++;
    wordsAdded += r.length;
  }
  out.sort((a, b) => a.start - b.start);
  return { lines: out, wordsAdded, linesAdded };
}

export const heardWordsOf = (ls: ReadonlyArray<FillLine>): FillWord[] => dropHallucinatedWords(flatWords(ls.filter((l) => !isHallucinationText(String(l.text || '')))));

/**
 * Where the lyrics stop or break off while the audio goes on (2026-12-23, the user: "it's doing
 * half the lyrics then ... no lyrics after, it's still uncompleted"): the stretch after the last
 * word to the end of the audio, and holes of 3.5 s or more between words (a held word counts for
 * at most 1.2 s). With vocal phrases from the audio analysis a range needs 1 s of singing in it;
 * without them every range is checked (a lyric clip is singing nearly all the way).
 */
export function unfinishedRanges(lines: ReadonlyArray<ExistingLine>, durationSec: number, vocalPhrases?: ReadonlyArray<Span>): Span[] {
  const dur = Math.max(0, durationSec);
  const ws = lines.flatMap((l) => (l.words?.length ? l.words : [{ text: l.text, start: l.start, end: l.end }])).filter((w) => Number.isFinite(w.start)).sort((a, b) => a.start - b.start);
  const out: Span[] = [];
  if (!ws.length) return dur > 1 ? [{ start: 0, end: dur }] : [];
  let reach = 0;
  const holes: Span[] = [];
  if (ws[0].start > 4) holes.push({ start: 0, end: ws[0].start });
  for (const w of ws) {
    if (w.start - reach >= 3.5 && reach > 0) holes.push({ start: reach, end: w.start });
    reach = Math.max(reach, w.start + Math.min(Math.max(0.1, w.end - w.start), 1.2));
  }
  if (dur - reach >= 2.5) holes.push({ start: reach, end: dur });
  const sung = (r: Span) => {
    if (!vocalPhrases?.length) return true;
    let v = 0;
    for (const p of vocalPhrases) v += Math.max(0, Math.min(p.end, r.end) - Math.max(p.start, r.start));
    return v >= 1;
  };
  for (const h of holes) if (sung(h)) out.push({ start: Math.max(0, h.start - 2), end: Math.min(dur, h.end + (h.end < dur ? 2 : 0)) });
  return out;
}
