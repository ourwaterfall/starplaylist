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

async function unary(d: TranscribeDeps): Promise<StreamResultEnvelope> {
  d.onUnaryStart?.();
  const tries = Math.max(1, d.unaryTries ?? 4);
  let lastErr: unknown;
  for (let attempt = 0; attempt < tries; attempt++) {
    if (d.signal.aborted) throw aborted();
    try {
      const resp = await d.fetch('/api/transcribe', { method: 'POST', headers: await headers(d, 'application/json'), body: d.body(), signal: d.signal });
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html')) {
        // a sign-in / proxy page instead of the API: usually a blip in the preview proxy
        const e = new Error('The server answered with a web page instead of the transcription API (HTTP ' + resp.status + ').');
        if (attempt < tries - 1) {
          lastErr = e;
          d.onLabel?.(`Reconnecting (${attempt + 2}/${tries})…`);
          await d.sleep(1200 * (attempt + 1));
          continue;
        }
        throw e;
      }
      const payload = (await resp.json().catch(() => null)) as (StreamResultEnvelope & { error?: string }) | null;
      if (!resp.ok) {
        const e = new Error(payload?.error || `AI transcription failed (HTTP ${resp.status}).`);
        if (isRetryableHttpStatus(resp.status) && attempt < tries - 1) {
          lastErr = e;
          d.onLabel?.(`Server busy, retrying (${attempt + 2}/${tries})…`);
          await d.sleep((resp.status === 429 ? 3000 : 1200) * (attempt + 1));
          continue;
        }
        throw e;
      }
      if (!payload?.result) {
        const e = new Error('The transcription service returned an empty result.');
        if (attempt < tries - 1) {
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
      if (isTransientTranscribeError(err) && attempt < tries - 1) {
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
  for (let streamAttempt = 0; streamAttempt < 2; streamAttempt++) {
    if (d.signal.aborted) throw aborted();
    try {
      const resp = await d.fetch('/api/transcribe-stream', { method: 'POST', headers: await headers(d, 'text/event-stream, application/json'), body: d.body(), signal: d.signal });
      if (!resp.ok) {
        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        if (resp.status === 404 || resp.status === 405 || resp.status === 501 || isRetryableHttpStatus(resp.status) || ct.includes('text/html')) return await unary(d);
        const p = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(p.error || `AI transcription failed (HTTP ${resp.status}).`);
      }
      return await d.consumeStream(resp);
    } catch (err) {
      if (d.signal.aborted) throw err;
      if (err instanceof NonSseFallbackError) return await unary(d);
      if (isTransientTranscribeError(err)) {
        if (streamAttempt === 0 && isNetworkFetchError(err)) {
          d.onLabel?.('Reconnecting to the transcription service…');
          await d.sleep(600);
          continue;
        }
        return await unary(d);
      }
      throw err;
    }
  }
  return await unary(d);
}
