/**
 * One place that turns a raw AI / provider failure (Gemini SDK errors, HTTP bodies, timeouts,
 * network drops) into a short message a person can act on, plus the HTTP status the server should
 * answer with and, for a rate limit, how long to wait. Pure: no Node / DOM APIs, so the server and
 * the browser share it.
 *
 * Before (Dec 2026) the server sent the raw SDK text for anything that was not a key / quota error,
 * e.g. `{"error":{"code":503,"message":"The model is overloaded...","status":"UNAVAILABLE"}}`, and
 * the word "403" anywhere in a message was read as "permission denied".
 */

export type AiErrorCode =
  | 'no_key'
  | 'bad_key'
  | 'billing'
  | 'permission'
  | 'rate_limit'
  | 'busy'
  | 'timeout'
  | 'model_missing'
  | 'network'
  | 'blocked'
  | 'too_large'
  | 'bad_output'
  | 'unknown';

export interface ReadableAiError {
  status: number;
  code: AiErrorCode;
  message: string;
  /** Seconds the provider asked us to wait (rate limits), when it said. */
  retryAfterSec?: number;
  /** True when trying again later can help (busy, rate limit, timeout, network). */
  retryable: boolean;
}

function rawText(err: unknown): string {
  if (err == null) return '';
  if (typeof err === 'string') return err;
  if (err instanceof Error) {
    const e = err as Error & { status?: unknown; code?: unknown; cause?: unknown };
    const extra = [e.status, e.code].filter((x) => x !== undefined && x !== null).join(' ');
    const cause = e.cause instanceof Error ? ` ${e.cause.message}` : '';
    return `${extra ? `${extra} ` : ''}${e.name || ''} ${e.message || ''}${cause}`.trim();
  }
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

function numericStatus(err: unknown): number {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === 'number' && s >= 400 && s < 600 ? s : 0;
}

/** "retryDelay": "17s" (Gemini RetryInfo) or "retry in 17.2s" / "Retry-After: 17". */
export function readRetryAfterSec(text: string): number | undefined {
  const m =
    /retry_?delay"?\s*[:=]\s*"?(\d+(?:\.\d+)?)s/i.exec(text) ||
    /retry (?:in|after) (\d+(?:\.\d+)?)\s*s/i.exec(text) ||
    /retry-after"?\s*[:=]?\s*"?(\d+(?:\.\d+)?)/i.exec(text);
  if (!m) return undefined;
  const n = Math.ceil(Number(m[1]));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 300) : undefined;
}

/** What went wrong, in words a person can act on (never the raw provider JSON). */
export function humanizeAiError(err: unknown, what = 'The AI'): ReadableAiError {
  const raw = rawText(err);
  const status = numericStatus(err);
  const has = (re: RegExp) => re.test(raw);

  if (has(/GEMINI_API_KEY is not configured|API key should be set|no api key|missing api key|api key (is )?(missing|required)/i)) {
    return {
      status: 503,
      code: 'no_key',
      retryable: false,
      message: 'AI lyrics are not set up on this server yet: the Gemini API key is missing (AI Studio adds it as GEMINI_API_KEY in Secrets).',
    };
  }
  if (has(/API_KEY_INVALID|invalid api key|api key not valid|API key expired/i)) {
    return { status: 401, code: 'bad_key', retryable: false, message: 'The Gemini API key on this server was refused (invalid or expired). Check GEMINI_API_KEY in AI Studio > Secrets.' };
  }
  if (has(/\b402\b|PAYMENT_REQUIRED|prepayment credits|credits? (?:are )?(?:depleted|exhausted)|insufficient credits?/i) || status === 402) {
    return {
      status: 402,
      code: 'billing',
      retryable: false,
      message: 'Your Gemini API prepayment credits are depleted. Add billing funds or select a funded API key in AI Studio > Settings > Secrets.',
    };
  }
  if (has(/PERMISSION_DENIED|SERVICE_DISABLED|has not been used in project|billing.*(disabled|required)/i) || status === 403) {
    return { status: 403, code: 'permission', retryable: false, message: 'The Gemini API refused this key (permission or billing). Check the key and its project in AI Studio.' };
  }
  if (has(/RESOURCE_EXHAUSTED|\b429\b|too many requests|rate.?limit|quota/i) || status === 429) {
    const retryAfterSec = readRetryAfterSec(raw);
    return {
      status: 429,
      code: 'rate_limit',
      retryable: true,
      ...(retryAfterSec ? { retryAfterSec } : {}),
      message: `${what} is at its rate limit for the moment${retryAfterSec ? ` (about ${retryAfterSec} s)` : ''}. It will try again shortly.`,
    };
  }
  if (has(/SAFETY|RECITATION|blocked|prohibited content|finish_?reason"?\s*[:=]\s*"?(SAFETY|RECITATION|BLOCKLIST)/i)) {
    return { status: 422, code: 'blocked', retryable: false, message: `${what} declined to write out these lyrics (content filter). Paste the lyrics in the Import window and it will time them instead.` };
  }
  if (has(/request entity too large|payload too large|entity\.too\.large|exceeds .*(limit|MB)|\b413\b/i) || status === 413) {
    return { status: 413, code: 'too_large', retryable: false, message: 'This audio is too large to send in one piece. Trim it or use a compressed MP3 / M4A.' };
  }
  if (has(/DEADLINE_EXCEEDED|timed? ?out|timeout|\b504\b|AbortError|aborted/i) || status === 504 || status === 408) {
    return { status: 504, code: 'timeout', retryable: true, message: `${what} took too long to answer. It will try again; long songs are split into shorter parts.` };
  }
  if (has(/\b404\b|NOT_FOUND|is not found|not supported for|model .* not (found|available)/i) || status === 404) {
    return { status: 502, code: 'model_missing', retryable: true, message: `${what} model is not available right now. Another model will be used.` };
  }
  if (has(/UNAVAILABLE|overloaded|high demand|\b50[0-3]\b|INTERNAL|temporar|try again later/i) || (status >= 500 && status <= 503)) {
    return { status: 503, code: 'busy', retryable: true, message: `${what} is busy right now. It will try again in a moment.` };
  }
  if (has(/failed to fetch|fetch failed|load failed|network|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|socket hang up|terminated/i)) {
    return { status: 502, code: 'network', retryable: true, message: `Could not reach ${what === 'The AI' ? 'the AI service' : what}. Check the connection; it will try again.` };
  }
  if (has(/Unexpected (token|end of JSON)|JSON|could not parse/i)) {
    return { status: 502, code: 'bad_output', retryable: true, message: `${what} sent back an answer that could not be read. Trying again usually fixes it.` };
  }
  const plain = raw.replace(/^(\d{3}\s+)?(Error\s+)?/, '').trim();
  // a short, readable sentence from our own code passes through; provider JSON never does
  const readable = plain && plain.length <= 220 && !/[{}[\]]/.test(plain) ? plain : '';
  return { status: status || 500, code: 'unknown', retryable: false, message: readable || `${what} could not finish this time. Please try again.` };
}

/** True for a failure that no retry can fix (missing / refused key, content filter, too large). */
export function isPermanentAiError(err: unknown): boolean {
  const code = humanizeAiError(err).code;
  return code === 'no_key' || code === 'bad_key' || code === 'billing' || code === 'permission' || code === 'blocked' || code === 'too_large';
}

/** True when the Gemini account returned 402 / prepayment credits depleted. */
export function isBillingAiError(err: unknown): boolean {
  return humanizeAiError(err).code === 'billing';
}

/**
 * Process-wide cooldown after a Gemini 402 (depleted prepayment credits) error so chunked
 * alignment, retries, and fallback passes stop hammering the API with doomed requests.
 * Clears automatically as soon as the configured API key changes or the cooldown expires.
 */
export class GeminiBillingGuard {
  private pausedUntil = 0;
  private pausedKey = '';
  constructor(
    private readonly now: () => number = Date.now,
    private readonly readKey: () => string = () => '',
    private readonly cooldownMs = 5 * 60_000
  ) {}

  isPaused(): boolean {
    const key = this.readKey();
    if (this.pausedKey && key !== this.pausedKey) {
      this.pausedUntil = 0;
      this.pausedKey = '';
      return false;
    }
    return this.now() < this.pausedUntil;
  }

  /** Notes a billing-depleted error; returns true only on the transition into cooldown. */
  noteError(err: unknown): boolean {
    if (!isBillingAiError(err)) return false;
    const wasPaused = this.isPaused();
    this.pausedUntil = this.now() + this.cooldownMs;
    this.pausedKey = this.readKey();
    return !wasPaused;
  }

  createPausedError(): Error & { status: number; code: 'billing' } {
    const h = humanizeAiError(Object.assign(new Error('402 Your prepayment credits are depleted.'), { status: 402 }));
    return Object.assign(new Error(h.message), { status: 402, code: 'billing' as const });
  }
}

/**
 * Provider "skipped" reasons that only mean "no key for this optional model": they are not
 * failures and are never shown to the user.
 */
export function isQuietSkipReason(reason: string): boolean {
  return /not available|not configured|no (api )?key|key (is )?missing|needs? (an? )?(api )?key|not set up|turned off|disabled/i.test(reason);
}
