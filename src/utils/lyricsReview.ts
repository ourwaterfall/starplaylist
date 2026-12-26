/**
 * Lyrics Review agent: the pure decision logic (Dec 2026, the user: "when the lyrics generate the
 * lyrics are always missing words. Add an AI that reviews the whole entire edit then automatically
 * decides what to add to it ... add every missing word and make sure everything's correct ... verify
 * the lyrics video is complete and full").
 *
 * Shared by the server agent loop (src/server/lyricsReview.ts), the browser (re-time + verify + undo)
 * and node:test. No DOM, no network, deterministic.
 *
 *   referenceTokens      the official lyrics as words (repeat marks written out, tags dropped)
 *   diffWithReference    current words vs reference, word by word: missing words (grouped, each with
 *                        the time slot it belongs in), misspelled / wrong words, coverage
 *   planListenWindows    the audio windows to hear again: missing-word slots + singing with no words
 *   applyHeardWords      what a re-listen heard -> safe additions / respellings, every change a Fix
 *   fillFromReference    last resort for reference words nobody heard, only in an anchored slot
 *                        that has singing in it
 *   sanitizeTiming       overlapping / zero-length / out-of-order / past-the-end words fixed
 *   verifyLyrics         the checks the review must pass (coverage, gaps, timing structure)
 *   undoFix / undoFixes  take one change (or all) back
 *
 * Safety rules (never broken): no word is added that was not heard AND is not in the reference,
 * except a reference word in an anchored slot with singing (marked source 'reference'); words of a
 * locked line are never changed unless the run allows it; every change is a Fix with before/after.
 */
import { tokenMatch, alignTokenSequences } from './lyricReconcile';
import { findUncoveredVocalSpans, type Span } from './lyricCoverage';
import { officialLines } from './lyricQuality';
import type { TimingHealth } from './lyricTimingDoctor';

export interface ReviewWord {
  text: string;
  start: number;
  end: number;
  backing?: boolean;
}

export interface ReviewLine {
  id: string;
  text: string;
  start: number;
  end: number;
  words: ReviewWord[];
  section?: string;
  locked?: boolean;
}

export type FixKind = 'add' | 'fix' | 'retime' | 'remove';
export type FixSource = 'heard' | 'heard+reference' | 'reference' | 'timing';

export interface FixWord {
  text: string;
  start: number;
  end: number;
  /** For a respelling: the word it replaced. For a re-time: the old times. */
  beforeText?: string;
  beforeStart?: number;
  beforeEnd?: number;
}

export interface ReviewFix {
  id: string;
  kind: FixKind;
  /** The line the change is in (after the change). */
  lineId: string;
  words: FixWord[];
  /** Where the preview jumps to. */
  at: number;
  source: FixSource;
  round: number;
  /** One short sentence for the live panel. */
  label: string;
  /** The kind of timing problem a fix solved (shown in the change list, e.g. manual lyrics sync). */
  issue?: 'flash' | 'cutoff' | 'stray' | 'overlap' | 'order' | 'duplicate' | 'offset' | 'line-shift' | 'backing' | 'crammed' | 'silent-singing';
}

export interface RefToken {
  text: string;
  line: number;
}

/* --------------------------------------------- helpers --------------------------------------------- */

const r3 = (n: number) => Math.round(n * 1000) / 1000;
export const normWord = (w: string) =>
  String(w || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}']/gu, '')
    .replace(/'/g, '');

/** m:ss.s for the live panel. */
export function fmtTime(sec: number): string {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${m}:${rest < 10 ? '0' : ''}${rest.toFixed(1)}`;
}

/** m:ss for ranges. */
export function fmtClock(sec: number): string {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export interface FlatWord extends ReviewWord {
  li: number;
  wi: number;
  locked: boolean;
}

export function flattenWords(lines: ReadonlyArray<ReviewLine>): FlatWord[] {
  const out: FlatWord[] = [];
  lines.forEach((l, li) => {
    const ws = Array.isArray(l.words) && l.words.length ? l.words : textAsWords(l);
    ws.forEach((w, wi) => {
      if (!w || !String(w.text || '').trim() || !Number.isFinite(w.start)) return;
      out.push({ text: String(w.text), start: Number(w.start), end: Number.isFinite(w.end) ? Number(w.end) : Number(w.start) + 0.2, li, wi, locked: Boolean(l.locked), ...(w.backing ? { backing: true } : {}) });
    });
  });
  return out.sort((a, b) => a.start - b.start || a.li - b.li || a.wi - b.wi);
}

function textAsWords(l: ReviewLine): ReviewWord[] {
  const toks = String(l.text || '').split(/\s+/).filter(Boolean);
  const s = Number(l.start) || 0;
  const e = Math.max(s + 0.1 * toks.length, Number(l.end) || s);
  return toks.map((t, k) => ({ text: t, start: s + ((e - s) * k) / toks.length, end: s + ((e - s) * (k + 1)) / toks.length }));
}

export function cloneLines<T extends ReviewLine>(lines: ReadonlyArray<T>): T[] {
  return lines.map((l) => ({ ...l, words: (l.words || []).map((w) => ({ ...w })) }));
}

function refreshLine(l: ReviewLine): void {
  l.words.sort((a, b) => a.start - b.start);
  if (!l.words.length) return;
  l.text = l.words.map((w) => w.text).join(' ');
  l.start = r3(Math.min(...l.words.map((w) => w.start)));
  l.end = r3(Math.max(...l.words.map((w) => w.end)));
}

/* -------------------------------------------- reference -------------------------------------------- */

/** The official lyrics as words in sung order (repeat marks written out, tags / headers dropped). */
export function referenceTokens(text: string | null | undefined): RefToken[] {
  const lines = officialLines(text || '');
  const out: RefToken[] = [];
  lines.forEach((line, li) => {
    for (const t of line.split(/\s+/).filter(Boolean)) out.push({ text: t, line: li });
  });
  return out;
}

export interface MissingGroup {
  /** Reference token range (inclusive). */
  refFrom: number;
  refTo: number;
  words: string[];
  /** Flat indexes of the words around the slot (-1 / flat.length at the clip edges). */
  prevFlat: number;
  nextFlat: number;
  /** The time slot the words belong in. */
  start: number;
  end: number;
  /** At the clip's edge (before the first / after the last matched word): only added when heard. */
  edge: boolean;
}

export interface WordIssue {
  flat: number;
  have: string;
  ref: string;
  refIndex: number;
  /** 'respell': sounds alike, written differently. 'wrong': a different word. */
  kind: 'respell' | 'wrong';
}

export interface ReferenceDiff {
  usable: boolean;
  /** Share of current words matched to the reference. */
  matchedShare: number;
  /** Reference words in the clip's span (first..last matched) and how many of them are present. */
  refInSpan: number;
  presentInSpan: number;
  /** 0..1 presentInSpan / refInSpan (1 when no reference). */
  coverage: number;
  missing: MissingGroup[];
  issues: WordIssue[];
  /** Current words the reference does not have (ad-libs, or wrong extras). */
  extra: number[];
  span: { from: number; to: number } | null;
}

/**
 * Current words vs the reference, word by word (fuzzy, sound-alike aware, semi-global: the clip is
 * any part of the song). Reference words inside the matched span with no current word are missing,
 * grouped by the slot they belong in; up to the rest of the first / last line at the edges.
 */
export function diffWithReference(lines: ReadonlyArray<ReviewLine>, ref: ReadonlyArray<RefToken>, durationSec: number): ReferenceDiff {
  const flat = flattenWords(lines);
  const empty: ReferenceDiff = { usable: false, matchedShare: 0, refInSpan: 0, presentInSpan: 0, coverage: 1, missing: [], issues: [], extra: [], span: null };
  if (!ref.length) return empty;
  if (!flat.length) {
    return { ...empty, usable: true, refInSpan: ref.length, coverage: 0, missing: [{ refFrom: 0, refTo: ref.length - 1, words: ref.map((r) => r.text), prevFlat: -1, nextFlat: 0, start: 0, end: durationSec, edge: true }], span: { from: 0, to: ref.length - 1 } };
  }
  const ops = bestAlignment(flat.map((w) => w.text), ref);
  const refToFlat = new Map<number, number>();
  const flatMatched = new Set<number>();
  const issues: WordIssue[] = [];
  let matched = 0;
  for (const op of ops as Array<{ a: number; r: number; sim?: number; part?: string }>) {
    if (op.a < 0 || op.r < 0) continue;
    const sim = op.sim ?? 1;
    if (!refToFlat.has(op.r)) refToFlat.set(op.r, op.a);
    flatMatched.add(op.a);
    if (sim > 0) matched++;
    if (op.part) continue;
    const have = flat[op.a].text;
    const want = ref[op.r].text;
    if (normWord(have) !== normWord(want)) issues.push({ flat: op.a, have, ref: want, refIndex: op.r, kind: sim > 0 ? 'respell' : 'wrong' });
  }
  const matchedShare = matched / flat.length;
  const usable = matchedShare >= 0.35 && refToFlat.size >= Math.min(4, ref.length);
  if (!usable) return { ...empty, matchedShare };
  const refIdx = Array.from(refToFlat.keys()).sort((a, b) => a - b);
  let from = refIdx[0];
  let to = refIdx[refIdx.length - 1];
  // the rest of the first / last line counts as the clip's edge
  const edgeFrom = from > 0 && ref[from - 1].line === ref[from].line ? ref.findIndex((r) => r.line === ref[from].line) : from;
  let edgeTo = to;
  while (edgeTo + 1 < ref.length && ref[edgeTo + 1].line === ref[to].line) edgeTo++;
  const missing: MissingGroup[] = [];
  const prevMatched = (r: number) => {
    for (let k = r - 1; k >= 0; k--) if (refToFlat.has(k)) return refToFlat.get(k)!;
    return -1;
  };
  const nextMatched = (r: number) => {
    for (let k = r + 1; k < ref.length; k++) if (refToFlat.has(k)) return refToFlat.get(k)!;
    return flat.length;
  };
  let presentInSpan = 0;
  for (let r = from; r <= to; r++) if (refToFlat.has(r)) presentInSpan++;
  for (let r = edgeFrom; r <= edgeTo; r++) {
    if (refToFlat.has(r)) continue;
    let q = r;
    while (q + 1 <= edgeTo && !refToFlat.has(q + 1)) q++;
    const prevFlat = prevMatched(r);
    const nextFlat = nextMatched(q);
    const start = prevFlat >= 0 ? flat[prevFlat].end : Math.max(0, (flat[0]?.start ?? 0) - 0.4 * (q - r + 1) - 1);
    const end = nextFlat < flat.length ? flat[nextFlat].start : Math.min(durationSec, flat[flat.length - 1].end + 0.4 * (q - r + 1) + 1);
    const g: MissingGroup = { refFrom: r, refTo: q, words: ref.slice(r, q + 1).map((x) => x.text), prevFlat, nextFlat, start: r3(Math.min(start, end)), end: r3(Math.max(start, end)), edge: r < from || q > to };
    missing.push(g.edge ? g : placeRepeatedGroup(g, ref, refToFlat, flat));
    r = q;
  }
  const extra = flat.map((_, i) => i).filter((i) => !flatMatched.has(i));
  const refInSpan = to - from + 1;
  return { usable, matchedShare, refInSpan, presentInSpan, coverage: refInSpan ? presentInSpan / refInSpan : 1, missing, issues, extra, span: { from, to } };
}

/**
 * A missing run that repeats the words right before / after it (one of three identical chorus lines
 * dropped) could be any of the copies by text alone. The copy whose slot is the widest stretch of
 * time with no words is the one that was dropped.
 */
function placeRepeatedGroup(g: MissingGroup, ref: ReadonlyArray<RefToken>, refToFlat: Map<number, number>, flat: ReadonlyArray<ReviewWord>): MissingGroup {
  const L = g.refTo - g.refFrom + 1;
  const key = (from: number) => ref.slice(from, from + L).map((t) => normWord(t.text)).join(' ');
  const want = key(g.refFrom);
  const slotOf = (prevRef: number, nextRef: number) => {
    const pf = refToFlat.get(prevRef);
    const nf = refToFlat.get(nextRef);
    if (pf === undefined || nf === undefined) return null;
    return { prevFlat: pf, nextFlat: nf, start: flat[pf].end, end: flat[nf].start };
  };
  let best = { refFrom: g.refFrom, prevFlat: g.prevFlat, nextFlat: g.nextFlat, start: g.start, end: g.end };
  const consider = (refFrom: number, slot: ReturnType<typeof slotOf>) => {
    if (slot && slot.end - slot.start > best.end - best.start + 0.25) best = { refFrom, ...slot };
  };
  // earlier copies: the words matched to them move one copy later
  for (let p = g.refFrom - L; p >= 1 && key(p) === want; p -= L) {
    let contiguous = true;
    for (let k = p; k < g.refFrom; k++) if (!refToFlat.has(k)) contiguous = false;
    if (!contiguous) break;
    consider(p, slotOf(p - 1, p));
  }
  // later copies: the words matched to them move one copy earlier
  for (let p = g.refFrom + L; p + L < ref.length && key(p) === want; p += L) {
    let contiguous = true;
    for (let k = g.refTo + 1; k < p + L; k++) if (!refToFlat.has(k)) contiguous = false;
    if (!contiguous) break;
    consider(p, slotOf(p + L - 1, p + L));
  }
  if (best.refFrom === g.refFrom) return g;
  return { ...g, refFrom: best.refFrom, refTo: best.refFrom + L - 1, words: ref.slice(best.refFrom, best.refFrom + L).map((x) => x.text), prevFlat: best.prevFlat, nextFlat: best.nextFlat, start: r3(best.start), end: r3(best.end) };
}

type Op = { a: number; r: number; sim?: number; part?: string };

/**
 * Word alignment of the current words onto the reference. With repeated words ("you" ends two lines,
 * a chorus line sung three times) several alignments score the same and the aligner's tie-break puts
 * the gap anywhere ("you no matter how far" + "go" instead of the line "no matter how far you go").
 * Both tie-breaks are tried (forward, and on the reversed sequences) and the one whose missing words
 * fall in fewer runs that follow the official line breaks wins.
 */
function bestAlignment(words: string[], ref: ReadonlyArray<RefToken>): Op[] {
  const refText = ref.map((r) => r.text);
  const fwd = alignTokenSequences(words, refText, undefined, { fuzzy: true }).ops as Op[];
  const n = words.length;
  const m = refText.length;
  const rev = (alignTokenSequences(words.slice().reverse(), refText.slice().reverse(), undefined, { fuzzy: true }).ops as Op[])
    .map((o) => ({ ...o, a: o.a < 0 ? -1 : n - 1 - o.a, r: o.r < 0 ? -1 : m - 1 - o.r }))
    .reverse();
  const score = (ops: Op[]) => {
    const hit = new Set(ops.filter((o) => o.a >= 0 && o.r >= 0).map((o) => o.r));
    const idx = Array.from(hit).sort((x, y) => x - y);
    if (!idx.length) return { matched: 0, cost: Infinity };
    let runs = 0;
    let aligned = 0;
    for (let r = idx[0]; r <= idx[idx.length - 1]; r++) {
      if (hit.has(r)) continue;
      let q = r;
      while (q + 1 <= idx[idx.length - 1] && !hit.has(q + 1)) q++;
      runs++;
      if (r === 0 || ref[r - 1].line !== ref[r].line) aligned++;
      if (q + 1 >= m || ref[q + 1].line !== ref[q].line) aligned++;
      r = q;
    }
    return { matched: hit.size, cost: runs * 2 - aligned };
  };
  const a = score(fwd);
  const b = score(rev);
  if (b.matched > a.matched || (b.matched === a.matched && b.cost < a.cost)) return rev;
  return fwd;
}

/* ------------------------------------------ listen windows ------------------------------------------ */

export interface ListenWindow {
  start: number;
  end: number;
  /** Why this window is heard again (for the live panel). */
  reason: 'missing' | 'gap' | 'check';
  /** Reference words expected in it (missing ones), for the prompt. */
  expected: string[];
  /** Missing groups inside the window. */
  groups: MissingGroup[];
}

/** Singing with no word on it (word level, so a missing half line counts). */
export function vocalGaps(lines: ReadonlyArray<ReviewLine>, vocalPhrases: ReadonlyArray<Span> | undefined, durationSec: number, maxSpans = 16): Span[] {
  if (!vocalPhrases?.length) return [];
  const wordSpans = flattenWords(lines).map((w) => ({ start: w.start, end: w.end }));
  return findUncoveredVocalSpans(wordSpans, vocalPhrases, durationSec, { pad: 0.3, joinGap: 1.5, minVocalSec: 0.9, context: 0, maxSpans, maxSpanSec: 30 });
}

/**
 * Windows to hear again: each missing slot (padded), each stretch of singing with no words, merged
 * when they touch, at most `maxSec` long (longer ones are split), at most `maxWindows`.
 */
export function planListenWindows(p: { missing: ReadonlyArray<MissingGroup>; gaps: ReadonlyArray<Span>; extra?: ReadonlyArray<Span & { expected?: string[] }>; durationSec: number; pad?: number; maxSec?: number; maxWindows?: number }): ListenWindow[] {
  const pad = p.pad ?? 0.8;
  const maxSec = p.maxSec ?? 24;
  const dur = Math.max(0, p.durationSec);
  const raw: ListenWindow[] = [];
  for (const g of p.missing) {
    const need = Math.max(0.5, g.words.length * 0.25);
    const mid = (g.start + g.end) / 2;
    let s = Math.min(g.start, mid - need / 2) - pad;
    let e = Math.max(g.end, mid + need / 2) + pad;
    s = Math.max(0, s);
    e = Math.min(dur, e);
    if (e - s < 0.4) continue;
    raw.push({ start: s, end: e, reason: 'missing', expected: [...g.words], groups: [g] });
  }
  for (const s of p.gaps) raw.push({ start: Math.max(0, s.start - pad), end: Math.min(dur, s.end + pad), reason: 'gap', expected: [], groups: [] });
  for (const s of p.extra || []) raw.push({ start: Math.max(0, s.start - pad), end: Math.min(dur, s.end + pad), reason: 'check', expected: [...(s.expected || [])], groups: [] });
  raw.sort((a, b) => a.start - b.start);
  const merged: ListenWindow[] = [];
  for (const w of raw) {
    const last = merged[merged.length - 1];
    if (last && w.start <= last.end + 0.3 && Math.max(last.end, w.end) - last.start <= maxSec) {
      last.end = Math.max(last.end, w.end);
      last.expected.push(...w.expected);
      last.groups.push(...w.groups);
      if (last.reason !== 'missing' && w.reason === 'missing') last.reason = 'missing';
    } else merged.push({ ...w, expected: [...w.expected], groups: [...w.groups] });
  }
  const out: ListenWindow[] = [];
  for (const w of merged) {
    if (w.end - w.start <= maxSec) {
      out.push(w);
      continue;
    }
    // long stretch (a whole verse with no words): consecutive pieces with a little overlap
    const n = Math.ceil((w.end - w.start) / (maxSec - 1));
    const step = (w.end - w.start) / n;
    for (let k = 0; k < n; k++) {
      const s = w.start + k * step;
      const e = Math.min(w.end, s + step + 1);
      out.push({ start: s, end: e, reason: w.reason, expected: w.groups.filter((g) => g.end > s && g.start < e).flatMap((g) => g.words), groups: w.groups.filter((g) => g.end > s && g.start < e) });
    }
  }
  return out.slice(0, p.maxWindows ?? 24).map((w) => ({ ...w, start: r3(w.start), end: r3(w.end) }));
}

/* ------------------------------------------ apply heard words ------------------------------------------ */

let fixSeq = 0;
export const newFixId = () => `fix-${Date.now().toString(36)}-${(fixSeq++).toString(36)}`;
let lineSeq = 0;
const newLineId = () => `review-${Date.now().toString(36)}-${(lineSeq++).toString(36)}`;

export interface ApplyOptions {
  durationSec: number;
  round: number;
  /** Reference tokens (sung order) when known and usable. */
  ref?: ReadonlyArray<RefToken> | null;
  /** Change words in locked lines too (default false). */
  includeLocked?: boolean;
}

export interface ApplyResult<T extends ReviewLine> {
  lines: Array<T | ReviewLine>;
  fixes: ReviewFix[];
  /** Heard words that were not used and why (for the log). */
  skipped: Array<{ text: string; start: number; why: string }>;
}

/**
 * What a re-listen of one window heard -> changes:
 *  1. heard words the lyrics lack (aligned in order, so a word sung twice is added twice): added on
 *     their heard time. With a usable reference a heard word must be a reference word expected in
 *     this window (it is then written in the official spelling), or part of a 2+ word run sung in a
 *     stretch the reference has nothing for (ad-libs / a repeat the sheet writes once).
 *  2. a current word that the reference spells otherwise and the re-listen heard the reference way
 *     at the same moment: respelled.
 * Locked lines are never touched (unless includeLocked).
 */
export function applyHeardWords<T extends ReviewLine>(linesIn: ReadonlyArray<T>, win: ListenWindow, heardIn: ReadonlyArray<ReviewWord>, opts: ApplyOptions): ApplyResult<T> {
  const lines: Array<T | ReviewLine> = cloneLines(linesIn);
  const fixes: ReviewFix[] = [];
  const skipped: ApplyResult<T>['skipped'] = [];
  const dur = Math.max(0.5, opts.durationSec);
  const heard = heardIn
    .filter((w) => w && String(w.text || '').trim() && Number.isFinite(w.start) && w.start >= win.start - 0.3 && w.start <= win.end + 0.3 && w.start < dur)
    .map((w) => ({ text: String(w.text).trim(), start: r3(Math.max(0, w.start)), end: r3(Math.min(dur, Math.max(w.end, w.start + 0.08))) }))
    .sort((a, b) => a.start - b.start);
  if (!heard.length) return { lines, fixes, skipped };
  const locked = (l: ReviewLine | undefined) => Boolean(l?.locked) && !opts.includeLocked;
  const ref = opts.ref && opts.ref.length ? opts.ref : null;

  // 1. respell current words the re-listen heard the reference way
  if (ref) {
    const diff = diffWithReference(lines, ref, dur);
    if (diff.usable) {
      const flat = flattenWords(lines);
      for (const iss of diff.issues) {
        const w = flat[iss.flat];
        if (!w || w.start < win.start - 0.3 || w.start > win.end + 0.3) continue;
        const line = lines[w.li];
        if (locked(line)) continue;
        const h = heard.find((x) => Math.abs(x.start - w.start) <= 0.4 && tokenMatch(x.text, iss.ref) >= 0.75);
        if (!h || tokenMatch(h.text, iss.ref) < tokenMatch(h.text, iss.have)) continue;
        const word = line.words[w.wi];
        if (!word) continue;
        const before = word.text;
        word.text = keepCase(before, iss.ref);
        refreshLine(line);
        fixes.push({ id: newFixId(), kind: 'fix', lineId: line.id, words: [{ text: word.text, start: word.start, end: word.end, beforeText: before }], at: word.start, source: 'heard+reference', round: opts.round, label: `Fixed "${before}" → "${word.text}" at ${fmtTime(word.start)}` });
      }
    }
  }

  // 2. heard words the lyrics do not have yet
  const cand = heardNotPresent(flattenWords(lines), heard, win);
  if (!cand.length) return { lines, fixes, skipped };
  // expected reference words in this window, in order (consumed as they are matched)
  const expected = win.groups.flatMap((g) => g.words.map((text, k) => ({ text, g, k, refLine: ref?.[g.refFrom + k]?.line })));
  let ei = 0;
  const toAdd: Array<ReviewWord & { source: FixSource; refLine?: number }> = [];
  const unexplained: ReviewWord[] = [];
  for (const w of cand) {
    let hit = -1;
    for (let k = ei; k < expected.length && k < ei + 6; k++) {
      if (tokenMatch(w.text, expected[k].text) >= 0.6) {
        hit = k;
        break;
      }
    }
    if (hit >= 0) {
      toAdd.push({ text: keepCase(w.text, expected[hit].text), start: w.start, end: w.end, source: 'heard+reference', refLine: expected[hit].refLine });
      ei = hit + 1;
    } else if (!ref) toAdd.push({ ...w, source: 'heard' });
    else unexplained.push(w);
  }
  // with a reference, heard words it does not have: only as a run of 2+ in a stretch with no expected
  // reference word (an ad-lib, a repeat the sheet wrote once); never a lone word
  if (ref && unexplained.length) {
    const runs: ReviewWord[][] = [];
    for (const w of unexplained) {
      const r = runs[runs.length - 1];
      if (r && w.start - r[r.length - 1].end < 1.0) r.push(w);
      else runs.push([w]);
    }
    for (const r of runs) {
      const s = r[0].start;
      const e = r[r.length - 1].end;
      const clashes = win.groups.some((g) => g.end > s - 0.2 && g.start < e + 0.2);
      if (r.length >= 2 && !clashes) for (const w of r) toAdd.push({ ...w, source: 'heard' });
      else for (const w of r) skipped.push({ text: w.text, start: w.start, why: r.length < 2 ? 'a lone heard word that is not in the official lyrics' : 'heard where official words are expected' });
    }
  }
  if (!toAdd.length) return { lines, fixes, skipped };
  const added = insertReviewWords(lines, toAdd, dur, opts.includeLocked);
  for (const s of added.skipped) skipped.push(s);
  // one fix per run of consecutive added words in one line (e.g. "baby I")
  for (const grp of groupAdded(added.placed)) {
    fixes.push({
      id: newFixId(),
      kind: 'add',
      lineId: grp.lineId,
      words: grp.words.map((w) => ({ text: w.text, start: w.start, end: w.end })),
      at: grp.words[0].start,
      source: grp.source,
      round: opts.round,
      label: `Added "${grp.words.map((w) => w.text).join(' ')}" at ${fmtTime(grp.words[0].start)}${grp.source === 'heard' && ref ? ' (heard, not in the official lyrics)' : ''}`,
    });
  }
  return { lines: added.lines as Array<T | ReviewLine>, fixes, skipped };
}

/**
 * Heard words the lyrics do not have: the heard words of a window lined up in order with the current
 * words of the SAME window (time-aware: a word only counts as already there when it is within 1.5 s;
 * the same words sung in the line before - "baby I ... baby I" - must not hide a missing repeat).
 */
export function heardNotPresent(flat: ReadonlyArray<ReviewWord>, heard: ReadonlyArray<ReviewWord>, win: { start: number; end: number }): ReviewWord[] {
  const have = flat.filter((w) => w.start >= win.start - 0.3 && w.start <= win.end + 0.3);
  const n = heard.length;
  const m = have.length;
  const eq = (i: number, j: number) => Math.abs(heard[i].start - have[j].start) <= 1.5 && tokenMatch(heard[i].text, have[j].text) >= 0.7;
  // longest common subsequence (in order)
  const L: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = eq(i, j) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const matched = new Set<number>();
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (eq(i, j) && L[i][j] === L[i + 1][j + 1] + 1) {
      matched.add(i);
      i++;
      j++;
    } else if (L[i + 1][j] >= L[i][j + 1]) i++;
    else j++;
  }
  return heard.filter((w, i) => !matched.has(i) && !have.some((x) => Math.abs(x.start - w.start) <= 0.6 && tokenMatch(x.text, w.text) >= 0.7));
}

function keepCase(heard: string, want: string): string {
  // the reference spelling, with a capital first letter when the replaced / heard word had one at a line start
  if (/^[A-Z]/.test(heard) && /^[a-z]/.test(want)) return want.charAt(0).toUpperCase() + want.slice(1);
  return want;
}

interface Placed {
  lineId: string;
  text: string;
  start: number;
  end: number;
  source: FixSource;
}

/**
 * Inserts words on their times: inside a line's span (between its first and last word) the word joins
 * that line; one or two words right at a line's edge finish it; other runs become new lines. A word
 * held over the new word's start is shortened so words never overlap. Locked lines are left alone.
 */
export function insertReviewWords(linesIn: Array<ReviewLine>, add: ReadonlyArray<ReviewWord & { source?: FixSource; refLine?: number }>, durationSec: number, includeLocked = false): { lines: ReviewLine[]; placed: Placed[]; skipped: Array<{ text: string; start: number; why: string }> } {
  const lines = linesIn;
  const placed: Placed[] = [];
  const skipped: Array<{ text: string; start: number; why: string }> = [];
  const isLocked = (l: ReviewLine) => Boolean(l.locked) && !includeLocked;
  const leftover: Array<ReviewWord & { source: FixSource; refLine?: number }> = [];
  for (const raw of add.slice().sort((a, b) => a.start - b.start)) {
    const w = { text: raw.text, start: r3(Math.max(0, raw.start)), end: r3(Math.min(durationSec, Math.max(raw.end, raw.start + 0.1))) };
    if (w.start >= durationSec) continue;
    const host = lines.find((l) => l.words.length && w.start > l.words[0].start && w.start < l.words[l.words.length - 1].end);
    if (host && isLocked(host)) {
      skipped.push({ text: w.text, start: w.start, why: 'inside a locked line' });
      continue;
    }
    for (const l of lines) {
      if (isLocked(l)) continue;
      for (const x of l.words) if (x.start < w.start && x.end > w.start) x.end = r3(Math.max(x.start + 0.06, w.start - 0.01));
    }
    if (host) {
      // the next word must not be covered by the new one
      const next = host.words.find((x) => x.start > w.start);
      if (next && w.end > next.start) w.end = r3(Math.max(w.start + 0.06, next.start - 0.01));
      host.words.push(w);
      refreshLine(host);
      placed.push({ lineId: host.id, ...w, source: raw.source || 'heard' });
    } else leftover.push({ ...w, source: raw.source || 'heard', ...(raw.refLine !== undefined ? { refLine: raw.refLine } : {}) });
  }
  // new lines follow the official line breaks when the words are official words, else pauses
  const runs: Array<Array<ReviewWord & { source: FixSource; refLine?: number }>> = [];
  for (const w of leftover) {
    const r = runs[runs.length - 1];
    const last = r?.[r.length - 1];
    const sameRefLine = last && (last.refLine === undefined || w.refLine === undefined || last.refLine === w.refLine);
    const knownBreak = last && last.refLine !== undefined && w.refLine !== undefined;
    if (r && sameRefLine && w.start - last!.end <= (knownBreak ? 2.5 : 0.9) && (knownBreak || r.length < 10)) r.push(w);
    else runs.push([w]);
  }
  for (const r of runs) {
    if (r.length <= 2) {
      const a = r[0];
      const z = r[r.length - 1];
      const edge = lines.find((l) => !isLocked(l) && l.words.length && ((a.start - l.words[l.words.length - 1].end <= 0.45 && a.start >= l.words[l.words.length - 1].start) || (l.words[0].start - z.end <= 0.45 && z.start <= l.words[0].start)));
      if (edge) {
        for (const w of r) {
          const next = edge.words.find((x) => x.start > w.start);
          if (next && w.end > next.start) w.end = r3(Math.max(w.start + 0.06, next.start - 0.01));
          edge.words.push({ text: w.text, start: w.start, end: w.end });
          placed.push({ lineId: edge.id, text: w.text, start: w.start, end: w.end, source: w.source });
        }
        refreshLine(edge);
        continue;
      }
    }
    const line: ReviewLine = { id: newLineId(), text: r.map((x) => x.text).join(' '), start: r[0].start, end: r[r.length - 1].end, words: r.map((x) => ({ text: x.text, start: x.start, end: x.end })) };
    // words of the new line never overlap each other
    for (let k = 0; k + 1 < line.words.length; k++) if (line.words[k].end > line.words[k + 1].start) line.words[k].end = r3(Math.max(line.words[k].start + 0.06, line.words[k + 1].start - 0.01));
    refreshLine(line);
    lines.push(line);
    for (const w of r) placed.push({ lineId: line.id, text: w.text, start: w.start, end: line.words.find((x) => x.start === w.start)?.end ?? w.end, source: w.source });
  }
  lines.sort((a, b) => a.start - b.start);
  return { lines, placed, skipped };
}

function groupAdded(placed: Placed[]): Array<{ lineId: string; source: FixSource; words: Placed[] }> {
  const out: Array<{ lineId: string; source: FixSource; words: Placed[] }> = [];
  for (const p of placed.slice().sort((a, b) => a.start - b.start)) {
    const g = out[out.length - 1];
    if (g && g.lineId === p.lineId && g.source === p.source && p.start - g.words[g.words.length - 1].end < 2.5) g.words.push(p);
    else out.push({ lineId: p.lineId, source: p.source, words: [p] });
  }
  return out;
}

/* -------------------------------------- reference-only fill -------------------------------------- */

/** Seconds of `phrases` inside [a, b]. */
function vocalSecondsIn(phrases: ReadonlyArray<Span> | undefined, a: number, b: number): number {
  let v = 0;
  for (const p of phrases || []) v += Math.max(0, Math.min(p.end, b) - Math.max(p.start, a));
  return v;
}

/**
 * Last resort for reference words no re-listen heard: only a group with a matched word on BOTH sides
 * (the position is certain), in a slot with room (~0.12 s a word, a long held word before it may give
 * up its tail) and singing in it (when the audio analysis is known). Marked source 'reference'.
 */
export function fillFromReference<T extends ReviewLine>(linesIn: ReadonlyArray<T>, ref: ReadonlyArray<RefToken>, opts: ApplyOptions & { vocalPhrases?: ReadonlyArray<Span>; maxWordsPerGroup?: number }): ApplyResult<T> {
  const lines: Array<T | ReviewLine> = cloneLines(linesIn);
  const fixes: ReviewFix[] = [];
  const skipped: ApplyResult<T>['skipped'] = [];
  const dur = Math.max(0.5, opts.durationSec);
  const diff = diffWithReference(lines, ref, dur);
  if (!diff.usable) return { lines, fixes, skipped };
  const flat = flattenWords(lines);
  // word objects up front: inserting re-sorts a line's words, so (li, wi) go stale; objects do not
  const wordObj = flat.map((f) => lines[f.li].words[f.wi]);
  const maxN = opts.maxWordsPerGroup ?? 4;
  for (const g of diff.missing) {
    if (g.edge || g.prevFlat < 0 || g.nextFlat >= flat.length) continue;
    const n = g.words.length;
    if (n > maxN) {
      skipped.push({ text: g.words.join(' '), start: g.start, why: `${n} official words in one place were not heard: left for you to check` });
      continue;
    }
    const prevW = flat[g.prevFlat];
    const nextW = flat[g.nextFlat];
    const prevLine = lines[prevW.li];
    const nextLine = lines[nextW.li];
    // the words join the line their official line continues; a whole official line becomes a line
    const samePrev = g.refFrom > 0 && ref[g.refFrom - 1].line === ref[g.refFrom].line;
    const sameNext = g.refTo + 1 < ref.length && ref[g.refTo + 1].line === ref[g.refTo].line;
    let hostLine: ReviewLine | null = samePrev ? prevLine : sameNext ? nextLine : null;
    if (!hostLine && n > 2) {
      // a whole official line nobody heard is never written in from the sheet alone
      skipped.push({ text: g.words.join(' '), start: g.start, why: 'a whole line nobody heard: left for you to check' });
      continue;
    }
    if ((prevLine.locked || nextLine.locked) && !opts.includeLocked) {
      skipped.push({ text: g.words.join(' '), start: g.start, why: 'next to a locked line' });
      continue;
    }
    const prevWord = wordObj[g.prevFlat];
    let a = prevWord.end;
    const b = wordObj[g.nextFlat].start;
    const need = 0.12 * n;
    // a long held word before the slot gives up its tail
    if (b - a < need && prevWord.end - prevWord.start > need + 0.25) a = Math.max(prevWord.start + 0.2, b - need);
    if (b - a < need * 0.8) {
      skipped.push({ text: g.words.join(' '), start: a, why: 'no room between the words around it' });
      continue;
    }
    if (opts.vocalPhrases?.length && vocalSecondsIn(opts.vocalPhrases, a - 0.1, b + 0.1) < Math.min(0.15, (b - a) * 0.3)) {
      skipped.push({ text: g.words.join(' '), start: a, why: 'no singing where it would go' });
      continue;
    }
    // at most ~0.45 s a word, right after the previous word
    const span = Math.min(b - a, Math.max(need, 0.45 * n));
    prevWord.end = r3(Math.min(prevWord.end, a));
    const step = span / n;
    const words = g.words.map((text, k) => ({ text, start: r3(a + step * k + 0.005), end: r3(a + step * (k + 1) - 0.005) }));
    if (!hostLine) {
      hostLine = { id: newLineId(), text: '', start: words[0].start, end: words[words.length - 1].end, words: [] };
      lines.push(hostLine);
    }
    hostLine.words.push(...words);
    refreshLine(hostLine);
    refreshLine(prevLine);
    fixes.push({ id: newFixId(), kind: 'add', lineId: hostLine.id, words: words.map((w) => ({ ...w })), at: words[0].start, source: 'reference', round: opts.round, label: `Added "${g.words.join(' ')}" at ${fmtTime(words[0].start)} (official lyrics; sung too softly to transcribe)` });
  }
  lines.sort((a, b) => a.start - b.start);
  return { lines, fixes, skipped };
}

/* ---------------------------------------------- timing ---------------------------------------------- */

/**
 * Structural timing repair (minimal moves): words in order, at least 40 ms long, never overlapping the
 * next word, inside [0, duration]; each line's span follows its words; empty lines dropped. Locked
 * lines keep their words unless includeLocked. Every moved word is reported in one 'retime' fix.
 */
export function sanitizeTiming<T extends ReviewLine>(linesIn: ReadonlyArray<T>, durationSec: number, round: number, includeLocked = false): { lines: Array<T | ReviewLine>; fixes: ReviewFix[] } {
  const dur = Math.max(0.5, durationSec);
  const lines = cloneLines(linesIn).filter((l) => l.words.length || String(l.text || '').trim());
  for (const l of lines) l.words = l.words.filter((w) => String(w.text || '').trim());
  const moved: Array<FixWord & { lineId: string }> = [];
  const flat = lines.flatMap((l) => l.words.map((w) => ({ l, w }))).sort((x, y) => x.w.start - y.w.start);
  for (let k = 0; k < flat.length; k++) {
    const { l, w } = flat[k];
    if (l.locked && !includeLocked) continue;
    const s0 = w.start;
    const e0 = w.end;
    let s = Number.isFinite(w.start) ? w.start : k > 0 ? flat[k - 1].w.end : 0;
    let e = Number.isFinite(w.end) ? w.end : s + 0.2;
    s = Math.min(Math.max(0, s), dur - 0.05);
    const next = flat[k + 1]?.w;
    if (next && e > next.start && next.start > s + 0.04) e = next.start - 0.005;
    e = Math.min(dur, Math.max(e, s + 0.04));
    if (e > dur) e = dur;
    if (Math.abs(s - s0) > 0.0005 || Math.abs(e - e0) > 0.0005 || !Number.isFinite(s0) || !Number.isFinite(e0)) {
      w.start = r3(s);
      w.end = r3(e);
      moved.push({ lineId: l.id, text: w.text, start: w.start, end: w.end, beforeStart: s0, beforeEnd: e0 });
    }
  }
  const out = lines.filter((l) => l.words.length).map((l) => {
    refreshLine(l);
    return l;
  });
  out.sort((a, b) => a.start - b.start);
  const fixes: ReviewFix[] = [];
  if (moved.length) {
    const byLine = new Map<string, FixWord[]>();
    for (const m of moved) byLine.set(m.lineId, [...(byLine.get(m.lineId) || []), { text: m.text, start: m.start, end: m.end, beforeStart: m.beforeStart, beforeEnd: m.beforeEnd }]);
    for (const [lineId, ws] of byLine) {
      fixes.push({ id: newFixId(), kind: 'retime', lineId, words: ws, at: ws[0].start, source: 'timing', round, label: `Re-timed ${ws.length} ${ws.length === 1 ? 'word' : 'words'} at ${fmtTime(ws[0].start)} (overlapping / zero-length / past the end)` });
    }
  }
  return { lines: out, fixes };
}

/* ---------------------------------------------- verify ---------------------------------------------- */

export interface VerifyReport {
  ok: boolean;
  /** 0..1 reference words present in order (null: no usable reference). */
  completeness: number | null;
  missingWords: number;
  missingSamples: string[];
  /** Words written differently from the official lyrics. */
  differing: number;
  /** Singing with no word on it. */
  uncoveredVocal: Span[];
  /** The lyrics stop while the audio still has singing (seconds of singing after the last word). */
  endsEarlySec: number;
  overlaps: number;
  zeroLength: number;
  outOfOrder: number;
  pastEnd: number;
  longLines: number;
  /** 0..1 how much of the timing sits on singing and looks plausible. */
  timingConfidence: number;
  totalWords: number;
  problems: string[];
}

export function verifyLyrics(lines: ReadonlyArray<ReviewLine>, p: { ref?: ReadonlyArray<RefToken> | null; vocalPhrases?: ReadonlyArray<Span>; durationSec: number }): VerifyReport {
  const dur = Math.max(0.5, p.durationSec);
  const flat = flattenWords(lines);
  let overlaps = 0;
  let zeroLength = 0;
  let outOfOrder = 0;
  let pastEnd = 0;
  let longLines = 0;
  for (let i = 0; i < flat.length; i++) {
    const w = flat[i];
    if (!(w.end - w.start >= 0.02)) zeroLength++;
    if (w.end > dur + 0.01 || w.start < -0.001) pastEnd++;
    if (i + 1 < flat.length && w.end > flat[i + 1].start + 0.01) overlaps++;
  }
  for (const l of lines) {
    const ws = l.words || [];
    for (let k = 1; k < ws.length; k++) if (ws[k].start < ws[k - 1].start - 0.001) outOfOrder++;
    if (l.end - l.start > Math.min(dur, 30) + 0.01) longLines++;
  }
  let completeness: number | null = null;
  let missingWords = 0;
  const missingSamples: string[] = [];
  let differing = 0;
  if (p.ref && p.ref.length) {
    const d = diffWithReference(lines, p.ref, dur);
    if (d.usable) {
      completeness = d.coverage;
      differing = d.issues.length;
      const inner = d.missing.filter((g) => !g.edge);
      missingWords = inner.reduce((n, g) => n + g.words.length, 0);
      for (const g of inner.slice(0, 5)) missingSamples.push(`"${g.words.join(' ')}" near ${fmtTime(g.start)}`);
    }
  }
  const uncoveredVocal = vocalGaps(lines, p.vocalPhrases, dur);
  const lastEnd = flat.length ? Math.max(...flat.map((w) => w.end)) : 0;
  const endsEarlySec = p.vocalPhrases?.length ? vocalSecondsIn(p.vocalPhrases, lastEnd + 0.5, dur) : 0;
  // timing confidence: words of plausible length, sitting on singing when the audio analysis is known
  let good = 0;
  for (const w of flat) {
    const len = w.end - w.start;
    const plausible = len >= 0.04 && len <= 4;
    const onVocal = p.vocalPhrases?.length ? vocalSecondsIn(p.vocalPhrases, w.start - 0.25, w.end + 0.25) > 0 : true;
    if (plausible && onVocal) good++;
  }
  const timingConfidence = flat.length ? good / flat.length : 0;
  const problems: string[] = [];
  if (completeness !== null && missingWords) problems.push(`${missingWords} official ${missingWords === 1 ? 'word is' : 'words are'} missing`);
  if (differing) problems.push(`${differing} ${differing === 1 ? 'word differs' : 'words differ'} from the official lyrics`);
  if (uncoveredVocal.length) problems.push(`${uncoveredVocal.length} ${uncoveredVocal.length === 1 ? 'stretch' : 'stretches'} of singing with no words`);
  if (endsEarlySec >= 1.5) problems.push(`the lyrics stop ${endsEarlySec.toFixed(1)} s of singing before the end`);
  if (overlaps) problems.push(`${overlaps} overlapping ${overlaps === 1 ? 'word' : 'words'}`);
  if (zeroLength) problems.push(`${zeroLength} zero-length ${zeroLength === 1 ? 'word' : 'words'}`);
  if (outOfOrder) problems.push(`${outOfOrder} out-of-order ${outOfOrder === 1 ? 'word' : 'words'}`);
  if (pastEnd) problems.push(`${pastEnd} ${pastEnd === 1 ? 'word runs' : 'words run'} past the end of the audio`);
  if (longLines) problems.push(`${longLines} ${longLines === 1 ? 'line is' : 'lines are'} longer than 30 s`);
  if (!flat.length) problems.push('there are no lyrics');
  return {
    ok: problems.length === 0,
    completeness,
    missingWords,
    missingSamples,
    differing,
    uncoveredVocal,
    endsEarlySec: r3(endsEarlySec),
    overlaps,
    zeroLength,
    outOfOrder,
    pastEnd,
    longLines,
    timingConfidence: Number(timingConfidence.toFixed(3)),
    totalWords: flat.length,
    problems,
  };
}

/** One line for the panel: "Verified: 100% of official words present, 0 gaps". */
export function describeVerify(v: VerifyReport): string {
  const parts: string[] = [];
  if (v.completeness !== null) parts.push(`${Math.round(v.completeness * 100)}% of official words present`);
  parts.push(`${v.uncoveredVocal.length} ${v.uncoveredVocal.length === 1 ? 'gap' : 'gaps'}`);
  parts.push(`timing ${Math.round(v.timingConfidence * 100)}%`);
  return `${v.ok ? 'Verified' : 'Not yet'}: ${parts.join(', ')}${v.ok ? '' : ` (${v.problems.join('; ')})`}`;
}

/* ----------------------------------------------- undo ----------------------------------------------- */

const near = (a: number, b: number) => Math.abs(a - b) < 0.0025;

/** Takes one change back (the lyrics may have changed since; words are found by text + time). */
export function undoFix<T extends ReviewLine>(linesIn: ReadonlyArray<T>, fix: ReviewFix): Array<T | ReviewLine> {
  const lines = cloneLines(linesIn) as Array<T | ReviewLine>;
  const findWord = (fw: FixWord): { l: ReviewLine; k: number } | null => {
    const order = [lines.find((l) => l.id === fix.lineId), ...lines].filter(Boolean) as ReviewLine[];
    for (const l of order) {
      const k = l.words.findIndex((w) => w.text === fw.text && near(w.start, fw.start));
      if (k >= 0) return { l, k };
    }
    return null;
  };
  if (fix.kind === 'remove') {
    // put the removed words back (into their line when it is still there, else as their own line)
    let l = lines.find((x) => x.id === fix.lineId) as ReviewLine | undefined;
    if (!l) {
      l = { id: fix.lineId, text: '', start: fix.words[0]?.start ?? 0, end: fix.words[fix.words.length - 1]?.end ?? 0, words: [] };
      lines.push(l);
    }
    for (const fw of fix.words) if (!l.words.some((w) => w.text === fw.text && near(w.start, fw.start))) l.words.push({ text: fw.text, start: fw.start, end: fw.end });
    refreshLine(l);
    return lines.filter((x) => x.words.length).sort((a, b) => a.start - b.start);
  }
  for (const fw of fix.words) {
    const hit = findWord(fw);
    if (!hit) continue;
    const w = hit.l.words[hit.k];
    if (fix.kind === 'add') hit.l.words.splice(hit.k, 1);
    else if (fix.kind === 'fix' && fw.beforeText !== undefined) w.text = fw.beforeText;
    else if (fix.kind === 'retime') {
      if (Number.isFinite(fw.beforeStart)) w.start = fw.beforeStart as number;
      if (Number.isFinite(fw.beforeEnd)) w.end = fw.beforeEnd as number;
    }
    refreshLine(hit.l);
  }
  return lines.filter((l) => l.words.length).sort((a, b) => a.start - b.start);
}

/** Takes several changes back, newest first. */
export function undoFixes<T extends ReviewLine>(lines: ReadonlyArray<T>, fixes: ReadonlyArray<ReviewFix>): Array<T | ReviewLine> {
  let out: Array<T | ReviewLine> = cloneLines(lines);
  for (const f of fixes.slice().reverse()) out = undoFix(out, f);
  return out;
}

/* ------------------------------------------- diff view ------------------------------------------- */

export type DiffMark = 'same' | 'added' | 'fixed' | 'removed' | 'retimed';
export interface DiffToken {
  text: string;
  mark: DiffMark;
  /** For 'fixed': the old word (shown struck through). */
  before?: string;
  start: number;
  fixId?: string;
}

/** The lyrics after the review with every change marked, line by line (for the panel's diff view). */
export function diffView(after: ReadonlyArray<ReviewLine>, fixes: ReadonlyArray<ReviewFix>): Array<{ lineId: string; tokens: DiffToken[]; start: number }> {
  const mark = new Map<string, { mark: DiffMark; before?: string; fixId: string }>();
  for (const f of fixes) {
    for (const w of f.words) {
      const key = `${w.text}@${Math.round(w.start * 1000)}`;
      if (f.kind === 'add') mark.set(key, { mark: 'added', fixId: f.id });
      else if (f.kind === 'fix') mark.set(key, { mark: 'fixed', before: w.beforeText, fixId: f.id });
      else if (f.kind === 'retime' && !mark.has(key)) mark.set(key, { mark: 'retimed', fixId: f.id });
    }
  }
  return after.map((l) => ({
    lineId: l.id,
    start: l.start,
    tokens: (l.words || []).map((w) => {
      const m = mark.get(`${w.text}@${Math.round(w.start * 1000)}`);
      return { text: w.text, start: w.start, mark: m?.mark ?? 'same', ...(m?.before ? { before: m.before } : {}), ...(m ? { fixId: m.fixId } : {}) };
    }),
  }));
}

/* --------------------------------------------- quality --------------------------------------------- */
/** Play-through quality score 0–100 (timing health + completeness + timing confidence). */
export function qualityScore(v: VerifyReport, h: TimingHealth): number {
  const words = Math.max(1, h.words);
  const timingLeft = h.flashing + h.hidden * 2 + h.overlaps * 2 + h.strays * 2 + h.disorder;
  const complete = v.completeness ?? (v.uncoveredVocal.length ? Math.max(0, 1 - v.uncoveredVocal.length * 0.08) : 1);
  const clean = Math.max(0, 1 - (timingLeft / words) * 3);
  const s = 100 * (0.35 * v.timingConfidence + 0.35 * complete + 0.3 * clean) - (v.endsEarlySec >= 1.5 ? 8 : 0);
  return Math.max(0, Math.min(100, Math.round(s)));
}
/** Whether the video is ready: high score, no hidden / overlapping / stray words, nothing uncovered, complete. */
export function isReady(v: VerifyReport, h: TimingHealth, score: number): boolean {
  return score >= 85 && h.hidden === 0 && h.overlaps === 0 && h.strays === 0 && h.flashing <= Math.max(0, Math.floor(h.words * 0.02)) && v.uncoveredVocal.length === 0 && (v.completeness ?? 1) >= 0.95 && v.endsEarlySec < 1.5 && v.totalWords > 0;
}
