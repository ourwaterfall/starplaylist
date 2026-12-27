/**
 * Manual Lyrics sync (Jan 2026, the user: "I paste the actual full lyrics and the ai agent verifies
 * it and puts each lyrics together the words and timing and everything ... make everything complete
 * and as accurate as possible").
 *
 * Browser orchestration for Studio's "Paste lyrics" flow. The pasted words are the exact lyrics:
 *
 *   1. reference   the pasted text -> lines (repeat marks written out, headers used as labels, LRC
 *                  timestamps removed), words and line breaks kept exactly as pasted
 *   2. timing      every line placed on the singing, then the AI word-timing pass
 *                  (/api/refine-timing, precise) forces the pasted words onto the heard timing,
 *                  then the in-browser precision alignment re-times every word on the vocals
 *   3. review      the existing Lyrics Review agent verifies the whole edit against the vocals
 *                  (official lyrics = what was pasted): missing words in gaps of singing, wrong or
 *                  stray words, re-listens, re-times changed lines, final whole-clip check. With no
 *                  server AI key / offline the panel says plainly that AI verification needs the AI
 *                  Review available; the on-device timing is still kept and reported.
 *   4. verify      completeness against the pasted words, timing health and a 0-100 quality score.
 *
 * Every step, finding and fix is emitted as a ReviewEvent (the panel shows them live). Everything
 * the network does comes in through `run`, so node:test runs it on mocks.
 */
import { encodeAudioSliceToWav } from './audioExtract';
import { providerAuthHeaders } from './providerClient';
import { runPrecisionOnBuffer } from './precisionSync';
import { guardedFetch } from './rateGuard';
import { analyzeVocalOnsets, mixToMono } from './audioRefine';
import { runLyricsReviewClient, reviewSampleRate, LyricsReviewError } from './lyricsReviewClient';
import { measureTimingHealth } from './lyricTimingDoctor';
import { cloneLines, isReady, qualityScore, referenceTokens, sanitizeTiming, verifyLyrics, type ReviewFix, type ReviewLine, type VerifyReport } from './lyricsReview';
import { readsAsOfficial } from './lyricQuality';
import { adoptPastedLines, applyPastedWords, MANUAL_AI_MAX_LINES, manualSeedWithMethod, parseManualLyrics, type ManualLyricLine, type ManualSeedMethod, type ParsedManualLyrics } from './manualLyrics';
import { alignWordSequences } from './lyricsTimingGuard';
import { tokenizeLine } from './syncCore';
import type { ReviewEvent, ReviewReport, ReviewQuality } from '../server/lyricsReview';
import type { Span } from './lyricCoverage';
import type { LyricLine } from '../types/studio';

type VocalAnalysisLike = ReturnType<typeof analyzeVocalOnsets>;

interface RawTimedLine {
  text?: string;
  start?: number;
  end?: number;
  words?: Array<{ text?: string; start?: number; end?: number }>;
}

export interface ManualLyricsRun {
  /** The full lyrics the user pasted. */
  text: string;
  audioBuffer: AudioBuffer;
  durationSec: number;
  vocalPhrases?: Span[];
  /** JSON string with the clip's vocal phrases / energy onsets for /api/refine-timing. */
  energyHints?: string;
  fileName?: string;
  title?: string;
  artist?: string;
  lrclibId?: number;
  /** The project's lyrics before this run (the quality "before" score). */
  beforeLines?: ReviewLine[];
  signal?: AbortSignal;
  onEvent: (e: ReviewEvent) => void;
  /** test seams */
  fetchImpl?: typeof fetch;
  encode?: (buf: AudioBuffer, from: number, to: number, rate: number) => Promise<Blob>;
  precision?: typeof runPrecisionOnBuffer | null;
  review?: typeof runLyricsReviewClient;
  analyze?: (buf: AudioBuffer) => VocalAnalysisLike | null;
  authHeaders?: () => Promise<Record<string, string>>;
  /**
   * Speech-to-text words for the clip (any free model), used when the AI word timing fails: the
   * pasted words are aligned onto whatever was heard. Optional; it may throw or return nothing.
   */
  heard?: (signal: AbortSignal) => Promise<Array<{ text: string; start: number; end: number }>>;
  /** Time limits (ms) per stage, so a stalled request never leaves the user waiting forever. */
  timeouts?: { aiTiming?: number; heard?: number; precision?: number; review?: number };
}

/** How the pasted lines got their timing (shown to the user). */
export type ManualTimingMethod = 'ai-words' | 'timeline-words' | 'asr-words' | ManualSeedMethod;

export const MANUAL_METHOD_LABEL: Record<ManualTimingMethod, string> = {
  'ai-words': 'AI word timing',
  'timeline-words': 'the words already on the timeline',
  'asr-words': 'speech-to-text words',
  'vocal-onsets': 'the vocal onsets in the audio',
  'even-vocal-region': 'even spacing across the singing',
  even: 'even spacing across the clip',
};

const DEFAULT_TIMEOUTS = { aiTiming: 75_000, heard: 60_000, precision: 45_000, review: 120_000 };

class StageTimeout extends Error {
  constructor(label: string, ms: number) {
    super(`${label} took longer than ${Math.round(ms / 1000)} s`);
    this.name = 'StageTimeout';
  }
}

/** A signal that fires on the user's cancel or after `ms`, and a cleanup. */
function stageSignal(parent: AbortSignal | undefined, ms: number): { signal: AbortSignal; done: () => void; timedOut: () => boolean } {
  const ctrl = new AbortController();
  let fired = false;
  const onAbort = () => ctrl.abort();
  parent?.addEventListener('abort', onAbort, { once: true });
  const t = setTimeout(() => {
    fired = true;
    ctrl.abort();
  }, Math.max(1, ms));
  return {
    signal: ctrl.signal,
    done: () => {
      clearTimeout(t);
      parent?.removeEventListener('abort', onAbort);
    },
    timedOut: () => fired,
  };
}

/** Run `fn` with a stage time limit; rejects with StageTimeout when the limit hits first. */
async function withStageLimit<T>(parent: AbortSignal | undefined, ms: number, label: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const st = stageSignal(parent, ms);
  try {
    return await Promise.race([
      fn(st.signal),
      new Promise<never>((_, reject) => st.signal.addEventListener('abort', () => reject(st.timedOut() ? new StageTimeout(label, ms) : new DOMException('Aborted', 'AbortError')), { once: true })),
    ]);
  } finally {
    st.done();
  }
}

export interface ManualLyricsOutcome {
  lines: ReviewLine[];
  fixes: ReviewFix[];
  report: ReviewReport;
  parsed: ParsedManualLyrics;
  /** Which verifier completed the review: the server AI review, or 'none' when it was unavailable. */
  verifiedBy: 'gemini' | 'none';
  /** How the pasted lines were timed (the best stage that worked). */
  method: ManualTimingMethod;
  /** Plain words for the user: "AI word timing", "even spacing across the singing", ... */
  methodLabel: string;
}

const defaultAnalyze = (buf: AudioBuffer): VocalAnalysisLike | null => {
  try {
    return analyzeVocalOnsets(mixToMono(buf), buf.sampleRate);
  } catch {
    return null;
  }
};

/** The AI word-timing pass: the pasted lines timed word by word against the audio. */
async function requestAiWordTiming(run: ManualLyricsRun, lines: ReadonlyArray<ManualLyricLine>, dur: number, signal: AbortSignal): Promise<RawTimedLine[]> {
  const doFetch = run.fetchImpl ?? ((u: RequestInfo | URL, i?: RequestInit) => guardedFetch(u, i));
  const encode = run.encode ?? encodeAudioSliceToWav;
  const audio = await encode(run.audioBuffer, 0, dur, reviewSampleRate(dur));
  const form = new FormData();
  form.append('audio', audio, run.fileName || 'track.wav');
  form.append('mimeType', 'audio/wav');
  form.append('durationSec', String(dur));
  form.append('lyricsText', lines.map((l) => l.text).join('\n'));
  form.append('linesJson', JSON.stringify(lines.map((l) => ({ text: l.text, ...(l.section ? { section: l.section } : {}) }))));
  form.append('quality', 'precise');
  if (run.title) form.append('titleHint', run.title);
  if (run.artist) form.append('artistHint', run.artist);
  if (run.lrclibId) form.append('lrclibId', String(run.lrclibId));
  if (run.energyHints) form.append('energyHints', run.energyHints);
  const headers = { Accept: 'application/json', ...(await (run.authHeaders ?? providerAuthHeaders)().catch(() => ({}))) };
  const resp = await doFetch('/api/refine-timing', { method: 'POST', headers, body: form, signal });
  const ct = (resp.headers?.get?.('content-type') || '').toLowerCase();
  if (ct.includes('text/html')) throw new Error('the server returned a web page instead of timing');
  const data = (await resp.json().catch(() => null)) as { error?: string; result?: { lines?: RawTimedLine[] } } | null;
  if (!resp.ok || !data?.result?.lines?.length) throw new Error(data?.error || `HTTP ${resp.status}`);
  return data.result.lines;
}

/**
 * The pasted words onto heard / timed words (any source): exact pasted text, ids and sections, the
 * heard times where words match, the rest spread between matched neighbours. Null when fewer than
 * `minMatch` of the pasted words matched or the result does not line up with the pasted lines.
 */
function pastedOnto(
  timed: ReadonlyArray<{ text?: string; start?: number; end?: number; words?: ReadonlyArray<{ text?: string; start?: number; end?: number }> }>,
  seedHead: ReadonlyArray<ReviewLine>,
  dur: number,
  minMatch: number
): { lines: ReviewLine[]; matched: number } | null {
  const texts = seedHead.map((l) => l.text);
  const clean = timed
    .map((l) => ({
      text: String(l.text || (l.words || []).map((w) => w.text).join(' ')),
      start: Number(l.start),
      end: Number(l.end),
      words: (l.words || []).filter((w) => w && String(w.text || '').trim() && Number.isFinite(Number(w.start))).map((w) => ({ text: String(w.text), start: Number(w.start), end: Number.isFinite(Number(w.end)) ? Number(w.end) : Number(w.start) + 0.2 })),
    }))
    .filter((l) => l.words.length || (l.text.trim() && Number.isFinite(l.start)));
  if (!clean.length) return null;
  if (readsAsOfficial(clean as Parameters<typeof readsAsOfficial>[0], texts)) {
    const adopted = adoptPastedLines(clean, seedHead, dur);
    if (adopted) return { lines: adopted, matched: 1 };
  }
  const enforced = applyPastedWords(clean as Parameters<typeof applyPastedWords>[0], texts, dur);
  if (!enforced || enforced.matched < minMatch) return null;
  const adopted = adoptPastedLines(enforced.lines, seedHead, dur);
  return adopted ? { lines: adopted, matched: enforced.matched } : null;
}

/** Heard words -> rough lines (a new line at each pause) so the aligner can use them. */
function wordsToRoughLines(words: ReadonlyArray<{ text: string; start: number; end: number }>): RawTimedLine[] {
  const ws = words.filter((w) => w && String(w.text || '').trim() && Number.isFinite(w.start)).slice().sort((a, b) => a.start - b.start);
  const out: RawTimedLine[] = [];
  let cur: Array<{ text: string; start: number; end: number }> = [];
  const flush = () => {
    if (!cur.length) return;
    out.push({ text: cur.map((w) => w.text).join(' '), start: cur[0].start, end: cur[cur.length - 1].end, words: cur });
    cur = [];
  };
  for (const w of ws) {
    const prev = cur[cur.length - 1];
    if (prev && (w.start - prev.end > 0.7 || cur.length >= 12)) flush();
    cur.push({ text: String(w.text), start: Number(w.start), end: Number.isFinite(w.end) ? Number(w.end) : Number(w.start) + 0.25 });
  }
  flush();
  return out;
}

/** True when `after` still holds every pasted line and (almost) every pasted word, in order. */
export function keepsPastedWords(pasted: ReadonlyArray<{ text: string }>, after: ReadonlyArray<{ text: string }> | null | undefined): boolean {
  if (!after || after.length < pasted.length) return false;
  const a = pasted.flatMap((l) => tokenizeLine(l.text));
  const b = after.flatMap((l) => tokenizeLine(l.text));
  if (!a.length) return true;
  return alignWordSequences(a, b).length >= Math.ceil(a.length * 0.97);
}

export async function runManualLyricsSync(run: ManualLyricsRun): Promise<ManualLyricsOutcome> {
  const emit = run.onEvent;
  const dur = Math.max(0.5, Number(run.durationSec) || 0.5);
  const t0 = Date.now();
  const limits = { ...DEFAULT_TIMEOUTS, ...(run.timeouts || {}) };
  const aborted = () => Boolean(run.signal?.aborted);
  const abortErr = () => new DOMException('Aborted', 'AbortError');
  const step = (id: Extract<ReviewEvent, { type: 'step' }>['id'], status: Extract<ReviewEvent, { type: 'step' }>['status'], label: string) => emit({ type: 'step', id, status, label });
  const log = (text: string, tone: Extract<ReviewEvent, { type: 'log' }>['tone'] = 'info') => emit({ type: 'log', text, tone });
  const progress = (pct: number) => emit({ type: 'progress', pct: Math.max(0, Math.min(100, Math.round(pct))) });
  const errText = (err: unknown) => (err instanceof Error ? err.message : String(err)) || 'unknown error';

  /* 1. the pasted lyrics ---------------------------------------------------------------- */
  step('reference', 'active', 'Reading the lyrics you pasted…');
  progress(2);
  const parsed = parseManualLyrics(run.text);
  if (!parsed.lines.length) throw new LyricsReviewError("The pasted text has no lyric lines to time. Paste the song's full lyrics, one line per line.", 'empty');
  for (const w of parsed.warnings) log(w, 'info');
  const s = parsed.stats;
  log(`${s.lines} ${s.lines === 1 ? 'line' : 'lines'} · ${s.words} ${s.words === 1 ? 'word' : 'words'}${s.sections ? ` · ${s.sections} ${s.sections === 1 ? 'section' : 'sections'}` : ''} — your exact words and line breaks.`, 'found');
  step('reference', 'done', `${s.lines} lines, ${s.words} words, exactly as pasted`);
  progress(4);

  /* 2. timing: place on the singing first (this timing always exists), then better sources --- */
  step('timing', 'active', 'Placing every line on the singing…');
  let analysis: VocalAnalysisLike | null = null;
  try {
    analysis = (run.analyze ?? defaultAnalyze)(run.audioBuffer);
  } catch {
    analysis = null;
  }
  let seedOut: { lines: ReviewLine[]; method: ManualSeedMethod };
  try {
    seedOut = manualSeedWithMethod(parsed, analysis, dur, { vocalPhrases: run.vocalPhrases });
  } catch {
    seedOut = manualSeedWithMethod(parsed, null, dur, { vocalPhrases: run.vocalPhrases });
  }
  const seed = seedOut.lines;
  if (!seed.length) throw new LyricsReviewError('The pasted lyrics could not be turned into timed lines.', 'empty');
  let lines: ReviewLine[] = cloneLines(seed);
  let method: ManualTimingMethod = seedOut.method;
  const cur = (): ManualTimingMethod => method;
  emit({ type: 'lines', lines: cloneLines(lines), round: 1 });
  log(`Placed ${seed.length} ${seed.length === 1 ? 'line' : 'lines'} on the timeline using ${MANUAL_METHOD_LABEL[seedOut.method]} as a starting point.`, 'info');
  progress(8);

  let timedBy: 'ai' | 'device' | 'both' | null = null;
  const aiLines = parsed.lines.slice(0, MANUAL_AI_MAX_LINES);
  const seedHead = seed.slice(0, aiLines.length);
  const adopt = (got: ReviewLine[], m: ManualTimingMethod, matched: number, what: string) => {
    const joined = [...got, ...seed.slice(aiLines.length)];
    // overlaps from spreading unmatched words are cleaned; never at the cost of a line
    let cleaned = joined;
    try {
      const sx = sanitizeTiming(joined, dur, 1).lines as ReviewLine[];
      if (sx.length === joined.length) cleaned = sx;
    } catch {
      /* keep as timed */
    }
    lines = cleaned;
    method = m;
    emit({ type: 'lines', lines: cloneLines(lines), round: 1 });
    const words = got.reduce((n, l) => n + l.words.length, 0);
    log(`${what} ${words} ${words === 1 ? 'word' : 'words'} to the vocals${matched < 0.999 ? ` (${Math.round(matched * 100)}% matched your words; the rest were spread between their timed neighbours)` : ''}.`, 'found');
  };

  // (1) AI word timing on the server
  if (!aborted()) {
    step('timing', 'active', 'AI: timing every word of your lyrics to the vocals…');
    try {
      const got = await withStageLimit(run.signal, limits.aiTiming, 'AI word timing', (sig) => requestAiWordTiming(run, aiLines, dur, sig));
      const hit = pastedOnto(got, seedHead, dur, 0.5);
      if (hit) {
        adopt(hit.lines, 'ai-words', hit.matched, 'AI timed');
        timedBy = 'ai';
      } else log('The AI timing did not line up with your words: trying other timing sources.', 'warn');
    } catch (err) {
      if (aborted()) throw abortErr();
      log(`AI word timing unavailable (${errText(err)}): trying other timing sources.`, 'warn');
    }
  }
  progress(18);

  // (2a) the words already on the timeline (e.g. the import's transcript) as heard words
  if (cur() !== 'ai-words' && !aborted() && run.beforeLines?.length) {
    try {
      const hit = pastedOnto(run.beforeLines, seedHead, dur, 0.5);
      if (hit) adopt(hit.lines, 'timeline-words', hit.matched, 'Using the words already on the timeline: timed');
    } catch {
      /* next source */
    }
  }
  // (2b) speech-to-text words (free models) when nothing better matched
  if (cur() !== 'ai-words' && cur() !== 'timeline-words' && run.heard && !aborted()) {
    step('timing', 'active', 'Listening for the words with speech-to-text…');
    try {
      const heard = await withStageLimit(run.signal, limits.heard, 'Speech-to-text', (sig) => run.heard!(sig));
      const hit = heard?.length ? pastedOnto(wordsToRoughLines(heard), seedHead, dur, 0.5) : null;
      if (hit) adopt(hit.lines, 'asr-words', hit.matched, 'Using speech-to-text words: timed');
      else log(heard?.length ? 'The speech-to-text words did not match your lyrics well enough: keeping the timing on the singing.' : 'Speech-to-text heard no words: keeping the timing on the singing.', 'warn');
    } catch (err) {
      if (aborted()) throw abortErr();
      log(`Speech-to-text unavailable (${errText(err)}): keeping the timing on the singing.`, 'warn');
    }
  }
  progress(26);

  // (3) on-device precision re-time (vocal onsets) of whatever timing we have
  const precision = run.precision === undefined ? runPrecisionOnBuffer : run.precision;
  if (precision && !aborted()) {
    step('timing', 'active', 'Re-timing every word against the vocals on this device…');
    try {
      const p = await withStageLimit(run.signal, limits.precision, 'On-device re-timing', (sig) => precision(run.audioBuffer, cloneLines(lines), 'power', { signal: sig }));
      if (p?.lines?.length) {
        const byId = new Map((p.lines as ReviewLine[]).map((l) => [l.id, l]));
        let movedWords = 0;
        let movedLines = 0;
        const next = lines.map((l) => {
          const q = byId.get(l.id);
          if (!q || q.words.length !== l.words.length) return l;
          let moved = 0;
          const ws = l.words.map((w, k) => {
            const ns = q.words[k].start;
            const ne = q.words[k].end;
            if (!Number.isFinite(ns) || !Number.isFinite(ne)) return w;
            if (Math.abs(ns - w.start) >= 0.01 || Math.abs(ne - w.end) >= 0.01) moved++;
            return { ...w, start: ns, end: ne };
          });
          if (!moved) return l;
          movedWords += moved;
          movedLines++;
          return { ...l, words: ws, start: ws[0].start, end: ws[ws.length - 1].end };
        });
        const cleaned = sanitizeTiming(next, dur, 1);
        if ((cleaned.lines as ReviewLine[]).length === lines.length) {
          lines = cleaned.lines as ReviewLine[];
          emit({ type: 'lines', lines: cloneLines(lines), round: 1 });
          timedBy = timedBy === 'ai' ? 'both' : 'device';
          if (movedWords) log(`Re-timed ${movedWords} ${movedWords === 1 ? 'word' : 'words'} on ${movedLines} ${movedLines === 1 ? 'line' : 'lines'} to the vocals on this device.`, 'fix');
          else log('The timing already sat on the vocals: nothing to move.', 'ok');
        }
      }
    } catch (err) {
      if (aborted()) throw abortErr();
      log(`On-device re-timing skipped (${errText(err)}): keeping the timing from above.`, 'warn');
    }
  }
  const finalMethod = cur();
  const methodLabel = MANUAL_METHOD_LABEL[finalMethod];
  if (timedBy === 'ai' || timedBy === 'both') step('timing', 'done', 'Every word timed to the vocals (AI timing refined on this device)');
  else if (finalMethod === 'timeline-words' || finalMethod === 'asr-words') step('timing', 'done', `Every word timed using ${methodLabel}${timedBy === 'device' ? ', refined on this device' : ''}`);
  else if (timedBy === 'device') step('timing', 'done', `Lines placed using ${methodLabel}, every word re-timed on this device`);
  else step('timing', 'skipped', `AI word timing unavailable: lines placed using ${methodLabel}`);
  log(`Timing method: ${methodLabel}.`, finalMethod === 'ai-words' ? 'ok' : 'info');
  progress(42);

  /* 3. verify against the vocals: the AI review agent (else keep the timing above) ----------- */
  const fixes: ReviewFix[] = [];
  let subReport: ReviewReport | null = null;
  let subError: { message: string; code: string } | null = null;
  const forward = (e: ReviewEvent) => {
    if (e.type === 'step' && e.id === 'reference') return; // our reference step is the pasted lyrics
    if (e.type === 'report') {
      subReport = e.report;
      return; // the manual report is emitted at the end
    }
    if (e.type === 'error') {
      subError = { message: e.message, code: e.code };
      return;
    }
    if (e.type === 'progress') {
      progress(42 + (Math.max(0, Math.min(100, e.pct)) * 0.5));
      return;
    }
    // the review's live lines are not shown: only a result that keeps every pasted line is applied
    if (e.type === 'lines') return;
    if (e.type === 'fix' && !fixes.some((f) => f.id === e.fix.id)) fixes.push(e.fix);
    emit(e);
  };
  const review = run.review ?? runLyricsReviewClient;
  step('compare', 'active', 'Verifying every word against the vocals…');
  let verifiedBy: 'gemini' | 'none' = 'gemini';
  let outcome: { lines: ReviewLine[]; fixes: ReviewFix[]; report: ReviewReport } | null = null;
  const preReview = cloneLines(lines);
  try {
    outcome = await withStageLimit(run.signal, limits.review, 'AI verification', (sig) =>
      review({
        lines: cloneLines(lines),
        audioBuffer: run.audioBuffer,
        durationSec: dur,
        vocalPhrases: run.vocalPhrases,
        title: run.title,
        artist: run.artist,
        lrclibId: run.lrclibId,
        officialLyrics: parsed.text,
        signal: sig,
        onEvent: forward,
        fetchImpl: run.fetchImpl,
        encode: run.encode,
        precision: run.precision,
        authHeaders: run.authHeaders,
      })
    );
    if (!outcome?.report) {
      const info = subError as { message: string; code: string } | null;
      throw new LyricsReviewError(info?.message || 'The AI verification stopped before it finished.', info?.code || 'unknown');
    }
  } catch (err) {
    // only the user's Cancel stops the run; a review that failed or timed out keeps the timing above
    if (aborted()) throw abortErr();
    verifiedBy = 'none';
    outcome = null;
    fixes.length = 0;
    log(`AI verification unavailable (${errText(err)}). AI verification needs the AI Review available: keeping your pasted lines with the timing above.`, 'warn');
    step('compare', 'skipped', 'AI verification needs the AI Review available (your lines and timing are kept)');
  }
  if (aborted()) throw abortErr();
  if (outcome) {
    if (keepsPastedWords(parsed.lines, outcome.lines)) {
      for (const f of outcome.fixes) if (!fixes.some((x) => x.id === f.id)) fixes.push(f);
      lines = cloneLines(outcome.lines);
      subReport = outcome.report;
    } else {
      // never lose a pasted line or word: the review's edit is not applied
      lines = preReview;
      fixes.length = 0;
      subReport = null;
      verifiedBy = 'none';
      log('The AI verification would have dropped some of your pasted words, so its changes were not applied: your lines keep the timing above.', 'warn');
      step('compare', 'skipped', 'AI verification changes not applied (they would drop pasted words)');
    }
  }
  emit({ type: 'lines', lines: cloneLines(lines), round: 2 });
  progress(94);

  /* 4. final check: completeness against the pasted words, timing health, quality score --- */
  const ref = referenceTokens(parsed.text);
  const sub = subReport as ReviewReport | null;
  let report: ReviewReport;
  try {
    const finalVerifyRaw = verifyLyrics(lines, { ref, vocalPhrases: run.vocalPhrases, durationSec: dur });
    const completeness = finalVerifyRaw.completeness ?? sub?.completeness ?? null;
    const verify: VerifyReport = { ...finalVerifyRaw, completeness };
    const health = measureTimingHealth(lines as unknown as LyricLine[], { minWordSec: 0.1 });
    const score = qualityScore(verify, health);
    const ready = isReady(verify, health, score);
    const timingLeft = health.flashing + health.hidden + health.overlaps + health.strays;
    const before = cloneLines(run.beforeLines ?? []);
    const beforeVerify = verifyLyrics(before, { ref, vocalPhrases: run.vocalPhrases, durationSec: dur });
    const beforeHealth = measureTimingHealth(before as unknown as LyricLine[], { minWordSec: 0.1 });
    const scoreBefore = beforeVerify.totalWords ? qualityScore(beforeVerify, beforeHealth) : 0;
    const remaining = Array.from(new Set([...verify.problems, ...(sub?.remaining || [])])).slice(0, 12);
    const quality: ReviewQuality = { score, scoreBefore, ready, fixed: fixes.length, timingIssuesLeft: timingLeft };
    step('verify', ready ? 'done' : 'failed', ready ? `Ready ✓ every word verified (quality ${score}/100)` : `Quality ${score}/100: ${remaining.slice(0, 2).join('; ') || 'needs a look'}`);
    log(ready ? `Ready ✓ video prepared. Quality ${scoreBefore} → ${score}/100, ${fixes.length} ${fixes.length === 1 ? 'fix' : 'fixes'}.` : `Quality ${scoreBefore} → ${score}/100. Still needs attention: ${remaining.slice(0, 3).join('; ') || 'needs a look'}.`, ready ? 'ok' : 'warn');
    const rounds = sub?.rounds ?? 0;
    emit({ type: 'verify', report: verify, round: rounds + 2 });
    report = {
      ok: ready,
      completeness,
      completenessBefore: beforeVerify.completeness,
      timingConfidence: verify.timingConfidence,
      timingConfidenceBefore: beforeVerify.timingConfidence,
      wordsBefore: beforeVerify.totalWords,
      wordsAfter: verify.totalWords,
      fixes,
      rounds,
      windowsHeard: sub?.windowsHeard ?? 0,
      reference: { source: 'your pasted lyrics', usable: true },
      finalCheck: sub?.finalCheck ?? { ran: false, issues: [], note: 'AI verification needs the AI Review available' },
      verify,
      remaining,
      lines,
      durationMs: Date.now() - t0,
      engine: 'manual',
      quality,
    };
  } catch (err) {
    // the check itself must never cost the user their pasted lines
    log(`Final check skipped (${errText(err)}): your lines are on the timeline.`, 'warn');
    step('verify', 'failed', 'Final check skipped: your lines are on the timeline');
    const words = lines.reduce((n, l) => n + l.words.length, 0);
    report = {
      ok: false,
      completeness: null,
      completenessBefore: null,
      timingConfidence: 0,
      timingConfidenceBefore: 0,
      wordsBefore: 0,
      wordsAfter: words,
      fixes,
      rounds: 0,
      windowsHeard: 0,
      reference: { source: 'your pasted lyrics', usable: true },
      finalCheck: { ran: false, issues: [], note: 'final check skipped' },
      verify: { totalWords: words, completeness: null, timingConfidence: 0, problems: [] } as unknown as VerifyReport,
      remaining: [],
      lines,
      durationMs: Date.now() - t0,
      engine: 'manual',
      quality: { score: 0, scoreBefore: 0, ready: false, fixed: fixes.length, timingIssuesLeft: 0 },
    };
  }
  progress(100);
  emit({ type: 'report', report });
  return { lines, fixes, report, parsed, verifiedBy, method: finalMethod, methodLabel };
}
