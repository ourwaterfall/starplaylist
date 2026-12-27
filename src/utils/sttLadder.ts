/**
 * Lyric transcription without Gemini (2026-12-26, the user: "I don't want Gemini to transcribe; I
 * want the other models to transcribe the lyrics as perfectly and accurately as possible").
 *
 * The audio is cut into ~30 s windows (2.5 s overlap) and each window goes down a ladder of
 * Whisper services, the next one on a rate limit / server error / timeout / CORS failure:
 *
 *   1. Cloudflare Workers AI Whisper large-v3-turbo, through the app's own Worker
 *      (ourstarplaylist-stt, scripts/stt-worker; free 10k neurons a day)
 *   2. OVHcloud AI Endpoints Whisper large-v3-turbo, keyless (2 requests a minute per IP: called
 *      from the browser, so the limit is the user's own)
 *   3. Groq whisper-large-v3 through the app's server, only when GROQ_API_KEY is set
 *   4. on-device Whisper (last automatic resort)
 *
 * Every answer is cleaned of Whisper's music hallucinations, words get syllable-weighted timing
 * when a model gives only segments, windows are stitched on their core spans, and when the song's
 * official lyrics are known they are passed as each window's prompt (the part of the song that
 * window sings). Pure: no DOM / Node APIs; fetch, timers and the on-device model are injected.
 */
import { buildWhisperPrompt, fillMissingTimes, parseGroqVerbose, parseOffset, type ModelSegment, type ModelTranscript, type ModelWord } from './transcriptionModels.ts';
import { dropHallucinatedWords, isHallucinationText } from './whisperHallucination.ts';

export type SttProviderId = 'cloudflare' | 'ovh' | 'groq' | 'local';

export const STT_PROVIDER_LABEL: Record<SttProviderId, string> = {
  cloudflare: 'Whisper (Cloudflare)',
  ovh: 'Whisper (OVH)',
  groq: 'Whisper (Groq)',
  local: 'Whisper (on this device)',
};

/**
 * The deployed Cloudflare Worker (ourstarplaylist-stt, Workers AI binding "AI"), live since 2026-12-26.
 * Override with VITE_STT_WORKER_URL at build time.
 */
export const DEFAULT_STT_WORKER_URL = 'https://ourstarplaylist-stt.ourstarplaylist.workers.dev';
/** Same-origin route to the Worker when the app is served from ourstarplaylist.us. */
export const STT_SAME_ORIGIN_ROUTE = '/__/stt';
export const OVH_STT_URL = 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/audio/transcriptions';
export const OVH_STT_MODEL = 'whisper-large-v3-turbo';
/** The app's server proxy to Groq Whisper (needs GROQ_API_KEY on the server). */
export const GROQ_STT_ROUTE = '/api/stt/groq';

/**
 * The app server's same-origin proxy to the Worker (2026-12-26). The browser calls this instead of
 * the Worker: no CORS, no Origin allow-list (the AI Studio preview runs on ais-dev-*.run.app,
 * which the Worker refused with 403 "Origin not allowed", so every Cloudflare model failed there).
 */
export const STT_PROXY_ROUTE = '/api/stt/cf';

/**
 * fetch for Worker calls: the same-origin proxy first; when this server has no proxy yet (404 / 405,
 * or an HTML page such as a sign-in check) or cannot be reached, the Worker directly.
 */
export function workerFetch(fetchFn: FetchFn, directUrl: string): FetchFn {
  return async (url, init) => {
    if (!directUrl || !String(url).startsWith(STT_PROXY_ROUTE)) return fetchFn(url, init);
    let resp: Response | null = null;
    try {
      resp = await fetchFn(url, init);
    } catch (e) {
      if (init?.signal?.aborted) throw e;
      resp = null;
    }
    const type = resp?.headers?.get?.('content-type') || '';
    const noProxy = !resp || resp.status === 404 || resp.status === 405 || (resp.ok && type && !/json/i.test(type));
    if (!noProxy) return resp!;
    return fetchFn(`${directUrl.replace(/\/+$/, '')}${String(url).slice(STT_PROXY_ROUTE.length)}`, init);
  };
}

/** Worker URL: build-time env, else the constant; the same-origin route on ourstarplaylist.us. */
export function resolveSttWorkerUrl(envUrl?: string | null, hostname?: string | null): string {
  const u = String(envUrl || '').trim() || DEFAULT_STT_WORKER_URL;
  if (u) return u.replace(/\/+$/, '');
  const h = String(hostname || '').toLowerCase();
  if (h === 'ourstarplaylist.us' || h.endsWith('.ourstarplaylist.us')) return STT_SAME_ORIGIN_ROUTE;
  return '';
}

/* ------------------------------------- errors ------------------------------------- */

export type SttErrorKind = 'rate' | 'server' | 'network' | 'timeout' | 'bad' | 'empty' | 'config' | 'aborted';

export class SttError extends Error {
  kind: SttErrorKind;
  status?: number;
  retryAfterSec?: number;
  /** Every provider call that failed before this error (for the "what was tried" list). */
  attempts?: Array<{ provider: string; kind?: SttErrorKind; message?: string }>;
  constructor(kind: SttErrorKind, message: string, opts: { status?: number; retryAfterSec?: number } = {}) {
    super(message);
    this.name = 'SttError';
    this.kind = kind;
    this.status = opts.status;
    this.retryAfterSec = opts.retryAfterSec;
  }
}

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

/** One HTTP call with a timeout; failures become SttError (a CORS refusal is a TypeError → network). */
export async function sttFetch(fetchFn: FetchFn, url: string, init: RequestInit, opts: { timeoutMs: number; label: string; signal?: AbortSignal }): Promise<unknown> {
  if (opts.signal?.aborted) throw new SttError('aborted', 'Aborted');
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, opts.timeoutMs);
  const onAbort = () => ctrl.abort();
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  let resp: Response;
  try {
    resp = await fetchFn(url, { ...init, signal: ctrl.signal });
  } catch (e) {
    if (opts.signal?.aborted) throw new SttError('aborted', 'Aborted');
    if (timedOut) throw new SttError('timeout', `${opts.label} timed out`);
    throw new SttError('network', `${opts.label} could not be reached (${e instanceof Error ? e.message : String(e)})`.slice(0, 200));
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    const ra = Number(resp.headers?.get?.('retry-after'));
    const detail = text.replace(/\s+/g, ' ').slice(0, 160);
    if (resp.status === 429) throw new SttError('rate', `${opts.label} is rate-limited (429)`, { status: 429, retryAfterSec: Number.isFinite(ra) && ra > 0 ? ra : undefined });
    if (resp.status >= 500) throw new SttError('server', `${opts.label} failed (${resp.status}) ${detail}`.trim(), { status: resp.status });
    throw new SttError('bad', `${opts.label} refused the audio (${resp.status}) ${detail}`.trim(), { status: resp.status });
  }
  try {
    return await resp.json();
  } catch {
    throw new SttError('server', `${opts.label} sent an unreadable answer`);
  }
}

/* --------------------------------- words and timing --------------------------------- */

/** Syllables in a word (vowel groups, silent final e); CJK / no-vowel scripts by characters. */
export function countSyllables(word: string): number {
  const w = String(word || '').toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
  if (!w) return 1;
  if (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/u.test(w)) return Math.max(1, [...w].length);
  if (/^\d+$/.test(w)) return Math.max(1, Math.min(6, w.length));
  const latin = w.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const groups = latin.match(/[aeiouyàáâãäåæèéêëìíîïòóôõöøùúûüýÿ]+/g);
  if (!groups) return Math.max(1, Math.round([...w].length / 3));
  let n = groups.length;
  if (n > 1 && /[^aeiouy]e$/.test(latin) && !/[^aeiouy]le$/.test(latin)) n -= 1;
  return Math.max(1, n);
}

/** A segment's words with times weighted by syllables (a long word gets more of the line). */
export function spreadBySyllables(text: string, start: number, end: number): ModelWord[] {
  const toks = String(text || '').split(/\s+/).map((t) => t.trim()).filter(Boolean);
  if (!toks.length || !(end > start)) return [];
  const weights = toks.map((t) => countSyllables(t) + 0.35);
  const total = weights.reduce((a, b) => a + b, 0);
  const out: ModelWord[] = [];
  let t = start;
  for (let i = 0; i < toks.length; i++) {
    const d = ((end - start) * weights[i]) / total;
    out.push({ text: toks[i], start: round3(t), end: round3(i === toks.length - 1 ? end : t + d) });
    t += d;
  }
  return out;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Words in order, no overlaps, each at least 40 ms, inside [0, maxEnd]. Trims a long previous end rather than pushing the next word's onset late. */
export function enforceMonotonic(words: ReadonlyArray<ModelWord>, maxEnd = Infinity): ModelWord[] {
  const sorted = words.filter((w) => Number.isFinite(w.start) && Number.isFinite(w.end) && w.text.trim()).slice().sort((a, b) => a.start - b.start);
  const out: ModelWord[] = [];
  for (const w of sorted) {
    let s = Math.max(0, w.start);
    if (out.length) {
      const prev = out[out.length - 1];
      const minNext = round3(prev.start + 0.04);
      if (s < minNext) s = minNext;
      if (prev.end > s) prev.end = round3(Math.max(minNext, s));
      if (s < prev.end) s = prev.end;
    }
    if (s >= maxEnd) break;
    const e = Math.min(maxEnd, Math.max(s + 0.04, w.end));
    out.push({ ...w, start: round3(s), end: round3(e) });
  }
  return out;
}

/** Transcripts whose word timestamps were synthesized from segment/VTT boundaries (not true acoustic word timestamps). */
const APPROX_TIMED = new WeakSet<object>();
export function markApproximateTiming<T extends object>(t: T): T {
  APPROX_TIMED.add(t);
  return t;
}
export function isApproximateTiming(t: ModelTranscript): boolean {
  return APPROX_TIMED.has(t);
}

/* --------------------------------- hallucination filter --------------------------------- */

const TAG_WORD = /^[\[(（【{*♪♫♬♩].*[\])）】}*♪♫♬♩]$|^[♪♫♬♩]+$/u;
const MUSIC_TAG_TEXT = /^\s*[\[(（*]?\s*(music|instrumental|applause|laughter|silence|inaudible|singing|music playing|upbeat music|soft music|no speech|blank_audio|音楽|música|musique|musik)\s*[\])）*]?\s*$/iu;
const LONE_FILLERS = new Set(['you', 'thank you', 'thanks', 'bye', 'okay', 'ok', 'so', 'hmm', 'uh', 'um', 'mm']);

const normTok = (t: string) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

/**
 * Collapses Whisper's repeat loops: an n-gram (1..8 words) said back to back more often than
 * real lyrics do (one word > 8 times, a phrase > 4 times) keeps only its first repeats.
 */
export function collapseRepeatLoops<W extends { text: string }>(words: ReadonlyArray<W>, opts: { maxSingle?: number; maxPhrase?: number } = {}): W[] {
  const maxSingle = opts.maxSingle ?? 8;
  const maxPhrase = opts.maxPhrase ?? 4;
  let cur = words.slice();
  for (let n = 1; n <= 8; n++) {
    const toks = cur.map((w) => normTok(w.text));
    const keep = new Array<boolean>(cur.length).fill(true);
    let i = 0;
    while (i + n <= toks.length) {
      const gram = toks.slice(i, i + n).join(' ');
      if (!gram.replace(/ /g, '')) {
        i++;
        continue;
      }
      let reps = 1;
      while (i + (reps + 1) * n <= toks.length && toks.slice(i + reps * n, i + (reps + 1) * n).join(' ') === gram) reps++;
      const max = n === 1 ? maxSingle : maxPhrase;
      if (reps > max) {
        for (let k = i + max * n; k < i + reps * n; k++) keep[k] = false;
        i += reps * n;
      } else i += reps > 1 ? (reps - 1) * n + 1 : 1;
    }
    cur = cur.filter((_, k) => keep[k]);
  }
  return cur;
}

/**
 * Cleans one Whisper answer: [Music]-style tags and ♪, subtitle credits ("Thanks for watching",
 * "Subtitles by"), repeat loops, words past the audio's end, and a lone filler ("you") that is
 * the whole answer (Whisper's guess on an instrumental).
 */
export function cleanSttTranscript(t: ModelTranscript, durationSec?: number): ModelTranscript {
  const maxEnd = durationSec && durationSec > 0 ? durationSec + 0.3 : Infinity;
  const segments = t.segments.filter((s) => s.text.trim() && !MUSIC_TAG_TEXT.test(s.text) && !isHallucinationText(s.text) && s.start < maxEnd);
  const badSpans = t.segments.filter((s) => MUSIC_TAG_TEXT.test(s.text) || isHallucinationText(s.text));
  const inBad = (w: ModelWord) => badSpans.some((s) => (w.start + w.end) / 2 >= s.start - 0.05 && (w.start + w.end) / 2 <= s.end + 0.05 && s.end > s.start);
  let words = t.words.filter((w) => w.text.trim() && !TAG_WORD.test(w.text.trim()) && !MUSIC_TAG_TEXT.test(w.text) && w.start < maxEnd && !inBad(w));
  words = words.map((w) => ({ ...w, text: w.text.replace(/[♪♫♬♩]/gu, '').trim() })).filter((w) => /[\p{L}\p{N}]/u.test(w.text));
  words = dropHallucinatedWords(words);
  words = collapseRepeatLoops(words);
  const joined = words.map((w) => normTok(w.text)).join(' ').trim();
  if (words.length <= 2 && LONE_FILLERS.has(joined)) words = [];
  words = enforceMonotonic(words, maxEnd);
  const out: ModelTranscript = { ...t, words, segments, text: words.map((w) => w.text).join(' ') };
  if (isApproximateTiming(t)) markApproximateTiming(out);
  return out;
}

/* --------------------------------- provider answers --------------------------------- */

/** WebVTT cues → segments ("00:01.000 --> 00:03.500" or with hours). */
export function parseVttSegments(vtt: string): ModelSegment[] {
  const out: ModelSegment[] = [];
  const toSec = (s: string) => {
    const p = s.trim().split(':').map(Number);
    return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p.length === 2 ? p[0] * 60 + p[1] : Number(p[0]);
  };
  const blocks = String(vtt || '').replace(/\r/g, '').split(/\n\n+/);
  for (const b of blocks) {
    const m = /(\d{1,2}:?\d{0,2}:\d{2}(?:\.\d+)?)\s*-->\s*(\d{1,2}:?\d{0,2}:\d{2}(?:\.\d+)?)[^\n]*\n([\s\S]+)/.exec(b);
    if (!m) continue;
    const text = m[3].replace(/<[^>]+>/g, '').replace(/\n/g, ' ').trim();
    const start = toSec(m[1]);
    const end = toSec(m[2]);
    if (text && Number.isFinite(start) && Number.isFinite(end)) out.push({ text, start, end });
  }
  return out;
}

/**
 * Cloudflare Workers AI answer (through the Worker: { ok, result }) → transcript.
 * whisper-large-v3-turbo: { text, segments:[{start,end,text,words:[{word,start,end}],no_speech_prob,...}], vtt }
 * whisper: { text, words:[{word,start,end}], vtt }. Segments without words get syllable timing.
 */
export function parseCloudflareWhisper(json: unknown): ModelTranscript {
  const outer = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  if (outer.ok === false) throw new SttError('server', `Cloudflare Whisper: ${String(outer.error || 'failed').slice(0, 160)}`);
  const r = ((outer.result && typeof outer.result === 'object' ? outer.result : outer) || {}) as Record<string, unknown>;
  const segs = Array.isArray(r.segments) ? (r.segments as Array<Record<string, unknown>>) : [];
  const words: Array<{ word: string; start: number | null; end: number | null }> = [];
  let hasRealWordTimes = false;
  if (segs.length) {
    for (const s of segs) {
      const sw = Array.isArray(s.words) ? (s.words as Array<Record<string, unknown>>) : [];
      if (sw.length) {
        hasRealWordTimes = true;
        for (const w of sw) words.push({ word: String(w.word ?? '').trim(), start: parseOffset(w.start), end: parseOffset(w.end) });
      } else for (const w of spreadBySyllables(String(s.text || ''), Number(s.start) || 0, Number(s.end) || 0)) words.push({ word: w.text, start: w.start, end: w.end });
    }
  } else if (Array.isArray(r.words) && r.words.length) {
    hasRealWordTimes = true;
    for (const w of r.words as Array<Record<string, unknown>>) words.push({ word: String(w.word ?? '').trim(), start: parseOffset(w.start), end: parseOffset(w.end) });
  }
  let segments = segs;
  if (!segs.length && !words.length && typeof r.vtt === 'string') {
    const cues = parseVttSegments(r.vtt);
    segments = cues as unknown as Array<Record<string, unknown>>;
    for (const c of cues) for (const w of spreadBySyllables(c.text, c.start, c.end)) words.push({ word: w.text, start: w.start, end: w.end });
  }
  const info = (r.transcription_info || {}) as Record<string, unknown>;
  const t: ModelTranscript = { ...parseGroqVerbose({ text: r.text, words: words.filter((w) => w.word), segments, language: info.language }), model: 'cf-whisper' };
  if (!hasRealWordTimes && t.words.length) markApproximateTiming(t);
  return t;
}

/** OVH (OpenAI-compatible verbose_json); segment-only answers get syllable timing. */
export function parseOpenAiVerbose(json: unknown, model: string): ModelTranscript {
  const j = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  const hasWords = Array.isArray(j.words) && (j.words as unknown[]).length > 0;
  let input: Record<string, unknown> = j;
  if (!hasWords && Array.isArray(j.segments)) {
    const words: Array<{ word: string; start: number; end: number }> = [];
    for (const s of j.segments as Array<Record<string, unknown>>) for (const w of spreadBySyllables(String(s.text || ''), Number(s.start) || 0, Number(s.end) || 0)) words.push({ word: w.text, start: w.start, end: w.end });
    input = { ...j, words };
  }
  const t: ModelTranscript = { ...parseGroqVerbose(input), model };
  if (!hasWords && t.words.length) markApproximateTiming(t);
  return t;
}

/* ------------------------------------- windows ------------------------------------- */

export interface SttWindow {
  index: number;
  start: number;
  end: number;
  /** The span this window's words are kept for (overlaps split in the middle). */
  coreStart: number;
  coreEnd: number;
}

/** ~30 s windows with `overlapSec` overlap; one window for clips up to winSec + 5 s. */
export function planSttWindows(durationSec: number, winSec = 30, overlapSec = 2.5): SttWindow[] {
  const d = Math.max(0, Number(durationSec) || 0);
  if (d <= 0) return [];
  if (d <= winSec + 5) return [{ index: 0, start: 0, end: round3(d), coreStart: 0, coreEnd: round3(d) }];
  const step = winSec - overlapSec;
  const n = Math.ceil((d - overlapSec) / step);
  const len = (d + (n - 1) * overlapSec) / n; // even windows covering the clip
  const out: SttWindow[] = [];
  for (let i = 0; i < n; i++) {
    const start = i * (len - overlapSec);
    const end = i === n - 1 ? d : start + len;
    out.push({ index: i, start: round3(start), end: round3(end), coreStart: round3(i === 0 ? 0 : start + overlapSec / 2), coreEnd: round3(i === n - 1 ? d : end - overlapSec / 2) });
  }
  return out;
}

const sameWord = (a: string, b: string) => normTok(a) === normTok(b) && normTok(a) !== '';

/**
 * Joins per-window transcripts (window-relative times): shifted by the window start, a word is
 * kept by the window whose core holds its middle; a word repeated across the cut (same word,
 * within 0.35 s) is kept once. Segments likewise.
 */
export function stitchWindowTranscripts(parts: ReadonlyArray<{ window: SttWindow; transcript: ModelTranscript | null }>, model = 'stt'): ModelTranscript {
  const words: ModelWord[] = [];
  const segments: ModelSegment[] = [];
  const sorted = parts.slice().sort((a, b) => a.window.start - b.window.start);
  for (const p of sorted) {
    if (!p.transcript) continue;
    const off = p.window.start;
    for (const w0 of p.transcript.words) {
      const w = { ...w0, start: round3(w0.start + off), end: round3(w0.end + off) };
      const mid = (w.start + w.end) / 2;
      if (mid < p.window.coreStart || mid >= p.window.coreEnd + (p.window === sorted[sorted.length - 1].window ? 0.5 : 0)) continue;
      const prev = words[words.length - 1];
      if (prev && sameWord(prev.text, w.text) && Math.abs(w.start - prev.start) < 0.35) continue;
      words.push(w);
    }
    for (const s0 of p.transcript.segments) {
      const s = { text: s0.text, start: round3(s0.start + off), end: round3(s0.end + off) };
      const mid = (s.start + s.end) / 2;
      if (mid < p.window.coreStart || mid >= p.window.coreEnd + 0.5) continue;
      segments.push(s);
    }
  }
  const mono = enforceMonotonic(words);
  return { model, text: mono.map((w) => w.text).join(' '), words: mono, segments, language: sorted.find((p) => p.transcript?.language)?.transcript?.language };
}

/* ------------------------------------- prompts ------------------------------------- */

export interface OfficialLyricsRef {
  /** Synced LRCLIB entries (song times). */
  synced?: ReadonlyArray<{ time: number; text: string }> | null;
  /** Plain official lines. */
  plainLines?: ReadonlyArray<string> | null;
  /** Song length (to tell a full song, sped up / slowed, from a clip). */
  songDurationSec?: number | null;
  /** Where the stretch starts in the original song (e.g. from Shazam), when known. */
  songSecAtClipStart?: number | null;
  /** Playback speed of the clip relative to the original song (e.g. 1.25 for sped-up). */
  speedHint?: number | null;
  /** True when `plainLines` has already been narrowed to the clip's sung section. */
  focused?: boolean;
}

/**
 * Whisper's initial prompt for one window: title / artist, then the official lines that window
 * most likely sings (synced times mapped via Shazam offset or scaled when the audio is the whole
 * song, else the window's share of the lyrics with a margin), then the previous window's last
 * words for continuity. Never feeds the song's intro onto an unlocated mid-song clip.
 */
export function buildWindowPrompt(params: {
  title?: string;
  artist?: string;
  official?: OfficialLyricsRef | null;
  window: Pick<SttWindow, 'start' | 'end'>;
  durationSec: number;
  previousText?: string;
  maxChars?: number;
}): string {
  const maxChars = params.maxChars ?? 600;
  const off = params.official;
  let lines: string[] = [];
  const dur = Math.max(1, params.durationSec);
  const songDur = Number(off?.songDurationSec) || 0;
  const wholeSong = songDur > 0 && dur >= songDur * 0.6 && dur <= songDur * 1.6;
  const clipStart = typeof off?.songSecAtClipStart === 'number' && Number.isFinite(off.songSecAtClipStart) ? off.songSecAtClipStart : null;
  const speed = off?.speedHint && off.speedHint > 0.5 && off.speedHint < 2 ? off.speedHint : 1;
  if (off?.synced?.length && clipStart !== null) {
    const lo = clipStart + params.window.start * speed - 6;
    const hi = clipStart + params.window.end * speed + 3;
    lines = off.synced.filter((e) => e.text.trim() && e.time >= lo && e.time <= hi).map((e) => e.text.trim());
  } else if (off?.synced?.length && wholeSong) {
    const k = dur / songDur;
    lines = off.synced.filter((e) => e.text.trim() && e.time * k >= params.window.start - 6 && e.time * k <= params.window.end + 3).map((e) => e.text.trim());
  }
  if (!lines.length) {
    const plain = (off?.plainLines?.length ? off.plainLines : off?.synced?.map((e) => e.text) || []).map((l) => String(l || '').trim()).filter(Boolean);
    if (plain.length) {
      if (off?.focused || plain.length <= 14) {
        lines = plain.slice(0, 14);
      } else if (wholeSong || dur > 40) {
        const a = Math.max(0, Math.floor((params.window.start / dur) * plain.length) - 3);
        const b = Math.min(plain.length, Math.ceil((params.window.end / dur) * plain.length) + 3);
        lines = plain.slice(a, b);
      }
      // Short clip (<= 40 s) of a longer song with unknown offset: do NOT feed plain.slice(0, 12)
      // (the intro), which causes Whisper / Gemini to hallucinate verse 1 on a chorus clip.
    }
  }
  const prev = String(params.previousText || '').trim().split(/\s+/).slice(-12).join(' ');
  const body = [...lines, ...(prev && !lines.length ? [prev] : [])].join('\n');
  if (!params.title && !body) return '';
  return buildWhisperPrompt({ title: params.title, artist: params.artist, officialLyrics: body }, maxChars);
}

/* ------------------------------------- the ladder ------------------------------------- */

export interface SttRequest {
  audio: Blob;
  mime: string;
  prompt: string;
  language?: string;
  /** Window length (s), for dropping words past its end. */
  durationSec: number;
  /** Where the window starts on the ladder's timeline (s). */
  windowStart: number;
  signal?: AbortSignal;
}

export interface SttProvider {
  id: SttProviderId;
  label: string;
  transcribe: (req: SttRequest) => Promise<ModelTranscript>;
}

const lang2 = (v?: string) => {
  const s = String(v || '').trim().toLowerCase().slice(0, 2);
  return /^[a-z]{2}$/.test(s) ? s : '';
};

/** Cloudflare Worker: raw audio body, prompt in a header (no base64 overhead). */
export function cloudflareProvider(opts: { url: string; fetchFn: FetchFn; model?: string; timeoutMs?: number }): SttProvider {
  return {
    id: 'cloudflare',
    label: STT_PROVIDER_LABEL.cloudflare,
    transcribe: async (req) => {
      const q = new URLSearchParams({ model: opts.model || 'whisper-large-v3-turbo' });
      const l = lang2(req.language);
      if (l) q.set('language', l);
      const headers: Record<string, string> = { 'Content-Type': req.mime || 'audio/wav' };
      if (req.prompt) headers['X-STT-Prompt'] = encodeURIComponent(req.prompt);
      const json = await sttFetch(opts.fetchFn, `${opts.url}?${q.toString()}`, { method: 'POST', headers, body: req.audio }, { timeoutMs: opts.timeoutMs ?? 60_000, label: 'Cloudflare Whisper', signal: req.signal });
      return parseCloudflareWhisper(json);
    },
  };
}

/** OVH AI Endpoints, keyless (anonymous: 2 a minute per IP and per model, 60 s of audio). */
export function ovhProvider(opts: { fetchFn: FetchFn; url?: string; model?: string; timeoutMs?: number }): SttProvider {
  return {
    id: 'ovh',
    label: STT_PROVIDER_LABEL.ovh,
    transcribe: async (req) => {
      const form = new FormData();
      form.append('file', req.audio, req.mime.includes('wav') ? 'audio.wav' : 'audio.mp3');
      form.append('model', opts.model || OVH_STT_MODEL);
      form.append('response_format', 'verbose_json');
      form.append('timestamp_granularities[]', 'word');
      form.append('timestamp_granularities[]', 'segment');
      form.append('temperature', '0');
      const l = lang2(req.language);
      if (l) form.append('language', l);
      if (req.prompt) form.append('prompt', req.prompt);
      const json = await sttFetch(opts.fetchFn, opts.url || OVH_STT_URL, { method: 'POST', body: form }, { timeoutMs: opts.timeoutMs ?? 60_000, label: 'OVH Whisper', signal: req.signal });
      return parseOpenAiVerbose(json, 'ovh-whisper');
    },
  };
}

/** Groq whisper-large-v3 through the app's server (GROQ_API_KEY there). */
export function groqServerProvider(opts: { fetchFn: FetchFn; url?: string; headers?: () => Promise<Record<string, string>>; timeoutMs?: number }): SttProvider {
  return {
    id: 'groq',
    label: STT_PROVIDER_LABEL.groq,
    transcribe: async (req) => {
      const form = new FormData();
      form.append('audio', req.audio, req.mime.includes('wav') ? 'audio.wav' : 'audio.mp3');
      form.append('mimeType', req.mime);
      if (req.prompt) form.append('prompt', req.prompt);
      if (req.language) form.append('language', req.language);
      const headers = opts.headers ? await opts.headers().catch(() => ({})) : {};
      const json = (await sttFetch(opts.fetchFn, opts.url || GROQ_STT_ROUTE, { method: 'POST', headers: { Accept: 'application/json', ...headers }, body: form }, { timeoutMs: opts.timeoutMs ?? 90_000, label: 'Groq Whisper', signal: req.signal })) as { transcript?: ModelTranscript; verbose?: unknown };
      if (json?.verbose) return parseOpenAiVerbose(json.verbose, 'groq-whisper');
      if (json?.transcript && Array.isArray(json.transcript.words)) return { ...json.transcript, model: 'groq-whisper', segments: json.transcript.segments || [] };
      throw new SttError('server', 'Groq Whisper sent no transcript');
    },
  };
}

export interface LadderStep {
  window: number;
  provider: SttProviderId;
  ok: boolean;
  kind?: SttErrorKind;
  message?: string;
}

export interface LadderResult {
  transcript: ModelTranscript;
  /** The provider that made most of the words. */
  provider: SttProviderId | null;
  providerLabel: string;
  /** Words per provider. */
  wordsBy: Partial<Record<SttProviderId, number>>;
  /** Windows that no provider could transcribe. */
  failedWindows: number[];
  steps: LadderStep[];
}

/**
 * Transcribes each window down the provider ladder. A provider that answers 429 is skipped for
 * the rest of the run (or its Retry-After, when shorter than the run); a 5xx / timeout / network
 * or CORS failure moves this window to the next provider; a window every provider fails is left
 * empty (the caller's rescue fills it). `prepareWindow` makes the window's audio; `promptFor` gets
 * the text heard so far (continuity) and may change between windows (official lyrics found).
 * Throws only when no window produced a word.
 */
export async function runSttLadder(params: {
  windows: ReadonlyArray<SttWindow>;
  providers: ReadonlyArray<SttProvider>;
  prepareWindow: (w: SttWindow) => Promise<{ audio: Blob; mime: string }>;
  promptFor: (w: SttWindow, heardSoFar: string) => string;
  language?: string;
  signal?: AbortSignal;
  now?: () => number;
  onWindowDone?: (w: SttWindow, t: ModelTranscript | null, provider: SttProviderId | null, heardSoFar: string) => void | Promise<void>;
  onLabel?: (label: string) => void;
}): Promise<LadderResult> {
  const now = params.now || (() => Date.now());
  const coolUntil = new Map<SttProviderId, number>();
  const steps: LadderStep[] = [];
  const parts: Array<{ window: SttWindow; transcript: ModelTranscript | null; provider: SttProviderId | null }> = [];
  const wordsBy: Partial<Record<SttProviderId, number>> = {};
  let heard = '';
  for (const w of params.windows) {
    if (params.signal?.aborted) throw new SttError('aborted', 'Aborted');
    const prepared = await params.prepareWindow(w);
    const prompt = params.promptFor(w, heard);
    let got: ModelTranscript | null = null;
    let by: SttProviderId | null = null;
    for (const p of params.providers) {
      if ((coolUntil.get(p.id) || 0) > now()) continue;
      if (params.signal?.aborted) throw new SttError('aborted', 'Aborted');
      params.onLabel?.(`${params.windows.length > 1 ? `Part ${w.index + 1}/${params.windows.length}: ` : ''}listening with ${p.label}…`);
      try {
        const raw = await p.transcribe({ audio: prepared.audio, mime: prepared.mime, prompt, language: params.language, durationSec: w.end - w.start, windowStart: w.start, signal: params.signal });
        const t = cleanSttTranscript(raw, w.end - w.start);
        if (!t.words.length) {
          // nothing sung in this window by this model: try the next one once, then accept empty
          steps.push({ window: w.index, provider: p.id, ok: false, kind: 'empty', message: 'no words' });
          continue;
        }
        got = t;
        by = p.id;
        steps.push({ window: w.index, provider: p.id, ok: true });
        break;
      } catch (e) {
        const err = e instanceof SttError ? e : new SttError('network', e instanceof Error ? e.message : String(e));
        if (err.kind === 'aborted' || params.signal?.aborted) throw new SttError('aborted', 'Aborted');
        steps.push({ window: w.index, provider: p.id, ok: false, kind: err.kind, message: err.message.slice(0, 160) });
        if (err.kind === 'rate') coolUntil.set(p.id, now() + Math.min(600, Math.max(60, err.retryAfterSec || 60)) * 1000);
        // config problems (no binding, a CORS / network refusal) won't fix themselves this run
        if (err.kind === 'config' || err.kind === 'network') coolUntil.set(p.id, now() + 10 * 60_000);
      }
    }
    parts.push({ window: w, transcript: got, provider: by });
    if (got && by) {
      wordsBy[by] = (wordsBy[by] || 0) + got.words.length;
      heard = `${heard} ${got.text}`.trim().slice(-2000);
    }
    await params.onWindowDone?.(w, got, by, heard);
  }
  const transcript = stitchWindowTranscripts(parts, 'stt-ladder');
  const failedWindows = parts.filter((p) => !p.transcript).map((p) => p.window.index);
  const provider = (Object.entries(wordsBy) as Array<[SttProviderId, number]>).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  if (!transcript.words.length) {
    const last = steps.filter((s) => !s.ok).slice(-1)[0];
    const allRate = steps.length > 0 && steps.every((s) => s.ok || s.kind === 'rate');
    const e = new SttError(allRate ? 'rate' : steps.every((s) => s.kind === 'empty') && steps.length ? 'empty' : 'server', last ? `No Whisper service could transcribe this audio (${last.message || last.kind})` : 'No Whisper service is available');
    e.attempts = steps.filter((s) => !s.ok).map((s) => ({ provider: s.provider, kind: s.kind, message: s.message }));
    throw e;
  }
  transcript.model = provider ? `stt-${provider}` : 'stt-ladder';
  return { transcript, provider, providerLabel: provider ? STT_PROVIDER_LABEL[provider] : '', wordsBy, failedWindows, steps };
}

/** Words of a transcript, filled when some have no time (shared helper for callers). */
export function wordsWithTimes(words: Array<{ text: string; start: number | null; end: number | null }>): ModelWord[] {
  return fillMissingTimes(words);
}
