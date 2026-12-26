/**
 * Lyrics Review agent loop (server side). Reviews the selected edit's lyrics against its audio and the
 * official lyrics, re-listens to just the parts that look wrong, applies safe fixes, verifies, and
 * loops until the checks pass (or the rounds run out), then a final whole-clip check.
 *
 *   1. reference   official lyrics for the song (client-provided / LRCLIB synced / LRCLIB plain /
 *                  Genius; all free, no key) - repeats written out
 *   2. compare     current words vs the reference word by word: missing words, collapsed repeats,
 *                  wrong / misspelled words
 *   3. gaps        singing with no words (vocal activity of the decoded audio)
 *   4. re-listen   only those windows (padded) to Gemini with the surrounding lyrics and the expected
 *                  official words -> exact words with times -> safe fixes (src/utils/lyricsReview.ts)
 *   5. re-time     structural timing repair here; the browser then runs the in-browser precision
 *                  alignment on the changed lines
 *   6. verify      coverage + gaps + timing structure; failures loop back to 4 (up to maxRounds),
 *                  then reference-only fill of anchored slots, then a final whole-clip Gemini check
 *
 * Everything the network does comes in through `deps` so node:test runs the whole loop on mocks.
 * Every step and every change is emitted as an event (the route streams them as SSE).
 */
import type { Span } from '../utils/lyricCoverage.ts';
import { humanizeAiError, type ReadableAiError } from '../utils/aiErrors.ts';
import {
  applyHeardWords,
  describeVerify,
  diffWithReference,
  fillFromReference,
  fmtClock,
  flattenWords,
  fmtTime,
  planListenWindows,
  referenceTokens,
  sanitizeTiming,
  verifyLyrics,
  vocalGaps,
  type ListenWindow,
  type RefToken,
  type ReviewFix,
  type ReviewLine,
  type ReviewWord,
  type VerifyReport,
} from '../utils/lyricsReview.ts';

export type ReviewStepId = 'timing' | 'reference' | 'compare' | 'gaps' | 'relisten' | 'retime' | 'verify' | 'final';
export type ReviewStepStatus = 'active' | 'done' | 'skipped' | 'failed';

export type ReviewEvent =
  | { type: 'step'; id: ReviewStepId; status: ReviewStepStatus; label: string }
  | { type: 'log'; text: string; tone: 'info' | 'found' | 'fix' | 'warn' | 'ok' }
  | { type: 'progress'; pct: number }
  | { type: 'window'; start: number; end: number; reason: ListenWindow['reason']; round: number }
  | { type: 'fix'; fix: ReviewFix }
  | { type: 'lines'; lines: ReviewLine[]; round: number }
  | { type: 'verify'; report: VerifyReport; round: number }
  | { type: 'report'; report: ReviewReport }
  | { type: 'error'; message: string; code: string; retryAfterSec?: number };

export interface ReferenceLyrics {
  text: string;
  /** 'lrclib-synced' | 'lrclib' | 'genius' | 'client' ... */
  source: string;
}

export interface FinalCheckIssue {
  type: 'missing' | 'wrong' | 'timing' | 'other';
  start: number;
  end: number;
  heard?: string;
  note?: string;
}

export interface ReviewDeps {
  /** The official lyrics, or null when the song is unknown / not found. */
  reference: () => Promise<ReferenceLyrics | null>;
  /**
   * Hear one window again; words on the CLIP's timeline. Throws on an AI failure. Absent when the
   * server has no AI key: the review then uses the official lyrics + the audio analysis only.
   */
  listen?: (req: { start: number; end: number; expected: string[]; context: string; round: number }) => Promise<ReviewWord[]>;
  /** Whole-clip check by the AI; null when it could not run. Throws on an AI failure. */
  finalCheck?: (lines: ReviewLine[]) => Promise<FinalCheckIssue[] | null>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /**
   * Who listens (default Gemini on the server). The free on-device review (src/utils/freeReviewAgent.ts)
   * runs this same loop in the browser with on-device Whisper and a rule-based play-through check.
   */
  engine?: {
    /** Name used in error messages ("Gemini", "On-device Whisper"). */
    name: string;
    /** Log line when there is no listener. */
    noListenNote?: string;
    /** Step label when there is no listener. */
    noListenStep?: string;
    /** Step label while the final check runs. */
    finalLabel?: string;
  };
}

export interface ReviewInput {
  lines: ReviewLine[];
  durationSec: number;
  vocalPhrases?: Span[];
  /** Listen-verify rounds (default 3, at most 5). */
  maxRounds?: number;
  includeLocked?: boolean;
  /** Run the final whole-clip AI check (default true). */
  finalCheck?: boolean;
  /** Stop starting new work after this long (default 4 min, under the server's 5 min request limit). */
  budgetMs?: number;
  /** Windows heard at once (default 2: gentle on the free-tier rate limit). */
  parallel?: number;
  signal?: AbortSignal;
}

export interface ReviewReport {
  ok: boolean;
  /** 0..1 official words present (null: no usable reference). */
  completeness: number | null;
  completenessBefore: number | null;
  timingConfidence: number;
  timingConfidenceBefore: number;
  wordsBefore: number;
  wordsAfter: number;
  fixes: ReviewFix[];
  rounds: number;
  windowsHeard: number;
  reference: { source: string; usable: boolean } | null;
  finalCheck: { ran: boolean; issues: FinalCheckIssue[]; note?: string };
  verify: VerifyReport;
  /** What is still not right, in words (empty when verified). */
  remaining: string[];
  lines: ReviewLine[];
  durationMs: number;
  /** Which review made this report (absent = the Gemini review). 'manual' = the Manual Lyrics sync (pasted lyrics). */
  engine?: 'gemini' | 'free' | 'manual';
  /** Free / manual review: the play-through quality score and whether the video is ready. */
  quality?: ReviewQuality;
}

export interface ReviewQuality {
  /** 0-100 after the review. */
  score: number;
  /** 0-100 before the review. */
  scoreBefore: number;
  /** Everything checked out: the video is prepared. */
  ready: boolean;
  /** Issues found and fixed. */
  fixed: number;
  /** Flashing / hidden / overlapping / stray words left. */
  timingIssuesLeft: number;
}

class FatalReviewError extends Error {
  constructor(public readonly info: ReadableAiError) {
    super(info.message);
  }
}

const PERMANENT = new Set(['no_key', 'bad_key', 'billing', 'permission']);

export async function runLyricsReview(input: ReviewInput, deps: ReviewDeps, emit: (e: ReviewEvent) => void): Promise<ReviewReport | null> {
  const now = deps.now ?? (() => Date.now());
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const t0 = now();
  const budget = input.budgetMs ?? 240_000;
  const dur = Math.max(0.5, input.durationSec);
  const maxRounds = Math.max(1, Math.min(5, input.maxRounds ?? 3));
  const includeLocked = Boolean(input.includeLocked);
  const phrases = input.vocalPhrases?.length ? input.vocalPhrases : undefined;
  const aborted = () => Boolean(input.signal?.aborted);
  const outOfTime = () => now() - t0 > budget;
  const step = (id: ReviewStepId, status: ReviewStepStatus, label: string) => emit({ type: 'step', id, status, label });
  const log = (text: string, tone: Extract<ReviewEvent, { type: 'log' }>['tone'] = 'info') => emit({ type: 'log', text, tone });
  const progress = (pct: number) => emit({ type: 'progress', pct: Math.max(0, Math.min(100, Math.round(pct))) });

  let lines: ReviewLine[] = input.lines.map((l) => ({ ...l, words: (l.words || []).map((w) => ({ ...w })) }));
  const fixes: ReviewFix[] = [];
  const addFixes = (fs: ReviewFix[]) => {
    for (const f of fs) {
      fixes.push(f);
      emit({ type: 'fix', fix: f });
      log(f.label, 'fix');
    }
  };

  try {
    // 1. reference
    step('reference', 'active', 'Looking up the official lyrics…');
    progress(3);
    let ref: RefToken[] | null = null;
    let refInfo: ReviewReport['reference'] = null;
    try {
      const r = await deps.reference();
      if (r && r.text.trim()) {
        const toks = referenceTokens(r.text);
        if (toks.length >= 4) {
          ref = toks;
          refInfo = { source: r.source, usable: true };
        }
      }
    } catch (err) {
      log(`Could not fetch the official lyrics (${err instanceof Error ? err.message.slice(0, 100) : 'failed'}); reviewing against the audio only.`, 'warn');
    }
    if (ref) step('reference', 'done', `Official lyrics found (${refInfo!.source}, ${ref.length} words)`);
    else step('reference', 'skipped', 'No official lyrics for this song: the audio is the only reference');

    // 2. compare
    step('compare', 'active', 'Comparing your lyrics with the official lyrics word by word…');
    progress(8);
    const before = verifyLyrics(lines, { ref, vocalPhrases: phrases, durationSec: dur });
    if (ref) {
      const d = diffWithReference(lines, ref, dur);
      if (!d.usable) {
        log('The official lyrics found do not match what these lyrics sing (another song or version): not using them.', 'warn');
        ref = null;
        refInfo = refInfo ? { ...refInfo, usable: false } : null;
        step('compare', 'skipped', 'Official lyrics do not match this clip');
      } else {
        const inner = d.missing.filter((g) => !g.edge);
        const n = inner.reduce((k, g) => k + g.words.length, 0);
        if (n) {
          log(`Found ${n} missing ${n === 1 ? 'word' : 'words'} in ${inner.length} ${inner.length === 1 ? 'place' : 'places'} (${Math.round(d.coverage * 100)}% of the official words present).`, 'found');
          for (const g of inner.slice(0, 8)) {
            const whole = g.words.length >= 4;
            log(`${whole ? 'Missing line' : 'Missing'} "${g.words.join(' ')}" near ${fmtTime(g.start)}${whole && isRepeatOfEarlier(ref, g) ? ' (a repeat that was collapsed)' : ''}`, 'found');
          }
        } else log('Every official word in this part of the song is present.', 'ok');
        if (d.issues.length) log(`${d.issues.length} ${d.issues.length === 1 ? 'word is' : 'words are'} written differently from the official lyrics.`, 'found');
        step('compare', 'done', n ? `${n} missing ${n === 1 ? 'word' : 'words'}, ${d.issues.length} to check` : `Complete against the official lyrics${d.issues.length ? `, ${d.issues.length} to check` : ''}`);
      }
    } else step('compare', 'skipped', 'Nothing to compare with');

    // 3. gaps
    step('gaps', 'active', 'Listening for singing that has no words…');
    progress(12);
    const gaps0 = vocalGaps(lines, phrases, dur);
    if (!phrases) step('gaps', 'skipped', 'No vocal analysis for this audio');
    else if (gaps0.length) {
      step('gaps', 'done', `${gaps0.length} ${gaps0.length === 1 ? 'stretch' : 'stretches'} of singing with no words`);
      for (const g of gaps0.slice(0, 6)) log(`Singing with no words at ${fmtClock(g.start)}–${fmtClock(g.end)}`, 'found');
    } else step('gaps', 'done', 'Every stretch of singing has words');

    // 4-6. listen, fix, verify - rounds
    let rounds = 0;
    let windowsHeard = 0;
    let lastVerify = before;
    const heardKeys = new Map<string, number>();
    const listenRound = async (windows: ListenWindow[], round: number, base: number, span: number) => {
      let done = 0;
      const queue = windows.slice();
      const worker = async () => {
        while (queue.length && !aborted() && !outOfTime()) {
          const win = queue.shift()!;
          emit({ type: 'window', start: win.start, end: win.end, reason: win.reason, round });
          log(`Re-listening ${fmtClock(win.start)}–${fmtClock(win.end)}${win.expected.length ? ` (expecting "${win.expected.slice(0, 8).join(' ')}${win.expected.length > 8 ? '…' : ''}")` : win.reason === 'gap' ? ' (singing with no words)' : ''}…`);
          const heard = await listenWithRetry(win, round);
          windowsHeard++;
          heardKeys.set(windowKey(win), (heardKeys.get(windowKey(win)) || 0) + 1);
          if (heard) {
            const r = applyHeardWords(lines, win, heard, { durationSec: dur, round, ref, includeLocked });
            lines = r.lines as ReviewLine[];
            addFixes(r.fixes);
            for (const s of r.skipped.slice(0, 3)) log(`Kept out "${s.text}" at ${fmtTime(s.start)}: ${s.why}.`, 'info');
            if (!r.fixes.length) log(`Nothing to add at ${fmtClock(win.start)}–${fmtClock(win.end)}.`, 'info');
            emit({ type: 'lines', lines, round });
          }
          done++;
          progress(base + (span * done) / Math.max(1, windows.length));
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, Math.min(input.parallel ?? 2, windows.length)) }, worker));
    };

    const listenWithRetry = async (win: ListenWindow, round: number): Promise<ReviewWord[] | null> => {
      const context = lines
        .filter((l) => l.end > win.start - 4 && l.start < win.end + 4)
        .map((l) => `[${fmtTime(l.start)}] ${l.text}`)
        .join('\n');
      for (let attempt = 0; attempt < 4; attempt++) {
        if (aborted()) return null;
        try {
          if (!deps.listen) return null;
          return await deps.listen({ start: win.start, end: win.end, expected: win.expected, context, round });
        } catch (err) {
          const h = humanizeAiError(err, deps.engine?.name ?? 'Gemini');
          if (PERMANENT.has(h.code)) throw new FatalReviewError(h);
          if (h.code === 'rate_limit' && attempt < 3) {
            const wait = Math.min(30, h.retryAfterSec ?? 5 * 2 ** attempt);
            log(`Gemini is at its free-tier rate limit: waiting ${wait} s, then trying again…`, 'warn');
            await sleep(wait * 1000);
            continue;
          }
          if (h.retryable && attempt < 1) {
            log(`${h.message} Retrying ${fmtClock(win.start)}–${fmtClock(win.end)}…`, 'warn');
            await sleep(1500);
            continue;
          }
          log(`Skipped ${fmtClock(win.start)}–${fmtClock(win.end)}: ${h.message}`, 'warn');
          return null;
        }
      }
      return null;
    };

    step('relisten', 'active', 'Re-listening to the parts that need it…');
    if (!deps.listen) {
      log(deps.engine?.noListenNote ?? 'AI listening is not set up on this server (GEMINI_API_KEY is missing): the review can only use the official lyrics and the audio analysis. Add the key in AI Studio > Secrets for the full review.', deps.engine ? 'info' : 'warn');
    }
    for (let round = 1; round <= maxRounds && deps.listen; round++) {
      if (aborted() || outOfTime()) break;
      const d = ref ? diffWithReference(lines, ref, dur) : null;
      const missing = d?.usable ? d.missing : [];
      const gaps = vocalGaps(lines, phrases, dur);
      const ends = lastVerify.endsEarlySec >= 1.5 ? [{ start: Math.max(0, lastLyricEnd(lines)), end: dur }] : [];
      // a window heard twice with nothing new is not asked a third time
      // words written differently from the official lyrics are heard again too (respelled only when heard the official way)
      const flatNow = d?.usable ? flattenWords(lines) : [];
      const checks = d?.usable ? d.issues.filter((i) => flatNow[i.flat] && !(lines[flatNow[i.flat].li]?.locked && !includeLocked)).map((i) => ({ start: flatNow[i.flat].start - 0.3, end: flatNow[i.flat].end + 0.3, expected: [i.ref] })) : [];
      const windows = planListenWindows({ missing, gaps: [...gaps, ...ends], extra: checks, durationSec: dur, maxWindows: 24 }).filter((w) => (heardKeys.get(windowKey(w)) || 0) < 2);
      if (!windows.length) {
        if (round === 1) log('Nothing needs re-listening.', 'ok');
        break;
      }
      rounds = round;
      log(`Round ${round}: re-listening to ${windows.length} ${windows.length === 1 ? 'part' : 'parts'}.`, 'info');
      const base = 15 + ((round - 1) * 55) / maxRounds;
      await listenRound(windows, round, base, 55 / maxRounds);
      // 5. structural re-time of everything touched (the browser re-times changed lines precisely)
      const s = sanitizeTiming(lines, dur, round, includeLocked);
      lines = s.lines as ReviewLine[];
      if (s.fixes.length) addFixes(s.fixes);
      // 6. verify
      lastVerify = verifyLyrics(lines, { ref, vocalPhrases: phrases, durationSec: dur });
      emit({ type: 'verify', report: lastVerify, round });
      log(describeVerify(lastVerify), lastVerify.ok ? 'ok' : 'warn');
      if (lastVerify.ok) break;
    }
    if (!deps.listen) step('relisten', deps.engine ? 'skipped' : 'failed', deps.engine?.noListenStep ?? 'Re-listening needs the Gemini key on the server (GEMINI_API_KEY)');
    else step('relisten', rounds ? 'done' : 'skipped', rounds ? `${windowsHeard} ${windowsHeard === 1 ? 'part' : 'parts'} re-heard in ${rounds} ${rounds === 1 ? 'round' : 'rounds'}` : 'Nothing needed re-listening');

    // official words no re-listen heard: only into anchored slots that have singing
    if (ref && !aborted()) {
      const f = fillFromReference(lines, ref, { durationSec: dur, round: rounds + 1, includeLocked, vocalPhrases: phrases });
      if (f.fixes.length) {
        lines = f.lines as ReviewLine[];
        addFixes(f.fixes);
        emit({ type: 'lines', lines, round: rounds + 1 });
      }
      for (const s of f.skipped.slice(0, 4)) log(`Left "${s.text}" near ${fmtTime(s.start)}: ${s.why}.`, 'warn');
    }

    step('retime', 'active', 'Fixing word timing (order, overlaps, ends)…');
    progress(74);
    const s2 = sanitizeTiming(lines, dur, rounds + 1, includeLocked);
    lines = s2.lines as ReviewLine[];
    if (s2.fixes.length) addFixes(s2.fixes);
    const changedLines = new Set(fixes.map((f) => f.lineId)).size;
    step('retime', 'done', changedLines ? `${changedLines} changed ${changedLines === 1 ? 'line' : 'lines'} to re-time precisely on this device` : 'Timing structure is clean');

    // final whole-clip check
    const finalInfo: ReviewReport['finalCheck'] = { ran: false, issues: [] };
    if (input.finalCheck !== false && deps.finalCheck && !aborted() && !outOfTime()) {
      step('final', 'active', deps.engine?.finalLabel ?? 'Final check: the AI listens to the whole clip with the finished lyrics…');
      progress(80);
      try {
        const issues = (await deps.finalCheck(lines)) || [];
        finalInfo.ran = true;
        finalInfo.issues = issues.filter((i) => Number.isFinite(i.start) && Number.isFinite(i.end) && i.end >= i.start).slice(0, 20);
        if (!finalInfo.issues.length) step('final', 'done', deps.engine ? 'The play-through found nothing missing or wrong' : 'The AI heard nothing missing or wrong');
        else {
          for (const i of finalInfo.issues.slice(0, 6)) log(`Final check: ${i.type} at ${fmtClock(i.start)}–${fmtClock(i.end)}${i.heard ? ` (heard "${i.heard}")` : ''}${i.note ? ` – ${i.note}` : ''}`, 'found');
          // one more listen on the places it flagged
          const checkWins = planListenWindows({ missing: [], gaps: [], extra: finalInfo.issues.filter((i) => i.type === 'missing' || i.type === 'wrong').map((i) => ({ start: i.start, end: Math.max(i.end, i.start + 1) })), durationSec: dur, maxWindows: 8 });
          if (checkWins.length && !outOfTime()) {
            rounds++;
            await listenRound(checkWins, rounds, 82, 10);
            const s3 = sanitizeTiming(lines, dur, rounds, includeLocked);
            lines = s3.lines as ReviewLine[];
            if (s3.fixes.length) addFixes(s3.fixes);
          }
          step('final', 'done', `${deps.engine ? 'The play-through' : 'The AI'} flagged ${finalInfo.issues.length} ${finalInfo.issues.length === 1 ? 'spot' : 'spots'}${checkWins.length ? ', re-heard' : ''}`);
        }
      } catch (err) {
        const h = humanizeAiError(err, deps.engine?.name ?? 'Gemini');
        if (PERMANENT.has(h.code)) throw new FatalReviewError(h);
        finalInfo.note = h.message;
        step('final', 'failed', `Final check could not run: ${h.message}`);
      }
    } else step('final', 'skipped', outOfTime() ? 'Out of time for the final check' : 'Final check off');

    // verify (last)
    step('verify', 'active', 'Verifying the finished lyrics…');
    progress(95);
    const v = verifyLyrics(lines, { ref, vocalPhrases: phrases, durationSec: dur });
    emit({ type: 'verify', report: v, round: rounds + 1 });
    emit({ type: 'lines', lines, round: rounds + 1 });
    const remaining = [...v.problems, ...v.missingSamples.map((m) => `missing ${m}`), ...finalInfo.issues.filter((i) => i.type !== 'missing').map((i) => `${i.type} at ${fmtClock(i.start)}${i.heard ? ` (heard "${i.heard}")` : ''}`)];
    step('verify', v.ok ? 'done' : 'failed', describeVerify(v));
    log(describeVerify(v), v.ok ? 'ok' : 'warn');
    progress(100);
    const report: ReviewReport = {
      ok: v.ok && !finalInfo.issues.some((i) => i.type === 'missing'),
      completeness: v.completeness,
      completenessBefore: before.completeness,
      timingConfidence: v.timingConfidence,
      timingConfidenceBefore: before.timingConfidence,
      wordsBefore: before.totalWords,
      wordsAfter: v.totalWords,
      fixes,
      rounds,
      windowsHeard,
      reference: refInfo,
      finalCheck: finalInfo,
      verify: v,
      remaining: Array.from(new Set(remaining)).slice(0, 12),
      lines,
      durationMs: now() - t0,
    };
    emit({ type: 'report', report });
    return report;
  } catch (err) {
    const h = err instanceof FatalReviewError ? err.info : humanizeAiError(err, 'The review');
    emit({ type: 'error', message: h.message, code: h.code, ...(h.retryAfterSec ? { retryAfterSec: h.retryAfterSec } : {}) });
    return null;
  }
}

const windowKey = (w: { start: number; end: number }) => `${Math.round(w.start)}-${Math.round(w.end)}`;

function lastLyricEnd(lines: ReadonlyArray<ReviewLine>): number {
  let e = 0;
  for (const l of lines) for (const w of l.words || []) e = Math.max(e, w.end);
  return e;
}

/** A missing group that is a whole official line sung earlier in the reference too (a collapsed repeat). */
function isRepeatOfEarlier(ref: ReadonlyArray<RefToken>, g: { refFrom: number; refTo: number }): boolean {
  const text = ref.slice(g.refFrom, g.refTo + 1).map((t) => t.text.toLowerCase()).join(' ');
  const earlier = ref.slice(0, g.refFrom).map((t) => t.text.toLowerCase()).join(' ');
  return text.length > 8 && earlier.includes(text);
}
