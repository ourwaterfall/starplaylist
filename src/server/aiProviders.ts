/**
 * Free AI providers with an automatic fallback chain (Dec 2026). The user's Gemini API prepayment
 * credits ran out ("Your Gemini API prepayment credits are depleted…"), so transcription, batch
 * imports and the AI Review agent all failed. This module adds providers with real free quotas and
 * one place that decides who handles each step:
 *
 *   transcription (word timestamps)   Cloudflare Workers AI Whisper large-v3 turbo (10,000 free
 *                                     neurons a day ≈ 214 audio minutes, resets 00:00 UTC)
 *                                   → Groq Whisper large-v3, then large-v3-turbo (separate free
 *                                     buckets: 7,200 audio s/day each, 25 MB files)
 *                                   → Gemini (when it works)
 *                                   → the server's other keyed backups
 *                                   → on-device Whisper in the browser (no key, no quota)
 *   text reasoning (AI Review)        Cloudflare gpt-oss-120b → Groq gpt-oss-120b → Gemini
 *
 * A provider that answers billing / credits depleted / quota / 429 / 5xx / bad key / missing key
 * is passed over at once (never an identical retry) and remembered as exhausted until its reset
 * time, so the next song or batch row goes straight to a provider that works. Every step says who
 * handled it ("Transcribed with Cloudflare Whisper (free)").
 *
 * Everything network-facing takes an injectable `fetchFn`, so node:test runs it on mocked HTTP.
 */
import crypto from 'crypto';
import { encodeWav16, toIso639_1, transcribeOpenAiWhisper, wavTo16kMonoChunks, type TranscribeInput } from './transcriptionModels.ts';
import { buildWhisperPrompt, parseWhisperxOutput, type ModelTranscript } from '../utils/transcriptionModels.ts';
import { dropHallucinatedWords, dropRepeatLoops } from '../utils/whisperHallucination.ts';

type FetchLike = typeof fetch;

/* ------------------------------------------ Errors ------------------------------------------- */

export type ProviderErrorKind =
  | 'missing_key'
  | 'billing'
  | 'quota'
  | 'rate_limit'
  | 'bad_key'
  | 'server'
  | 'too_large'
  | 'timeout'
  | 'network'
  | 'no_words'
  | 'other';

export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly kind: ProviderErrorKind,
    public readonly status?: number,
    /** Epoch ms when the provider said it can be used again. */
    public readonly resetAt?: number
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

/** Next 00:00 UTC (Cloudflare's free neuron allocation resets then). */
export function nextUtcMidnight(now = Date.now()): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

/** "7m12.5s", "2h3m", "1.5s", "450ms", "17" (seconds) → ms; null when unreadable. */
export function parseDurationMs(v: string | null | undefined): number | null {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 1000);
  const re = /(\d+(?:\.\d+)?)(ms|h|m|s)/g;
  let total = 0;
  let any = false;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    any = true;
    const n = Number(m[1]);
    total += m[2] === 'h' ? n * 3600_000 : m[2] === 'm' ? n * 60_000 : m[2] === 's' ? n * 1000 : n;
  }
  return any ? Math.round(total) : null;
}

/** When to try a provider again, from its 429 / error answer (Retry-After, x-ratelimit-reset-*, "try again in 7m12s"). */
export function resetFromAnswer(headers: Headers | null, text: string, now = Date.now()): number | undefined {
  const ra = headers?.get('retry-after');
  const raMs = parseDurationMs(ra);
  if (raMs != null) return now + raMs;
  const m = /try again in ((?:\d+(?:\.\d+)?(?:ms|h|m|s))+)/i.exec(text);
  const inMs = m ? parseDurationMs(m[1]) : null;
  if (inMs != null) return now + inMs;
  const resets = ['x-ratelimit-reset-requests', 'x-ratelimit-reset-tokens', 'x-ratelimit-reset-audio-seconds']
    .map((h) => parseDurationMs(headers?.get(h)))
    .filter((x): x is number => x != null);
  if (resets.length) return now + Math.max(...resets);
  return undefined;
}

/**
 * Sorts any failure into what the chain does with it. Billing / credits depleted / quota / rate
 * limit / bad key / 5xx all mean "use the next provider now"; the kind decides how long it is
 * remembered.
 */
export function classifyProviderError(err: unknown): { kind: ProviderErrorKind; status?: number; resetAt?: number } {
  if (err instanceof ProviderError) return { kind: err.kind, status: err.status, resetAt: err.resetAt };
  const status = (err as { status?: unknown } | null)?.status;
  const st = typeof status === 'number' ? status : undefined;
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  if (/not configured|missing (api )?key|no api key|needs [A-Z_]+_(KEY|TOKEN|ID)/i.test(msg)) return { kind: 'missing_key', status: st };
  if (st === 402 || /prepayment credits|credits? (?:are )?(?:depleted|exhausted)|insufficient (?:credit|balance|funds)|payment required|billing/i.test(msg)) return { kind: 'billing', status: st };
  if (/daily free allocation|neurons|RESOURCE_EXHAUSTED|quota|per day|\bRPD\b|\bASD\b/i.test(msg)) return { kind: 'quota', status: st };
  if (st === 429 || /\b429\b|too many requests|rate.?limit/i.test(msg)) return { kind: 'rate_limit', status: st };
  if (st === 401 || st === 403 || /API_KEY_INVALID|invalid (api )?(key|token)|authentication error|unauthori[sz]ed|forbidden|PERMISSION_DENIED/i.test(msg)) return { kind: 'bad_key', status: st };
  if (st === 413 || /too large|payload too large|over .*\bMB\b limit|exceeds .*limit/i.test(msg)) return { kind: 'too_large', status: st };
  if (/timed? ?out|timeout|DEADLINE_EXCEEDED|AbortError/i.test(msg) || st === 408 || st === 504) return { kind: 'timeout', status: st };
  if ((st !== undefined && st >= 500) || /\b50[0-3]\b|UNAVAILABLE|overloaded|internal error/i.test(msg)) return { kind: 'server', status: st };
  if (/fetch failed|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|socket hang up|network/i.test(msg)) return { kind: 'network', status: st };
  if (/no (sung |timed )?words|returned no word|heard no/i.test(msg)) return { kind: 'no_words', status: st };
  return { kind: 'other', status: st };
}

/** How long a failure keeps a provider out of the chain when it did not say. */
export function defaultCooldownMs(kind: ProviderErrorKind, provider: string, now = Date.now()): number {
  switch (kind) {
    case 'quota':
      // daily allocations: Cloudflare resets at 00:00 UTC; others usually say when (else 1 h)
      return provider.startsWith('cloudflare') ? nextUtcMidnight(now) - now : 3600_000;
    case 'billing':
      return 3600_000; // re-check hourly: the user may add credit
    case 'bad_key':
      return 6 * 3600_000; // keyed by key hash, so a new key is tried at once
    case 'rate_limit':
      return 60_000;
    case 'server':
    case 'network':
    case 'timeout':
      return 30_000;
    default:
      return 0;
  }
}

/* ------------------------------------- Provider health -------------------------------------- */

export interface ExhaustedInfo {
  until: number;
  kind: ProviderErrorKind;
  message: string;
}

export interface QuotaInfo {
  /** e.g. { 'requests': '87', 'audio-seconds': '6900' } from x-ratelimit-remaining-* headers. */
  remaining: Record<string, string>;
  /** Free daily units used today (estimated) and the allowance, when the provider has one. */
  usedToday?: number;
  dailyLimit?: number;
  unit?: string;
  at: number;
}

/** Hash of a key, so health is remembered per key (a new key is tried at once). */
export function keyTag(key: string | undefined | null): string {
  if (!key) return 'nokey';
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 10);
}

export class ProviderHealth {
  private exhausted = new Map<string, ExhaustedInfo>();
  private quota = new Map<string, QuotaInfo>();
  private usage = new Map<string, { day: string; used: number }>();
  private lastUsed = new Map<string, { at: number; label: string; ok: boolean; note?: string }>();

  constructor(private now: () => number = () => Date.now()) {}

  markExhausted(provider: string, until: number, kind: ProviderErrorKind, message: string): void {
    const prev = this.exhausted.get(provider);
    if (prev && prev.until > until) return;
    this.exhausted.set(provider, { until, kind, message: message.slice(0, 240) });
  }

  /** Records a failure; returns how long it was remembered (0 = not remembered). */
  recordFailure(provider: string, err: unknown): { kind: ProviderErrorKind; until: number } {
    const c = classifyProviderError(err);
    const t = this.now();
    const until = c.resetAt && c.resetAt > t ? c.resetAt : t + defaultCooldownMs(c.kind, provider, t);
    if (until > t) this.markExhausted(provider, until, c.kind, err instanceof Error ? err.message : String(err));
    this.lastUsed.set(provider, { at: t, label: provider, ok: false, note: c.kind });
    return { kind: c.kind, until };
  }

  recordSuccess(provider: string, label: string): void {
    this.exhausted.delete(provider);
    this.lastUsed.set(provider, { at: this.now(), label, ok: true });
  }

  isExhausted(provider: string): ExhaustedInfo | null {
    const e = this.exhausted.get(provider);
    if (!e) return null;
    if (e.until <= this.now()) {
      this.exhausted.delete(provider);
      return null;
    }
    return e;
  }

  clear(provider?: string): void {
    if (provider) {
      for (const k of [...this.exhausted.keys()]) if (k === provider || k.startsWith(`${provider}:`)) this.exhausted.delete(k);
      return;
    }
    this.exhausted.clear();
    this.quota.clear();
    this.usage.clear();
    this.lastUsed.clear();
  }

  /** Remaining quota from x-ratelimit-remaining-* response headers (Groq sends them). */
  recordHeaders(provider: string, headers: Headers | null | undefined): void {
    if (!headers) return;
    const remaining: Record<string, string> = {};
    headers.forEach((v, k) => {
      const m = /^x-ratelimit-remaining-(.+)$/i.exec(k);
      if (m) remaining[m[1].toLowerCase()] = v;
    });
    if (Object.keys(remaining).length) this.quota.set(provider, { ...(this.quota.get(provider) || { at: 0 }), remaining, at: this.now() });
  }

  /** Adds estimated free units (Cloudflare neurons) used today (UTC day). */
  addUsage(provider: string, units: number, dailyLimit: number, unit: string): void {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    const u = this.usage.get(provider);
    const used = (u && u.day === day ? u.used : 0) + units;
    this.usage.set(provider, { day, used });
    const q = this.quota.get(provider);
    this.quota.set(provider, { remaining: q?.remaining || {}, usedToday: Math.round(used * 100) / 100, dailyLimit, unit, at: this.now() });
  }

  usedToday(provider: string): number {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    const u = this.usage.get(provider);
    return u && u.day === day ? u.used : 0;
  }

  /** A provider is "low" when its headers say so (used to pick Groq turbo first). */
  isLow(provider: string, key: string, threshold: number): boolean {
    const q = this.quota.get(provider);
    const v = Number(q?.remaining?.[key]);
    return Number.isFinite(v) && v < threshold;
  }

  snapshot(): {
    exhausted: Record<string, ExhaustedInfo>;
    quota: Record<string, QuotaInfo>;
    lastUsed: Record<string, { at: number; label: string; ok: boolean; note?: string }>;
  } {
    const exhausted: Record<string, ExhaustedInfo> = {};
    for (const k of [...this.exhausted.keys()]) {
      const e = this.isExhausted(k);
      if (e) exhausted[k] = e;
    }
    const day = new Date(this.now()).toISOString().slice(0, 10);
    const quota: Record<string, QuotaInfo> = {};
    for (const [k, v] of this.quota) {
      const u = this.usage.get(k);
      quota[k] = u && u.day !== day ? { ...v, usedToday: 0 } : v;
    }
    return { exhausted, quota, lastUsed: Object.fromEntries(this.lastUsed) };
  }
}

/** The server's one shared memory of which providers are out (process lifetime). */
export const providerHealth = new ProviderHealth();

/* -------------------------------------------- Chain ------------------------------------------ */

export interface ChainStep<T> {
  /** Stable provider id, also the health key prefix ("cloudflare-whisper"). */
  id: string;
  /** Shown to the user: "Cloudflare Whisper (free)". */
  label: string;
  /** Health key (provider + key hash), defaults to id. */
  healthKey?: string;
  /** False when its key is not set: skipped without a call. */
  configured: boolean;
  run: () => Promise<T>;
}

export interface ChainAttempt {
  id: string;
  label: string;
  outcome: 'ok' | 'skipped' | 'failed';
  reason?: string;
  kind?: ProviderErrorKind;
  until?: number;
}

export class AllProvidersFailedError extends Error {
  constructor(public readonly attempts: ChainAttempt[]) {
    super(
      attempts.length
        ? `No AI provider could do this: ${attempts.map((a) => `${a.label} ${a.outcome === 'skipped' ? `skipped (${a.reason})` : `failed (${a.reason})`}`).join('; ')}`
        : 'No AI provider is set up.'
    );
    this.name = 'AllProvidersFailedError';
  }
}

function fmtUntil(ms: number): string {
  return `${new Date(ms).toISOString().slice(11, 16)} UTC`;
}

/** Plain words for why a provider was skipped or failed. */
export function describeSkip(kind: ProviderErrorKind, until?: number): string {
  const when = until ? ` until ${fmtUntil(until)}` : '';
  switch (kind) {
    case 'missing_key':
      return 'no key set';
    case 'billing':
      return `no credit left${when}`;
    case 'quota':
      return `free quota used up${when}`;
    case 'rate_limit':
      return `rate-limited${when}`;
    case 'bad_key':
      return 'key refused';
    case 'server':
      return 'service error';
    case 'timeout':
      return 'took too long';
    case 'network':
      return 'unreachable';
    case 'too_large':
      return 'audio too large';
    case 'no_words':
      return 'heard no words';
    default:
      return 'failed';
  }
}

/**
 * Runs the steps in order: a step without a key or remembered as exhausted is skipped without a
 * call; a failure is remembered (until its reset) and the next step runs at once. Returns the first
 * success with who handled it, or throws AllProvidersFailedError listing every attempt.
 */
export async function runChain<T>(
  steps: ChainStep<T>[],
  opts: { health?: ProviderHealth; onAttempt?: (a: ChainAttempt) => void; onStart?: (step: { id: string; label: string }) => void; signal?: AbortSignal } = {}
): Promise<{ value: T; provider: string; label: string; attempts: ChainAttempt[] }> {
  const health = opts.health ?? providerHealth;
  const attempts: ChainAttempt[] = [];
  const note = (a: ChainAttempt) => {
    attempts.push(a);
    opts.onAttempt?.(a);
  };
  for (const s of steps) {
    if (opts.signal?.aborted) throw new Error('aborted');
    const hk = s.healthKey || s.id;
    if (!s.configured) {
      note({ id: s.id, label: s.label, outcome: 'skipped', reason: describeSkip('missing_key'), kind: 'missing_key' });
      continue;
    }
    const ex = health.isExhausted(hk);
    if (ex) {
      note({ id: s.id, label: s.label, outcome: 'skipped', reason: describeSkip(ex.kind, ex.until), kind: ex.kind, until: ex.until });
      continue;
    }
    opts.onStart?.({ id: s.id, label: s.label });
    try {
      const value = await s.run();
      health.recordSuccess(hk, s.label);
      note({ id: s.id, label: s.label, outcome: 'ok' });
      return { value, provider: s.id, label: s.label, attempts };
    } catch (err) {
      if (opts.signal?.aborted) throw err;
      const r = health.recordFailure(hk, err);
      note({ id: s.id, label: s.label, outcome: 'failed', reason: describeSkip(r.kind, r.until > Date.now() + 1000 ? r.until : undefined), kind: r.kind, until: r.until });
    }
  }
  throw new AllProvidersFailedError(attempts);
}

/* ------------------------------------ HTTP error reading ------------------------------------- */

async function readProviderError(resp: Response, label: string, provider: string): Promise<ProviderError> {
  let detail = '';
  let code: number | undefined;
  try {
    const j = (await resp.json()) as { error?: { message?: string; code?: string | number } | string; errors?: Array<{ code?: number; message?: string }>; detail?: string; message?: string };
    if (Array.isArray(j.errors) && j.errors.length) {
      code = Number(j.errors[0].code) || undefined;
      detail = j.errors.map((e) => `${e.code ?? ''} ${e.message ?? ''}`.trim()).join('; ');
    } else detail = typeof j.error === 'string' ? j.error : j.error?.message || j.detail || j.message || '';
  } catch {
    /* not JSON */
  }
  const msg = `${label}: HTTP ${resp.status}${detail ? ` — ${String(detail).slice(0, 240)}` : ''}`;
  const resetAt = resetFromAnswer(resp.headers, detail);
  // Cloudflare: 4006 = "you have used up your daily free allocation of 10,000 neurons"
  if (provider.startsWith('cloudflare') && (code === 4006 || /daily free allocation|neurons/i.test(detail))) {
    return new ProviderError(msg, 'quota', resp.status, nextUtcMidnight());
  }
  const c = classifyProviderError(Object.assign(new Error(msg), { status: resp.status }));
  // a 429 that names a daily cap is quota, not a short rate limit
  const kind: ProviderErrorKind = resp.status === 429 && /per day|\bRPD\b|\bASD\b|daily/i.test(detail) ? 'quota' : c.kind;
  return new ProviderError(msg, kind, resp.status, resetAt);
}

/* -------------------------------- Cloudflare Workers AI Whisper ------------------------------- */

export const CLOUDFLARE_WHISPER_MODEL = '@cf/openai/whisper-large-v3-turbo';
/** Neurons per audio minute for whisper-large-v3-turbo (Workers AI pricing page, Dec 2026). */
export const CLOUDFLARE_WHISPER_NEURONS_PER_MIN = 46.63;
export const CLOUDFLARE_FREE_NEURONS_PER_DAY = 10_000;
/** Raw bytes per Cloudflare request (base64 makes it ~1.33x): ~3 min of 16 kHz mono WAV. */
export const CLOUDFLARE_MAX_PIECE_BYTES = 6 * 1024 * 1024;

export interface CloudflareCreds {
  accountId: string;
  token: string;
}

export function cloudflareConfigured(c: Partial<CloudflareCreds> | null | undefined): c is CloudflareCreds {
  return Boolean(c?.accountId && c?.token);
}

/** Cloudflare's own chunking: big WAVs are cut into ≤ 6 MB 16 kHz mono pieces; other big files are refused (→ next provider). */
export function cloudflarePieces(audio: Buffer, mimeType: string, fileName?: string, maxBytes = CLOUDFLARE_MAX_PIECE_BYTES): Array<{ audio: Buffer; offsetSec: number; mime: string }> {
  if (audio.length <= maxBytes) return [{ audio, offsetSec: 0, mime: mimeType }];
  const chunks = wavTo16kMonoChunks(audio, maxBytes);
  if (!chunks) throw new ProviderError(`Cloudflare Whisper: ${fileName || 'this audio'} is over ${Math.round(maxBytes / 1048576)} MB and is not a WAV the server can cut into pieces.`, 'too_large', 413);
  return chunks.map((c) => ({ audio: c.wav, offsetSec: c.offsetSec, mime: 'audio/wav' }));
}

function wavSeconds(buf: Buffer): number | null {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF') return null;
  const rate = buf.readUInt32LE(24);
  const bytesPerSec = buf.readUInt32LE(28);
  if (!rate || !bytesPerSec) return null;
  return Math.max(0, (buf.length - 44) / bytesPerSec);
}

/**
 * Whisper large-v3 turbo on Workers AI (REST): base64 audio in, segments with word timestamps
 * out. Anti-hallucination settings for music: no conditioning on previous text (stops loops),
 * compression-ratio + no-speech thresholds, skip long silences.
 */
export async function transcribeCloudflareWhisper(
  input: TranscribeInput & { creds: CloudflareCreds; health?: ProviderHealth; baseUrl?: string }
): Promise<ModelTranscript> {
  const f = input.fetchFn || fetch;
  const health = input.health ?? providerHealth;
  const base = input.baseUrl || 'https://api.cloudflare.com/client/v4';
  const url = `${base}/accounts/${encodeURIComponent(input.creds.accountId)}/ai/run/${CLOUDFLARE_WHISPER_MODEL}`;
  const pieces = cloudflarePieces(input.audio, input.mimeType, input.fileName);
  const prompt = buildWhisperPrompt({ title: input.title, artist: input.artist, officialLyrics: input.officialLyrics }, 600);
  const lang = toIso639_1(input.language);
  const merged: ModelTranscript = { model: 'cloudflare-whisper', text: '', words: [], segments: [] };
  for (const p of pieces) {
    if (input.signal?.aborted) throw new Error('aborted');
    const body = {
      audio: p.audio.toString('base64'),
      task: 'transcribe',
      ...(lang ? { language: lang } : {}),
      ...(prompt ? { initial_prompt: prompt } : {}),
      condition_on_previous_text: false,
      no_speech_threshold: 0.6,
      compression_ratio_threshold: 2.4,
      hallucination_silence_threshold: 2,
    };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 120_000);
    const onOuter = () => ctrl.abort();
    input.signal?.addEventListener('abort', onOuter, { once: true });
    let json: { success?: boolean; result?: unknown; errors?: Array<{ code?: number; message?: string }> };
    try {
      const resp = await f(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${input.creds.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      health.recordHeaders('cloudflare', resp.headers);
      if (!resp.ok) throw await readProviderError(resp, 'Cloudflare Whisper', 'cloudflare');
      json = (await resp.json()) as typeof json;
    } catch (err) {
      if (ctrl.signal.aborted && !input.signal?.aborted) throw new ProviderError('Cloudflare Whisper timed out after 120 s', 'timeout', 504);
      throw err;
    } finally {
      clearTimeout(timer);
      input.signal?.removeEventListener('abort', onOuter);
    }
    if (json.success === false) {
      const e = json.errors?.[0];
      const detail = `${e?.code ?? ''} ${e?.message ?? ''}`.trim();
      if (e?.code === 4006 || /daily free allocation|neurons/i.test(detail)) throw new ProviderError(`Cloudflare Whisper: ${detail}`, 'quota', 429, nextUtcMidnight());
      throw new ProviderError(`Cloudflare Whisper: ${detail || 'failed'}`, classifyProviderError(new Error(detail)).kind);
    }
    const result = (json.result && typeof json.result === 'object' ? json.result : json) as { transcription_info?: { duration?: number; language?: string }; text?: string };
    const t = parseWhisperxOutput(result);
    const secs = Number(result.transcription_info?.duration) || wavSeconds(p.audio) || 0;
    if (secs > 0) health.addUsage('cloudflare', (secs / 60) * CLOUDFLARE_WHISPER_NEURONS_PER_MIN, CLOUDFLARE_FREE_NEURONS_PER_DAY, 'neurons');
    merged.text = [merged.text, t.text].filter(Boolean).join('\n');
    merged.language = merged.language || result.transcription_info?.language || t.language;
    merged.words.push(...t.words.map((w) => ({ ...w, start: w.start + p.offsetSec, end: w.end + p.offsetSec })));
    merged.segments.push(...t.segments.map((s) => ({ ...s, start: s.start + p.offsetSec, end: s.end + p.offsetSec })));
  }
  merged.words = dropRepeatLoops(dropHallucinatedWords(merged.words), { officialLyrics: input.officialLyrics });
  if (merged.words.length === 0) throw new ProviderError('Cloudflare Whisper returned no word timestamps.', 'no_words');
  return merged;
}

/* --------------------------------- Groq Whisper (v3 → turbo) --------------------------------- */

export const GROQ_TRANSCRIBE_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
export const GROQ_WHISPER_MODELS = ['whisper-large-v3', 'whisper-large-v3-turbo'] as const;

/**
 * A fetch that turns a 429 / quota answer into an immediate ProviderError with its reset time (the
 * shared Whisper helper would otherwise sleep and retry the same model), and records the
 * x-ratelimit-remaining-* headers.
 */
export function chainFetch(f: FetchLike, provider: string, label: string, health: ProviderHealth): FetchLike {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const resp = await f(url as string, init);
    health.recordHeaders(provider, resp.headers);
    if (resp.status === 429 || resp.status === 402 || resp.status === 401 || resp.status === 403 || resp.status >= 500) throw await readProviderError(resp, label, provider);
    return resp;
  }) as FetchLike;
}

/**
 * Groq Whisper large-v3, then large-v3-turbo (separate free buckets, so turbo keeps working once
 * v3's daily audio is used up). Turbo goes first when the headers say v3's quota is low.
 */
export async function transcribeGroqChain(
  input: TranscribeInput & { apiKey: string; health?: ProviderHealth; onModel?: (model: string) => void }
): Promise<ModelTranscript & { groqModel?: string }> {
  const health = input.health ?? providerHealth;
  const tag = keyTag(input.apiKey);
  const lowV3 = health.isLow(`groq:${tag}:whisper-large-v3`, 'requests', 5) || health.isLow(`groq:${tag}:whisper-large-v3`, 'audio-seconds', 300);
  const models = lowV3 ? [...GROQ_WHISPER_MODELS].reverse() : [...GROQ_WHISPER_MODELS];
  // a refused key or an account out of credit is the same for both models: never ask twice
  let accountWide: unknown = null;
  const steps: ChainStep<ModelTranscript>[] = models.map((model) => ({
    id: `groq-whisper:${model}`,
    label: `Groq ${model}`,
    healthKey: `groq-whisper:${tag}:${model}`,
    configured: Boolean(input.apiKey),
    run: async () => {
      if (accountWide) throw accountWide;
      input.onModel?.(model);
      const f = chainFetch(input.fetchFn || fetch, `groq:${tag}:${model}`, `Groq ${model}`, health);
      let t: ModelTranscript;
      try {
        t = await transcribeOpenAiWhisper({ ...input, fetchFn: f }, { url: GROQ_TRANSCRIBE_URL, model, label: `Groq ${model}`, tag: 'groq-whisper' });
      } catch (err) {
        const k = classifyProviderError(err).kind;
        if (k === 'bad_key' || k === 'billing' || k === 'too_large') accountWide = err;
        throw err;
      }
      t.words = dropRepeatLoops(t.words, { officialLyrics: input.officialLyrics });
      if (!t.words.length) throw new ProviderError(`Groq ${model} returned no word timestamps.`, 'no_words');
      return t;
    },
  }));
  try {
    const r = await runChain(steps, { health, signal: input.signal });
    return { ...r.value, groqModel: r.provider.split(':')[1] };
  } catch (err) {
    if (err instanceof AllProvidersFailedError) {
      // the most telling failure decides how the whole Groq step is remembered
      const order: ProviderErrorKind[] = ['bad_key', 'billing', 'quota', 'rate_limit', 'too_large', 'server', 'timeout', 'network', 'no_words', 'other'];
      const worst = [...err.attempts].sort((a, b) => order.indexOf(a.kind || 'other') - order.indexOf(b.kind || 'other'))[0];
      const until = Math.min(...err.attempts.map((a) => a.until || 0).filter(Boolean));
      throw new ProviderError(`Groq Whisper: ${err.attempts.map((a) => `${a.label} ${a.reason}`).join('; ')}`, worst?.kind || 'other', undefined, Number.isFinite(until) && until > 0 ? until : undefined);
    }
    throw err;
  }
}

/* --------------------------------------- Text / LLM ----------------------------------------- */

export const CLOUDFLARE_TEXT_MODELS = ['@cf/openai/gpt-oss-120b', '@cf/meta/llama-3.3-70b-instruct-fp8-fast'] as const;
export const GROQ_TEXT_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'] as const;
/** Neurons per million tokens (in, out) for the Cloudflare text models (pricing page, Dec 2026). */
const CF_TEXT_NEURONS: Record<string, [number, number]> = {
  '@cf/openai/gpt-oss-120b': [31818, 68182],
  '@cf/openai/gpt-oss-20b': [18182, 27273],
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast': [26668, 204805],
};

export interface ChatRequest {
  system: string;
  prompt: string;
  /** Ask for a JSON object answer (the prompt should describe its shape). */
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
}

/** One OpenAI-compatible chat completion (Cloudflare /ai/v1, Groq /openai/v1). */
export async function openAiChat(
  req: ChatRequest & { url: string; token: string; model: string; label: string; provider: string; health?: ProviderHealth; timeoutMs?: number }
): Promise<{ text: string; usage?: { prompt_tokens?: number; completion_tokens?: number } }> {
  const f = req.fetchFn || fetch;
  const health = req.health ?? providerHealth;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), req.timeoutMs ?? 90_000);
  const onOuter = () => ctrl.abort();
  req.signal?.addEventListener('abort', onOuter, { once: true });
  try {
    const resp = await f(req.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${req.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: req.model,
        messages: [
          { role: 'system', content: req.system + (req.json ? '\nAnswer with one JSON object only, no prose, no code fences.' : '') },
          { role: 'user', content: req.prompt },
        ],
        temperature: req.temperature ?? 0.1,
        max_tokens: req.maxTokens ?? 4096,
      }),
      signal: ctrl.signal,
    });
    health.recordHeaders(req.provider, resp.headers);
    if (!resp.ok) throw await readProviderError(resp, req.label, req.provider);
    const j = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string | null; reasoning_content?: string } }>;
      result?: { response?: string; choices?: Array<{ message?: { content?: string } }> };
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = j.choices?.[0]?.message?.content || j.result?.choices?.[0]?.message?.content || j.result?.response || '';
    if (!String(text).trim()) throw new ProviderError(`${req.label} sent back an empty answer.`, 'other');
    return { text: String(text), usage: j.usage };
  } catch (err) {
    if (ctrl.signal.aborted && !req.signal?.aborted) throw new ProviderError(`${req.label} timed out`, 'timeout', 504);
    throw err;
  } finally {
    clearTimeout(timer);
    req.signal?.removeEventListener('abort', onOuter);
  }
}

export interface TextProviderKeys {
  cloudflare?: Partial<CloudflareCreds> | null;
  groq?: string | null;
  /** Gemini text step, supplied by the server (it owns the Gemini client). */
  gemini?: ((req: ChatRequest) => Promise<string>) | null;
}

/** Text-chain steps in the default order: Cloudflare LLM → Groq LLM (gpt-oss) → Gemini. */
export function textChainSteps(req: ChatRequest, keys: TextProviderKeys, health: ProviderHealth = providerHealth): ChainStep<string>[] {
  const cf = keys.cloudflare;
  const steps: ChainStep<string>[] = [];
  for (const model of CLOUDFLARE_TEXT_MODELS) {
    steps.push({
      id: `cloudflare-llm:${model}`,
      label: `Cloudflare ${model.split('/').pop()} (free)`,
      // one daily neuron budget for every Cloudflare model: quota on one = quota on all
      healthKey: `cloudflare:${keyTag(cf?.token)}`,
      configured: cloudflareConfigured(cf),
      run: async () => {
        const r = await openAiChat({
          ...req,
          url: `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cf!.accountId!)}/ai/v1/chat/completions`,
          token: cf!.token!,
          model,
          label: `Cloudflare ${model}`,
          provider: 'cloudflare',
          health,
        });
        const rate = CF_TEXT_NEURONS[model];
        if (rate && r.usage) health.addUsage('cloudflare', ((r.usage.prompt_tokens || 0) * rate[0] + (r.usage.completion_tokens || 0) * rate[1]) / 1e6, CLOUDFLARE_FREE_NEURONS_PER_DAY, 'neurons');
        return r.text;
      },
    });
  }
  for (const model of GROQ_TEXT_MODELS) {
    steps.push({
      id: `groq-llm:${model}`,
      label: `Groq ${model.split('/').pop()} (free)`,
      healthKey: `groq-llm:${keyTag(keys.groq)}:${model}`,
      configured: Boolean(keys.groq),
      run: async () =>
        (
          await openAiChat({ ...req, url: 'https://api.groq.com/openai/v1/chat/completions', token: keys.groq!, model, label: `Groq ${model}`, provider: `groq:${keyTag(keys.groq)}:${model}`, health })
        ).text,
    });
  }
  steps.push({ id: 'gemini', label: 'Gemini', healthKey: 'gemini', configured: Boolean(keys.gemini), run: async () => keys.gemini!(req) });
  return steps;
}

/** Text reasoning through the free chain; says who answered. */
export async function textWithFallback(
  req: ChatRequest,
  keys: TextProviderKeys,
  opts: { health?: ProviderHealth; onAttempt?: (a: ChainAttempt) => void } = {}
): Promise<{ text: string; provider: string; label: string; attempts: ChainAttempt[] }> {
  const r = await runChain(textChainSteps(req, keys, opts.health), { health: opts.health, onAttempt: opts.onAttempt, signal: req.signal });
  return { text: r.value, provider: r.provider, label: r.label, attempts: r.attempts };
}

/* ------------------------------------- Status & test ---------------------------------------- */

/** A 2 s, 16 kHz mono test tone with a soft envelope (for the Settings "Test" button). */
export function testSampleWav(seconds = 2): Buffer {
  const n = Math.round(16000 * seconds);
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / 16000;
    const env = Math.min(1, t * 8, (seconds - t) * 8);
    s[i] = 0.2 * env * (Math.sin(2 * Math.PI * 220 * t) + 0.5 * Math.sin(2 * Math.PI * 440 * t));
  }
  return encodeWav16(s, 16000);
}

export interface ProviderStatusRow {
  id: string;
  label: string;
  role: 'transcription' | 'text' | 'both';
  configured: boolean;
  free: string;
  exhausted: ExhaustedInfo | null;
  quota: QuotaInfo | null;
  lastUsed: { at: number; ok: boolean; note?: string } | null;
}

/** Rows for Settings → AI providers, in chain order. */
export function providerStatusRows(params: {
  cloudflare: boolean;
  cloudflareTag: string;
  groq: boolean;
  groqTag: string;
  gemini: boolean;
  health?: ProviderHealth;
}): ProviderStatusRow[] {
  const h = params.health ?? providerHealth;
  const snap = h.snapshot();
  const first = (prefixes: string[]) => {
    for (const p of prefixes) {
      const hit = Object.entries(snap.exhausted).find(([k]) => k === p || k.startsWith(`${p}:`));
      if (hit) return hit[1];
    }
    return null;
  };
  const quota = (prefixes: string[]) => {
    for (const p of prefixes) {
      const hit = Object.entries(snap.quota).find(([k]) => k === p || k.startsWith(`${p}:`));
      if (hit) return hit[1];
    }
    return null;
  };
  const last = (prefixes: string[]) => {
    const hits = Object.entries(snap.lastUsed).filter(([k]) => prefixes.some((p) => k === p || k.startsWith(`${p}:`)));
    hits.sort((a, b) => b[1].at - a[1].at);
    return hits[0] ? { at: hits[0][1].at, ok: hits[0][1].ok, note: hits[0][1].note } : null;
  };
  const cfKeys = [`cloudflare-whisper:${params.cloudflareTag}`, `cloudflare:${params.cloudflareTag}`];
  return [
    {
      id: 'cloudflare',
      label: 'Cloudflare Workers AI',
      role: 'both',
      configured: params.cloudflare,
      free: '10,000 neurons a day (about 214 min of Whisper), resets 00:00 UTC',
      exhausted: first(cfKeys),
      quota: quota(['cloudflare']),
      lastUsed: last(cfKeys),
    },
    {
      id: 'groq',
      label: 'Groq',
      role: 'both',
      configured: params.groq,
      free: 'Whisper: 7,200 audio s/day and 100 requests/day per model (v3 + turbo); gpt-oss text',
      exhausted: first([`groq-whisper:${params.groqTag}`, `groq-llm:${params.groqTag}`]),
      quota: quota([`groq:${params.groqTag}`]),
      lastUsed: last([`groq-whisper:${params.groqTag}`, `groq-llm:${params.groqTag}`]),
    },
    {
      id: 'gemini',
      label: 'Gemini',
      role: 'both',
      configured: params.gemini,
      free: 'Free tier only with a key from a Google project without billing',
      exhausted: first(['gemini']),
      quota: null,
      lastUsed: last(['gemini']),
    },
    {
      id: 'local-whisper',
      label: 'On-device Whisper',
      role: 'transcription',
      configured: true,
      free: 'Unlimited, runs in the browser (first use downloads ~80 MB)',
      exhausted: null,
      quota: null,
      lastUsed: null,
    },
  ];
}

/* ------------------------------------------ Gemini ------------------------------------------- */

/**
 * Wraps a Gemini client so (1) a billing / credits-depleted / refused-key answer is remembered for
 * every later call (they fail at once with the same message instead of walking the whole model
 * chain again), and (2) the transcription routes can ask `geminiUsable()` before trying Gemini at
 * all. Rate limits are left to the existing per-model fallback.
 */
export function guardGeminiClient(client: unknown, health: ProviderHealth = providerHealth): void {
  const c = client as { interactions?: Record<string, unknown>; models?: Record<string, unknown> };
  const wrap = (obj: Record<string, unknown> | undefined, name: string) => {
    if (!obj || typeof obj[name] !== 'function') return;
    const original = (obj[name] as (...a: unknown[]) => Promise<unknown>).bind(obj);
    obj[name] = async (...args: unknown[]) => {
      const ex = health.isExhausted('gemini');
      if (ex) throw Object.assign(new Error(`Gemini skipped: ${ex.message}`), { status: ex.kind === 'billing' ? 402 : ex.kind === 'bad_key' ? 401 : 429 });
      try {
        return await original(...args);
      } catch (err) {
        const k = classifyProviderError(err).kind;
        if (k === 'billing' || k === 'bad_key') health.recordFailure('gemini', err);
        throw err;
      }
    };
  };
  wrap(c.interactions, 'create');
  wrap(c.models, 'generateContent');
}

/** Gemini can be tried: its key is set and it is not remembered as out of credit / refused. */
export function geminiUsable(hasKey: boolean, health: ProviderHealth = providerHealth): boolean {
  return hasKey && !health.isExhausted('gemini');
}
