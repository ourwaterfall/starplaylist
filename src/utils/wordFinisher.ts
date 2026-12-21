/**
 * Word finishers (every style): a symbol added to words as they appear.
 *
 *  - "typing" (While typing): a word being sung is finished in 1-4 readable steps cut at its
 *    syllables ("per-" -> "perfect-" -> "perfection"; "noth-" -> "nothing"; "I" -> "I"), never
 *    letter by letter. The step count follows the English syllable estimate (wordChunks.ts), and the
 *    steps are timed across the word's sung time by syllable share. With "Keep mark on finished
 *    word" the finished word keeps the mark ("perfection-"). Words not reached yet are untouched.
 *  - "line-end" (End of line): the symbol follows the last word of every line ("nothing~").
 *
 * Applied to the display lyrics right before a style draws them, so every style (and the preview and
 * the export alike) gets it with no change to its own renderer. Pure and deterministic: the result
 * depends only on the lyrics, the media time and the settings. Words that change carry `layoutText`
 * (the finished word as it will finally read) so a style lays the line out once and words never
 * rewrap or jump while they finish. Lines that do not change keep their identity (renderer caches
 * keyed on line objects stay warm), and the same frame state returns the same array object.
 */
import type { LyricLine, LyricStyleConfig, WordFinisherSettings, WordFinisherSymbol } from '../types/studio';
import { wordChunks } from './wordChunks';

export const WORD_FINISHER_DEFAULTS: WordFinisherSettings = { mode: 'none', symbol: '-', custom: '', keepMark: false };
export const WORD_FINISHER_SYMBOLS: readonly WordFinisherSymbol[] = ['-', '~', '…', '—', 'custom'];

/** The style's finisher settings, filled in and checked. */
export function wordFinisherSettings(style: Pick<LyricStyleConfig, 'finisher'> | null | undefined): WordFinisherSettings {
  const f = (style?.finisher ?? {}) as Partial<WordFinisherSettings>;
  const D = WORD_FINISHER_DEFAULTS;
  return {
    mode: f.mode === 'typing' || f.mode === 'line-end' ? f.mode : D.mode,
    symbol: WORD_FINISHER_SYMBOLS.includes(f.symbol as WordFinisherSymbol) ? (f.symbol as WordFinisherSymbol) : D.symbol,
    custom: typeof f.custom === 'string' ? Array.from(f.custom.replace(/[\r\n\t]/g, '')).slice(0, 4).join('') : '',
    keepMark: f.keepMark === true,
  };
}

/** The text appended ('' when off or when a custom symbol is empty). */
export function finisherText(f: WordFinisherSettings): string {
  if (f.mode === 'none') return '';
  return f.symbol === 'custom' ? f.custom : f.symbol;
}

/**
 * How long a word takes to finish: its sung length (0.3 s per step when it has none), at least
 * 0.07 s per step so every step shows for a few frames, at most 0.5 s per step + 0.2 s so a word
 * held into a long pause still completes while it is sung.
 */
export function typingDuration(start: number, end: number, steps = 2): number {
  const n = Math.max(1, steps);
  const d = Number.isFinite(end) && end > start ? end - start : 0.3 * n;
  return Math.max(0.07 * n, Math.min(0.5 * n + 0.2, d));
}

/** The steps of one word: display text and start time of each (the last one is the finished word). */
export interface TypingSchedule {
  texts: string[];
  times: number[];
}

/** Schedule for a word, or null when it has a single step (short / one-syllable words). */
export function typingSchedule(text: string, start: number, end: number, sym: string, keepMark = false): TypingSchedule | null {
  if (!sym || !Number.isFinite(start)) return null;
  const chunks = wordChunks(text);
  if (chunks.length <= 1) return null;
  const dur = typingDuration(start, end, chunks.length);
  const texts: string[] = [];
  const times: number[] = [];
  let acc = 0;
  chunks.forEach((c, i) => {
    const last = i === chunks.length - 1;
    texts.push(last ? (keepMark ? finishedWithMark(c.text, sym) : c.text) : c.text + sym);
    times.push(start + dur * acc);
    acc += c.share;
  });
  return { texts, times };
}

/** The finished word with the mark: trailing , . ; : are replaced, ! ? are kept before it. */
function finishedWithMark(text: string, sym: string): string {
  const base = text.replace(/[,.;:]+$/, '');
  return (base || text) + sym;
}

/** Index of the step shown at `t` (-1 before the word starts). */
function stepAt(s: TypingSchedule, t: number): number {
  if (t < s.times[0]) return -1;
  let i = 0;
  while (i + 1 < s.times.length && t >= s.times[i + 1]) i++;
  return i;
}

/**
 * The word as shown at `t` in typing mode: null when it is shown as written (not reached yet, a
 * one-step word, or finished without "keep mark").
 */
export function typingWordText(text: string, start: number, end: number, t: number, sym: string, keepMark = false): string | null {
  const s = typingSchedule(text, start, end, sym, keepMark);
  if (!s) return null;
  const i = stepAt(s, t);
  if (i < 0) return null;
  if (i === s.texts.length - 1 && !keepMark) return null;
  return s.texts[i];
}

/**
 * What to draw in each character slot of a laid-out word `lay` while a word finisher shows `shown`
 * ("per-" in the slot of "perfection"): the shared prefix keeps its own slots, the mark takes the
 * slots after it ('' = draw nothing). A mark longer than the slots left is drawn as one string from
 * its first slot. Equal words map one character per slot.
 */
export function finisherSlotGlyphs(lay: string, shown: string): string[] {
  const L = Array.from(lay);
  if (shown === lay) return L;
  const S = Array.from(shown);
  let p = 0;
  while (p < L.length && p < S.length && L[p] === S[p]) p++;
  const out = L.map((c, i) => (i < p ? c : ''));
  const tail = S.slice(p);
  if (!tail.length) return out;
  if (tail.length <= L.length - p) tail.forEach((c, k) => (out[p + k] = c));
  else if (p < L.length) out[p] = tail.join('');
  else out[L.length - 1] = (out[L.length - 1] || '') + tail.join('');
  return out;
}

/**
 * A line's text as it finally reads: the words' layout text while a word finisher shows part of
 * some of them, else the line's own text.
 */
export function lineLayoutText(line: Pick<LyricLine, 'text' | 'words'>): string {
  const ws = line.words;
  if (!Array.isArray(ws) || !ws.some((w) => w && w.layoutText)) return String(line.text ?? '');
  return ws.map((w) => w.layoutText ?? w.text).join(' ');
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
const scheduleCache = new WeakMap<LyricLine[], { key: string; lines: Array<Array<TypingSchedule | null>> }>();
const lineStateCache = new WeakMap<LyricLine[], { key: string; lines: Array<Map<string, LyricLine>> }>();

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
  // typing: per-word step schedules (cached per lyrics array + settings), then the state at t
  const keep = f.keepMark;
  const schedKey = sym + (keep ? '|k' : '|-');
  let sched = scheduleCache.get(lyrics);
  if (!sched || sched.key !== schedKey) {
    sched = {
      key: schedKey,
      lines: lyrics.map((line) =>
        Array.isArray(line?.words)
          ? line.words.map((w) => typingSchedule(String(w?.text ?? ''), w?.start, w?.sungEnd ?? w?.end, sym, keep))
          : []
      ),
    };
    scheduleCache.set(lyrics, sched);
  }
  // state of each line: the step index of each scheduled word ('.' = untouched)
  const states: string[] = [];
  let anyChange = false;
  for (let li = 0; li < lyrics.length; li++) {
    const ss = sched.lines[li];
    let st = '';
    let changed = false;
    for (let wi = 0; wi < ss.length; wi++) {
      const s = ss[wi];
      if (!s) {
        st += '.';
        continue;
      }
      // a scheduled word always carries its finished layout, so lay out never changes with t
      changed = true;
      const i = stepAt(s, t);
      st += i < 0 ? 'w' : String(i);
    }
    states.push(changed ? st : '');
    if (changed) anyChange = true;
  }
  if (!anyChange) return lyrics;
  const key = schedKey + '#' + states.join('/');
  const hit = typingCache.get(lyrics);
  if (hit && hit.key === key) return hit.out;
  let lineCache = lineStateCache.get(lyrics);
  if (!lineCache || lineCache.key !== schedKey) {
    lineCache = { key: schedKey, lines: lyrics.map(() => new Map()) };
    lineStateCache.set(lyrics, lineCache);
  }
  const out = lyrics.map((line, li) => {
    const st = states[li];
    if (!st) return line;
    const m = lineCache!.lines[li];
    const cached = m.get(st);
    if (cached) return cached;
    const ss = sched!.lines[li];
    const made = withWords(
      line,
      line.words.map((w, wi) => {
        const s = ss[wi];
        if (!s) return w;
        const full = s.texts[s.texts.length - 1];
        const i = stepAt(s, t);
        const shown = i < 0 ? String(w.text ?? '') : s.texts[i];
        return { ...w, text: shown, layoutText: w.layoutText ?? full };
      })
    );
    if (m.size > 12) m.clear();
    m.set(st, made);
    return made;
  });
  typingCache.set(lyrics, { key, out });
  return out;
}

/**
 * Typing finisher for styles that lay whole phrases out ahead of time (kenn v1, evxlyrics v1,
 * primo v1, riri v3): they keep laying out the finished word and only change what they DRAW, from
 * the word's own raw text and timing. Returns null when the style's finisher is not "typing" (the
 * "line-end" mark is static, so those styles get it in their lyrics, see `lineEndFinisherLyrics`).
 * Pure function of (word, time): preview and export draw the same text.
 */
export type TypingFinisher = (raw: string, start: number, end: number, t: number) => string | null;

const fnCache = new Map<string, TypingFinisher>();

export function typingFinisherFor(style: Pick<LyricStyleConfig, 'finisher'> | null | undefined): TypingFinisher | null {
  const f = wordFinisherSettings(style);
  const sym = finisherText(f);
  if (f.mode !== 'typing' || !sym) return null;
  const key = sym + (f.keepMark ? '|k' : '|-');
  const hit = fnCache.get(key);
  if (hit) return hit;
  // schedules per word (text + timing), bounded
  const sched = new Map<string, TypingSchedule | null>();
  const fn: TypingFinisher = (raw, start, end, t) => {
    if (!raw || !Number.isFinite(start)) return null;
    const k = `${raw}\u0000${start}\u0000${end}`;
    let s = sched.get(k);
    if (s === undefined) {
      if (sched.size > 2000) sched.clear();
      s = typingSchedule(raw, start, Number.isFinite(end) ? end : Number.NaN, sym, f.keepMark);
      sched.set(k, s);
    }
    if (!s) return null;
    const i = stepAt(s, t);
    if (i < 0) return null;
    if (i === s.texts.length - 1 && !f.keepMark) return null;
    return s.texts[i];
  };
  if (fnCache.size > 16) fnCache.clear();
  fnCache.set(key, fn);
  return fn;
}

/**
 * The word as a pre-laid-out style draws it at `t`: `prep` (the style's own case / profanity mask /
 * first-word lower case) applied to the finisher's text, or null to draw the laid-out word as it is.
 * A word whose prepared form no longer starts with the prepared syllables (a masked curse word) is
 * drawn whole, so a mask is never undone part way.
 */
export function finisherDrawText(fin: TypingFinisher | null, raw: string, start: number, end: number, t: number, prep: (s: string) => string, sym: string): string | null {
  if (!fin) return null;
  const shown = fin(raw, start, end, t);
  if (shown == null) return null;
  const core = sym && shown.endsWith(sym) ? shown.slice(0, shown.length - sym.length) : shown;
  const full = prep(raw);
  const head = prep(core);
  if (!head || !full.startsWith(head)) return null;
  const out = head + shown.slice(core.length);
  return out === full ? null : out;
}

/** The style's finisher symbol (what `finisherDrawText` strips to find the syllables). */
export function finisherSymbol(style: Pick<LyricStyleConfig, 'finisher'> | null | undefined): string {
  return finisherText(wordFinisherSettings(style));
}

/** Lyrics with the static "line-end" mark (the same lyrics when the finisher is off or "typing"). */
export function lineEndFinisherLyrics(lyrics: LyricLine[], style: Pick<LyricStyleConfig, 'finisher'> | null | undefined): LyricLine[] {
  return wordFinisherSettings(style).mode === 'line-end' ? applyWordFinisher(lyrics, 0, style) : lyrics;
}

const beatCache = new WeakMap<LyricLine[], { key: string; prefix: number[][] }>();

/**
 * Auto-invert beat counter (2026-12 request: "syllables count as well"). With the "typing" finisher
 * a word comes in by syllable steps ("dia-" -> "diamonds"); every step is a beat, exactly like a
 * word, so a per-word colour invert flips on each syllable too. Returns the number of beats that
 * have started before word `wordIndex` of line `lineIndex` plus the steps of that word reached at
 * `t`. Without the typing finisher it is the plain global word index (old behaviour).
 * `lyrics` are the display lyrics (after applyWordFinisher; a typed word's finished text is its
 * `layoutText`).
 */
export function invertBeatIndex(
  lyrics: LyricLine[],
  lineIndex: number,
  wordIndex: number,
  t: number,
  style: Pick<LyricStyleConfig, 'finisher'> | null | undefined
): number {
  if (!Array.isArray(lyrics) || lineIndex < 0) return 0;
  const f = wordFinisherSettings(style);
  const sym = finisherText(f);
  const typing = f.mode === 'typing' && Boolean(sym);
  const key = typing ? sym + (f.keepMark ? '|k' : '|-') : 'words';
  let c = beatCache.get(lyrics);
  if (!c || c.key !== key) {
    // prefix[li][wi] = beats before word wi of line li; prefix[li][n] = beats through the line
    let acc = 0;
    const prefix = lyrics.map((line) => {
      const ws = Array.isArray(line?.words) && line.words.length ? line.words : null;
      const n = ws ? ws.length : Math.max(1, String(line?.text ?? '').trim().split(/\s+/).filter(Boolean).length);
      const row: number[] = [];
      for (let wi = 0; wi < n; wi++) {
        row.push(acc);
        const w = ws?.[wi];
        const s = typing && w ? typingSchedule(String(w.layoutText ?? w.text ?? ''), w.start, w.sungEnd ?? w.end, sym, f.keepMark) : null;
        acc += s ? s.times.length : 1;
      }
      row.push(acc);
      return row;
    });
    c = { key, prefix };
    beatCache.set(lyrics, c);
  }
  const row = c.prefix[Math.min(lineIndex, c.prefix.length - 1)];
  if (!row) return 0;
  const wi = Math.max(0, Math.min(wordIndex, row.length - 2));
  const base = row[wi] ?? 0;
  if (!typing) return base;
  const w = lyrics[lineIndex]?.words?.[wi];
  if (!w) return base;
  const s = typingSchedule(String(w.layoutText ?? w.text ?? ''), w.start, w.sungEnd ?? w.end, sym, f.keepMark);
  if (!s) return base;
  return base + Math.max(0, stepAt(s, t));
}
