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

/** A word's sung length from its syllables (s): ~0.24 s per syllable plus the consonant onset. */
export function naturalWordSec(text: string): number {
  return Math.max(0.16, Math.min(1.1, 0.1 + 0.24 * Math.max(1, estimateSyllables(text))));
}
/**
 * A word's end from its start, the heard / old end and the next word's start:
 *   - next word sung straight on (within `cap`): the word lasts until it starts, so a line stays one
 *     continuous highlight,
 *   - otherwise (a pause, a stretched end, the next line): the heard end, never past what the word
 *     can be sung for (`cap`), so a word is never held across a gap.
 * 2026-12-31: on the user's clip "ALL" was held 6 s because its end ran to the next line's start.
 */
export function honestWordEnd(start: number, heardEnd: number | null, nextStart: number, text: string, lastInLine = false): number {
  const minSec = 0.06;
  const nat = naturalWordSec(text);
  const cap = lastInLine ? nat * 1.6 : nat * 1.35;
  if (Number.isFinite(nextStart) && nextStart - start <= Math.max(cap, minSec * 2)) return Math.max(start + minSec, nextStart);
  const e = heardEnd !== null && Number.isFinite(heardEnd) ? heardEnd : start + nat;
  return Math.max(start + minSec, Math.min(e, start + cap));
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
  // First clamp any runaway word `end` that crosses the next word's valid start so one bad
  // timestamp can never squash the rest of the song into the final second.
  for (let k = 0; k < flat.length - 1; k++) {
    const cur = flat[k];
    const next = flat[k + 1];
    if (Number.isFinite(cur.start) && Number.isFinite(next.start) && next.start > cur.start + minW && cur.end > next.start) {
      cur.end = next.start - gap;
    }
  }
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
}

export interface RepairReport {
  unitScale: number;
  linesIn: number;
  linesOut: number;
  wordsInterpolated: number;
  wordsReordered: number;
  evenlySpacedLines: number;
}

function toNum(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const t = v.trim();
    const mmss = t.match(/^(\d+):(\d+(?:\.\d+)?)$/);
    if (mmss) return Number(mmss[1]) * 60 + Number(mmss[2]);
    return Number(t);
  }
  return NaN;
}

/** Seconds (1) or milliseconds (0.001), judged from the values against the audio length. */
export function detectTimeUnitScale(values: number[], durationSec: number): number {
  const finite = values.filter((v) => Number.isFinite(v) && v >= 0);
  if (finite.length === 0) return 1;
  const sorted = [...finite].sort((a, b) => a - b);
  const p90 = sorted[Math.floor(sorted.length * 0.9)];
  if (p90 > durationSec * 1.5 + 2 && p90 / 1000 <= durationSec * 1.25 + 1) return 0.001;
  return 1;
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
 * Turn whatever the model returned into clean, monotonic lines whose words are exactly the
 * line's tokens. Handles: ms instead of s, strings, missing/extra/misspelt words, out-of-order
 * words, words outside their line, overlapping lines, negative durations.
 */
export function repairAlignedLines(
  rawLines: unknown,
  durationSec: number,
  opts: { minWordSec?: number; honestEnds?: boolean } = {}
): { lines: RepairedLine[]; report: RepairReport } {
  const list: RawLineIn[] = Array.isArray(rawLines) ? (rawLines as RawLineIn[]) : [];
  const dur = Math.max(1, Number.isFinite(durationSec) ? durationSec : 180);
  const allVals: number[] = [];
  for (const l of list) {
    allVals.push(toNum(l?.start), toNum(l?.end));
    if (Array.isArray(l?.words)) for (const w of l.words as RawWordIn[]) allVals.push(toNum(w?.start), toNum(w?.end));
  }
  const scale = detectTimeUnitScale(allVals, dur);
  const report: RepairReport = { unitScale: scale, linesIn: list.length, linesOut: 0, wordsInterpolated: 0, wordsReordered: 0, evenlySpacedLines: 0 };

  type Pre = { text: string; section?: string; start: number; end: number; raw: Array<{ text: string; start: number; end: number }> };
  const pre: Pre[] = [];
  for (const l of list) {
    const text = String(l?.text ?? '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const raw = (Array.isArray(l?.words) ? (l.words as RawWordIn[]) : [])
      .map((w) => ({ text: String(w?.text ?? '').trim(), start: toNum(w?.start) * scale, end: toNum(w?.end) * scale }))
      .filter((w) => w.text.length > 0);
    let start = toNum(l?.start) * scale;
    let end = toNum(l?.end) * scale;
    const finiteWordStarts = raw.map((w) => w.start).filter(Number.isFinite);
    const finiteWordEnds = raw.map((w) => w.end).filter(Number.isFinite);
    if (!Number.isFinite(start)) start = finiteWordStarts.length ? Math.min(...finiteWordStarts) : NaN;
    if (!Number.isFinite(end)) end = finiteWordEnds.length ? Math.max(...finiteWordEnds) : NaN;
    if (Number.isFinite(start) && Number.isFinite(end) && end < start) [start, end] = [end, start];
    const section = l?.section ? String(l.section).trim().slice(0, 48) : undefined;
    pre.push({ text, section: section || undefined, start, end, raw });
  }
  // Lines without any time: interpolate between neighbours by index.
  for (let i = 0; i < pre.length; i++) {
    if (!Number.isFinite(pre[i].start)) {
      let a = i - 1;
      while (a >= 0 && !Number.isFinite(pre[a].start)) a--;
      let b = i + 1;
      while (b < pre.length && !Number.isFinite(pre[b].start)) b++;
      const ta = a >= 0 ? pre[a].end : 0;
      const tb = b < pre.length ? pre[b].start : dur;
      const nA = i - a;
      const nTot = b - a;
      pre[i].start = ta + ((tb - ta) * (nA - 1)) / Math.max(1, nTot - 1);
      pre[i].end = ta + ((tb - ta) * nA) / Math.max(1, nTot - 1);
    }
    if (!Number.isFinite(pre[i].end) || pre[i].end <= pre[i].start) pre[i].end = pre[i].start + Math.max(0.6, tokenizeLine(pre[i].text).length * 0.3);
  }
  // Stable sort by start (models sometimes emit choruses out of order).
  const sorted = pre.map((p, i) => ({ p, i })).sort((x, y) => x.p.start - y.p.start || x.i - y.i).map((x) => x.p);

  const out: RepairedLine[] = sorted.map((p) => {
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
      const last = q >= tokens.length - 1;
      const nextS = last ? Number.POSITIVE_INFINITY : starts[q + 1];
      // missing ends are estimated from the word itself (never the line end / a far next word);
      // honestEnds: false keeps the model's own word ends (the local energy fallback spreads words
      // over a measured vocal phrase, where a held last word is real)
      const heard = Number.isFinite(ends[q]) ? Math.min(ends[q], last ? Math.min(lineEnd, dur) : ends[q]) : null;
      const e = opts.honestEnds === false && Number.isFinite(ends[q]) ? (ends[q] as number) : honestWordEnd(starts[q], heard, nextS, t, last);
      return { text: t, start: starts[q], end: Math.min(dur, Math.max(e, starts[q] + 0.06)) };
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
  /** Start / end in ms relative to the chunk audio. */
  s: number;
  e: number;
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
    const vals = words.flatMap((w) => [Number(w.s), Number(w.e)]).filter(Number.isFinite);
    // Fields are ms; a model that answered in seconds gives values no larger than the chunk.
    const scale = vals.length > 0 && Math.max(...vals) <= len + 1 ? 1 : 0.001;
    const leftIsEdge = plan.startSec > 0;
    const rightIsEdge = plan.endSec < totalSec - 0.01;
    for (const w of words) {
      const i = Math.round(Number(w.i));
      const s = Number(w.s) * scale;
      const e = Number(w.e) * scale;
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
 * Apply stitched indexed times onto known lyric lines. Missing or out-of-order words are
 * interpolated by syllables; line-level timing from `fallbackLines` is used where a whole
 * line is missing.
 */
export function applyIndexedWordTimes(
  lines: Array<{ text: string; section?: string; id?: string; start: number; end: number }>,
  times: Array<{ start: number; end: number } | null>,
  durationSec: number
): { lines: RepairedLine[]; report: RepairReport } {
  let k = 0;
  const raw = lines.map((ln) => {
    const tokens = tokenizeLine(ln.text);
    const words = tokens.map((t) => {
      const tm = times[k++] || null;
      return { text: t, start: tm ? tm.start : undefined, end: tm ? tm.end : undefined };
    });
    const known = words.filter((w) => Number.isFinite(w.start));
    return {
      text: ln.text,
      section: ln.section,
      start: known.length ? Math.min(...known.map((w) => w.start as number)) : ln.start,
      end: known.length ? Math.max(...known.map((w) => (w.end as number) ?? (w.start as number))) : ln.end,
      words: words.filter((w) => Number.isFinite(w.start)),
    };
  });
  const res = repairAlignedLines(raw, durationSec);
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
  const rows = String(lrc || '').split(/\r?\n/);
  // [offset:+/-ms] applies to the whole file wherever it sits (positive = lyrics come sooner)
  let offsetSec = 0;
  for (const rawLine of rows) {
    const off = rawLine.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/i);
    if (off) offsetSec = Number(off[1]) / 1000;
  }
  for (const rawLine of rows) {
    if (/^\s*\[offset:/i.test(rawLine)) continue;
    // [mm:ss], [mm:ss.xx], [mm:ss.xxx] and [mm:ss:xx] (centiseconds after a colon)
    const tags = [...rawLine.matchAll(/\[(\d{1,3}):(\d{1,2})(?:([.:])(\d{1,3}))?\]/g)];
    if (tags.length === 0) continue;
    const text = rawLine
      .replace(/\[[^\]]*\]/g, '')
      .replace(/<\d+:\d+(?:[.:]\d+)?>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    for (const t of tags) {
      const frac = t[4] ? Number(t[4]) / 10 ** t[4].length : 0;
      const sec = Number(t[1]) * 60 + Number(t[2]) + frac;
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
  opts: { minSimilarity?: number; maxResidualSec?: number; maxRmsSec?: number; minScale?: number; maxScale?: number } = {}
): LrcFit | null {
  const minSim = opts.minSimilarity ?? 0.6;
  // clip = scale * lrc: scale 0.6 is a 1.67x sped-up / nightcore edit, 1.45 a 0.69x slowed edit.
  const minScale = opts.minScale ?? 0.6;
  const maxScale = opts.maxScale ?? 1.45;
  const maxRes = opts.maxResidualSec ?? 0.45;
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
    if (!(scale >= minScale && scale <= maxScale) || !Number.isFinite(offset)) return;
    const ev = evaluate(scale, offset);
    if (!best || ev.inl > best.inl || (ev.inl === best.inl && ev.rms < best.rms)) best = { scale, offset, ...ev };
  };
  for (const p of pairs) consider(1, clipLines[p.c].start - entries[p.e].time);
  for (const p of pairs) {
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
  const res = xs.map((x, i) => Math.abs(scale * x + offset - ys[i]));
  const rmsResidual = Math.sqrt(res.reduce((s, r) => s + r * r, 0) / Math.max(1, res.length));
  // A loose fit means the clip is an edit that does not follow the song: don't anchor.
  if (rmsResidual > (opts.maxRmsSec ?? 0.3)) return null;
  return { scale, offset, lineToEntry: b.chosen, inliers: xs.length, rmsResidual };
}

/**
 * The tempo the AI's own line times follow against the LRC (least-squares slope of AI line start
 * vs matched LRC time), or null when fewer than 2 matched lines span 3 s.
 */
export function impliedLrcScale(lines: Array<{ start: number }>, entries: LrcEntry[], lineToEntry: number[]): number | null {
  const xs: number[] = [];
  const ys: number[] = [];
  lineToEntry.forEach((e, c) => {
    if (e >= 0 && lines[c]) {
      xs.push(entries[e].time);
      ys.push(lines[c].start);
    }
  });
  if (xs.length < 2 || Math.max(...xs) - Math.min(...xs) < 3) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  const sxy = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0);
  return sxx > 0 ? sxy / sxx : null;
}

/**
 * Put matched lines on their human-made LRC start, keeping the model's word rhythm inside the
 * line (shifted, and compressed only if it would run into the next LRC line).
 */
export function applyLrcAnchors<T extends SyncLine>(
  lines: T[],
  entries: LrcEntry[],
  fit: LrcFit,
  durationSec: number,
  /** Multiply the AI's word rhythm inside each line (the AI timed at another tempo: fit scale / AI scale). */
  rhythmScale = 1,
  /**
   * Soft anchoring: a line within `toleranceSec` of its LRC start keeps the AI's time (LRCLIB line
   * stamps are themselves only good to a few hundred ms); further away it moves to within
   * `toleranceSec` of the LRC start. 0 = hard anchoring (the old behaviour).
   */
  toleranceSec = 0
): T[] {
  const toClip = (t: number) => fit.scale * t + fit.offset;
  const anchored = lines.map((ln, c) => {
    const e = fit.lineToEntry[c];
    if (e === undefined || e < 0 || ln.words.length === 0) return ln;
    const lrcStart = toClip(entries[e].time);
    const delta = lrcStart - ln.words[0].start;
    const anchorStart = Math.abs(delta) <= toleranceSec ? ln.words[0].start : lrcStart - Math.sign(delta) * toleranceSec;
    const nextEntry = entries[e + 1];
    const anchorNext = nextEntry ? toClip(nextEntry.time) : durationSec;
    if (!(lrcStart >= -0.5 && lrcStart < durationSec)) return ln;
    const s0 = ln.words[0].start;
    const span = (ln.words[ln.words.length - 1].end - s0) * rhythmScale;
    const room = Math.max(0.1, anchorNext - anchorStart - 0.05);
    const k = (span > room ? room / span : 1) * rhythmScale;
    const words = ln.words.map((w) => ({
      ...w,
      start: r3(anchorStart + (w.start - s0) * k),
      end: r3(anchorStart + (w.end - s0) * k),
    }));
    return { ...ln, words, start: words[0].start, end: words[words.length - 1].end };
  });
  return enforceTimingConstraints(anchored, { durationSec });
}

/* ------------------------------------------------------------------------------------------ */
/* Rushed lines                                                                                */
/* ------------------------------------------------------------------------------------------ */

/** A line sung faster than this per syllable (before its last word) is treated as rushed. */
export const RUSH_SEC_PER_SYLLABLE = 0.1;
/** Pace a rushed line is relaxed towards (still brisk, well inside normal singing). */
export const RELAXED_SEC_PER_SYLLABLE = 0.16;

/**
 * Relaxes "rushed" lines (2026-12-22 report: words fired off in a burst, then the line sat on
 * screen until the next one). A line whose words are packed faster than anyone sings
 * (RUSH_SEC_PER_SYLLABLE) while there is free time before the next line keeps its first word where
 * it is and has its in-line rhythm stretched (same proportions) towards RELAXED_SEC_PER_SYLLABLE,
 * never into the next line. Normal and fast-but-plausible lines (rap) are untouched. Pure.
 */
export function relaxRushedLines<T extends SyncLine>(lines: T[], durationSec: number, gapSec = 0.08): T[] {
  const dur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : Number.POSITIVE_INFINITY;
  let changed = false;
  const out = lines.map((ln, li) => {
    const ws = Array.isArray(ln?.words) ? ln.words : [];
    if (ws.length < 2 || !ws.every((w) => Number.isFinite(w.start) && Number.isFinite(w.end))) return ln;
    const first = ws[0].start;
    const last = ws[ws.length - 1];
    const span = last.start - first;
    const sylBefore = ws.slice(0, -1).reduce((s, w) => s + estimateSyllables(w.text), 0);
    if (span <= 0 || sylBefore < 2 || span / sylBefore >= RUSH_SEC_PER_SYLLABLE) return ln;
    let next = dur;
    for (let k = li + 1; k < lines.length; k++) {
      const s0 = lines[k]?.words?.[0]?.start ?? lines[k]?.start;
      if (Number.isFinite(s0) && s0 > first) {
        next = Math.min(next, s0 as number);
        break;
      }
    }
    const lastNeed = Math.max(0.2, 0.12 * estimateSyllables(last.text));
    const room = next - gapSec - lastNeed - first;
    const target = Math.min(room, sylBefore * RELAXED_SEC_PER_SYLLABLE);
    if (!(target > span * 1.05)) return ln;
    const k = target / span;
    const words = ws.map((w, i) => {
      const s = r3(first + (w.start - first) * k);
      const nextS = i + 1 < ws.length ? first + (ws[i + 1].start - first) * k : next - gapSec;
      const e = r3(Math.min(nextS, Math.max(s + 0.06, first + (w.end - first) * k)));
      return { ...w, start: s, end: Math.max(s + 0.001, e) };
    });
    changed = true;
    return { ...ln, start: words[0].start, end: Math.max(ln.end, words[words.length - 1].end), words };
  });
  return changed ? out : lines;
}
