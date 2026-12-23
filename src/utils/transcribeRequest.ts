/**
 * One transcription request that survives a flaky connection (2026-12-22, the user: "it always
 * says network error"). The stream (/api/transcribe-stream) is tried first; when the connection
 * drops - Chrome on Android reports that as a bare "network error", which used to slip past the
 * retry check and fail the song - it reconnects once, then falls back to the one-shot request
 * (/api/transcribe), which itself retries dropped connections and busy servers with a backoff.
 * Only a real answer from the server (a 4xx that isn't a rate limit, a bad file) fails at once.
 *
 * Everything is injected so the whole path can be tested without a browser.
 */
import { NonSseFallbackError, type StreamResultEnvelope } from './transcribeStream';
import { isNetworkFetchError, isRetryableHttpStatus } from './transcriptionPlan';

/** How long to wait before asking the AI again: longer for a rate limit, what the server said when it said. */
export function retryWaitMs(status: number, attempt: number, retryAfterHeader?: string | null, retryAfterSec?: number): number {
  const said = Number(retryAfterSec) || Number(retryAfterHeader) || 0;
  if (status === 429) return Math.min(30_000, Math.max(said * 1000, 4000 * (attempt + 1)));
  return Math.min(8000, Math.max(said * 1000, 900 * (attempt + 1)));
}

export interface TranscribeDeps {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** A fresh request body each try (a FormData can only be sent once). */
  body: () => BodyInit;
  authHeaders: () => Promise<Record<string, string>>;
  consumeStream: (resp: Response) => Promise<StreamResultEnvelope>;
  signal: AbortSignal;
  sleep: (ms: number) => Promise<void>;
  onLabel?: (label: string) => void;
  onUnaryStart?: () => void;
  onUnaryDone?: () => void;
  /** Tries of the one-shot request (default 4). */
  unaryTries?: number;
  /**
   * Watchdog. 2026-12-23 fix: the 150 s whole-try limit of 2026-12-22 cut off healthy streams
   * (a part can take minutes when several run at once), so every part failed and nothing finished.
   * Now a stream is only dropped when it goes SILENT: the server sends a keepalive every 5 s, so
   * `idleTimeoutMs` (default 90 s) with no bytes means the connection is really dead.
   * `attemptTimeoutMs` is only a far backstop for one try (default 12 min).
   */
  attemptTimeoutMs?: number;
  /** No bytes for this long = dead connection (default 90 s; waiting for the first answer: 3 min). */
  idleTimeoutMs?: number;
  /** The one-shot request sends nothing until it is done, so it gets a whole-try limit (default 8 min). */
  unaryTimeoutMs?: number;
  /** No new try starts after this long in total (default 15 min): the part fails and the song goes on. */
  deadlineMs?: number;
  /** Called whenever the server sends something (keepalives too): the song is alive. */
  onAlive?: () => void;
  /** Clock (tests). */
  now?: () => number;
}

/**
 * Runs one try with a silence watchdog and a whole-try backstop. `run` gets `poke`, which it calls
 * whenever bytes arrive; the silence limit is `firstMs` until the first poke and `idleMs` after it.
 */
async function withWatchdog<T>(
  d: TranscribeDeps,
  run: (signal: AbortSignal, poke: () => void) => Promise<T>,
  limits: { totalMs: number; idleMs: number; firstMs: number }
): Promise<T> {
  const ctrl = new AbortController();
  let timedOut = '';
  const onOuter = () => ctrl.abort();
  if (d.signal.aborted) ctrl.abort();
  d.signal.addEventListener('abort', onOuter, { once: true });
  const total = setTimeout(() => {
    timedOut = `ran past ${Math.round(limits.totalMs / 1000)} s`;
    ctrl.abort();
  }, limits.totalMs);
  let idle: ReturnType<typeof setTimeout> | null = null;
  const arm = (ms: number) => {
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => {
      timedOut = `went silent for ${Math.round(ms / 1000)} s`;
      ctrl.abort();
    }, ms);
  };
  arm(limits.firstMs);
  const poke = () => {
    if (ctrl.signal.aborted) return;
    arm(limits.idleMs);
    try {
      d.onAlive?.();
    } catch {
      /* ignore */
    }
  };
  try {
    return await run(ctrl.signal, poke);
  } catch (err) {
    if (timedOut && !d.signal.aborted) throw new Error(`The transcription request timed out (${timedOut}).`);
    throw err;
  } finally {
    clearTimeout(total);
    if (idle) clearTimeout(idle);
    d.signal.removeEventListener('abort', onOuter);
  }
}

/** The same response, with `poke` called on every chunk of its body. */
function tapBody(resp: Response, poke: () => void): Response {
  if (!resp.body || typeof TransformStream === 'undefined') return resp;
  try {
    const tap = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, c) {
        poke();
        c.enqueue(chunk);
      },
    });
    return new Response(resp.body.pipeThrough(tap), { status: resp.status, statusText: resp.statusText, headers: resp.headers });
  } catch {
    return resp;
  }
}

const streamLimits = (d: TranscribeDeps) => {
  const idle = d.idleTimeoutMs ?? 90_000;
  return { totalMs: d.attemptTimeoutMs ?? 12 * 60_000, idleMs: idle, firstMs: Math.max(idle, d.idleTimeoutMs ? idle : 180_000) };
};
const unaryLimits = (d: TranscribeDeps) => {
  const t = d.unaryTimeoutMs ?? d.attemptTimeoutMs ?? 8 * 60_000;
  return { totalMs: t, idleMs: t, firstMs: t };
};

const aborted = () => new DOMException('Aborted', 'AbortError');

/** Connection trouble or a busy server: worth another try. */
export function isTransientTranscribeError(err: unknown): boolean {
  if (isNetworkFetchError(err)) return true;
  const msg = err instanceof Error ? err.message : String(err || '');
  return /timed? ?out|timeout|overloaded|high demand|temporar|unavailable|try again later|\b(408|429|500|502|503|504)\b/i.test(msg);
}

async function headers(d: TranscribeDeps, accept: string): Promise<Record<string, string>> {
  const auth = await d.authHeaders().catch(() => ({}));
  return { Accept: accept, ...auth };
}

const pastDeadline = (d: TranscribeDeps, t0: number) => (d.now ?? Date.now)() - t0 > (d.deadlineMs ?? 15 * 60_000);

async function unary(d: TranscribeDeps, t0: number): Promise<StreamResultEnvelope> {
  d.onUnaryStart?.();
  const tries = Math.max(1, d.unaryTries ?? 4);
  let lastErr: unknown;
  for (let attempt = 0; attempt < tries; attempt++) {
    if (d.signal.aborted) throw aborted();
    try {
      const h = await headers(d, 'application/json');
      const { resp, payload: early } = await withWatchdog(
        d,
        async (signal) => {
          const r = await d.fetch('/api/transcribe', { method: 'POST', headers: h, body: d.body(), signal });
          const isHtml = (r.headers.get('content-type') || '').toLowerCase().includes('text/html');
          return { resp: r, payload: isHtml ? null : ((await r.json().catch(() => null)) as (StreamResultEnvelope & { error?: string }) | null) };
        },
        unaryLimits(d)
      );
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html')) {
        // a sign-in / proxy page instead of the API: usually a blip in the preview proxy
        const e = new Error('The server answered with a web page instead of the transcription API (HTTP ' + resp.status + ').');
        if (attempt < tries - 1 && !pastDeadline(d, t0)) {
          lastErr = e;
          d.onLabel?.(`Reconnecting (${attempt + 2}/${tries})…`);
          await d.sleep(1200 * (attempt + 1));
          continue;
        }
        throw e;
      }
      const payload = early;
      if (!resp.ok) {
        const info = payload as (StreamResultEnvelope & { error?: string; retryable?: boolean; retryAfterSec?: number; code?: string }) | null;
        const e = Object.assign(new Error(payload?.error || `AI transcription failed (HTTP ${resp.status}).`), {
          status: resp.status,
          code: info?.code,
          permanent: info?.retryable === false,
        });
        // the server says asking again will not help (missing / refused key, bad file): stop now
        if (isRetryableHttpStatus(resp.status) && info?.retryable !== false && attempt < tries - 1 && !pastDeadline(d, t0)) {
          lastErr = e;
          const wait = retryWaitMs(resp.status, attempt, resp.headers.get('retry-after'), info?.retryAfterSec);
          d.onLabel?.(resp.status === 429 ? `The AI is busy: waiting ${Math.ceil(wait / 1000)} s, then trying again (${attempt + 2}/${tries})…` : `Server busy, retrying (${attempt + 2}/${tries})…`);
          await d.sleep(wait);
          continue;
        }
        throw e;
      }
      if (!payload?.result) {
        const e = new Error('The transcription service returned an empty result.');
        if (attempt < tries - 1 && !pastDeadline(d, t0)) {
          lastErr = e;
          await d.sleep(800 * (attempt + 1));
          continue;
        }
        throw e;
      }
      d.onUnaryDone?.();
      return payload;
    } catch (err) {
      if (d.signal.aborted) throw err;
      lastErr = err;
      if ((err as { permanent?: boolean })?.permanent) throw err;
      if (isTransientTranscribeError(err) && attempt < tries - 1 && !pastDeadline(d, t0)) {
        d.onLabel?.(`Connection dropped, retrying (${attempt + 2}/${tries})…`);
        await d.sleep(1200 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

export async function transcribeResilient(d: TranscribeDeps): Promise<StreamResultEnvelope> {
  const t0 = (d.now ?? Date.now)();
  for (let streamAttempt = 0; streamAttempt < 2; streamAttempt++) {
    if (d.signal.aborted) throw aborted();
    try {
      const h = await headers(d, 'text/event-stream, application/json');
      const out = await withWatchdog(d, async (signal, poke) => {
        const resp0 = await d.fetch('/api/transcribe-stream', { method: 'POST', headers: h, body: d.body(), signal });
        poke();
        const resp = tapBody(resp0, poke);
        if (!resp.ok) {
          const ct = (resp.headers.get('content-type') || '').toLowerCase();
          if (ct.includes('json')) {
            const peek = (await resp.clone().json().catch(() => null)) as { error?: string; retryable?: boolean; code?: string } | null;
            if (peek?.retryable === false && peek.error) throw Object.assign(new Error(peek.error), { status: resp.status, code: peek.code, permanent: true });
          }
          if (resp.status === 404 || resp.status === 405 || resp.status === 501 || isRetryableHttpStatus(resp.status) || ct.includes('text/html')) return null;
          const p = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(p.error || `AI transcription failed (HTTP ${resp.status}).`);
        }
        return await d.consumeStream(resp);
      }, streamLimits(d));
      if (out === null) return await unary(d, t0);
      return out;
    } catch (err) {
      if (d.signal.aborted) throw err;
      if ((err as { permanent?: boolean })?.permanent) throw err;
      if (err instanceof NonSseFallbackError) return await unary(d, t0);
      if (isTransientTranscribeError(err)) {
        // a timed-out stream goes straight to the one-shot request (no second long wait)
        if (streamAttempt === 0 && isNetworkFetchError(err) && !/timed out/i.test(String((err as Error)?.message))) {
          d.onLabel?.('Reconnecting to the transcription service…');
          await d.sleep(600);
          continue;
        }
        return await unary(d, t0);
      }
      throw err;
    }
  }
  return await unary(d, t0);
}
