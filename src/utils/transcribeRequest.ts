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
   * Watchdog (2026-12-22, the user: "never staying stuck"): one try that has not finished after
   * this long is dropped and counts as a dropped connection, so the next try / the fallback runs.
   * Default 150 s (a 55 s part normally takes 15-60 s).
   */
  attemptTimeoutMs?: number;
  /** No new try starts after this long in total (default 6 min): the part fails and the song goes on. */
  deadlineMs?: number;
  /** Clock (tests). */
  now?: () => number;
}

/** A fetch whose request and body read are cut off after `ms` (or when `outer` aborts). */
async function withWatchdog<T>(d: TranscribeDeps, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ms = d.attemptTimeoutMs ?? 150_000;
  const ctrl = new AbortController();
  let timedOut = false;
  const onOuter = () => ctrl.abort();
  if (d.signal.aborted) ctrl.abort();
  d.signal.addEventListener('abort', onOuter, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, ms);
  try {
    return await run(ctrl.signal);
  } catch (err) {
    if (timedOut && !d.signal.aborted) throw new Error(`The transcription request timed out after ${Math.round(ms / 1000)} s.`);
    throw err;
  } finally {
    clearTimeout(timer);
    d.signal.removeEventListener('abort', onOuter);
  }
}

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

const pastDeadline = (d: TranscribeDeps, t0: number) => (d.now ?? Date.now)() - t0 > (d.deadlineMs ?? 360_000);

async function unary(d: TranscribeDeps, t0: number): Promise<StreamResultEnvelope> {
  d.onUnaryStart?.();
  const tries = Math.max(1, d.unaryTries ?? 4);
  let lastErr: unknown;
  for (let attempt = 0; attempt < tries; attempt++) {
    if (d.signal.aborted) throw aborted();
    try {
      const h = await headers(d, 'application/json');
      const { resp, payload: early } = await withWatchdog(d, async (signal) => {
        const r = await d.fetch('/api/transcribe', { method: 'POST', headers: h, body: d.body(), signal });
        const isHtml = (r.headers.get('content-type') || '').toLowerCase().includes('text/html');
        return { resp: r, payload: isHtml ? null : ((await r.json().catch(() => null)) as (StreamResultEnvelope & { error?: string }) | null) };
      });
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
        const e = new Error(payload?.error || `AI transcription failed (HTTP ${resp.status}).`);
        if (isRetryableHttpStatus(resp.status) && attempt < tries - 1 && !pastDeadline(d, t0)) {
          lastErr = e;
          d.onLabel?.(`Server busy, retrying (${attempt + 2}/${tries})…`);
          await d.sleep((resp.status === 429 ? 3000 : 1200) * (attempt + 1));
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
      const out = await withWatchdog(d, async (signal) => {
        const resp = await d.fetch('/api/transcribe-stream', { method: 'POST', headers: h, body: d.body(), signal });
        if (!resp.ok) {
          const ct = (resp.headers.get('content-type') || '').toLowerCase();
          if (resp.status === 404 || resp.status === 405 || resp.status === 501 || isRetryableHttpStatus(resp.status) || ct.includes('text/html')) return null;
          const p = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(p.error || `AI transcription failed (HTTP ${resp.status}).`);
        }
        return await d.consumeStream(resp);
      });
      if (out === null) return await unary(d, t0);
      return out;
    } catch (err) {
      if (d.signal.aborted) throw err;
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
