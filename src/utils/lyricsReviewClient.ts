/**
 * Browser side of the Lyrics Review agent: sends the selected edit's audio + lyrics to
 * /api/lyrics-review, follows the live SSE stream (every step, finding and fix is passed to
 * `onEvent` as it happens, so the panel and the preview can show the agent at work), then re-times
 * the changed lines with the in-browser precision alignment and verifies the result.
 */
import { encodeAudioSliceToWav } from './audioExtract';
import { extractSseFrames } from './transcribeStream';
import { humanizeAiError } from './aiErrors';
import { providerAuthHeaders } from './providerClient';
import { runPrecisionOnBuffer } from './precisionSync';
import { MAX_TRANSCRIBE_CHUNK_BYTES } from './transcriptionPlan';
import { cloneLines, describeVerify, fmtTime, newFixId, sanitizeTiming, verifyLyrics, type ReviewFix, type ReviewLine } from './lyricsReview';
import type { ReviewEvent, ReviewReport } from '../server/lyricsReview';
import type { Span } from './lyricCoverage';
import { guardedFetch } from './rateGuard';

export type { ReviewEvent, ReviewReport };

export interface LyricsReviewRun {
  lines: ReviewLine[];
  audioBuffer: AudioBuffer;
  durationSec: number;
  vocalPhrases?: Span[];
  title?: string;
  artist?: string;
  lrclibId?: number;
  officialLyrics?: string;
  includeLocked?: boolean;
  maxRounds?: number;
  signal?: AbortSignal;
  onEvent: (e: ReviewEvent) => void;
  /** test seams */
  fetchImpl?: typeof fetch;
  encode?: (buf: AudioBuffer, from: number, to: number, rate: number) => Promise<Blob>;
  precision?: typeof runPrecisionOnBuffer | null;
  authHeaders?: () => Promise<Record<string, string>>;
}

export interface LyricsReviewOutcome {
  lines: ReviewLine[];
  fixes: ReviewFix[];
  report: ReviewReport;
}

export class LyricsReviewError extends Error {
  constructor(message: string, public readonly code: string, public readonly retryAfterSec?: number) {
    super(message);
    this.name = 'LyricsReviewError';
  }
}

/** Sample rate that keeps the clip under the upload size the app uses for AI requests. */
export function reviewSampleRate(durationSec: number): number {
  return Math.max(8000, Math.min(16000, Math.floor((MAX_TRANSCRIBE_CHUNK_BYTES * 0.88) / Math.max(1, durationSec * 2))));
}

export async function runLyricsReviewClient(run: LyricsReviewRun): Promise<LyricsReviewOutcome> {
  const emit = run.onEvent;
  const doFetch = run.fetchImpl ?? ((u: RequestInfo | URL, i?: RequestInit) => guardedFetch(u, i));
  const encode = run.encode ?? encodeAudioSliceToWav;
  const precision = run.precision === undefined ? runPrecisionOnBuffer : run.precision;
  const dur = Math.max(0.5, run.durationSec);

  emit({ type: 'step', id: 'reference', status: 'active', label: 'Preparing the clip audio…' });
  const audio = await encode(run.audioBuffer, 0, dur, reviewSampleRate(dur));
  const form = new FormData();
  form.append('audio', audio, 'clip.wav');
  form.append('mimeType', 'audio/wav');
  form.append('durationSec', String(dur));
  form.append('linesJson', JSON.stringify(run.lines.map((l) => ({ id: l.id, text: l.text, start: l.start, end: l.end, words: l.words, ...(l.locked ? { locked: true } : {}), ...(l.section ? { section: l.section } : {}) }))));
  if (run.vocalPhrases?.length) form.append('vocalPhrasesJson', JSON.stringify(run.vocalPhrases));
  if (run.title) form.append('titleHint', run.title);
  if (run.artist) form.append('artistHint', run.artist);
  if (run.lrclibId) form.append('lrclibId', String(run.lrclibId));
  if (run.officialLyrics) form.append('officialLyrics', run.officialLyrics);
  if (run.includeLocked) form.append('includeLocked', 'true');
  if (run.maxRounds) form.append('maxRounds', String(run.maxRounds));

  let resp: Response;
  try {
    resp = await doFetch('/api/lyrics-review', {
      method: 'POST',
      headers: { Accept: 'text/event-stream', ...(await (run.authHeaders ?? providerAuthHeaders)().catch(() => ({}))) },
      body: form,
      signal: run.signal,
    });
  } catch (err) {
    if (run.signal?.aborted) throw err;
    const h = humanizeAiError(err, 'The server');
    throw new LyricsReviewError(h.code === 'network' ? 'Could not reach the server for the review. Check your connection and try again.' : h.message, h.code);
  }
  if (!resp.ok || !/event-stream/.test(resp.headers.get('content-type') || '')) {
    const body = (await resp.json().catch(() => null)) as { error?: string; code?: string; retryAfterSec?: number } | null;
    const h = humanizeAiError(Object.assign(new Error(body?.error || `HTTP ${resp.status}`), { status: resp.status }), 'The review');
    throw new LyricsReviewError(body?.error || h.message, body?.code || h.code, body?.retryAfterSec);
  }

  let lines: ReviewLine[] = cloneLines(run.lines);
  const fixes: ReviewFix[] = [];
  let report: ReviewReport | null = null;
  let failure: LyricsReviewError | null = null;
  const handle = (event: string, data: string) => {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(data) as Record<string, unknown>;
    } catch {
      return;
    }
    const e = { type: event, ...payload } as ReviewEvent;
    if (e.type === 'lines') lines = e.lines;
    else if (e.type === 'fix') fixes.push(e.fix);
    else if (e.type === 'report') {
      report = e.report;
      lines = e.report.lines;
    } else if (e.type === 'error') failure = new LyricsReviewError(e.message, e.code, e.retryAfterSec);
    emit(e);
  };
  const reader = resp.body?.getReader();
  if (!reader) throw new LyricsReviewError('The review stream could not be read in this browser.', 'unknown');
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    const { frames, rest } = extractSseFrames(buf, done);
    buf = rest;
    for (const f of frames) handle(f.event, f.data);
    if (done) break;
  }
  if (failure) throw failure;
  if (!report) throw new LyricsReviewError('The review stopped before it finished (the connection closed). Your lyrics were not changed.', 'network');
  const final = report as ReviewReport;

  // 5. precise re-time of the changed lines on this device (the in-browser precision alignment)
  const changedIds = new Set(fixes.filter((f) => f.kind === 'add' || f.kind === 'fix').map((f) => f.lineId));
  if (changedIds.size && precision && !run.signal?.aborted) {
    emit({ type: 'step', id: 'retime', status: 'active', label: `Re-timing ${changedIds.size} changed ${changedIds.size === 1 ? 'line' : 'lines'} against the vocals on this device…` });
    try {
      const subset = lines.filter((l) => changedIds.has(l.id) && (!l.locked || run.includeLocked));
      const prec = subset.length ? await precision(run.audioBuffer, cloneLines(subset), 'power', { signal: run.signal }) : null;
      if (prec?.lines?.length) {
        const byId = new Map(prec.lines.map((l) => [l.id, l]));
        const moved: ReviewFix[] = [];
        lines = lines.map((l) => {
          const p = byId.get(l.id);
          if (!p || p.words.length !== l.words.length) return l;
          const ws = l.words.map((w, k) => ({ ...w, start: p.words[k].start, end: p.words[k].end }));
          const changed = l.words
            .map((w, k) => ({ text: w.text, start: ws[k].start, end: ws[k].end, beforeStart: w.start, beforeEnd: w.end }))
            .filter((x) => Math.abs(x.start - x.beforeStart) >= 0.01 || Math.abs(x.end - x.beforeEnd) >= 0.01);
          if (changed.length) moved.push({ id: newFixId(), kind: 'retime', lineId: l.id, words: changed, at: changed[0].start, source: 'timing', round: final.rounds + 1, label: `Re-timed ${changed.length} ${changed.length === 1 ? 'word' : 'words'} at ${fmtTime(changed[0].start)} to the vocals` });
          return { ...l, words: ws, start: ws[0]?.start ?? l.start, end: ws[ws.length - 1]?.end ?? l.end };
        });
        const s = sanitizeTiming(lines, dur, final.rounds + 1, run.includeLocked);
        lines = s.lines as ReviewLine[];
        for (const f of [...moved, ...s.fixes]) {
          fixes.push(f);
          emit({ type: 'fix', fix: f });
        }
        const n = moved.reduce((k, f) => k + f.words.length, 0);
        emit({ type: 'log', text: `Re-timed ${n} ${n === 1 ? 'word' : 'words'} to the vocals.`, tone: 'fix' });
        emit({ type: 'lines', lines, round: final.rounds + 1 });
      }
      emit({ type: 'step', id: 'retime', status: 'done', label: 'Changed lines re-timed to the vocals' });
    } catch (err) {
      if (run.signal?.aborted) throw err;
      emit({ type: 'step', id: 'retime', status: 'failed', label: 'Precise re-time skipped on this device (the AI timing is kept)' });
    }
  }

  // verify again after the local re-time (the words did not change; timing did)
  const v = verifyLyrics(lines, { vocalPhrases: run.vocalPhrases, durationSec: dur });
  const verify = { ...v, completeness: final.completeness, missingWords: final.verify.missingWords, missingSamples: final.verify.missingSamples, differing: final.verify.differing };
  const problems = [...v.problems, ...final.verify.problems.filter((p) => /official/.test(p))];
  verify.problems = Array.from(new Set(problems));
  verify.ok = verify.problems.length === 0;
  emit({ type: 'verify', report: verify, round: final.rounds + 1 });
  const out: ReviewReport = { ...final, fixes, lines, verify, timingConfidence: v.timingConfidence, ok: final.ok && verify.ok };
  emit({ type: 'log', text: describeVerify(verify), tone: verify.ok ? 'ok' : 'warn' });
  emit({ type: 'report', report: out });
  return { lines, fixes, report: out };
}
