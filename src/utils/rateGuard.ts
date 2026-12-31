/**
 * Keeps the app from hammering its own server (2026-12-26). The AI Studio preview sits behind a
 * proxy that answers "Rate exceeded." (HTTP 429, plain text) when too many requests arrive at once,
 * and then the preview stops loading for everyone. Every same-origin `/api/` request goes through
 * this guard:
 *
 * - a token bucket smooths bursts (a batch of songs starting, several model windows at once): up to
 *   `capacity` requests go out right away, then `refillPerSec` per second;
 * - at most `maxConcurrent` same-origin `/api/` requests run in flight at once;
 * - when the proxy answers "Rate exceeded.", every `/api/` request (and the batch queue, which asks
 *   `pausedFor()`) waits: 30 s the first time, doubling to 5 min, or the server's Retry-After.
 *   The cooldown timestamp is shared across open tabs via localStorage so multiple tabs never
 *   pile onto a rate-limited proxy. Our own server's 429s (an AI provider's quota) are JSON and
 *   do not pause the app.
 */

export const RATE_GUARD_STORAGE_KEY = 'cadence:rate-guard-until';

export interface RateGuardStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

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
  /** Optional cross-tab storage (e.g. localStorage) to share proxy cooldowns between tabs. */
  storage?: RateGuardStorage | null;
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
  /** Syncs a pause timestamp written by another open browser tab (0 clears). */
  syncExternalPause(externalUntil: number): void;
  /** Ends the current pause now ("Start now"); the next hit starts a new, short pause. */
  clear(): void;
  /** Takes one request slot; returns how long the caller should wait before sending (ms). */
  takeSlot(): number;
  /** Listens for pause changes (for a banner); returns an unsubscribe function. */
  subscribe(fn: (pausedUntil: number) => void): () => void;
}

function safeLocalStorage(): RateGuardStorage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function createRateGuard(opts: RateGuardOptions = {}): RateGuard {
  const now = opts.now ?? (() => Date.now());
  const basePauseMs = opts.basePauseMs ?? 30_000;
  const maxPauseMs = opts.maxPauseMs ?? 5 * 60_000;
  const capacity = Math.max(1, opts.capacity ?? 4);
  const refillPerSec = Math.max(0.01, opts.refillPerSec ?? 1);
  const forgiveAfterMs = opts.forgiveAfterMs ?? 10 * 60_000;
  const storage = opts.storage ?? null;

  let until = 0;
  let strikes = 0;
  let lastHit = 0;
  let tokens = capacity;
  let lastRefill = now();
  const listeners = new Set<(u: number) => void>();

  const readStoredUntil = (): number => {
    if (!storage) return 0;
    try {
      const raw = Number(storage.getItem(RATE_GUARD_STORAGE_KEY) || 0);
      if (!Number.isFinite(raw) || raw <= 0) return 0;
      const t = now();
      if (raw <= t) return 0;
      return Math.min(raw, t + maxPauseMs);
    } catch {
      return 0;
    }
  };

  const writeStoredUntil = (value: number): void => {
    if (!storage) return;
    try {
      if (value > 0) storage.setItem(RATE_GUARD_STORAGE_KEY, String(value));
      else storage.removeItem(RATE_GUARD_STORAGE_KEY);
    } catch {
      /* storage unavailable or full */
    }
  };

  const notify = (value: number): void => {
    for (const fn of listeners) fn(value);
  };

  const hydrateFromStorage = (): void => {
    const stored = readStoredUntil();
    if (stored > until) {
      until = stored;
      tokens = 0;
    }
  };

  hydrateFromStorage();

  return {
    pausedFor() {
      hydrateFromStorage();
      return Math.max(0, until - now());
    },
    pausedUntil() {
      hydrateFromStorage();
      return until;
    },
    noteRateLimited(retryAfterSec) {
      const t = now();
      hydrateFromStorage();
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
      writeStoredUntil(until);
      notify(until);
      return pause;
    },
    syncExternalPause(externalUntil) {
      const t = now();
      if (!Number.isFinite(externalUntil) || externalUntil <= t) {
        if (until > 0) {
          until = 0;
          strikes = 0;
          tokens = Math.max(tokens, 1);
          lastRefill = t;
          notify(0);
        }
        return;
      }
      const clamped = Math.min(externalUntil, t + maxPauseMs);
      if (clamped > until) {
        until = clamped;
        tokens = 0;
        notify(until);
      }
    },
    clear() {
      writeStoredUntil(0);
      if (until === 0) return;
      until = 0;
      strikes = 0;
      tokens = Math.max(tokens, 1);
      lastRefill = now();
      notify(0);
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

export const rateGuard = createRateGuard({ storage: safeLocalStorage() });

/** Longest a single request waits for a pause before it is sent anyway (user actions stay live). */
const MAX_REQUEST_WAIT_MS = 60_000;
/** Default max simultaneous same-origin `/api/` requests in flight. */
export const DEFAULT_MAX_CONCURRENT_API = 3;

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

const GUARDED_FETCHES = new WeakSet<Function>();

/** Requests the user is waiting on right now (the song for the video they just opened or pressed Play on). */
const INTERACTIVE_INITS = new WeakSet<object>();
/** An interactive request waits at most this long for a "Rate exceeded." pause before it goes anyway. */
export const INTERACTIVE_MAX_PAUSE_WAIT_MS = 1500;

/**
 * Marks a request as one the user is waiting on: it skips the background pacing (token bucket) and
 * the in-flight cap, and waits at most INTERACTIVE_MAX_PAUSE_WAIT_MS for a proxy pause. It still
 * counts as in flight, so background requests make room for it. Used for the song download/check
 * when a video opens: queued behind preset polls, heal checks or transcription calls, the song
 * arrived seconds late and Play sat on a silent clock.
 */
export function interactiveRequest<T extends RequestInit>(init: T): T {
  INTERACTIVE_INITS.add(init);
  return init;
}

/** Long AI requests of lyric generation (see longRequest). */
const LONG_INITS = new WeakSet<object>();
/** How many long AI requests may be in flight at once (their own lane, beside the 3 short slots). */
export const DEFAULT_MAX_CONCURRENT_LONG = 6;

/**
 * Marks a long AI request of lyric generation (2026-12-31, speed): song search, the models hearing a
 * window, deep sync, add missing words. Each one holds a connection for 5 s to several minutes, so
 * with the 3-slot cap they queued behind each other (3 parts x 3 models = 9 calls through 3 slots)
 * and behind short app requests. They now have their own lane of DEFAULT_MAX_CONCURRENT_LONG; each
 * still takes a pacing token (the request RATE the proxy limits is unchanged) and still waits out a
 * "Rate exceeded." pause like any background request.
 */
export function longRequest<T extends RequestInit>(init?: T): T {
  const out = (init ? { ...init } : {}) as T;
  LONG_INITS.add(out);
  return out;
}

/** guardedFetch for long AI requests (fetchFn for the STT adapters, song search, deep sync). */
export function guardedLongFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return guardedFetch(input, longRequest(init));
}

export interface GuardFetchOptions {
  maxConcurrent?: number;
  /** Long-lane cap (longRequest). */
  maxConcurrentLong?: number;
}

/**
 * Wraps `fetch` so every same-origin `/api/` request is paced by `guard`, capped to
 * `maxConcurrent` in flight, and a "Rate exceeded." answer pauses the rest. Returns the wrapped
 * fetch (installFetchGuard puts it on window, and guardedFetch uses it directly when window.fetch
 * is locked as non-configurable).
 */
export function guardFetch(
  baseFetch: typeof fetch,
  origin: string,
  guard: RateGuard = rateGuard,
  opts: GuardFetchOptions = {}
): typeof fetch {
  if (GUARDED_FETCHES.has(baseFetch)) return baseFetch;
  const maxConcurrent = Math.max(1, opts.maxConcurrent ?? DEFAULT_MAX_CONCURRENT_API);
  const maxConcurrentLong = Math.max(1, opts.maxConcurrentLong ?? DEFAULT_MAX_CONCURRENT_LONG);
  // two lanes: short app requests (cap maxConcurrent) and long AI requests (longRequest)
  const lanes = {
    short: { inFlight: 0, max: maxConcurrent, waiters: [] as Array<() => void> },
    long: { inFlight: 0, max: maxConcurrentLong, waiters: [] as Array<() => void> },
  };
  type Lane = (typeof lanes)['short'];

  const acquire = async (lane: Lane, signal?: AbortSignal | null): Promise<void> => {
    if (lane.inFlight < lane.max) {
      lane.inFlight++;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      const go = () => {
        signal?.removeEventListener('abort', onAbort);
        lane.inFlight++;
        resolve();
      };
      const onAbort = () => {
        const idx = lane.waiters.indexOf(go);
        if (idx >= 0) lane.waiters.splice(idx, 1);
        reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      lane.waiters.push(go);
    });
  };

  const release = (lane: Lane): void => {
    lane.inFlight = Math.max(0, lane.inFlight - 1);
    // interactive requests count as in flight without taking a queued slot, so only wake a waiter
    // when there really is room
    while (lane.waiters.length > 0 && lane.inFlight < lane.max) {
      const next = lane.waiters.shift();
      if (next) next();
    }
  };

  const wrapped = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (!sameOriginApi(input, origin)) return baseFetch(input, init);
    const signal = init?.signal ?? (typeof Request !== 'undefined' && input instanceof Request ? input.signal : null);
    const interactive = Boolean(init && INTERACTIVE_INITS.has(init));
    const lane = !interactive && init && LONG_INITS.has(init) ? lanes.long : lanes.short;
    if (interactive) lane.inFlight++;
    else await acquire(lane, signal);
    try {
      const pauseBeforeWait = guard.pausedUntil();
      if (interactive) {
        guard.takeSlot(); // still counted, so background requests pace around it
        const pauseWait = Math.min(INTERACTIVE_MAX_PAUSE_WAIT_MS, guard.pausedFor());
        if (pauseWait > 0) await sleep(pauseWait, signal);
      } else {
        const wait = Math.min(MAX_REQUEST_WAIT_MS, Math.max(guard.pausedFor(), guard.takeSlot()));
        if (wait > 0) await sleep(wait, signal);
      }
      // If another in-flight request tripped a newer proxy pause while we waited, honour it too.
      if (!interactive && guard.pausedUntil() > pauseBeforeWait) {
        const extraPause = Math.min(MAX_REQUEST_WAIT_MS, guard.pausedFor());
        if (extraPause > 0) await sleep(extraPause, signal);
      }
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
    } finally {
      release(lane);
    }
  };
  GUARDED_FETCHES.add(wrapped);
  return wrapped as typeof fetch;
}

/**
 * Safely installs the fetch guard onto `target` (typically `window`).
 * Handles sandboxed preview environments where `window.fetch` is defined as a getter-only
 * property (own configurable or inherited on Window.prototype) or locked as non-configurable,
 * never throwing during app bootstrap.
 */
export function installFetchGuardOn(
  target: { fetch?: unknown; location?: { origin?: string } },
  guard: RateGuard = rateGuard
): boolean {
  if (!target || typeof target.fetch !== 'function') return false;
  if (GUARDED_FETCHES.has(target.fetch)) return true;
  const origin = target.location?.origin;
  if (!origin) return false;
  const baseFetch = (target.fetch as typeof fetch).bind(target);
  const wrapped = guardFetch(baseFetch, origin, guard);
  const desc = Object.getOwnPropertyDescriptor(target, 'fetch');

  if (desc && (desc.writable || typeof desc.set === 'function')) {
    try {
      target.fetch = wrapped;
      return true;
    } catch {
      /* fall through to defineProperty */
    }
  }

  if (!desc || desc.configurable !== false) {
    try {
      Object.defineProperty(target, 'fetch', {
        value: wrapped,
        writable: true,
        configurable: true,
        enumerable: desc?.enumerable ?? true,
      });
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

let cachedDirectFetch: typeof fetch | null = null;
let cachedDirectBase: unknown = null;
let cachedDirectOrigin = '';

/**
 * Guaranteed rate-guarded `fetch` for internal API clients.
 * If `installFetchGuard()` replaced `window.fetch`, calls `window.fetch` directly (no double-pacing).
 * If the preview iframe locked `window.fetch` as non-configurable, still enforces `rateGuard` directly.
 */
export function guardedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const g = globalThis as unknown as { fetch?: typeof fetch; location?: { origin?: string } };
  const current = g.fetch;
  if (typeof current !== 'function') {
    return Promise.reject(new TypeError('fetch is not available'));
  }
  if (GUARDED_FETCHES.has(current)) {
    return current(input, init);
  }
  const origin = g.location?.origin || '';
  if (!origin) {
    return current(input, init);
  }
  if (!cachedDirectFetch || cachedDirectBase !== current || cachedDirectOrigin !== origin) {
    cachedDirectBase = current;
    cachedDirectOrigin = origin;
    cachedDirectFetch = guardFetch(current.bind(globalThis), origin, rateGuard);
  }
  return cachedDirectFetch(input, init);
}

let installed = false;

/** Puts the guard on window.fetch once and wires cross-tab cooldown sync (main.tsx, before the app starts). */
export function installFetchGuard(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  installFetchGuardOn(window as unknown as { fetch?: unknown; location?: { origin?: string } });
  try {
    window.addEventListener('storage', (ev: StorageEvent) => {
      if (ev.key !== RATE_GUARD_STORAGE_KEY) return;
      rateGuard.syncExternalPause(Number(ev.newValue || 0));
    });
  } catch {
    /* restricted environment */
  }
}
