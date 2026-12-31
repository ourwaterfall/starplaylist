/**
 * Deep sync, browser side (Dec 2026): one flow for the Improve sync button AND every import.
 *
 *   1. Vocal focus: a vocals-forward 16 kHz copy of the audio (vocalFocus.ts) and its vocal onsets.
 *   2. Gather (/api/improve-sync stage=gather): every timing model the server (or the user's own
 *      saved keys) can run, on the mix and on the vocal-focus copy, plus the official lyrics.
 *   3. First vote (deepSyncLines: lyric check + timing consensus + weak-word onset snap).
 *   4. Close-up (stage=closeup): Gemini re-times each line on a short window where the vote put it.
 *   5. Final vote with every source.
 *
 * Nothing here throws for a missing key: sources that cannot run are listed in `skipped`, and when
 * no source answers the caller keeps its lines (`changed: false`).
 */
import { grewPastHeard, sungPartOfLyrics } from './sungSection';
import { mergeFilledLines } from './missingWords';
import { humanizeAiError, isQuietSkipReason } from './aiErrors';
import type { LyricLine } from '../types/studio';
import { analyzeVocalOnsets, type VocalOnset } from './audioRefine';
import { deepSyncLines, describeDeepSync, type DeepReference, type DeepSyncReport } from './deepSync';
import { balanceSourceWeights, describeImprove, type ImproveLine, type SyncCandidate } from './improveSync';
import { appendTranscriptionFlags, providerAuthHeaders } from './providerClient';
import { isNetworkFetchError, isRetryableHttpStatus } from './transcriptionPlan';
import { encodeMonoWav, vocalFocus } from './vocalFocus';
import { cleanSttTranscript, isApproximateTiming, planSttWindows, stitchWindowTranscripts, type SttWindow } from './sttLadder';
import { cloudflareAdapter } from './sttAdapters';
import { browserWorkerUrl, directWorkerUrl } from './sttClient';
import { workerFetch } from './sttLadder';
import { buildWhisperPrompt, type ModelTranscript } from './transcriptionModels';
import { guardedLongFetch } from './rateGuard';

export interface FocusAudio {
  wav: Blob;
  samples: Float32Array;
  sampleRate: number;
  onsets: VocalOnset[];
  centreShare: number;
}

/** The vocal-focus copy of a decoded track (null when it cannot be made, e.g. no audio). */
/**
 * The vocal-focus copy per decoded track, made once (2026-12-31, speed): it is pure (same buffer,
 * same copy) and took ~0.4-0.7 s of CPU per call on a desktop (several times that on a phone); the
 * import makes it while the network steps wait, and Ultra Max's two deep sync rounds share it.
 */
const focusCache = new WeakMap<object, FocusAudio | null>();

export function makeFocusAudio(buffer: { numberOfChannels: number; sampleRate: number; getChannelData(c: number): Float32Array } | null | undefined): FocusAudio | null {
  if (buffer && typeof buffer === 'object' && focusCache.has(buffer)) return focusCache.get(buffer) ?? null;
  const made = makeFocusAudioUncached(buffer);
  if (buffer && typeof buffer === 'object') focusCache.set(buffer, made);
  return made;
}

function makeFocusAudioUncached(buffer: { numberOfChannels: number; sampleRate: number; getChannelData(c: number): Float32Array } | null | undefined): FocusAudio | null {
  try {
    if (!buffer || !buffer.numberOfChannels) return null;
    const chans: Float32Array[] = [];
    for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) chans.push(buffer.getChannelData(c));
    const r = vocalFocus(chans, buffer.sampleRate);
    if (!r.samples.length) return null;
    const onsets = analyzeVocalOnsets(r.samples, r.sampleRate).onsets;
    const bytes = encodeMonoWav(r.samples, r.sampleRate);
    return { wav: new Blob([bytes], { type: 'audio/wav' }), samples: r.samples, sampleRate: r.sampleRate, onsets, centreShare: r.centreShare };
  } catch {
    return null;
  }
}

/** Slice a mono Float32Array [startSec, endSec] into a 16-bit mono WAV Blob. */
function sliceMonoToWav(samples: Float32Array, sampleRate: number, startSec: number, endSec: number): Blob {
  const i0 = Math.max(0, Math.min(samples.length, Math.floor(startSec * sampleRate)));
  const i1 = Math.max(i0 + 1, Math.min(samples.length, Math.ceil(endSec * sampleRate)));
  return new Blob([encodeMonoWav(samples.subarray(i0, i1), sampleRate)], { type: 'audio/wav' });
}

/**
 * Browser-side free acoustic word-timestamp candidates via the deployed Cloudflare Worker
 * (`whisper-large-v3-turbo`, keyless) on the vocal-focus copy (and mix for short clips). Gives
 * Deep Sync / Improve Sync real acoustic word timestamps to anchor Gemini even with no paid keys.
 * Never throws; returns [] on any failure or outside a browser environment.
 */
export async function gatherFreeAcousticCandidates(p: {
  focus: FocusAudio | null;
  durationSec: number;
  title?: string;
  artist?: string;
  lines?: ReadonlyArray<{ text?: string }>;
  signal?: AbortSignal;
  workerUrl?: string;
  fetchFn?: typeof fetch;
}): Promise<SyncCandidate[]> {
  if (!p.focus || !p.focus.samples.length) return [];
  const url = p.workerUrl ?? browserWorkerUrl();
  if (!url) return [];
  const fetchFn = workerFetch(p.fetchFn ?? guardedLongFetch, directWorkerUrl());
  const dur = Math.max(0.5, p.durationSec);
  const windows = planSttWindows(dur, 30, 2.5);
  // Keep free browser gather snappy: cap very long tracks at 8 windows (~3.5 min)
  if (!windows.length || windows.length > 8) return [];
  const adapter = cloudflareAdapter('cf-whisper-turbo', { url, fetchFn, timeoutMs: 28_000 });
  const lyricSample = (p.lines || []).map((l) => String(l.text || '').trim()).filter(Boolean).join('\n');
  const prompt = buildWhisperPrompt({ title: p.title, artist: p.artist, officialLyrics: lyricSample }, 500);
  const parts: Array<{ window: SttWindow; transcript: ModelTranscript | null }> = [];
  for (const w of windows) {
    if (p.signal?.aborted) break;
    try {
      const wav = sliceMonoToWav(p.focus.samples, p.focus.sampleRate, w.start, w.end);
      const raw = await adapter.transcribe({ audio: wav, mime: 'audio/wav', prompt, durationSec: w.end - w.start, windowStart: w.start, signal: p.signal });
      const clean = cleanSttTranscript(raw, w.end - w.start);
      parts.push({ window: w, transcript: clean.words.length && !isApproximateTiming(clean) ? clean : null });
    } catch {
      parts.push({ window: w, transcript: null });
    }
  }
  const stitched = stitchWindowTranscripts(parts, 'cf-whisper-turbo-focus');
  if (!stitched.words.length) return [];
  return [{ source: 'cf-whisper-turbo-focus', words: stitched.words.map((w) => ({ text: w.text, start: w.start, end: w.end })) }];
}

export interface DeepSyncRun<T extends ImproveLine> {
  /** The track as uploaded for transcription (WAV / original). */
  audio: Blob;
  /** Decoded audio (for the vocal-focus copy); optional. */
  audioBuffer?: { numberOfChannels: number; sampleRate: number; getChannelData(c: number): Float32Array } | null;
  durationSec: number;
  fileName: string;
  title?: string;
  artist?: string;
  lrclibId?: number;
  /** Official lyrics the client already has (verified sheet); LRCLIB comes from the server. */
  referenceText?: string | null;
  lrclib?: DeepReference['lrclib'];
  lines: T[];
  onStage?: (label: string, progress: number) => void;
  signal?: AbortSignal;
  /** Skip the Gemini close-up pass (faster; used on import). */
  skipCloseUp?: boolean;
  /**
   * How many Gemini word passes the server runs (2026-12-24): 'power' 3 audio windowings (60 / 30 /
   * 20 s), 'ultra' 6 (60 / 45 / 30 / 25 / 20 / 15 s: different cut points on a longer clip, separate
   * samples of the model on a short one).
   * Missing: the server's old 2 passes.
   */
  effort?: 'power' | 'ultra';
  /**
   * Timing only (2026-12-24, verified lyrics): the words stay exactly as given - no lyric check,
   * no text repair from what the models heard, no rebuilding from the heard words. The models only
   * decide WHEN each word is sung.
   */
  keepWords?: boolean;
  /** Extra timed candidates already gathered on the client (e.g. from the free STT ensemble). */
  extraCandidates?: SyncCandidate[];
  /** Optional async gatherer run in parallel with /api/improve-sync (e.g. browser Cloudflare Whisper on vocal-focus). */
  gatherExtra?: (focus: FocusAudio | null) => Promise<SyncCandidate[]>;
}

export interface DeepSyncOutcome {
  changed: boolean;
  lines: Array<LyricLine | ImproveLine>;
  report: DeepSyncReport | null;
  sources: string[];
  skipped: Array<{ source: string; reason: string }>;
  summary: string;
}

type GatherPayload = { error?: string; candidates?: SyncCandidate[]; skipped?: Array<{ source: string; reason: string }>; reference?: { syncedLyrics?: string | null; plainLyrics?: string | null } | null };

async function postImprove(form: FormData, label: string, signal?: AbortSignal, onRetry?: (n: number) => void): Promise<GatherPayload> {
  // every stage (close-up too) honours the user's Gemini switch (2026-12-26)
  if (!form.has('noGemini') && !form.has('geminiTranscribe1')) appendTranscriptionFlags(form);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const resp = await guardedLongFetch('/api/improve-sync', { method: 'POST', headers: { Accept: 'application/json', ...(await providerAuthHeaders().catch(() => ({}))) }, body: form, signal });
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html')) throw new Error('Your session returned a web page instead of the sync API. Please refresh and try again.');
      const payload = (await resp.json().catch(() => ({}))) as GatherPayload;
      if (!resp.ok) {
        const info = payload as GatherPayload & { retryable?: boolean; retryAfterSec?: number };
        if (isRetryableHttpStatus(resp.status) && info.retryable !== false && attempt < 2) {
          // a rate limit waits what the server said (or longer), not under a second
          const wait = resp.status === 429 ? Math.min(30_000, Math.max((Number(info.retryAfterSec) || Number(resp.headers.get('retry-after')) || 0) * 1000, 4000 * (attempt + 1))) : 900 * (attempt + 1);
          if (resp.status === 429) onRetry?.(attempt + 2);
          await new Promise((r) => setTimeout(r, wait));
          continue;
        }
        throw new Error(payload.error || `${label} failed (HTTP ${resp.status}).`);
      }
      return payload;
    } catch (err) {
      if (signal?.aborted) throw err;
      if (isNetworkFetchError(err) && attempt < 2) {
        onRetry?.(attempt + 2);
        await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  return {};
}

/**
 * Why nothing could time the song, in plain words. Optional models without a key ("not
 * available") are not failures and are never listed (Dec 2026: the toast used to read like
 * "no timing source answered (groq: not available; whisperx: not available; gemini-words: {json})").
 */
export function describeNoTiming(skipped: Array<{ source: string; reason: string }>): string {
  const real = skipped.filter((x) => !isQuietSkipReason(x.reason));
  if (!real.length) {
    return skipped.some((x) => /gemini/i.test(x.source)) ? 'the AI is not set up on this server yet (no Gemini key)' : 'no AI model could time this song right now';
  }
  const h = humanizeAiError(real[0].reason);
  if (h.code !== 'unknown') return h.message.replace(/\.$/, '').replace(/^./, (c) => c.toLowerCase());
  // short readable reasons from our own server ("needs GROQ_API_KEY") are kept; provider JSON never is
  const readable = real.filter((x) => x.reason.length <= 160 && !/[{}[\]]/.test(x.reason)).map((x) => `${x.source}: ${x.reason}`);
  return readable.length ? `no timing source answered (${readable.join('; ')})` : 'no AI model could time this song right now; please try again in a minute';
}

const toJson = (ls: ImproveLine[]) =>
  JSON.stringify(ls.map((l) => ({ text: l.text, start: l.start, end: l.end, locked: Boolean(l.locked), words: (l.words || []).map((w) => ({ text: w.text, start: w.start, end: w.end })) })));

/**
 * Only what is sung (2026-12-23): the official lyrics used for the lyric check are cut down to the
 * part these lines sing. A clip never gets the whole song; a full-song upload keeps everything
 * (including LRCLIB's line times). Nothing usable: no reference (the heard words stay).
 */
export function onlySungReference(ref: DeepReference, heard: string): DeepReference {
  const lr = ref.lrclib;
  let lrclib: DeepReference['lrclib'] = null;
  if (lr && (lr.plainLyrics || lr.syncedLyrics)) {
    const plain =
      lr.plainLyrics ||
      String(lr.syncedLyrics || '')
        .split(/\r?\n/)
        .map((l) => l.replace(/\[[^\]]*\]/g, '').trim())
        .filter(Boolean)
        .join('\n');
    const cut = sungPartOfLyrics(plain, heard);
    lrclib = cut === null ? null : cut === plain.trim() ? lr : { ...lr, plainLyrics: cut, syncedLyrics: null };
  }
  const referenceText = ref.referenceText ? sungPartOfLyrics(ref.referenceText, heard) : null;
  return { lrclib, referenceText };
}

export async function runDeepSync<T extends ImproveLine>(run: DeepSyncRun<T>): Promise<DeepSyncOutcome> {
  const stage = (label: string, p: number) => run.onStage?.(label, p);
  const none = (summary: string, skipped: DeepSyncOutcome['skipped'] = []): DeepSyncOutcome => ({ changed: false, lines: run.lines, report: null, sources: [], skipped, summary });
  if (!run.lines.length) return none('no lyrics');
  stage('Isolating the vocals…', 0.06);
  const focus = makeFocusAudio(run.audioBuffer);
  const base = () => {
    const form = new FormData();
    form.append('audio', run.audio, 'track.wav');
    form.append('mimeType', run.audio.type || 'audio/wav');
    form.append('durationSec', String(run.durationSec));
    form.append('fileName', run.fileName || 'track.wav');
    if (run.title && !/^untitled track$/i.test(run.title)) form.append('titleHint', run.title);
    if (run.artist && !/^unknown artist$/i.test(run.artist)) form.append('artistHint', run.artist);
    if (run.lrclibId) form.append('lrclibId', String(run.lrclibId));
    if (run.effort) form.append('effort', run.effort);
    appendTranscriptionFlags(form);
    return form;
  };
  stage('Listening with every model at once…', 0.1);
  const g = base();
  g.append('stage', 'gather');
  g.append('linesJson', toJson(run.lines));
  if (focus) g.append('vocalAudio', focus.wav, 'vocals.wav');
  const seeded = (run.extraCandidates || []).filter((c) => Array.isArray(c.words) && c.words.length > 0);
  const extraPromise = run.gatherExtra ? run.gatherExtra(focus).catch(() => [] as SyncCandidate[]) : Promise.resolve([] as SyncCandidate[]);
  let gathered: GatherPayload;
  let gatherErr: unknown = null;
  try {
    gathered = await postImprove(g, 'Improve sync', run.signal, (n) => stage(`Reconnecting (${n}/3)…`, 0.2));
  } catch (err) {
    if (run.signal?.aborted) throw err;
    gatherErr = err;
    gathered = { candidates: [], skipped: [{ source: 'server', reason: err instanceof Error ? err.message : String(err) }] };
  }
  const extraGathered = (await extraPromise).filter((c) => Array.isArray(c.words) && c.words.length > 0);
  const combinedRaw = [...(gathered.candidates || []), ...seeded, ...extraGathered].filter((c) => Array.isArray(c.words) && c.words.length > 0);
  if (!combinedRaw.length && gatherErr) throw gatherErr;
  // many Gemini passes share their say (5x effort): they never outvote the word-timestamp models
  const candidates = balanceSourceWeights(combinedRaw);
  const skipped = gathered.skipped || [];
  if (!candidates.length) return none(describeNoTiming(skipped), skipped);
  // Lyrics crammed in (2026-12-23): when the lines hold far more words than ANY model heard in this
  // audio (the whole song's lyrics squeezed into a clip), rebuild them from what the models heard;
  // the vote below then times them. Never with locked lines.
  let lines = run.lines as ImproveLine[];
  const heardMost = candidates.reduce((best, c) => (c.words.length > best.words.length ? c : best), candidates[0]);
  if (!run.keepWords && !lines.some((l) => l.locked) && grewPastHeard([{ words: heardMost.words }], lines)) {
    const rebuilt = mergeFilledLines([], [{ words: heardMost.words.map((w) => ({ text: w.text, start: w.start, end: w.end })) }], run.durationSec).lines;
    if (rebuilt.length) {
      stage(`Kept only the lyrics sung in this audio (${countLyricWords(rebuilt)} of ${countLyricWords(lines)} words)…`, 0.56);
      lines = rebuilt as ImproveLine[];
    }
  }
  const reference: DeepReference = onlySungReference(
    { lrclib: gathered.reference || run.lrclib || null, referenceText: run.referenceText || null },
    lines.map((l) => String(l.text || '')).join('\n')
  );
  const hasRef = !run.keepWords && Boolean(reference.lrclib?.syncedLyrics || reference.lrclib?.plainLyrics || reference.referenceText);
  stage(`Voting across ${candidates.length} timings…`, 0.58);
  const first = deepSyncLines({ lines, candidates, durationSec: run.durationSec, reference: hasRef ? reference : null, onsets: focus?.onsets ?? null, ...(run.keepWords ? { fixWords: false, repairText: false } : {}) });
  let all = candidates;
  if (!run.skipCloseUp && !gatherErr) {
    stage('Close-up pass on every line…', 0.66);
    const c = base();
    c.append('stage', 'closeup');
    c.append('linesJson', toJson(first.lines as ImproveLine[]));
    const close = await postImprove(c, 'Improve sync close-up', run.signal).catch(() => ({ candidates: [] as SyncCandidate[] }));
    all = balanceSourceWeights([...candidates, ...((close.candidates || []) as SyncCandidate[]).filter((x) => x.words?.length)]);
  }
  stage('Final vote and polish…', 0.92);
  // the lyric check already ran: the final vote times the checked lines with every source
  const final = all.length > candidates.length ? deepSyncLines({ lines: first.lines as ImproveLine[], candidates: all, durationSec: run.durationSec, reference: null, onsets: focus?.onsets ?? null, fixWords: false, repairText: false }) : first;
  const report: DeepSyncReport = { ...final.report, lyricCheck: first.report.lyricCheck };
  const sources = Array.from(new Set(all.map((x) => x.source)));
  const extra = describeDeepSync(report);
  return {
    changed: true,
    lines: final.lines,
    report,
    sources,
    skipped,
    summary: [describeImprove(report.timing), extra].filter(Boolean).join(' · '),
  };
}

/** Words in a set of lines (timed words, else the text's words). */
export function countLyricWords(ls: ReadonlyArray<{ words?: ReadonlyArray<unknown>; text?: string }>): number {
  return ls.reduce((n, l) => n + (Array.isArray(l.words) && l.words.length ? l.words.length : String(l.text || '').split(/\s+/).filter(Boolean).length), 0);
}

/**
 * Ultra Max deep sync (2026-12-23): round 1 is the full deep sync with the close-up pass on every
 * line; round 2 has every model listen again to round 1's result (a second, independent vote on
 * the corrected lines). Round 2 is kept only when it changed something and kept at least 90% of
 * the words; otherwise round 1 stands. A failed round 2 never loses round 1.
 */
export async function runDeepSyncUltra<T extends ImproveLine>(run: DeepSyncRun<T>, opts: { roundMs?: number } = {}): Promise<DeepSyncOutcome> {
  // Reuse browser-gathered acoustic candidates across rounds so we don't re-transcribe the same audio twice.
  let cachedExtra: SyncCandidate[] | null = null;
  const gatherOnce = run.gatherExtra
    ? async (focus: FocusAudio | null) => {
        if (cachedExtra !== null) return cachedExtra;
        cachedExtra = await run.gatherExtra!(focus);
        return cachedExtra;
      }
    : undefined;
  // each round has its own time budget and its own abort (linked to the caller's), so a slow round
  // 2 is stopped and round 1 is kept instead of the whole run timing out
  const round = async (lines: T[], label: string, p0: number): Promise<DeepSyncOutcome> => {
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    run.signal?.addEventListener('abort', onAbort, { once: true });
    if (run.signal?.aborted) ctrl.abort();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const work = runDeepSync({ ...run, gatherExtra: gatherOnce, lines, skipCloseUp: false, signal: ctrl.signal, onStage: (l, p) => run.onStage?.(`${label} · ${l}`, p0 + p * 0.5) });
      if (!opts.roundMs) return await work;
      return await Promise.race([
        work,
        new Promise<never>((_, rej) => {
          timer = setTimeout(() => {
            ctrl.abort();
            rej(new Error(`${label} ran past ${Math.round(opts.roundMs! / 1000)} s`));
          }, opts.roundMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      run.signal?.removeEventListener('abort', onAbort);
    }
  };
  const r1 = await round(run.lines, 'Round 1 of 2', 0);
  if (!r1.changed || !r1.lines.length || run.signal?.aborted) return r1;
  try {
    const r2 = await round(r1.lines as unknown as T[], 'Round 2 of 2', 0.5);
    if (r2.changed && r2.lines.length && countLyricWords(r2.lines) >= countLyricWords(r1.lines) * 0.9) {
      return {
        ...r2,
        sources: Array.from(new Set([...r1.sources, ...r2.sources])),
        skipped: [...r1.skipped, ...r2.skipped],
        summary: `Ultra Max, 2 rounds · ${r2.summary || r1.summary}`,
      };
    }
  } catch (err) {
    if (run.signal?.aborted) throw err;
    console.warn('Ultra Max round 2 skipped:', err instanceof Error ? err.message : String(err));
  }
  return { ...r1, summary: `Ultra Max · ${r1.summary}` };
}
