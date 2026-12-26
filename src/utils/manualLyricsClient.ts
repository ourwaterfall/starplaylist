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
 *                  server AI key / offline it falls back to the on-device Free Review agent.
 *   4. verify      completeness against the pasted words, timing health and a 0-100 quality score.
 *
 * Every step, finding and fix is emitted as a ReviewEvent (the panel shows them live). Everything
 * the network does comes in through `run`, so node:test runs it on mocks.
 */
import { encodeAudioSliceToWav } from './audioExtract';
import { providerAuthHeaders } from './providerClient';
import { runPrecisionOnBuffer } from './precisionSync';
import { analyzeVocalOnsets, mixToMono } from './audioRefine';
import { runLyricsReviewClient, reviewSampleRate, LyricsReviewError } from './lyricsReviewClient';
import { runFreeReviewClient } from './freeReviewClient';
import { isReady, qualityScore } from './freeReviewAgent';
import { measureTimingHealth } from './lyricTimingDoctor';
import { cloneLines, referenceTokens, sanitizeTiming, verifyLyrics, type ReviewFix, type ReviewLine, type VerifyReport } from './lyricsReview';
import { readsAsOfficial } from './lyricQuality';
import { adoptPastedLines, applyPastedWords, MANUAL_AI_MAX_LINES, manualSeedLines, parseManualLyrics, type ManualLyricLine, type ParsedManualLyrics } from './manualLyrics';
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
  /** Allow the on-device Whisper re-listen when the AI review is unavailable. */
  listen?: boolean;
  signal?: AbortSignal;
  onEvent: (e: ReviewEvent) => void;
  /** test seams */
  fetchImpl?: typeof fetch;
  encode?: (buf: AudioBuffer, from: number, to: number, rate: number) => Promise<Blob>;
  precision?: typeof runPrecisionOnBuffer | null;
  review?: typeof runLyricsReviewClient;
  freeReview?: typeof runFreeReviewClient;
  analyze?: (buf: AudioBuffer) => VocalAnalysisLike | null;
  authHeaders?: () => Promise<Record<string, string>>;
}

export interface ManualLyricsOutcome {
  lines: ReviewLine[];
  fixes: ReviewFix[];
  report: ReviewReport;
  parsed: ParsedManualLyrics;
  /** Which verifier completed the review: the server AI review or the on-device free review. */
  verifiedBy: 'gemini' | 'free';
}

const defaultAnalyze = (buf: AudioBuffer): VocalAnalysisLike | null => {
  try {
    return analyzeVocalOnsets(mixToMono(buf), buf.sampleRate);
  } catch {
    return null;
  }
};

/** The AI word-timing pass: the pasted lines timed word by word against the audio. */
async function requestAiWordTiming(run: ManualLyricsRun, lines: ReadonlyArray<ManualLyricLine>, dur: number): Promise<RawTimedLine[]> {
  const doFetch = run.fetchImpl ?? ((u: RequestInfo | URL, i?: RequestInit) => fetch(u, i));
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
  const resp = await doFetch('/api/refine-timing', { method: 'POST', headers, body: form, signal: run.signal });
  const ct = (resp.headers?.get?.('content-type') || '').toLowerCase();
  if (ct.includes('text/html')) throw new Error('the server returned a web page instead of timing');
  const data = (await resp.json().catch(() => null)) as { error?: string; result?: { lines?: RawTimedLine[] } } | null;
  if (!resp.ok || !data?.result?.lines?.length) throw new Error(data?.error || `HTTP ${resp.status}`);
  return data.result.lines;
}

export async function runManualLyricsSync(run: ManualLyricsRun): Promise<ManualLyricsOutcome> {
  const emit = run.onEvent;
  const dur = Math.max(0.5, Number(run.durationSec) || 0.5);
  const t0 = Date.now();
  const aborted = () => Boolean(run.signal?.aborted);
  const abortErr = () => new DOMException('Aborted', 'AbortError');
  const step = (id: Extract<ReviewEvent, { type: 'step' }>['id'], status: Extract<ReviewEvent, { type: 'step' }>['status'], label: string) => emit({ type: 'step', id, status, label });
  const log = (text: string, tone: Extract<ReviewEvent, { type: 'log' }>['tone'] = 'info') => emit({ type: 'log', text, tone });
  const progress = (pct: number) => emit({ type: 'progress', pct: Math.max(0, Math.min(100, Math.round(pct))) });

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

  /* 2. timing: place on the singing, AI word timing, precision re-time ------------------- */
  step('timing', 'active', 'Placing every line on the singing…');
  let analysis: VocalAnalysisLike | null = null;
  try {
    analysis = (run.analyze ?? defaultAnalyze)(run.audioBuffer);
  } catch {
    analysis = null;
  }
  const seed = manualSeedLines(parsed, analysis, dur);
  if (!seed.length) throw new LyricsReviewError('The pasted lyrics could not be turned into timed lines.', 'empty');
  let lines: ReviewLine[] = cloneLines(seed);
  emit({ type: 'lines', lines: cloneLines(lines), round: 1 });
  log(`Placed ${seed.length} ${seed.length === 1 ? 'line' : 'lines'} on the singing as a starting point.`, 'info');
  progress(8);

  let timedBy: 'ai' | 'device' | 'both' | null = null;
  const aiLines = parsed.lines.slice(0, MANUAL_AI_MAX_LINES);
  if (!aborted()) {
    step('timing', 'active', 'AI: timing every word of your lyrics to the vocals…');
    try {
      const got = await requestAiWordTiming(run, aiLines, dur);
      const seedHead = seed.slice(0, aiLines.length);
      const officialTexts = aiLines.map((l) => l.text);
      let adopted: ReviewLine[] | null = null;
      let matched = 1;
      if (readsAsOfficial(got, officialTexts)) adopted = adoptPastedLines(got, seedHead, dur);
      if (!adopted) {
        const enforced = applyPastedWords(got, officialTexts, dur);
        if (enforced && enforced.matched >= 0.5) {
          adopted = adoptPastedLines(enforced.lines, seedHead, dur);
          matched = enforced.matched;
        }
      }
      if (adopted) {
        lines = [...adopted, ...seed.slice(aiLines.length)];
        timedBy = 'ai';
        emit({ type: 'lines', lines: cloneLines(lines), round: 1 });
        const words = adopted.reduce((n, l) => n + l.words.length, 0);
        log(`AI timed ${words} ${words === 1 ? 'word' : 'words'} to the vocals${matched < 0.999 ? ` (${Math.round(matched * 100)}% matched your words; the rest were spread between their timed neighbours)` : ''}.`, 'found');
      } else {
        log('The AI timing did not line up with your words: timing them on this device instead.', 'warn');
      }
    } catch (err) {
      if (aborted()) throw abortErr();
      const msg = err instanceof Error ? err.message : String(err);
      log(`AI word timing unavailable (${msg}): timing every word on this device instead.`, 'warn');
    }
  }
  progress(26);

  const precision = run.precision === undefined ? runPrecisionOnBuffer : run.precision;
  if (precision && !aborted()) {
    step('timing', 'active', 'Re-timing every word against the vocals on this device…');
    try {
      const p = await precision(run.audioBuffer, cloneLines(lines), 'power', { signal: run.signal });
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
            if (Math.abs(ns - w.start) >= 0.01 || Math.abs(ne - w.end) >= 0.01) moved++;
            return { ...w, start: ns, end: ne };
          });
          if (!moved) return l;
          movedWords += moved;
          movedLines++;
          return { ...l, words: ws, start: ws[0].start, end: ws[ws.length - 1].end };
        });
        const cleaned = sanitizeTiming(next, dur, 1);
        lines = cleaned.lines as ReviewLine[];
        emit({ type: 'lines', lines: cloneLines(lines), round: 1 });
        timedBy = timedBy === 'ai' ? 'both' : 'device';
        if (movedWords) log(`Re-timed ${movedWords} ${movedWords === 1 ? 'word' : 'words'} on ${movedLines} ${movedLines === 1 ? 'line' : 'lines'} to the vocals on this device.`, 'fix');
        else log('The timing already sat on the vocals: nothing to move.', 'ok');
      }
    } catch (err) {
      if (aborted()) throw abortErr();
      log('Precision re-timing is not available here: keeping the timing from above.', 'warn');
    }
  }
  if (timedBy === 'ai' || timedBy === 'both') step('timing', 'done', 'Every word timed to the vocals (AI timing refined on this device)');
  else if (timedBy === 'device') step('timing', 'done', 'Every word timed to the vocals on this device');
  else step('timing', 'skipped', 'AI word timing unavailable: lines placed on the singing only');
  progress(42);

  /* 3. verify against the vocals: the review agent (AI, else on this device) -------------- */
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
    if (e.type === 'fix' && !fixes.some((f) => f.id === e.fix.id)) fixes.push(e.fix);
    emit(e);
  };
  const review = run.review ?? runLyricsReviewClient;
  const freeReview = run.freeReview ?? runFreeReviewClient;
  step('compare', 'active', 'Verifying every word against the vocals…');
  let verifiedBy: 'gemini' | 'free' = 'gemini';
  let outcome: { lines: ReviewLine[]; fixes: ReviewFix[]; report: ReviewReport } | null = null;
  try {
    outcome = await review({
      lines: cloneLines(lines),
      audioBuffer: run.audioBuffer,
      durationSec: dur,
      vocalPhrases: run.vocalPhrases,
      title: run.title,
      artist: run.artist,
      lrclibId: run.lrclibId,
      officialLyrics: parsed.text,
      signal: run.signal,
      onEvent: forward,
      fetchImpl: run.fetchImpl,
      encode: run.encode,
      precision: run.precision,
      authHeaders: run.authHeaders,
    });
  } catch (err) {
    if (aborted() || (err instanceof Error && err.name === 'AbortError')) throw abortErr();
    const msg = err instanceof Error ? err.message : String(err);
    log(`AI verification unavailable (${msg}). Verifying on this device instead.`, 'warn');
    verifiedBy = 'free';
    step('compare', 'active', 'Verifying every word against the vocals on this device…');
    outcome = await freeReview({
      lines: cloneLines(lines),
      audioBuffer: run.audioBuffer,
      durationSec: dur,
      vocalPhrases: run.vocalPhrases,
      title: run.title,
      artist: run.artist,
      lrclibId: run.lrclibId,
      officialLyrics: parsed.text,
      listen: Boolean(run.listen),
      signal: run.signal,
      onEvent: forward,
    });
  }
  if (aborted()) throw abortErr();
  if (!outcome || !outcome.report) {
    const info = subError as { message: string; code: string } | null;
    throw new LyricsReviewError(info?.message || 'The verification stopped before it finished. Your lyrics were not changed.', info?.code || 'unknown');
  }
  for (const f of outcome.fixes) if (!fixes.some((x) => x.id === f.id)) fixes.push(f);
  lines = cloneLines(outcome.lines);
  subReport = outcome.report;
  progress(94);

  /* 4. final check: completeness against the pasted words, timing health, quality score --- */
  const ref = referenceTokens(parsed.text);
  const sub = (subReport as ReviewReport | null) ?? outcome.report;
  const finalVerifyRaw = verifyLyrics(lines, { ref, vocalPhrases: run.vocalPhrases, durationSec: dur });
  const completeness = finalVerifyRaw.completeness ?? sub.completeness;
  const verify: VerifyReport = { ...finalVerifyRaw, completeness };
  const health = measureTimingHealth(lines as unknown as LyricLine[], { minWordSec: 0.1 });
  const score = qualityScore(verify, health);
  const ready = isReady(verify, health, score);
  const timingLeft = health.flashing + health.hidden + health.overlaps + health.strays;
  const before = cloneLines(run.beforeLines ?? []);
  const beforeVerify = verifyLyrics(before, { ref, vocalPhrases: run.vocalPhrases, durationSec: dur });
  const beforeHealth = measureTimingHealth(before as unknown as LyricLine[], { minWordSec: 0.1 });
  const scoreBefore = beforeVerify.totalWords ? qualityScore(beforeVerify, beforeHealth) : 0;
  const remaining = Array.from(new Set([...verify.problems, ...(sub.remaining || [])])).slice(0, 12);
  const quality: ReviewQuality = { score, scoreBefore, ready, fixed: fixes.length, timingIssuesLeft: timingLeft };
  step('verify', ready ? 'done' : 'failed', ready ? `Ready ✓ every word verified (quality ${score}/100)` : `Quality ${score}/100: ${remaining.slice(0, 2).join('; ') || 'needs a look'}`);
  log(ready ? `Ready ✓ video prepared. Quality ${scoreBefore} → ${score}/100, ${fixes.length} ${fixes.length === 1 ? 'fix' : 'fixes'}.` : `Quality ${scoreBefore} → ${score}/100. Still needs attention: ${remaining.slice(0, 3).join('; ') || 'needs a look'}.`, ready ? 'ok' : 'warn');
  emit({ type: 'verify', report: verify, round: sub.rounds + 2 });
  progress(100);
  const report: ReviewReport = {
    ok: ready,
    completeness,
    completenessBefore: beforeVerify.completeness,
    timingConfidence: verify.timingConfidence,
    timingConfidenceBefore: beforeVerify.timingConfidence,
    wordsBefore: beforeVerify.totalWords,
    wordsAfter: verify.totalWords,
    fixes,
    rounds: sub.rounds,
    windowsHeard: sub.windowsHeard,
    reference: { source: 'your pasted lyrics', usable: true },
    finalCheck: sub.finalCheck,
    verify,
    remaining,
    lines,
    durationMs: Date.now() - t0,
    engine: 'manual',
    quality,
  };
  emit({ type: 'report', report });
  return { lines, fixes, report, parsed, verifiedBy };
}
