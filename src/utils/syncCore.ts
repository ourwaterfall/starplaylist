/**
 * Lyric timing core: pure, dependency-free helpers shared by the server (Gemini output repair,
 * chunk stitching, LRCLIB anchors) and the client (audio refinement, humanising).
 *
 * Self-contained on purpose: server.ts imports this file directly, so it must not import
 * anything else from src/.
 *
 * All times are SECONDS unless a name says Ms.
 */

export interface SyncWord {
  text: string;
  start: number;
  end: number;
}

export interface SyncLine {
  id?: string;
  text: string;
  section?: string;
  start: number;
  end: number;
  words: SyncWord[];
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const clampN = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/* ------------------------------------------------------------------------------------------ */
/* Syllables & word weights                                                                    */
/* ------------------------------------------------------------------------------------------ */

const SYLLABLE_EXCEPTIONS: Record<string, number> = {
  the: 1, every: 2, everything: 3, everybody: 4, everyone: 3, everywhere: 3, maybe: 2, baby: 2,
  people: 2, business: 2, beautiful: 3, different: 3, family: 3, evening: 2, heaven: 2, seven: 2,
  real: 1, really: 2, our: 1, hour: 1, hours: 1, flower: 2, power: 2, fire: 1, tired: 1, world: 1,
  girl: 1, girls: 1, poem: 2, quiet: 2, science: 2, lion: 2, idea: 3, create: 2, louis: 2, naive: 2,
  somebody: 3, something: 2, nothing: 2, cause: 1, "'cause": 1, cuz: 1, gonna: 2, wanna: 2,
  gotta: 2, lyrics: 2, area: 3, video: 3, radio: 3, piano: 3, iron: 2, being: 2, alone: 2,
  smile: 1, while: 1, little: 2, middle: 2, bottle: 2, are: 1, were: 1, there: 1, where: 1,
  here: 1, more: 1, before: 2, done: 1, gone: 1, one: 1, none: 1, some: 1, come: 1, become: 2,
  love: 1, live: 1, give: 1, have: 1, move: 1, prove: 1, sure: 1, whole: 1, yeah: 1, ooh: 1,
  oh: 1, ah: 1, uh: 1, mmm: 1, hmm: 1, ayy: 1, ay: 1, eh: 1, yo: 1,
};

/** Collapse elongated spellings ("MEEEEE", "OOOHHHH", "Bringgg") and report how stretched it is. */
export function collapseElongation(word: string): { base: string; extraLetters: number } {
  const lower = word.toLowerCase();
  let extra = 0;
  const base = lower.replace(/([a-z])\1{2,}/g, (m, ch: string) => {
    extra += m.length - 1;
    return ch;
  });
  return { base, extraLetters: extra };
}

/** English syllable estimate for one word (always >= 1). */
export function estimateSyllables(rawWord: string): number {
  const stripped = String(rawWord || '')
    .toLowerCase()
    .replace(/[\u2018\u2019`]/g, "'")
    .replace(/[^a-z0-9'\u00c0-\u024f-]/g, '');
  if (!stripped) return 1;

  // Hyphenated / stuttered words ("be-beez", "ayy-ayy"): sum the parts.
  if (stripped.includes('-')) {
    const parts = stripped.split('-').filter(Boolean);
    if (parts.length > 1) return parts.reduce((s, p) => s + estimateSyllables(p), 0);
  }

  // Numbers: roughly 1.3 syllables per digit ("3012" -> "thirty twelve").
  if (/^[0-9]+$/.test(stripped)) return Math.max(1, Math.round(stripped.length * 1.3));

  let w = collapseElongation(stripped.replace(/-/g, '')).base;
  if (SYLLABLE_EXCEPTIONS[w] !== undefined) return SYLLABLE_EXCEPTIONS[w];

  let bonus = 0;
  // Contractions: "wouldn't"/"didn't"/"isn't" add a syllable when a consonant precedes n't.
  const nt = w.match(/^(.*)n't$/);
  if (nt) {
    const stem = nt[1];
    if (stem.length > 0 && !/[aeiouy]$/.test(stem)) bonus += 1;
    w = stem + 'n';
  }
  w = w.replace(/'(s|re|ve|ll|d|m)$/, (m) => (m === "'s" ? 's' : '')).replace(/'/g, '');
  if (SYLLABLE_EXCEPTIONS[w] !== undefined) return SYLLABLE_EXCEPTIONS[w] + bonus;
  if (w.length <= 3) return 1 + bonus;

  const body = w.replace(/^y/, 'x');
  const groups = body.match(/[aeiouy\u00c0-\u024f]+/g) || [];
  let count = groups.length;

  // Vowel pairs that are usually two syllables ("lion", "idea", "piano", "ruin").
  for (const g of groups) {
    if (/(ia|io|eo|ua|uo|ii)/.test(g) && !/(tio|sio|cia|cio|gio)/.test(body)) count += 1;
  }
  // "-ing" after a vowel ("being", "going", "saying") is its own syllable.
  if (/[aeiouy]ing$/.test(body)) count += 1;
  // Silent endings.
  if (count > 1) {
    if (/[^aeiouy]e$/.test(body) && !/[^aeiouy]le$/.test(body)) count -= 1;
    else if (/[^aeiouytd]ed$/.test(body) && !/[^aeiouy]red$/.test(body)) count -= 1;
    else if (/[^aeiouy]es$/.test(body) && !/(ses|xes|zes|ches|shes|ges|ces)$/.test(body)) count -= 1;
  }
  return Math.max(1, count + bonus);
}

/** Relative sung length of a word: syllables, a little for letters, more for stretched spellings. */
export function wordWeight(word: string): number {
  const syl = estimateSyllables(word);
  const { base, extraLetters } = collapseElongation(word.replace(/[^a-zA-Z0-9'\u00c0-\u024f-]/g, ''));
  const letters = base.replace(/[^a-z0-9]/g, '').length;
  return syl + letters * 0.06 + Math.min(4, extraLetters * 0.35);
}

/** True for spellings that show a held note ("OOOHHHH", "MEEEE", "TOOOO"). */
export function isHeldSpelling(word: string): boolean {
  return collapseElongation(word.replace(/[^a-zA-Z]/g, '')).extraLetters >= 2;
}

/** Pause (seconds) that usually follows a word ending in punctuation. */
export function trailingPauseSec(word: string): number {
  if (/[.!?…]$/.test(word)) return 0.12;
  if (/[,;:—–-]$/.test(word)) return 0.06;
  return 0;
}

/* ------------------------------------------------------------------------------------------ */
/* Tokens                                                                                      */
/* ------------------------------------------------------------------------------------------ */

export function tokenizeLine(text: string): string[] {
  return String(text || '').trim().split(/\s+/).filter(Boolean);
}

/** Normalised token for matching: lowercase letters/digits, elongations collapsed, brackets dropped. */
export function normToken(token: string): string {
  const s = String(token || '')
    .toLowerCase()
    .replace(/[\u2018\u2019`']/g, '')
    .replace(/[^a-z0-9\u00c0-\u024f]/g, '');
  return collapseElongation(s).base.replace(/(.)\1+/g, '$1');
}

/** Bracketed / parenthesised backing vocal tokens: "[wake", "me", "up]" -> flags per token. */
export function backingVocalFlags(tokens: string[]): boolean[] {
  const flags: boolean[] = [];
  let depth = 0;
  for (const t of tokens) {
    const opens = (t.match(/[[(]/g) || []).length;
    const closes = (t.match(/[\])]/g) || []).length;
    const inside = depth > 0 || opens > 0;
    flags.push(inside);
    depth = Math.max(0, depth + opens - closes);
  }
  return flags;
}

/**
 * Order-preserving match of `from` tokens onto `to` tokens (LCS on normalised tokens).
 * Returns for each `to` index the matched `from` index, or -1.
 */
export function matchTokenSequences(from: string[], to: string[]): number[] {
  const a = from.map(normToken);
  const b = to.map(normToken);
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  const eq = (x: string, y: string) => x.length > 0 && (x === y || (x.length > 3 && y.length > 3 && (x.startsWith(y) || y.startsWith(x))));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = eq(a[i], b[j]) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = new Array<number>(m).fill(-1);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (eq(a[i], b[j])) {
      out[j] = i;
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  return out;
}

/**
 * How well a (possibly shorter) clip line matches the START of an LRC line, 0..1.
 * AI lines are often phrase-sized pieces of a longer LRC line ("i got all i need" vs
 * "I got all I need when I got you and I"); only a piece that begins the LRC line can take its
 * timestamp.
 */
export function lineStartMatch(clipText: string, lrcText: string): number {
  const c = tokenizeLine(clipText);
  const l = tokenizeLine(lrcText);
  if (c.length === 0 || l.length === 0) return 0;
  const map = matchTokenSequences(l, c);
  const matched = map.filter((x) => x >= 0);
  if (matched.length === 0) return 0;
  // First clip token must land on (or right after) the first LRC token.
  const firstC = map.findIndex((x) => x >= 0);
  if (firstC > 1 || map[firstC] > 1) return 0;
  const coverClip = matched.length / c.length;
  const coverLrc = matched.length / l.length;
  if (matched.length < 2 && coverLrc < 0.99) return 0;
  return Math.min(1, coverClip * 0.75 + coverLrc * 0.25 + (coverClip > 0.99 ? 0.1 : 0));
}

/** Similarity 0..1 of two lyric lines (token LCS / longer length). */
export function lineSimilarity(a: string, b: string): number {
  const ta = tokenizeLine(a);
  const tb = tokenizeLine(b);
  if (ta.length === 0 || tb.length === 0) return 0;
  const matched = matchTokenSequences(ta, tb).filter((x) => x >= 0).length;
  return matched / Math.max(ta.length, tb.length);
}

/* ------------------------------------------------------------------------------------------ */
/* Distribution & constraints                                                                  */
/* ------------------------------------------------------------------------------------------ */

/**
 * Human-feeling spread of a phrase across [start, end]: by syllables, stretched spellings and
 * punctuation pauses, instead of even spacing.
 */
export function distributeBySyllables(tokens: string[], start: number, end: number): SyncWord[] {
  if (tokens.length === 0) return [];
  const span = Math.max(0.06 * tokens.length, end - start);
  const weights = tokens.map((t) => wordWeight(t));
  const pauses = tokens.map((t, i) => (i < tokens.length - 1 ? trailingPauseSec(t) : 0));
  const pauseTotal = Math.min(span * 0.25, pauses.reduce((s, p) => s + p, 0));
  const pauseScale = pauses.reduce((s, p) => s + p, 0) > 0 ? pauseTotal / pauses.reduce((s, p) => s + p, 0) : 0;
  const singing = span - pauseTotal;
  const total = weights.reduce((s, w) => s + w, 0) || 1;
  let cursor = start;
  return tokens.map((t, i) => {
    const dur = (weights[i] / total) * singing;
    const w = { text: t, start: r3(cursor), end: r3(i === tokens.length - 1 ? start + span : cursor + dur) };
    cursor += dur + pauses[i] * pauseScale;
    return w;
  });
}

export interface EnforceOptions {
  durationSec: number;
  /** Shortest a word may be (seconds). */
  minWordSec?: number;
  /** Gap kept between a word's end and the next word's start when they would touch. */
  minGapSec?: number;
}

/**
 * Hard constraints over every word of every line, in order: finite numbers, inside [0, duration],
 * monotonic starts, no overlaps, minimum word duration. Line start/end follow their words.
 * Never reorders words; squeezes from the end if the song runs out of room.
 */
export function enforceTimingConstraints<T extends SyncLine>(lines: T[], opts: EnforceOptions): T[] {
  const dur = Math.max(0.5, opts.durationSec);
  const minW = opts.minWordSec ?? 0.06;
  const gap = opts.minGapSec ?? 0;
  const flat: Array<{ li: number; wi: number; start: number; end: number }> = [];
  lines.forEach((ln, li) => {
    ln.words.forEach((w, wi) => {
      flat.push({ li, wi, start: Number(w.start), end: Number(w.end) });
    });
  });
  // Fill non-finite values from neighbours.
  for (let k = 0; k < flat.length; k++) {
    const f = flat[k];
    if (!Number.isFinite(f.start)) f.start = k > 0 ? flat[k - 1].end : 0;
    if (!Number.isFinite(f.end)) f.end = f.start + minW * 3;
  }
  // Forward pass: monotonic, no overlap, min duration.
  let prevEnd = 0;
  for (let k = 0; k < flat.length; k++) {
    const f = flat[k];
    let s = clampN(f.start, 0, dur);
    if (k > 0) {
      const prev = flat[k - 1];
      if (s < prev.end) {
        // Overlap: trim the previous word if it can stay >= minW, otherwise push this one.
        if (s - prev.start >= minW + gap) prev.end = s - gap;
        else s = prev.start + minW + gap;
      }
      if (s < prev.end) s = prev.end;
      prevEnd = prev.end;
    }
    s = Math.max(s, prevEnd);
    const e = Math.max(s + minW, clampN(f.end, 0, dur + 10));
    f.start = s;
    f.end = e;
  }
  // Backward pass: keep everything inside the song.
  let limit = dur;
  for (let k = flat.length - 1; k >= 0; k--) {
    const f = flat[k];
    if (f.end > limit) f.end = limit;
    if (f.start > f.end - minW) f.start = Math.max(0, f.end - minW);
    limit = f.start;
    if (k > 0 && flat[k - 1].end > f.start) flat[k - 1].end = f.start;
  }
  const out = lines.map((ln) => ({ ...ln, words: ln.words.map((w) => ({ ...w })) }));
  for (const f of flat) {
    out[f.li].words[f.wi].start = r3(f.start);
    out[f.li].words[f.wi].end = r3(Math.max(f.start + 0.001, f.end));
  }
  let prevLineEnd = 0;
  return out.map((ln) => {
    if (ln.words.length === 0) {
      const s = r3(clampN(Math.max(prevLineEnd, ln.start), 0, dur));
      const e = r3(clampN(Math.max(s + 0.2, ln.end), s, dur));
      prevLineEnd = e;
      return { ...ln, start: s, end: e };
    }
    const s = ln.words[0].start;
    const e = ln.words[ln.words.length - 1].end;
    prevLineEnd = e;
    return { ...ln, start: s, end: e };
  });
}

/* ------------------------------------------------------------------------------------------ */
/* Gemini output repair                                                                        */
/* ------------------------------------------------------------------------------------------ */

export interface RawWordIn {
  text?: unknown;
  start?: unknown;
  end?: unknown;
}
export interface RawLineIn {
  text?: unknown;
  section?: unknown;
  start?: unknown;
  end?: unknown;
  words?: unknown;
}

export interface RepairedLine extends SyncLine {
  /** 0..1 per word: 1 = came straight from the model, lower = interpolated / repaired. */
  confidence: number[];
  /** Model gave suspiciously even spacing (it guessed rather than listened). */
  evenlySpaced: boolean;
  /** The model gave this line a usable (in-order) time; false = the repair invented it. */
  timed?: boolean;
}

export interface RepairReport {
  unitScale: number;
  linesIn: number;
  linesOut: number;
  wordsInterpolated: number;
  wordsReordered: number;
  evenlySpacedLines: number;
  /** Lines the model placed after the audio ends (hallucinated tail), dropped instead of crushed. */
  linesDroppedPastEnd: number;
  /** Exact duplicate lines (same words at the same moment) the model emitted twice. */
  duplicateLinesDropped: number;
  /** How the model wrote its times (seconds, ms, or minutes.seconds decimals). */
  timeFormat?: TimeFormat;
  /** < 1 when a timeline that ran past the end of the audio was compressed to fit. */
  timelineScale?: number;
  /** Lines whose time went backwards, re-placed between their neighbours (order kept). */
  linesRetimed: number;
}

/**
 * Parse one timestamp the way a model might write it: a number, or a string such as "65.3",
 * "65,3", "65.3s", "650ms", "1:05.3", "01:05.300", "0:01:05.3" (h:m:s) or "1m05.3s".
 * Returns NaN for anything else.
 */
export function parseTimeValue(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v !== 'string') return NaN;
  let t = v.trim().toLowerCase().replace(/^[[(<]|[\])>]$/g, '').trim();
  if (!t) return NaN;
  if (/^-?\d+,\d+$/.test(t)) t = t.replace(',', '.');
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(-?\d+(?:\.\d+)?)\s*ms$/))) return Number(m[1]) / 1000;
  if ((m = t.match(/^(-?\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)$/))) return Number(m[1]);
  if ((m = t.match(/^(\d+)\s*m(?:in)?\s*(\d+(?:[.,]\d+)?)\s*s?$/))) return Number(m[1]) * 60 + Number(m[2].replace(',', '.'));
  if ((m = t.match(/^(\d+):(\d{1,2}):(\d{1,2}(?:[.,]\d+)?)$/))) {
    // "0:01:05.3" is h:m:s; "1:05:30" (no hour) is the LRC-ish m:s:centiseconds.
    if (Number(m[1]) === 0) return Number(m[2]) * 60 + Number(m[3].replace(',', '.'));
    return Number(m[1]) * 60 + Number(m[2]) + Number(m[3].replace(',', '.')) / 100;
  }
  if ((m = t.match(/^(\d+):(\d{1,2}(?:[.,]\d+)?)$/))) return Number(m[1]) * 60 + Number(m[2].replace(',', '.'));
  return Number(t);
}

const toNum = parseTimeValue;

export type TimeFormat = 'seconds' | 'ms' | 'minsec';

/**
 * How a model wrote its numbers, judged from the values against the audio length:
 *  - 'ms'      milliseconds (values far beyond the audio length, but fit once divided by 1000)
 *  - 'minsec'  minutes.seconds written as a decimal (1.05 = 1 min 5 s): every value is below
 *              about duration/60 and no fractional part reaches .60
 *  - 'seconds' everything else.
 * Robust to a few outliers (uses the 90th percentile).
 */
export function detectTimeFormat(values: number[], durationSec: number): TimeFormat {
  const finite = values.filter((v) => Number.isFinite(v) && v >= 0);
  if (finite.length === 0 || !(durationSec > 0)) return 'seconds';
  const sorted = [...finite].sort((a, b) => a - b);
  const p90 = sorted[Math.floor(sorted.length * 0.9)];
  const max = sorted[sorted.length - 1];
  if (p90 > durationSec * 1.5 + 2 && p90 / 1000 <= durationSec * 1.25 + 1) return 'ms';
  if (
    durationSec >= 45 &&
    finite.length >= 4 &&
    max > 0.3 &&
    max <= durationSec / 60 + 1 &&
    finite.every((v) => Math.round((v - Math.floor(v)) * 100) < 60)
  ) {
    return 'minsec';
  }
  return 'seconds';
}

export function convertTime(v: number, format: TimeFormat): number {
  if (!Number.isFinite(v)) return NaN;
  if (format === 'ms') return v / 1000;
  if (format === 'minsec') {
    const whole = Math.floor(v);
    return whole * 60 + (v - whole) * 100;
  }
  return v;
}

/** Seconds (1) or milliseconds (0.001), judged from the values against the audio length. */
export function detectTimeUnitScale(values: number[], durationSec: number): number {
  return detectTimeFormat(values, durationSec) === 'ms' ? 0.001 : 1;
}

/** True when consecutive word starts are nearly equally spaced (a model guessing). */
export function looksEvenlySpaced(starts: number[]): boolean {
  if (starts.length < 4) return false;
  const d: number[] = [];
  for (let i = 1; i < starts.length; i++) d.push(starts[i] - starts[i - 1]);
  const mean = d.reduce((s, x) => s + x, 0) / d.length;
  if (mean <= 0) return false;
  const sd = Math.sqrt(d.reduce((s, x) => s + (x - mean) ** 2, 0) / d.length);
  return sd / mean < 0.06;
}

/**
 * In place: exact duplicates (same text starting within 0.05 s of an identical line, i.e. the
 * model wrote the same line twice) are removed. Repeated choruses sung at different moments
 * are never touched.
 */
function dropExactDuplicateLines(pre: Array<{ text: string; start: number }>, report: RepairReport): void {
  const key = (t: string) => tokenizeLine(t).map(normToken).join(' ');
  for (let i = pre.length - 1; i >= 1; i--) {
    const a = pre[i];
    if (!Number.isFinite(a.start)) continue;
    for (let j = i - 1; j >= 0 && j >= i - 3; j--) {
      const b = pre[j];
      if (Number.isFinite(b.start) && Math.abs(b.start - a.start) < 0.05 && key(a.text) === key(b.text)) {
        pre.splice(i, 1);
        report.duplicateLinesDropped++;
        break;
      }
    }
  }
}

type PreLine = { text: string; section?: string; start: number; end: number; raw: Array<{ text: string; start: number; end: number }> };

/**
 * In place: lines that start after the audio ends. A model's timestamps often drift a few
 * percent long over a whole song, so the last lines land past the end. Those lines are real:
 * the whole timeline is compressed to fit instead of dropping them. Only a minority of lines far
 * past the end (> 20 % + 2 s, a model looping a chorus into silence) is treated as garbage.
 */
function fitLinesInsideAudio(pre: PreLine[], dur: number, report: RepairReport): void {
  const timed = pre.filter((p) => Number.isFinite(p.start)).length;
  const farLimit = dur * 1.2 + 2;
  const far = pre.filter((p) => Number.isFinite(p.start) && p.start > farLimit).length;
  if (far > 0 && far <= Math.floor(timed * 0.2)) {
    for (let i = pre.length - 1; i >= 0; i--) {
      if (Number.isFinite(pre[i].start) && pre[i].start > farLimit) {
        pre.splice(i, 1);
        report.linesDroppedPastEnd++;
      }
    }
  }
  let maxStart = -Infinity;
  let maxReach = 0;
  for (const p of pre) {
    if (!Number.isFinite(p.start)) continue;
    maxStart = Math.max(maxStart, p.start);
    const len = Number.isFinite(p.end) ? clampN(p.end - p.start, 0.6, 6) : 0.6;
    maxReach = Math.max(maxReach, p.start + len);
  }
  if (!(maxStart >= dur - 0.3)) return;
  // Proportional drift: scale so the last line (with its own length, capped) ends at the end.
  const k = Math.max(0.05, (dur - 0.1) / Math.max(maxReach, 0.001));
  if (k >= 1) return;
  report.timelineScale = r3(k);
  for (const p of pre) {
    p.start *= k;
    p.end *= k;
    for (const w of p.raw) {
      w.start *= k;
      w.end *= k;
    }
  }
}

/**
 * Lines keep the order they were written in. A line whose time goes backwards (or jumps far
 * ahead of the lines after it) is a timestamp error, not a reordering of the song: the largest
 * set of lines whose starts never decrease is kept, and the others lose their times so they are
 * placed between their neighbours.
 */
function nullOutOfOrderLines(pre: PreLine[], report: RepairReport): void {
  const times = pre.map((p) => (Number.isFinite(p.start) ? { start: p.start, end: p.end } : null));
  const { times: mono, dropped } = keepMonotonicWordTimes(times);
  if (dropped === 0) return;
  report.linesRetimed += dropped;
  pre.forEach((p, i) => {
    if (times[i] && !mono[i]) {
      p.start = NaN;
      p.end = NaN;
      p.raw = p.raw.map((w) => ({ ...w, start: NaN, end: NaN }));
    }
  });
}

/**
 * Turn whatever the model returned into clean, monotonic lines whose words are exactly the
 * line's tokens. Handles: ms / m.ss / "mm:ss" instead of s, strings, missing/extra/misspelt
 * words, out-of-order words and lines, words outside their line, overlapping lines, negative
 * durations, a timeline that drifts past the end. Every line with text is kept (only exact
 * duplicates and a far-past-the-end loop are removed). `durationSec` <= 1 or not finite means
 * the length is unknown: nothing is clamped to a guessed length.
 */
export function repairAlignedLines(
  rawLines: unknown,
  durationSec: number,
  opts: { minWordSec?: number; keepAllLines?: boolean } = {}
): { lines: RepairedLine[]; report: RepairReport } {
  const list: RawLineIn[] = Array.isArray(rawLines) ? (rawLines as RawLineIn[]) : [];
  const knownDuration = Number.isFinite(durationSec) && durationSec > 1;
  const allVals: number[] = [];
  for (const l of list) {
    allVals.push(toNum(l?.start), toNum(l?.end));
    if (Array.isArray(l?.words)) for (const w of l.words as RawWordIn[]) allVals.push(toNum(w?.start), toNum(w?.end));
  }
  let format: TimeFormat;
  if (knownDuration) format = detectTimeFormat(allVals, durationSec);
  else {
    // Unknown length: only an obviously-ms timeline (beyond 20 minutes) is rescaled.
    const finite = allVals.filter((v) => Number.isFinite(v) && v >= 0).sort((x, y) => x - y);
    const p90 = finite.length ? finite[Math.floor(finite.length * 0.9)] : 0;
    format = p90 > 1200 ? 'ms' : 'seconds';
  }
  const conv = (v: unknown) => convertTime(toNum(v), format);
  const maxSeen = allVals.reduce((m, v) => (Number.isFinite(v) ? Math.max(m, convertTime(v, format)) : m), 0);
  const dur = knownDuration ? durationSec : Math.max(1, maxSeen + 1);
  const report: RepairReport = {
    unitScale: format === 'ms' ? 0.001 : 1,
    timeFormat: format,
    linesIn: list.length,
    linesOut: 0,
    wordsInterpolated: 0,
    wordsReordered: 0,
    evenlySpacedLines: 0,
    linesDroppedPastEnd: 0,
    duplicateLinesDropped: 0,
    linesRetimed: 0,
  };

  const pre: PreLine[] = [];
  for (const l of list) {
    const text = String(l?.text ?? '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const raw = (Array.isArray(l?.words) ? (l.words as RawWordIn[]) : [])
      .map((w) => ({ text: String(w?.text ?? '').trim(), start: conv(w?.start), end: conv(w?.end) }))
      .filter((w) => w.text.length > 0);
    let start = conv(l?.start);
    let end = conv(l?.end);
    const finiteWordStarts = raw.map((w) => w.start).filter(Number.isFinite);
    const finiteWordEnds = raw.map((w) => w.end).filter(Number.isFinite);
    if (!Number.isFinite(start)) start = finiteWordStarts.length ? Math.min(...finiteWordStarts) : NaN;
    if (!Number.isFinite(end)) end = finiteWordEnds.length ? Math.max(...finiteWordEnds) : NaN;
    if (Number.isFinite(start) && Number.isFinite(end) && end < start) [start, end] = [end, start];
    if (Number.isFinite(start) && start < 0) start = 0;
    const section = l?.section ? String(l.section).trim().slice(0, 48) : undefined;
    pre.push({ text, section: section || undefined, start, end, raw });
  }
  // The model's own line list may repeat a line at the same instant; a known lyric list never does.
  if (!opts.keepAllLines) dropExactDuplicateLines(pre, report);
  if (knownDuration) fitLinesInsideAudio(pre, dur, report);
  nullOutOfOrderLines(pre, report);
  const timed = pre.map((p) => Number.isFinite(p.start));
  // Lines without any time: spread between the neighbours that have one, by index.
  for (let i = 0; i < pre.length; i++) {
    if (!Number.isFinite(pre[i].start)) {
      let a = i - 1;
      while (a >= 0 && !Number.isFinite(pre[a].start)) a--;
      let b = i + 1;
      while (b < pre.length && !Number.isFinite(pre[b].start)) b++;
      const ta = a >= 0 ? (Number.isFinite(pre[a].end) ? pre[a].end : pre[a].start) : 0;
      let tb = b < pre.length ? pre[b].start : dur;
      if (!(tb > ta)) tb = ta + 0.6 * (b - a);
      const nA = i - a;
      const nTot = b - a;
      pre[i].start = ta + ((tb - ta) * (nA - 1)) / Math.max(1, nTot - 1);
      pre[i].end = ta + ((tb - ta) * nA) / Math.max(1, nTot - 1);
    }
    if (!Number.isFinite(pre[i].end) || pre[i].end <= pre[i].start) pre[i].end = pre[i].start + Math.max(0.6, tokenizeLine(pre[i].text).length * 0.3);
  }
  const sorted = pre;

  const out: RepairedLine[] = sorted.map((p, lineIdx) => {
    const tokens = tokenizeLine(p.text);
    const lineStart = clampN(p.start, 0, dur);
    const lineEnd = clampN(Math.max(p.end, lineStart + 0.1), 0, dur);
    const match = matchTokenSequences(p.raw.map((w) => w.text), tokens);
    const starts = new Array<number>(tokens.length).fill(NaN);
    const ends = new Array<number>(tokens.length).fill(NaN);
    const conf = new Array<number>(tokens.length).fill(0);
    // Words the model put far outside its own line are ignored (keep a 1.5 s tolerance).
    for (let j = 0; j < tokens.length; j++) {
      const k = match[j];
      if (k < 0) continue;
      const w = p.raw[k];
      if (!Number.isFinite(w.start)) continue;
      if (w.start < lineStart - 1.5 || w.start > lineEnd + 1.5) continue;
      starts[j] = w.start;
      ends[j] = Number.isFinite(w.end) && w.end > w.start ? w.end : NaN;
      conf[j] = 1;
    }
    // Out-of-order starts: keep the longest increasing run, drop the rest to interpolation.
    const idx = starts.map((s, j) => (Number.isFinite(s) ? j : -1)).filter((j) => j >= 0);
    if (idx.length > 1) {
      const lisLen = new Array<number>(idx.length).fill(1);
      const prev = new Array<number>(idx.length).fill(-1);
      for (let a = 0; a < idx.length; a++) {
        for (let b = 0; b < a; b++) {
          if (starts[idx[b]] <= starts[idx[a]] && lisLen[b] + 1 > lisLen[a]) {
            lisLen[a] = lisLen[b] + 1;
            prev[a] = b;
          }
        }
      }
      let best = 0;
      for (let a = 1; a < idx.length; a++) if (lisLen[a] > lisLen[best]) best = a;
      const keep = new Set<number>();
      for (let c = best; c >= 0; c = prev[c]) keep.add(idx[c]);
      for (const j of idx) {
        if (!keep.has(j)) {
          starts[j] = NaN;
          ends[j] = NaN;
          conf[j] = 0;
          report.wordsReordered++;
        }
      }
    }
    // Interpolate missing words by syllable weight between known neighbours / line bounds.
    let j = 0;
    while (j < tokens.length) {
      if (Number.isFinite(starts[j])) {
        j++;
        continue;
      }
      let b = j;
      while (b < tokens.length && !Number.isFinite(starts[b])) b++;
      const left = j > 0 ? (Number.isFinite(ends[j - 1]) ? Math.max(starts[j - 1] + 0.06, ends[j - 1]) : starts[j - 1] + 0.06) : lineStart;
      const right = b < tokens.length ? starts[b] : Math.max(left + 0.06 * (b - j), lineEnd);
      const seg = distributeBySyllables(tokens.slice(j, b), Math.min(left, right), Math.max(right, left + 0.06 * (b - j)));
      for (let q = j; q < b; q++) {
        starts[q] = seg[q - j].start;
        ends[q] = seg[q - j].end;
        conf[q] = 0.3;
        report.wordsInterpolated++;
      }
      j = b;
    }
    const words: SyncWord[] = tokens.map((t, q) => {
      const nextS = q < tokens.length - 1 ? starts[q + 1] : lineEnd;
      const e = Number.isFinite(ends[q]) ? ends[q] : Math.max(starts[q] + 0.06, nextS);
      return { text: t, start: starts[q], end: e };
    });
    const even = looksEvenlySpaced(words.map((w) => w.start));
    if (even) report.evenlySpacedLines++;
    return {
      text: p.text,
      ...(p.section ? { section: p.section } : {}),
      start: words.length ? Math.min(lineStart, words[0].start) : lineStart,
      end: words.length ? Math.max(lineEnd, words[words.length - 1].end) : lineEnd,
      words,
      confidence: conf,
      evenlySpaced: even,
      timed: timed[lineIdx],
    };
  });

  const enforced = enforceTimingConstraints(out, { durationSec: dur, minWordSec: opts.minWordSec ?? 0.06 });
  report.linesOut = enforced.length;
  return { lines: enforced, report };
}

/* ------------------------------------------------------------------------------------------ */
/* Indexed word sync (chunked Gemini word timing) — repair & stitch                            */
/* ------------------------------------------------------------------------------------------ */

export interface ChunkPlan {
  index: number;
  startSec: number;
  endSec: number;
}

/** Overlapping chunks for long audio (default 60 s with 6 s overlap). One chunk if short. */
export function planAudioChunks(durationSec: number, chunkSec = 60, overlapSec = 6): ChunkPlan[] {
  const dur = Math.max(0, durationSec);
  if (dur <= chunkSec * 1.25) return [{ index: 0, startSec: 0, endSec: dur }];
  const step = Math.max(1, chunkSec - overlapSec);
  const plans: ChunkPlan[] = [];
  for (let s = 0, i = 0; s < dur; s += step, i++) {
    const e = Math.min(dur, s + chunkSec);
    plans.push({ index: i, startSec: r3(s), endSec: r3(e) });
    if (e >= dur) break;
  }
  // Merge a tiny tail chunk into the previous one.
  if (plans.length > 1) {
    const last = plans[plans.length - 1];
    if (last.endSec - last.startSec < overlapSec * 2) {
      plans.pop();
      plans[plans.length - 1].endSec = r3(dur);
    }
  }
  return plans;
}

export interface IndexedWordTime {
  /** Global word index into the flattened lyric word list. */
  i: number;
  /** Start / end relative to the chunk audio: seconds (asked for), or ms / "m:ss" strings (tolerated). */
  s: number | string;
  e: number | string;
}

/**
 * Stitch per-chunk indexed word times into absolute seconds. In an overlap the chunk where the
 * word sits furthest from a chunk edge wins (models are least reliable at chunk edges).
 */
export function stitchIndexedChunks(
  chunks: Array<{ plan: ChunkPlan; words: IndexedWordTime[] }>,
  totalWords: number,
  totalSec = Infinity
): Array<{ start: number; end: number } | null> {
  const best: Array<{ start: number; end: number; margin: number } | null> = new Array(totalWords).fill(null);
  for (const { plan, words } of chunks) {
    const len = plan.endSec - plan.startSec;
    const vals = words.flatMap((w) => [parseTimeValue(w.s), parseTimeValue(w.e)]).filter(Number.isFinite);
    // Times are relative to this chunk. Asked in seconds, but a model may answer in ms or in
    // minutes.seconds decimals; judged on the bulk of the values so one outlier cannot rescale
    // the whole chunk.
    // A model that answered in song time (absolute seconds) instead of chunk time: most values
    // fall inside [chunk start, chunk end] and beyond the chunk's own length. Shift them back
    // (checked first: such values would otherwise look like milliseconds).
    let shiftBack = 0;
    let format: TimeFormat;
    const sortedVals = [...vals].sort((a, b) => a - b);
    const median = sortedVals.length ? sortedVals[Math.floor(sortedVals.length / 2)] : 0;
    const inAbs = vals.filter((t) => t >= plan.startSec - 1 && t <= plan.endSec + 1).length;
    if (plan.startSec > 1 && vals.length > 0 && median > len + 0.25 && inAbs >= vals.length * 0.6) {
      format = 'seconds';
      shiftBack = plan.startSec;
    } else {
      format = detectTimeFormat(vals, len);
    }
    const leftIsEdge = plan.startSec > 0;
    const rightIsEdge = plan.endSec < totalSec - 0.01;
    for (const w of words) {
      const i = Math.round(Number(w.i));
      const s = convertTime(parseTimeValue(w.s), format) - shiftBack;
      const e = convertTime(parseTimeValue(w.e), format) - shiftBack;
      if (!Number.isInteger(i) || i < 0 || i >= totalWords || !Number.isFinite(s)) continue;
      if (s < -0.25 || s > len + 0.25) continue;
      const margin = Math.min(leftIsEdge ? s : 1e6, rightIsEdge ? len - s : 1e6);
      const abs = {
        start: plan.startSec + clampN(s, 0, len),
        end: plan.startSec + clampN(Number.isFinite(e) && e > s ? e : s + 0.2, 0, len),
        margin,
      };
      const cur = best[i];
      if (!cur || margin > cur.margin) best[i] = abs;
    }
  }
  return best.map((b) => (b ? { start: r3(b.start), end: r3(b.end) } : null));
}

/**
 * Keep the largest set of word times whose starts never go backwards (longest non-decreasing
 * subsequence over the whole song) and null the rest so they are interpolated. A word the
 * model placed in the wrong chorus would otherwise drag every later word with it, or reorder
 * whole lines. Returns a new array; `dropped` counts the nulled words.
 */
export function keepMonotonicWordTimes(
  times: Array<{ start: number; end: number } | null>
): { times: Array<{ start: number; end: number } | null>; dropped: number } {
  const idx: number[] = [];
  times.forEach((t, i) => {
    if (t && Number.isFinite(t.start)) idx.push(i);
  });
  if (idx.length < 2) return { times: times.slice(), dropped: 0 };
  // Patience sorting, O(n log n), non-decreasing: ties may stay.
  const tailIdx: number[] = []; // position in idx of the last element of a run of length k+1
  const prev = new Array<number>(idx.length).fill(-1);
  for (let p = 0; p < idx.length; p++) {
    const v = (times[idx[p]] as { start: number }).start;
    let lo = 0;
    let hi = tailIdx.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((times[idx[tailIdx[mid]]] as { start: number }).start <= v) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[p] = tailIdx[lo - 1];
    tailIdx[lo] = p;
  }
  const keep = new Set<number>();
  for (let p = tailIdx[tailIdx.length - 1]; p >= 0; p = prev[p]) keep.add(idx[p]);
  let dropped = 0;
  const out = times.map((t, i) => {
    if (!t || !Number.isFinite(t.start)) return t ? null : t;
    if (keep.has(i)) return t;
    dropped++;
    return null;
  });
  return { times: out, dropped };
}

/**
 * Which flattened word indices to ask the model about for one audio chunk, from the line-level
 * timing already known: words of lines that overlap the chunk (plus `marginSec` either side).
 * A shorter list means the model cannot pin a word onto the wrong repeat of a chorus in another
 * part of the song. Returns null (ask about every word) when the line timing is not usable or
 * nothing falls inside the window.
 */
export function selectChunkWordIndices(
  lines: Array<{ start?: number; end?: number }>,
  lineOfWord: number[],
  chunk: ChunkPlan,
  marginSec = 20
): number[] | null {
  if (lines.length === 0 || lineOfWord.length === 0) return null;
  const starts = lines.map((l) => Number(l.start));
  const ends = lines.map((l) => Number(l.end));
  if (!starts.every(Number.isFinite) || !ends.every(Number.isFinite)) return null;
  if (starts.every((s) => s <= 0)) return null;
  // Line timing must broadly move forward to be trusted as a window.
  let backwards = 0;
  for (let i = 1; i < starts.length; i++) if (starts[i] < starts[i - 1] - 1) backwards++;
  if (backwards > Math.max(1, lines.length * 0.1)) return null;
  const lo = chunk.startSec - marginSec;
  const hi = chunk.endSec + marginSec;
  const inWindow = lines.map((_, li) => Math.max(starts[li], ends[li]) >= lo && Math.min(starts[li], ends[li]) <= hi);
  const out: number[] = [];
  lineOfWord.forEach((li, wi) => {
    if (inWindow[li]) out.push(wi);
  });
  return out.length > 0 ? out : null;
}

/**
 * Apply stitched indexed times onto known lyric lines. Missing or out-of-order words are
 * interpolated by syllables; line-level timing from `fallbackLines` is used where a whole
 * line is missing.
 */
export function applyIndexedWordTimes(
  lines: Array<{ text: string; section?: string; id?: string; start: number; end: number }>,
  times: Array<{ start: number; end: number } | null>,
  durationSec: number
): { lines: RepairedLine[]; report: RepairReport } {
  const mono = keepMonotonicWordTimes(times).times;
  let k = 0;
  const raw: Array<{ text: string; section?: string; start: number; end: number; words: Array<{ text: string; start?: number; end?: number }>; timed: boolean }> = lines.map((ln) => {
    const tokens = tokenizeLine(ln.text);
    const words = tokens.map((t) => {
      const tm = mono[k++] || null;
      return { text: t, start: tm ? tm.start : undefined, end: tm ? tm.end : undefined };
    });
    const known = words.filter((w) => Number.isFinite(w.start));
    let start = known.length ? Math.min(...known.map((w) => w.start as number)) : ln.start;
    // Leading words the model missed: start them at the line-level estimate when it is close,
    // instead of crushing them in front of the first timed word.
    const lead = Number(ln.start);
    if (known.length && !Number.isFinite(words[0].start) && lead > 0 && lead < start && start - lead <= 4) start = lead;
    return {
      text: ln.text,
      section: ln.section,
      start,
      end: known.length ? Math.max(...known.map((w) => (w.end as number) ?? (w.start as number))) : ln.end,
      words: words.filter((w) => Number.isFinite(w.start)),
      timed: known.length > 0,
    };
  });
  // A line the word pass could not time keeps its line-level estimate only when that estimate
  // sits between the word-timed lines around it. Otherwise (the line-level pass drifted) it is
  // re-placed between them, instead of being sorted out of order or crushed against a neighbour.
  for (let i = 0; i < raw.length; i++) {
    if (raw[i].timed) continue;
    let a = i - 1;
    while (a >= 0 && !raw[a].timed) a--;
    let b = i + 1;
    while (b < raw.length && !raw[b].timed) b++;
    const lo = a >= 0 ? raw[a].end : -Infinity;
    const hi = b < raw.length ? raw[b].start : Infinity;
    const s0 = Number(raw[i].start);
    const e0 = Number(raw[i].end);
    if (!Number.isFinite(s0) || s0 < lo - 0.3 || s0 > hi + 0.3 || (Number.isFinite(e0) && e0 > hi + 1.5)) {
      raw[i].start = NaN;
      raw[i].end = NaN;
    }
  }
  const res = repairAlignedLines(
    raw.map(({ timed: _timed, ...rest }) => rest),
    durationSec,
    { keepAllLines: true }
  );
  // Keep ids of the input lines (repair sorts, but times are monotonic so the order holds).
  res.lines.forEach((l, i) => {
    if (lines[i]?.id && lines[i].text === l.text) l.id = lines[i].id;
  });
  return res;
}

/* ------------------------------------------------------------------------------------------ */
/* LRCLIB synced lyrics as human anchors                                                       */
/* ------------------------------------------------------------------------------------------ */

export interface LrcEntry {
  time: number;
  text: string;
}

/** Parse an LRC body ("[01:02.34] line"). Empty-text entries are kept: they mark where a line ends. */
export function parseSyncedLrc(lrc: string): LrcEntry[] {
  const entries: LrcEntry[] = [];
  let offsetSec = 0;
  for (const rawLine of String(lrc || '').split(/\r?\n/)) {
    const off = rawLine.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/i);
    if (off) {
      offsetSec = Number(off[1]) / 1000;
      continue;
    }
    const tags = [...rawLine.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    if (tags.length === 0) continue;
    const text = rawLine.replace(/\[[^\]]*\]/g, '').replace(/<\d+:\d+(?:\.\d+)?>/g, '').replace(/\s+/g, ' ').trim();
    for (const t of tags) {
      const sec = Number(t[1]) * 60 + Number(t[2].replace(':', '.'));
      if (Number.isFinite(sec)) entries.push({ time: Math.max(0, sec - offsetSec), text });
    }
  }
  return entries.sort((a, b) => a.time - b.time);
}

export interface LrcFit {
  /** clipTime = scale * lrcTime + offset (scale != 1 for sped-up / slowed edits). */
  scale: number;
  offset: number;
  /** For each clip line index, the matched LRC entry index (or -1). */
  lineToEntry: number[];
  inliers: number;
  rmsResidual: number;
}

/**
 * Locate the clip inside the full song's LRC. Matches clip lines to LRC lines by text (in order),
 * then fits clip = scale * lrc + offset robustly (handles snippets that start mid-song and
 * sped-up / slowed edits). Returns null when the match is not trustworthy.
 */
export function fitLrcToClip(
  clipLines: Array<{ text: string; start: number }>,
  entries: LrcEntry[],
  opts: {
    minSimilarity?: number;
    maxResidualSec?: number;
    maxRmsSec?: number;
    minScale?: number;
    maxScale?: number;
    /**
     * The clip is known to be the whole song at normal speed (its length matches the LRCLIB
     * track): scale is fixed to 1 and the offset kept within +-maxOffsetSec. The AI's own times
     * may then be off by a few seconds (drift) and still be matched, which is exactly what the
     * anchors are there to correct.
     */
    fullSongNormalSpeed?: boolean;
    maxOffsetSec?: number;
  } = {}
): LrcFit | null {
  const minSim = opts.minSimilarity ?? 0.6;
  const fixed = Boolean(opts.fullSongNormalSpeed);
  // clip = scale * lrc: scale 0.6 is a 1.67x sped-up / nightcore edit, 1.45 a 0.69x slowed edit.
  const minScale = fixed ? 1 : opts.minScale ?? 0.6;
  const maxScale = fixed ? 1 : opts.maxScale ?? 1.45;
  const maxRes = opts.maxResidualSec ?? (fixed ? 4 : 0.45);
  const maxOffset = opts.maxOffsetSec ?? (fixed ? 3 : Infinity);
  const textual = entries.map((e, i) => ({ ...e, i })).filter((e) => e.text.length > 0);
  if (clipLines.length === 0 || textual.length === 0) return null;
  // Candidate pairs (clip line, lrc entry) with good text similarity. Repeated choruses give many.
  const pairs: Array<{ c: number; e: number; sim: number }> = [];
  clipLines.forEach((cl, c) => {
    textual.forEach((en) => {
      const sim = Math.max(lineSimilarity(cl.text, en.text), lineStartMatch(cl.text, en.text));
      if (sim >= minSim) pairs.push({ c, e: en.i, sim });
    });
  });
  if (pairs.length === 0) return null;

  const evaluate = (scale: number, offset: number) => {
    // For each clip line choose the best entry under this transform, keeping order.
    const chosen = new Array<number>(clipLines.length).fill(-1);
    let lastEntry = -1;
    let inl = 0;
    let sq = 0;
    for (let c = 0; c < clipLines.length; c++) {
      let bestE = -1;
      let bestRes = Infinity;
      for (const p of pairs) {
        if (p.c !== c || p.e <= lastEntry) continue;
        const res = Math.abs(scale * entries[p.e].time + offset - clipLines[c].start);
        if (res < bestRes) {
          bestRes = res;
          bestE = p.e;
        }
      }
      if (bestE >= 0 && bestRes <= maxRes) {
        chosen[c] = bestE;
        lastEntry = bestE;
        inl++;
        sq += bestRes * bestRes;
      }
    }
    return { chosen, inl, rms: inl ? Math.sqrt(sq / inl) : Infinity };
  };

  let best: { scale: number; offset: number; chosen: number[]; inl: number; rms: number } | null = null;
  const consider = (scale: number, offset: number) => {
    if (!(scale >= minScale && scale <= maxScale) || !Number.isFinite(offset) || Math.abs(offset) > maxOffset) return;
    const ev = evaluate(scale, offset);
    if (!best || ev.inl > best.inl || (ev.inl === best.inl && ev.rms < best.rms)) best = { scale, offset, ...ev };
  };
  for (const p of pairs) consider(1, clipLines[p.c].start - entries[p.e].time);
  if (fixed) consider(1, 0);
  for (const p of pairs) {
    if (fixed) break;
    for (const q of pairs) {
      if (q.c <= p.c || q.e <= p.e) continue;
      const dl = entries[q.e].time - entries[p.e].time;
      if (dl < 0.5) continue;
      const scale = (clipLines[q.c].start - clipLines[p.c].start) / dl;
      consider(scale, clipLines[p.c].start - scale * entries[p.e].time);
    }
  }
  const b = best as { scale: number; offset: number; chosen: number[]; inl: number; rms: number } | null;
  if (!b) return null;
  const needed = clipLines.length === 1 ? 1 : 2;
  if (b.inl < needed || b.inl < Math.ceil(clipLines.length * 0.5)) return null;
  // Least-squares refit on inliers (scale fixed to 1 unless 3+ inliers support it).
  const xs: number[] = [];
  const ys: number[] = [];
  b.chosen.forEach((e, c) => {
    if (e >= 0) {
      xs.push(entries[e].time);
      ys.push(clipLines[c].start);
    }
  });
  let scale = b.scale;
  let offset = b.offset;
  if (xs.length >= 3) {
    const mx = xs.reduce((s, x) => s + x, 0) / xs.length;
    const my = ys.reduce((s, y) => s + y, 0) / ys.length;
    const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
    const sxy = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0);
    const ls = sxx > 0 ? sxy / sxx : 1;
    // Prefer exactly 1.0 when the fitted scale is within 2 % (normal-speed snippet).
    scale = Math.abs(ls - 1) < 0.02 ? 1 : clampN(ls, minScale, maxScale);
    offset = my - scale * mx;
  } else if (xs.length > 0) {
    scale = 1;
    offset = ys.reduce((s, y, i) => s + (y - xs[i]), 0) / xs.length;
  }
  let res: number[];
  if (fixed) {
    // Normal-speed full song: LRC times are the audio's times up to a small offset. The AI's
    // times usually drift in proportion to the time (a slope), so the offset is the intercept
    // of a straight-line fit of AI time on LRC time, not the average difference.
    scale = 1;
    if (xs.length >= 3) {
      const mx = xs.reduce((a, x) => a + x, 0) / xs.length;
      const my = ys.reduce((a, y) => a + y, 0) / ys.length;
      const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
      const slope = sxx > 0 ? xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / sxx : 1;
      offset = my - slope * mx;
      const fitted = xs.map((x) => slope * x + offset);
      res = fitted.map((f, i) => Math.abs(f - ys[i]));
    } else {
      offset = xs.length ? ys[0] - xs[0] : 0;
      res = xs.map((x, i) => Math.abs(x + offset - ys[i]));
    }
    offset = clampN(offset, -maxOffset, maxOffset);
  } else {
    res = xs.map((x, i) => Math.abs(scale * x + offset - ys[i]));
  }
  const rmsResidual = Math.sqrt(res.reduce((s, r) => s + r * r, 0) / Math.max(1, res.length));
  // A loose fit means the clip is an edit that does not follow the song: don't anchor.
  if (rmsResidual > (opts.maxRmsSec ?? (fixed ? 3 : 0.3))) return null;
  return { scale, offset, lineToEntry: b.chosen, inliers: xs.length, rmsResidual };
}

/**
 * Put matched lines on their human-made LRC start, keeping the model's word rhythm inside the
 * line (shifted, and compressed only if it would run into the next LRC line).
 */
export function applyLrcAnchors<T extends SyncLine>(lines: T[], entries: LrcEntry[], fit: LrcFit, durationSec: number): T[] {
  const toClip = (t: number) => fit.scale * t + fit.offset;
  const placed = lines.map((ln, c) => {
    const e = fit.lineToEntry[c];
    if (e === undefined || e < 0 || ln.words.length === 0) return ln;
    const anchorStart = toClip(entries[e].time);
    const nextEntry = entries[e + 1];
    const anchorNext = nextEntry ? toClip(nextEntry.time) : durationSec;
    if (!(anchorStart >= -0.5 && anchorStart < durationSec)) return ln;
    const s0 = ln.words[0].start;
    const span = ln.words[ln.words.length - 1].end - s0;
    const room = Math.max(0.1, anchorNext - anchorStart - 0.05);
    const k = span > room ? room / span : 1;
    const words = ln.words.map((w) => ({
      ...w,
      start: r3(anchorStart + (w.start - s0) * k),
      end: r3(anchorStart + (w.end - s0) * k),
    }));
    return { ...ln, words, start: words[0].start, end: words[words.length - 1].end };
  });
  // Lines that did not match an LRC line (ad-libs, phrase pieces) move with their anchored
  // neighbours: the AI's error around them is the same error the anchors just corrected, so they
  // get the interpolated shift instead of being left behind (out of order, then crushed).
  const shift = placed.map((ln, c) => (placed[c] !== lines[c] && lines[c].words.length ? ln.words[0].start - lines[c].words[0].start : NaN));
  const anchoredIdx = shift.map((d, c) => (Number.isFinite(d) ? c : -1)).filter((c) => c >= 0);
  const anchored = anchoredIdx.length === 0
    ? placed
    : placed.map((ln, c) => {
        if (Number.isFinite(shift[c]) || ln.words.length === 0) return ln;
        let a = -1;
        let b = -1;
        for (const idx of anchoredIdx) {
          if (idx < c) a = idx;
          else if (b < 0) b = idx;
        }
        let d: number;
        if (a >= 0 && b >= 0) {
          const ta = lines[a].words[0].start;
          const tb = lines[b].words[0].start;
          const f = tb > ta ? clampN((ln.words[0].start - ta) / (tb - ta), 0, 1) : 0.5;
          d = shift[a] + (shift[b] - shift[a]) * f;
        } else d = shift[a >= 0 ? a : b];
        const words = ln.words.map((w) => ({ ...w, start: r3(w.start + d), end: r3(w.end + d) }));
        return { ...ln, words, start: words[0].start, end: words[words.length - 1].end };
      });
  return enforceTimingConstraints(anchored, { durationSec });
}

/**
 * Keep each line on screen until the next line starts when the gap between them is short
 * (<= maxGapSec, default 2.5 s): a sung line's last syllable often ends a moment before the next
 * line, and ending the line there made the lyrics blink off between lines. Longer gaps are real
 * instrumental breaks: the line is held a little (tailHoldSec, at most half the gap) and then
 * clears. Only line `end` changes; words keep their times.
 */
export function holdLinesUntilNext<T extends { start: number; end: number }>(
  lines: T[],
  opts: { maxGapSec?: number; tailHoldSec?: number; durationSec?: number } = {}
): T[] {
  const maxGap = opts.maxGapSec ?? 2.5;
  const tail = opts.tailHoldSec ?? 0.6;
  const dur = Number.isFinite(opts.durationSec) && (opts.durationSec as number) > 0 ? (opts.durationSec as number) : Infinity;
  return lines.map((ln, i) => {
    if (!Number.isFinite(ln.start) || !Number.isFinite(ln.end)) return ln;
    const next = lines[i + 1];
    let end = ln.end;
    if (next && Number.isFinite(next.start)) {
      const gap = next.start - ln.end;
      if (gap > 0 && gap <= maxGap) end = next.start;
      else if (gap > maxGap) end = ln.end + Math.min(tail, gap * 0.5);
    } else if (!next) {
      end = Math.min(dur, ln.end + tail);
    }
    end = r3(Math.max(ln.end, end));
    return end === ln.end ? ln : { ...ln, end };
  });
}
