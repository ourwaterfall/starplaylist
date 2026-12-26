/**
 * Free Review & Fix (2026-12-25, the user: "a custom AI agent, no API key, built from scratch,
 * completely free, that reviews the preview and reads the lyrics, adds changes if missing words, bad
 * timing, delays, wrong words … and marks when the video is ready"). Runs entirely in the browser:
 * no key, no server AI, no cost.
 *
 *   1. timing     the timing doctor (lyricTimingDoctor.ts) on the saved lyrics: flashing words,
 *                 cut-off lines, stray first words, overlaps, out-of-order / duplicated words; then a
 *                 whole-song delay check and a per-line check against the vocal energy of the audio
 *                 (lines that sit on silence while the singing is just next to them are moved onto it)
 *   2-6.          the same review loop as the Gemini review (src/server/lyricsReview.ts), with free
 *                 parts: official lyrics from LRCLIB (free, no key) or the project, word-by-word
 *                 comparison (missing words, collapsed repeats, wrong words), singing with no words,
 *                 re-listening with the on-device Whisper model (optional; downloads once), and a
 *                 rule-based play-through check instead of the AI final check
 *   7. re-time    changed lines re-timed with the in-browser precision alignment
 *   8. ready      the timing doctor again, then a quality score and "Ready ✓ video prepared" when
 *                 every check passes (or what still needs attention)
 *
 * Every change is a ReviewFix (undoable one by one or all at once) and every step is a ReviewEvent,
 * so the existing review panel shows the agent at work.
 */
import { runLyricsReview, type FinalCheckIssue, type ReferenceLyrics, type ReviewEvent, type ReviewReport, type ReviewQuality } from '../server/lyricsReview';
import { cloneLines, diffWithReference, flattenWords, fmtTime, newFixId, normWord, referenceTokens, verifyLyrics, type ReviewFix, type ReviewLine, type ReviewWord, type VerifyReport } from './lyricsReview';
import { isInterjection } from './lyricTimingDoctor';
import { doctorLyricTiming, measureTimingHealth, type TimingChange, type TimingHealth } from './lyricTimingDoctor';
import type { Span } from './lyricCoverage';
import type { LyricLine } from '../types/studio';

/** Vocal energy of the audio (audioRefine.analyzeVocalOnsets), or anything shaped like it. */
export interface VocalEnergy {
  hopSec: number;
  energy: ArrayLike<number>;
  activeThreshold: number;
  onsets: ReadonlyArray<{ t: number; strength: number; silenceBefore: number }>;
}

export interface FreeReviewRun {
  lines: ReviewLine[];
  durationSec: number;
  /** Vocal analysis of the clip; absent = the timing checks that need audio are skipped. */
  vocals?: VocalEnergy | null;
  /** Singing spans; derived from `vocals` when absent. */
  vocalPhrases?: Span[];
  officialLyrics?: string;
  title?: string;
  artist?: string;
  lrclibId?: number;
  includeLocked?: boolean;
  signal?: AbortSignal;
  onEvent: (e: ReviewEvent) => void;
  /** Official lyrics lookup (default: LRCLIB, free, no key). null = none. */
  reference?: (() => Promise<ReferenceLyrics | null>) | null;
  /** On-device listener for one window (words on the clip's timeline); absent = no re-listening. */
  listen?: (req: { start: number; end: number; expected: string[] }) => Promise<ReviewWord[]>;
  /** Precise re-time of changed lines on this device (precisionSync); absent = skipped. */
  retime?: (lines: ReviewLine[]) => Promise<ReviewLine[] | null>;
  fetchImpl?: typeof fetch;
}

export interface FreeReviewOutcome {
  lines: ReviewLine[];
  fixes: ReviewFix[];
  report: ReviewReport;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/* ---------------------------------------- audio helpers ---------------------------------------- */

/** Fraction of [a, b] where the voice is active. */
export function activityIn(v: VocalEnergy, a: number, b: number): number {
  const n = v.energy.length;
  const f0 = Math.max(0, Math.floor(a / v.hopSec));
  const f1 = Math.min(n - 1, Math.ceil(b / v.hopSec));
  if (f1 < f0) return 0;
  let on = 0;
  for (let i = f0; i <= f1; i++) if (v.energy[i] >= v.activeThreshold) on++;
  return on / (f1 - f0 + 1);
}

/** Singing spans from the energy (merged across 0.35 s breaths, at least 0.25 s long). */
export function phrasesFromVocals(v: VocalEnergy): Span[] {
  const out: Span[] = [];
  let s = -1;
  for (let i = 0; i <= v.energy.length; i++) {
    const on = i < v.energy.length && v.energy[i] >= v.activeThreshold;
    if (on && s < 0) s = i;
    if (!on && s >= 0) {
      const a = s * v.hopSec;
      const b = i * v.hopSec;
      const last = out[out.length - 1];
      if (last && a - last.end < 0.35) last.end = b;
      else out.push({ start: a, end: b });
      s = -1;
    }
  }
  return out.filter((p) => p.end - p.start >= 0.25).map((p) => ({ start: r3(p.start), end: r3(p.end) }));
}

/** How well a line's words sit on the singing (0..1): mean activity over each word. */
function lineFit(v: VocalEnergy, ws: ReadonlyArray<ReviewWord>, shift: number): number {
  if (!ws.length) return 0;
  let s = 0;
  for (const w of ws) s += activityIn(v, w.start + shift, Math.max(w.start + shift + 0.08, w.end + shift));
  return s / ws.length;
}

/**
 * Whole-song delay: every line's first word against the phrase onset (an onset after quiet) nearest
 * to it. Trusted only when most lines agree (median absolute deviation ≤ 120 ms over ≥ 5 lines).
 */
export function estimateSongOffset(lines: ReadonlyArray<ReviewLine>, v: VocalEnergy): { offset: number; lines: number; spread: number } | null {
  const starts = v.onsets.filter((o) => o.silenceBefore >= 0.4 && o.strength >= 0.15).map((o) => o.t);
  if (starts.length < 3) return null;
  const ds: number[] = [];
  for (const l of lines) {
    const w = l.words?.[0];
    if (!w || !Number.isFinite(w.start)) continue;
    let best = Number.POSITIVE_INFINITY;
    for (const t of starts) if (Math.abs(t - w.start) < Math.abs(best)) best = t - w.start;
    if (Math.abs(best) <= 0.8) ds.push(best);
  }
  if (ds.length < 5) return null;
  const med = (xs: number[]) => {
    const a = xs.slice().sort((x, y) => x - y);
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  };
  const offset = med(ds);
  const spread = med(ds.map((d) => Math.abs(d - offset)));
  return { offset: r3(offset), lines: ds.length, spread: r3(spread) };
}

/* ------------------------------------- doctor -> undoable fixes ------------------------------------- */

const ISSUE: Record<TimingChange['kind'], ReviewFix['issue']> = { order: 'order', duplicate: 'duplicate', stray: 'stray', overlap: 'overlap', short: 'flash', lineEnd: 'cutoff', backing: 'backing', crammed: 'crammed' };

/** Runs the timing doctor on the lyrics and turns what it moved into undoable fixes (one per line). */
export function doctorAsFixes(linesIn: ReadonlyArray<ReviewLine>, durationSec: number, round: number, includeLocked = false): { lines: ReviewLine[]; fixes: ReviewFix[]; changes: TimingChange[] } {
  const before = cloneLines(linesIn);
  const res = doctorLyricTiming(before as unknown as LyricLine[], { durationSec, includeLocked, dropSqueezedBacking: true });
  const after = res.lines as unknown as ReviewLine[];
  const fixes: ReviewFix[] = [];
  const byId = new Map(after.map((l) => [l.id, l]));
  const labelFor = (id: string) => res.changes.filter((c) => c.lineId === id && c.kind !== 'lineEnd');
  for (const b of before) {
    const a = byId.get(b.id);
    if (!a) {
      const ch = res.changes.find((c) => c.lineId === b.id && c.kind === 'backing');
      fixes.push({ id: newFixId(), kind: 'remove', lineId: b.id, words: b.words.map((w) => ({ text: w.text, start: w.start, end: w.end })), at: b.start, source: 'timing', round, label: `${ch?.label ?? `Removed "${b.text}"`}: left out so the sung line reads cleanly`, issue: 'backing' });
      continue;
    }
    if (a === b) continue;
    // words merged as duplicates: the removed copies first
    const kept = new Set<number>();
    let j = 0;
    for (let i = 0; i < b.words.length && j < a.words.length; i++) {
      if (b.words[i].text === a.words[j].text) {
        kept.add(i);
        j++;
      }
    }
    const removed = b.words.filter((_, i) => !kept.has(i));
    if (removed.length) fixes.push({ id: newFixId(), kind: 'remove', lineId: b.id, words: removed.map((w) => ({ text: w.text, start: w.start, end: w.end })), at: removed[0].start, source: 'timing', round, label: `Merged a duplicated ${removed.map((w) => `"${w.text}"`).join(', ')} at ${fmtTime(removed[0].start)}`, issue: 'duplicate' });
    const keptWords = b.words.filter((_, i) => kept.has(i));
    const moved = a.words
      .map((w, k) => ({ text: w.text, start: w.start, end: w.end, beforeStart: keptWords[k]?.start, beforeEnd: keptWords[k]?.end }))
      .filter((x) => x.beforeStart !== undefined && (Math.abs(x.start - (x.beforeStart as number)) >= 0.005 || Math.abs(x.end - (x.beforeEnd as number)) >= 0.005));
    if (!moved.length) continue;
    const why = labelFor(b.id);
    const main = why.find((c) => c.kind === 'crammed') ?? why.find((c) => c.kind === 'stray') ?? why.find((c) => c.kind === 'overlap') ?? why.find((c) => c.kind === 'short') ?? why[0];
    fixes.push({ id: newFixId(), kind: 'retime', lineId: b.id, words: moved, at: moved[0].start, source: 'timing', round, label: main ? `${main.label} (${fmtTime(moved[0].start)})` : `Re-timed ${moved.length} ${moved.length === 1 ? 'word' : 'words'} at ${fmtTime(moved[0].start)}`, issue: main ? ISSUE[main.kind] : 'flash' });
  }
  return { lines: after.map((l) => ({ ...l, words: l.words.map((w) => ({ ...w })) })), fixes, changes: res.changes };
}

/* ------------------------------------------- audio timing ------------------------------------------- */

function shiftLine(l: ReviewLine, d: number, dur: number): ReviewLine {
  const words = l.words.map((w) => ({ ...w, start: r3(Math.max(0, Math.min(dur, w.start + d))), end: r3(Math.max(0, Math.min(dur, w.end + d))) }));
  return { ...l, words, start: words[0]?.start ?? l.start, end: r3(Math.max(0, Math.min(dur, l.end + d))) };
}

/**
 * Lines whose words sit on silence while the singing is right next to them: the line moves (as a
 * whole, ≤ 1.2 s) to where its words cover the most singing, when that is clearly better (+0.3) and
 * it does not run into its neighbours.
 */
export function fitLinesToVocals(linesIn: ReadonlyArray<ReviewLine>, v: VocalEnergy, dur: number, round: number, includeLocked = false): { lines: ReviewLine[]; fixes: ReviewFix[] } {
  const lines = cloneLines(linesIn).sort((a, b) => a.start - b.start);
  const fixes: ReviewFix[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if ((l.locked && !includeLocked) || !l.words.length) continue;
    const here = lineFit(v, l.words, 0);
    if (here >= 0.55) continue;
    const prevEnd = i > 0 ? lines[i - 1].words[lines[i - 1].words.length - 1]?.start ?? lines[i - 1].end : 0;
    const nextStart = i + 1 < lines.length ? lines[i + 1].start : dur;
    let best = 0;
    let bestFit = here;
    for (let d = -1.2; d <= 1.2 + 1e-9; d += 0.02) {
      const first = l.words[0].start + d;
      const lastS = l.words[l.words.length - 1].start + d;
      if (first < prevEnd + 0.12 || lastS > nextStart - 0.12 || first < 0) continue;
      const f = lineFit(v, l.words, d);
      // prefer the smallest shift among (almost) equal fits
      if (f > bestFit + 1e-6 || (Math.abs(f - bestFit) < 1e-6 && Math.abs(d) < Math.abs(best))) {
        bestFit = f;
        best = d;
      }
    }
    if (Math.abs(best) >= 0.15 && bestFit - here >= 0.3) {
      const moved = shiftLine(l, best, dur);
      fixes.push({
        id: newFixId(),
        kind: 'retime',
        lineId: l.id,
        words: moved.words.map((w, k) => ({ text: w.text, start: w.start, end: w.end, beforeStart: l.words[k].start, beforeEnd: l.words[k].end })),
        at: moved.start,
        source: 'timing',
        round,
        label: `"${l.text}" was ${Math.abs(best).toFixed(2)} s ${best > 0 ? 'early' : 'late'} against the singing: moved onto the vocals (${fmtTime(moved.start)})`,
        issue: 'line-shift',
      });
      lines[i] = moved;
    }
  }
  return { lines, fixes };
}

/**
 * Singing with no words before crammed lines (2026-12-25, clip 1000033805): a hook stacked against
 * the clip end shows nothing while it is sung, then flashes by. `crammedIds` are the lines the timing
 * doctor found crammed (or any line packed under 0.2 s a word). When the singing phrase they sit in
 * starts 1.5 s or more before their first word, with no word sung over that stretch, the run of
 * those lines is stretched back onto the phrase (its last word stays put), as one undoable fix.
 */
export function fillSilentSinging(linesIn: ReadonlyArray<ReviewLine>, phrases: ReadonlyArray<Span>, crammedIds: ReadonlySet<string>, dur: number, round: number, includeLocked = false): { lines: ReviewLine[]; fixes: ReviewFix[] } {
  const lines = cloneLines(linesIn).sort((a, b) => a.start - b.start);
  const fixes: ReviewFix[] = [];
  const pace = (l: ReviewLine) => (l.words.length > 1 ? (l.words[l.words.length - 1].start - l.words[0].start) / (l.words.length - 1) : Number.POSITIVE_INFINITY);
  const dense = (l: ReviewLine) => crammedIds.has(l.id) || (l.words.length >= 4 && pace(l) < 0.2);
  for (const p of phrases) {
    if (p.end - p.start < 1.5) continue;
    // the first line that starts inside the phrase, late
    const k = lines.findIndex((l) => l.words.length && l.words[0].start > p.start + 1.5 && l.words[0].start < p.end);
    if (k < 0 || !dense(lines[k])) continue;
    // nothing sung over the start of the phrase: the word before ends before it
    const prevWords = lines.slice(0, k).flatMap((l) => l.words);
    const prev = prevWords[prevWords.length - 1];
    if (prev && Math.max(prev.end, prev.start + 0.12) > p.start + 0.3) continue;
    // the run: consecutive dense lines inside the phrase
    let e = k;
    while (e + 1 < lines.length && lines[e + 1].words.length && lines[e + 1].words[0].start < p.end + 0.5 && dense(lines[e + 1])) e++;
    const block = lines.slice(k, e + 1);
    if (block.some((l) => l.locked && !includeLocked)) continue;
    const a = block[0].words[0].start;
    const lastW = block[block.length - 1].words[block[block.length - 1].words.length - 1];
    const b = lastW.start;
    if (!(b > a)) continue;
    const to = Math.max(p.start + 0.05, prev ? prev.start + 0.15 : 0);
    if (a - to < 1) continue;
    const map = (t: number) => r3(to + ((t - a) * (b - to)) / (b - a));
    const words: ReviewFix['words'] = [];
    for (let q = k; q <= e; q++) {
      const l = lines[q];
      const ws = l.words.map((w, wi) => {
        const st = map(w.start);
        const nextStart = wi + 1 < l.words.length ? map(l.words[wi + 1].start) : q < e ? map(lines[q + 1].words[0].start) : Math.min(dur, Math.max(w.end, st + 0.3));
        const en = r3(Math.min(Math.max(st + 0.12, map(w.end)), Math.max(st, nextStart)));
        words.push({ text: w.text, start: st, end: en, beforeStart: w.start, beforeEnd: w.end });
        return { ...w, start: st, end: en };
      });
      lines[q] = { ...l, words: ws, start: ws[0].start, end: r3(Math.max(ws[ws.length - 1].end, q < e ? ws[ws.length - 1].end : l.end)) };
    }
    fixes.push({
      id: newFixId(),
      kind: 'retime',
      lineId: block[0].id,
      words,
      at: to,
      source: 'timing',
      round,
      label: `"${block.map((l) => l.text).join(' / ').slice(0, 60)}" was crammed into ${(b - a).toFixed(1)} s while it is sung from ${fmtTime(p.start)}: spread over the singing`,
      issue: 'silent-singing',
    });
  }
  return { lines, fixes };
}

/** Play-through check (the free final check): walks the timeline like a viewer would. */
export function playThroughIssues(lines: ReadonlyArray<ReviewLine>, v: VocalEnergy | null | undefined, phrases: ReadonlyArray<Span> | undefined, dur: number): FinalCheckIssue[] {
  const issues: FinalCheckIssue[] = [];
  const health = measureTimingHealth(lines as unknown as LyricLine[], { minWordSec: 0.1 });
  if (health.flashing) issues.push({ type: 'timing', start: 0, end: dur, note: `${health.flashing} ${health.flashing === 1 ? 'word flashes' : 'words flash'} (on screen under 0.1 s)` });
  if (health.hidden) issues.push({ type: 'timing', start: 0, end: dur, note: `${health.hidden} ${health.hidden === 1 ? 'word is' : 'words are'} never shown (cut off by the next line)` });
  if (health.overlaps) issues.push({ type: 'timing', start: 0, end: dur, note: `${health.overlaps} ${health.overlaps === 1 ? 'line overlaps' : 'lines overlap'} the next` });
  if (v) {
    // lines on silence
    for (const l of lines) {
      if (!l.words.length) continue;
      if (lineFit(v, l.words, 0) < 0.2 && l.words.length >= 2) issues.push({ type: 'timing', start: l.start, end: l.end, note: `"${l.text}" sits where there is no singing` });
    }
  }
  // singing with no words (re-listened when the on-device model is on)
  if (phrases?.length) {
    const flat = lines.flatMap((l) => l.words);
    for (const p of phrases) {
      if (p.end - p.start < 1.2) continue;
      const covered = flat.some((w) => w.end > p.start + 0.2 && w.start < p.end - 0.2);
      if (!covered) issues.push({ type: 'missing', start: p.start, end: p.end, note: 'singing with no words' });
    }
  }
  return issues.slice(0, 20);
}

/* ---------------------------------------------- quality ---------------------------------------------- */

export function qualityScore(v: VerifyReport, h: TimingHealth): number {
  const words = Math.max(1, h.words);
  const timingLeft = h.flashing + h.hidden * 2 + h.overlaps * 2 + h.strays * 2 + h.disorder;
  const complete = v.completeness ?? (v.uncoveredVocal.length ? Math.max(0, 1 - v.uncoveredVocal.length * 0.08) : 1);
  const clean = Math.max(0, 1 - (timingLeft / words) * 3);
  const s = 100 * (0.35 * v.timingConfidence + 0.35 * complete + 0.3 * clean) - (v.endsEarlySec >= 1.5 ? 8 : 0);
  return Math.max(0, Math.min(100, Math.round(s)));
}

export function isReady(v: VerifyReport, h: TimingHealth, score: number): boolean {
  return score >= 85 && h.hidden === 0 && h.overlaps === 0 && h.strays === 0 && h.flashing <= Math.max(0, Math.floor(h.words * 0.02)) && v.uncoveredVocal.length === 0 && (v.completeness ?? 1) >= 0.95 && v.endsEarlySec < 1.5 && v.totalWords > 0;
}

/* ---------------------------------------------- reference ---------------------------------------------- */

/** Official lyrics from LRCLIB (free, no key): by id, else by title + artist (+ duration). */
export async function lrclibReference(p: { lrclibId?: number; title?: string; artist?: string; durationSec?: number; fetchImpl?: typeof fetch; signal?: AbortSignal }): Promise<ReferenceLyrics | null> {
  const f = p.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);
  if (!f) return null;
  const pick = (rec: { plainLyrics?: string | null; syncedLyrics?: string | null } | null) => {
    if (!rec) return null;
    const plain = rec.plainLyrics || (rec.syncedLyrics ? rec.syncedLyrics.replace(/\[[^\]]*\]/g, '').trim() : '');
    return plain ? { text: plain, source: 'LRCLIB' } : null;
  };
  if (p.lrclibId) {
    const r = await f(`https://lrclib.net/api/get/${p.lrclibId}`, { signal: p.signal });
    if (r.ok) return pick((await r.json()) as never);
  }
  const title = (p.title || '').trim();
  if (!title || /^untitled|^new project/i.test(title)) return null;
  const q = new URLSearchParams({ track_name: title });
  if (p.artist?.trim()) q.set('artist_name', p.artist.trim());
  const r = await f(`https://lrclib.net/api/search?${q.toString()}`, { signal: p.signal });
  if (!r.ok) return null;
  const list = (await r.json()) as Array<{ plainLyrics?: string | null; syncedLyrics?: string | null; duration?: number }>;
  if (!Array.isArray(list) || !list.length) return null;
  return pick(list.find((x) => x.plainLyrics || x.syncedLyrics) ?? null);
}

/* ------------------------------------------------ run ------------------------------------------------ */

export async function runFreeReview(run: FreeReviewRun): Promise<FreeReviewOutcome> {
  const emit = run.onEvent;
  const dur = Math.max(0.5, run.durationSec);
  const includeLocked = Boolean(run.includeLocked);
  const t0 = Date.now();
  const vocals = run.vocals ?? null;
  const phrases = run.vocalPhrases?.length ? run.vocalPhrases : vocals ? phrasesFromVocals(vocals) : undefined;
  const fixes: ReviewFix[] = [];
  const add = (fs: ReviewFix[]) => {
    for (const f of fs) {
      fixes.push(f);
      emit({ type: 'fix', fix: f });
    }
  };
  const step = (id: Extract<ReviewEvent, { type: 'step' }>['id'], status: Extract<ReviewEvent, { type: 'step' }>['status'], label: string) => emit({ type: 'step', id, status, label });
  const log = (text: string, tone: Extract<ReviewEvent, { type: 'log' }>['tone'] = 'info') => emit({ type: 'log', text, tone });
  const aborted = () => Boolean(run.signal?.aborted);
  const abortErr = () => new DOMException('Aborted', 'AbortError');

  const original = cloneLines(run.lines);
  const verifyBefore = verifyLyrics(original, { vocalPhrases: phrases, durationSec: dur });
  const healthBefore = measureTimingHealth(original as unknown as LyricLine[], { minWordSec: 0.1 });
  const scoreBefore = qualityScore(verifyBefore, healthBefore);

  // 1. timing
  step('timing', 'active', 'Playing through the timeline: flashing words, cut-off lines, delays…');
  emit({ type: 'progress', pct: 2 });
  log(`Free review on this device (no key, no cost). Starting quality ${scoreBefore}/100.`, 'info');
  const d1 = doctorAsFixes(original, dur, 1, includeLocked);
  let lines = d1.lines;
  add(d1.fixes);
  if (phrases?.length && !aborted()) {
    // crammed lines whose singing starts well before them (nothing on screen while it is sung)
    const crammed = new Set(d1.changes.filter((c) => c.kind === 'crammed').flatMap((c) => [c.lineId]));
    // a crammed run can span lines: every line touched by a crammed change counts
    for (const f of d1.fixes) if (f.issue === 'crammed') crammed.add(f.lineId);
    for (const l of original) {
      const ws = l.words;
      if (ws.length >= 4 && (ws[ws.length - 1].start - ws[0].start) / (ws.length - 1) < 0.1) crammed.add(l.id);
    }
    const filled = fillSilentSinging(lines, phrases, crammed, dur, 1, includeLocked);
    if (filled.fixes.length) {
      lines = filled.lines;
      add(filled.fixes);
      const d1b = doctorAsFixes(lines, dur, 1, includeLocked);
      lines = d1b.lines;
      add(d1b.fixes);
    }
  }
  if (vocals && !aborted()) {
    const off = estimateSongOffset(lines, vocals);
    if (off && Math.abs(off.offset) >= 0.1 && off.spread <= 0.12) {
      const words: ReviewFix['words'] = [];
      lines = lines.map((l) => {
        if ((l.locked && !includeLocked) || !l.words.length) return l;
        const m = shiftLine(l, off.offset, dur);
        m.words.forEach((w, k) => words.push({ text: w.text, start: w.start, end: w.end, beforeStart: l.words[k].start, beforeEnd: l.words[k].end }));
        return m;
      });
      // one undoable fix for the whole song (undo finds each word by its text and time)
      if (words.length) add([{ id: newFixId(), kind: 'retime', lineId: lines[0].id, words, at: words[0].start, source: 'timing', round: 1, label: `The lyrics were ${Math.abs(off.offset).toFixed(2)} s ${off.offset > 0 ? 'early' : 'late'} against the singing all song long: shifted every line onto the vocals`, issue: 'offset' }]);
    }
    const fit = fitLinesToVocals(lines, vocals, dur, 1, includeLocked);
    lines = fit.lines;
    add(fit.fixes);
    if (fit.fixes.length) {
      const d2 = doctorAsFixes(lines, dur, 1, includeLocked);
      lines = d2.lines;
      add(d2.fixes);
    }
  }
  emit({ type: 'lines', lines, round: 1 });
  const timingFixed = fixes.length;
  step('timing', 'done', timingFixed ? `Fixed ${timingFixed} timing ${timingFixed === 1 ? 'issue' : 'issues'}` : 'No flashing, cut-off or delayed lines');
  if (aborted()) throw abortErr();

  // 2-6. the shared review loop, with free parts
  let loopReport: ReviewReport | null = null;
  let loopError: { message: string; code: string } | null = null;
  const lookup = run.reference === null ? async () => null : run.reference ?? (() => (run.officialLyrics?.trim() ? Promise.resolve({ text: run.officialLyrics, source: 'your official lyrics' }) : lrclibReference({ lrclibId: run.lrclibId, title: run.title, artist: run.artist, durationSec: dur, fetchImpl: run.fetchImpl, signal: run.signal })));
  // looked up once: the loop and the unheard-words check below share it
  let refErr: unknown = null;
  const refLyrics = await lookup().catch((e) => {
    refErr = e;
    return null;
  });
  const reference = async () => {
    if (refErr) throw refErr;
    return refLyrics;
  };
  await runLyricsReview(
    { lines, durationSec: dur, vocalPhrases: phrases, includeLocked, maxRounds: 2, finalCheck: true, parallel: 1, signal: run.signal, budgetMs: 180_000 },
    {
      reference,
      ...(run.listen ? { listen: (req: { start: number; end: number; expected: string[] }) => run.listen!(req) } : {}),
      finalCheck: async (ls) => playThroughIssues(ls, vocals, phrases, dur),
      engine: {
        name: 'On-device Whisper',
        noListenNote: 'Re-listening with the on-device model is off: the review uses the official lyrics, the audio and the timeline only.',
        noListenStep: 'On-device re-listening is off (turn it on in the review options)',
        finalLabel: 'Play-through check: every word against the singing and the screen…',
      },
    },
    (e) => {
      if (e.type === 'report') loopReport = e.report;
      else if (e.type === 'error') loopError = { message: e.message, code: e.code };
      else if (e.type === 'fix') {
        fixes.push(e.fix);
        emit(e);
      }
      else if (e.type === 'progress') emit({ type: 'progress', pct: 8 + Math.round(e.pct * 0.75) });
      else if (e.type === 'step' && e.id === 'verify') return;
      else emit(e);
    }
  );
  if (aborted()) throw abortErr();
  if (!loopReport) throw new Error((loopError as { message: string } | null)?.message || 'The free review stopped before it finished. Your lyrics were not changed.');
  const loop = loopReport as ReviewReport;
  lines = loop.lines;

  // words neither the official lyrics have nor the on-device model hears (a repeat sung one time too
  // many, a made-up line): removed (undoable). Interjections / ad-libs are kept.
  if (run.listen && refLyrics && loop.reference?.usable && !aborted()) {
    const ref = referenceTokens(refLyrics.text);
    const d = diffWithReference(lines, ref, dur);
    if (d.usable && d.extra.length) {
      const flat = flattenWords(lines);
      const groups: number[][] = [];
      for (const k of d.extra.slice().sort((a, b) => a - b)) {
        const g = groups[groups.length - 1];
        if (g && k === g[g.length - 1] + 1 && flat[k].start - flat[g[g.length - 1]].end < 0.8) g.push(k);
        else groups.push([k]);
      }
      const doubtful = groups.filter((g) => g.length >= 2 && !g.every((k) => isInterjection(flat[k].text))).slice(0, 6);
      const removeKeys = new Set<string>();
      for (const g of doubtful) {
        if (aborted()) break;
        const a = flat[g[0]];
        const b = flat[g[g.length - 1]];
        let heard: ReviewWord[] = [];
        try {
          emit({ type: 'window', start: Math.max(0, a.start - 0.3), end: Math.min(dur, b.end + 0.3), reason: 'gap', round: loop.rounds + 1 });
          heard = await run.listen({ start: Math.max(0, a.start - 0.3), end: Math.min(dur, b.end + 0.3), expected: [] });
        } catch {
          continue;
        }
        const pool = heard.map((w) => normWord(w.text));
        const found = g.filter((k) => {
          const n = normWord(flat[k].text);
          const i = pool.indexOf(n);
          if (i >= 0) pool.splice(i, 1);
          return i >= 0;
        }).length;
        if (found / g.length < 0.34) for (const k of g) removeKeys.add(`${flat[k].li}:${flat[k].wi}`);
      }
      if (removeKeys.size) {
        const removed: ReviewFix[] = [];
        lines = lines
          .map((l, li) => {
            const gone = l.words.filter((_, wi) => removeKeys.has(`${li}:${wi}`));
            if (!gone.length) return l;
            removed.push({ id: newFixId(), kind: 'remove', lineId: l.id, words: gone.map((w) => ({ text: w.text, start: w.start, end: w.end })), at: gone[0].start, source: 'heard+reference', round: loop.rounds + 1, label: `Removed "${gone.map((w) => w.text).join(' ')}" at ${fmtTime(gone[0].start)}: not in the official lyrics and not heard` });
            const words = l.words.filter((_, wi) => !removeKeys.has(`${li}:${wi}`));
            return words.length ? { ...l, words, text: words.map((w) => w.text).join(' '), start: words[0].start, end: Math.max(words[words.length - 1].end, Math.min(l.end, words[words.length - 1].end + 0.3)) } : { ...l, words: [] };
          })
          .filter((l) => l.words.length);
        add(removed);
        emit({ type: 'lines', lines, round: loop.rounds + 1 });
      }
    }
  }

  // 7. precise re-time of lines whose words changed
  const changed = new Set(fixes.filter((f) => f.kind === 'add' || f.kind === 'fix').map((f) => f.lineId));
  if (changed.size && run.retime && !aborted()) {
    step('retime', 'active', `Re-timing ${changed.size} changed ${changed.size === 1 ? 'line' : 'lines'} against the vocals on this device…`);
    try {
      const subset = lines.filter((l) => changed.has(l.id) && (!l.locked || includeLocked));
      const out = subset.length ? await run.retime(cloneLines(subset)) : null;
      if (out?.length) {
        const byId = new Map(out.map((l) => [l.id, l]));
        const moved: ReviewFix[] = [];
        lines = lines.map((l) => {
          const p = byId.get(l.id);
          if (!p || p.words.length !== l.words.length) return l;
          const ws = l.words.map((w, k) => ({ ...w, start: p.words[k].start, end: p.words[k].end }));
          const ch = l.words.map((w, k) => ({ text: w.text, start: ws[k].start, end: ws[k].end, beforeStart: w.start, beforeEnd: w.end })).filter((x) => Math.abs(x.start - x.beforeStart) >= 0.01 || Math.abs(x.end - x.beforeEnd) >= 0.01);
          if (ch.length) moved.push({ id: newFixId(), kind: 'retime', lineId: l.id, words: ch, at: ch[0].start, source: 'timing', round: loop.rounds + 1, label: `Re-timed ${ch.length} ${ch.length === 1 ? 'word' : 'words'} at ${fmtTime(ch[0].start)} to the vocals` });
          return { ...l, words: ws, start: ws[0]?.start ?? l.start, end: ws[ws.length - 1]?.end ?? l.end };
        });
        add(moved);
      }
      step('retime', 'done', 'Changed lines re-timed to the vocals');
    } catch (err) {
      if (aborted()) throw err;
      step('retime', 'failed', 'Precise re-time skipped on this device');
    }
  }

  // 8. ready check: the doctor once more (new words must not flash either), then score
  step('verify', 'active', 'Checking the finished video…');
  const d3 = doctorAsFixes(lines, dur, loop.rounds + 2, includeLocked);
  lines = d3.lines;
  add(d3.fixes);
  emit({ type: 'lines', lines, round: loop.rounds + 2 });
  const vRef = verifyLyrics(lines, { vocalPhrases: phrases, durationSec: dur });
  const verify: VerifyReport = { ...vRef, completeness: loop.completeness, missingWords: loop.verify.missingWords, missingSamples: loop.verify.missingSamples, differing: loop.verify.differing };
  verify.problems = Array.from(new Set([...vRef.problems, ...loop.verify.problems.filter((p) => /official/.test(p))]));
  verify.ok = verify.problems.length === 0;
  const health = measureTimingHealth(lines as unknown as LyricLine[], { minWordSec: 0.1 });
  const score = qualityScore(verify, health);
  const ready = isReady(verify, health, score);
  const timingLeft = health.flashing + health.hidden + health.overlaps + health.strays;
  const remaining = [...verify.problems, ...verify.missingSamples.map((m) => `missing ${m}`), ...(health.flashing ? [`${health.flashing} ${health.flashing === 1 ? 'word still flashes' : 'words still flash'} (sung very fast)`] : []), ...(health.hidden ? [`${health.hidden} hidden ${health.hidden === 1 ? 'word' : 'words'}`] : [])];
  const visibleFixes = fixes.length;
  const quality: ReviewQuality = { score, scoreBefore, ready, fixed: visibleFixes, timingIssuesLeft: timingLeft };
  step('verify', ready ? 'done' : 'failed', ready ? `Ready ✓ video prepared (quality ${score}/100)` : `Quality ${score}/100: ${remaining.slice(0, 2).join('; ') || 'needs a look'}`);
  log(ready ? `Ready ✓ video prepared. Quality ${scoreBefore} → ${score}/100, ${visibleFixes} ${visibleFixes === 1 ? 'fix' : 'fixes'}.` : `Quality ${scoreBefore} → ${score}/100. Still needs attention: ${remaining.slice(0, 3).join('; ')}.`, ready ? 'ok' : 'warn');
  emit({ type: 'verify', report: verify, round: loop.rounds + 2 });
  emit({ type: 'progress', pct: 100 });
  const report: ReviewReport = {
    ...loop,
    ok: ready,
    fixes,
    lines,
    verify,
    timingConfidence: verify.timingConfidence,
    timingConfidenceBefore: verifyBefore.timingConfidence,
    wordsBefore: verifyBefore.totalWords,
    wordsAfter: verify.totalWords,
    remaining: Array.from(new Set(remaining)).slice(0, 12),
    durationMs: Date.now() - t0,
    engine: 'free',
    quality,
  };
  emit({ type: 'report', report });
  return { lines, fixes, report };
}
