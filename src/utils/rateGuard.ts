/**
 * Keeps the app from hammering its own server (2026-12-26). The AI Studio preview sits behind a
 * proxy that answers "Rate exceeded." (HTTP 429, plain text) when too many requests arrive at once,
 * and then the preview stops loading for everyone. Every same-origin `/api/` request goes through
 * this guard:
 *
 * - a token bucket smooths bursts (a batch of songs starting, several model windows at once): up to
 *   `capacity` requests go out right away, then `refillPerSec` per second;
 * - when the proxy answers "Rate exceeded.", every `/api/` request (and the batch queue, which asks
 *   `pausedFor()`) waits: 30 s the first time, doubling to 5 min, or the server's Retry-After.
 *   Our own server's 429s (an AI provider's quota) are JSON and do not pause the app.
 */

export interface RateGuardOptions {
  now?: () => number;
  /** First pause after a "Rate exceeded." answer (ms). */
  basePauseMs?: number;
  /** Longest pause (ms). */
  maxPauseMs?: number;
  /** Requests that may go out at once before the bucket throttles. */
  capacity?: number;
  /** Requests per second once the bucket is empty. */
  refillPerSec?: number;
  /** A clean run this long after the last hit forgets earlier hits (ms). */
  forgiveAfterMs?: number;
}

export interface RateGuard {
  /** ms until background work may resume (0 = not paused). */
  pausedFor(): number;
  /** Absolute time background work may resume. */
  pausedUntil(): number;
  /**
   * Records a "Rate exceeded." answer; returns the pause in ms. Answers that arrive while a pause
   * is already running belong to the same burst and neither lengthen nor escalate it.
   */
  noteRateLimited(retryAfterSec?: number | null): number;
  /** Ends the current pause now ("Start now"); the next hit starts a new, short pause. */
  clear(): void;
  /** Takes one request slot; returns how long the caller should wait before sending (ms). */
  takeSlot(): number;
  /** Listens for pause changes (for a banner); returns an unsubscribe function. */
  subscribe(fn: (pausedUntil: number) => void): () => void;
}

export function createRateGuard(opts: RateGuardOptions = {}): RateGuard {
  const now = opts.now ?? (() => Date.now());
  const basePauseMs = opts.basePauseMs ?? 30_000;
  const maxPauseMs = opts.maxPauseMs ?? 5 * 60_000;
  const capacity = Math.max(1, opts.capacity ?? 8);
  const refillPerSec = Math.max(0.01, opts.refillPerSec ?? 2);
  const forgiveAfterMs = opts.forgiveAfterMs ?? 10 * 60_000;
  let until = 0;
  let strikes = 0;
  let lastHit = 0;
  let tokens = capacity;
  let lastRefill = now();
  const listeners = new Set<(u: number) => void>();

  return {
    pausedFor() {
      return Math.max(0, until - now());
    },
    pausedUntil() {
      return until;
    },
    noteRateLimited(retryAfterSec) {
      const t = now();
      // 2026-12-26 (queue stuck at "0 working · 5 waiting"): the app's first few /api requests go
      // out together, so one proxy hiccup came back as 3-5 "Rate exceeded." answers at once and each
      // one counted as a new strike: 30 s -> 60 s -> 2 min -> 4 min -> 5 min in one go, silently. One
      // burst is one strike: an answer that lands while a pause is running changes nothing.
      if (until > t) return until - t;
      if (lastHit && t - lastHit > forgiveAfterMs) strikes = 0;
      lastHit = t;
      const backoff = Math.min(maxPauseMs, basePauseMs * 2 ** strikes);
      strikes = Math.min(strikes + 1, 10);
      const server = retryAfterSec && Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? Math.min(maxPauseMs, retryAfterSec * 1000) : 0;
      const pause = Math.max(backoff, server);
      until = Math.max(until, t + pause);
      tokens = 0;
      for (const fn of listeners) fn(until);
      return pause;
    },
    clear() {
      if (until === 0) return;
      until = 0;
      strikes = 0;
      tokens = Math.max(tokens, 1);
      lastRefill = now();
      for (const fn of listeners) fn(0);
    },
    takeSlot() {
      const t = now();
      tokens = Math.min(capacity, tokens + ((t - lastRefill) / 1000) * refillPerSec);
      lastRefill = t;
      tokens -= 1;
      if (tokens >= 0) return 0;
      return Math.ceil((-tokens / refillPerSec) * 1000);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** True for the preview proxy's own "Rate exceeded." answer (not our server's JSON 429s). */
export function isProxyRateLimit(status: number, contentType: string | null, body: string): boolean {
  if (/rate exceeded/i.test(body)) return status === 429 || status === 503 || body.trim().length < 64;
  if (status !== 429) return false;
  return !/json/i.test(contentType || '');
}

function parseRetryAfter(v: string | null): number | null {
  if (!v) return null;
  const n = Number(v);
  if (Number.isFinite(n)) return n;
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, (at - Date.now()) / 1000) : null;
}

export const rateGuard = createRateGuard();

/** Longest a single request waits for a pause before it is sent anyway (user actions stay live). */
const MAX_REQUEST_WAIT_MS = 60_000;

function sameOriginApi(input: RequestInfo | URL, origin: string): boolean {
  try {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const u = new URL(raw, origin);
    return u.origin === origin && u.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

function sleep(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    const id = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(id);
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Wraps `fetch` so every same-origin `/api/` request is paced by `guard`, and a "Rate exceeded."
 * answer pauses the rest. Returns the wrapped fetch (installFetchGuard puts it on window).
 */
export function guardFetch(baseFetch: typeof fetch, origin: string, guard: RateGuard = rateGuard): typeof fetch {
  const wrapped = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (!sameOriginApi(input, origin)) return baseFetch(input, init);
    const signal = init?.signal ?? (typeof Request !== 'undefined' && input instanceof Request ? input.signal : null);
    const wait = Math.min(MAX_REQUEST_WAIT_MS, Math.max(guard.pausedFor(), guard.takeSlot()));
    if (wait > 0) await sleep(wait, signal);
    const res = await baseFetch(input, init);
    if (res.status === 429 || res.status === 503) {
      let body = '';
      try {
        body = (await res.clone().text()).slice(0, 200);
      } catch {
        /* streamed body */
      }
      if (isProxyRateLimit(res.status, res.headers.get('content-type'), body)) {
        const wasPaused = guard.pausedFor() > 0;
        const pause = guard.noteRateLimited(parseRetryAfter(res.headers.get('retry-after')));
        if (wasPaused) return res;
        console.warn(`[rateGuard] server said "Rate exceeded."; pausing background requests for ${Math.round(pause / 1000)} s`);
      }
    }
    return res;
  };
  return wrapped as typeof fetch;
}

let installed = false;

/** Puts the guard on window.fetch once (main.tsx, before the app starts). */
export function installFetchGuard(): void {
  if (installed || typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  installed = true;
  window.fetch = guardFetch(window.fetch.bind(window), window.location.origin);
}
