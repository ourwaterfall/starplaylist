export interface SseFrame {
  event: string;
  data: string;
}

export interface TranscribedWordRaw {
  text?: string;
  start?: number;
  end?: number;
}

export interface TranscribedLineRaw {
  text?: string;
  section?: string;
  start?: number;
  end?: number;
  words?: TranscribedWordRaw[];
}

export interface TranscriptionResultPayload {
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  language?: string;
  mood?: string;
  bpm?: number;
  isIdentified?: boolean;
  lines?: TranscribedLineRaw[];
}

export interface SearchSourceItem {
  url: string;
  title?: string;
}

export interface LrclibTrackPayload {
  trackName?: string;
  artistName?: string;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
}

export interface StreamResultEnvelope {
  result?: TranscriptionResultPayload;
  /** Human-made LRCLIB lyrics for the identified song (line anchors), when found. */
  lrclib?: LrclibTrackPayload | null;
  sources?: SearchSourceItem[];
  stageUsed?: string;
  thoughtSummary?: string;
}

/**
 * Extracts complete SSE blocks separated by LF or CRLF blank lines.
 * Returns parsed frames and any incomplete trailing remainder.
 */
export function extractSseFrames(
  buffer: string,
  flushRemainder = false
): { frames: SseFrame[]; rest: string } {
  const frames: SseFrame[] = [];
  const separatorRegex = /\r?\n\r?\n/;
  let remaining = buffer;

  while (true) {
    const match = separatorRegex.exec(remaining);
    if (!match) break;
    const block = remaining.slice(0, match.index);
    remaining = remaining.slice(match.index + match[0].length);
    const parsed = parseSseBlock(block);
    if (parsed) frames.push(parsed);
  }

  if (flushRemainder && remaining.trim().length > 0) {
    const parsed = parseSseBlock(remaining);
    if (parsed) frames.push(parsed);
    remaining = '';
  }

  return { frames, rest: remaining };
}

function parseSseBlock(block: string): SseFrame | null {
  let event = 'message';
  const dataLines: string[] = [];

  for (const rawLine of block.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith(':')) continue;
    if (rawLine.startsWith('event:')) {
      event = rawLine.slice(6).trim() || 'message';
    } else if (rawLine.startsWith('data:')) {
      dataLines.push(rawLine.slice(5).trimStart());
    }
  }

  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join('\n') };
}

export type StreamResponseMode = 'sse' | 'json' | 'html' | 'fallback';

export function classifyStreamResponse(
  contentTypeHeader: string | null | undefined,
  hasReadableBody: boolean
): StreamResponseMode {
  const ct = (contentTypeHeader || '').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml+xml')) {
    return 'html';
  }
  if (ct.includes('application/json')) {
    return 'json';
  }
  if (ct.includes('text/event-stream')) {
    return hasReadableBody ? 'sse' : 'fallback';
  }
  // Proxy stripped or rewrote Content-Type (e.g. text/plain or empty):
  // still attempt SSE/JSON stream inspection when a body is available.
  if (hasReadableBody) {
    return 'sse';
  }
  return 'fallback';
}

/**
 * Reads an HTTP Response that is expected to carry SSE events, gracefully handling:
 * - Standard `text/event-stream` (LF or CRLF line endings)
 * - Proxies that rewrite `Content-Type` to `text/plain` or omit it
 * - Unexpected JSON payload returned directly inside the body
 * Throws a sentinel `NonSseFallbackError` if the payload turns out to be HTML or unreadable
 * without returning a final result, so callers can smoothly fall back to `/api/transcribe`.
 */
export class NonSseFallbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonSseFallbackError';
  }
}

export async function consumeTranscriptionStreamResponse(
  resp: Response,
  onEvent: (eventName: string, data: Record<string, unknown>) => void
): Promise<StreamResultEnvelope> {
  const mode = classifyStreamResponse(resp.headers.get('content-type'), Boolean(resp.body));

  if (mode === 'html') {
    throw new NonSseFallbackError('Transcription stream returned HTML instead of an event stream.');
  }

  if (mode === 'json') {
    const payload = (await resp.json().catch(() => null)) as
      | (StreamResultEnvelope & { error?: string })
      | null;
    if (!payload) {
      throw new NonSseFallbackError('Transcription service returned an empty JSON response.');
    }
    if (payload.error) {
      throw new Error(payload.error);
    }
    if (!payload.result) {
      throw new NonSseFallbackError('JSON response did not include transcription results.');
    }
    return payload;
  }

  if (!resp.body) {
    throw new NonSseFallbackError('Streaming response body is unavailable.');
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let rawCaptured = '';
  let sawAnySseFrame = false;
  let resultEnvelope: StreamResultEnvelope | null = null;

  const dispatchFrame = (frame: SseFrame) => {
    sawAnySseFrame = true;
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(frame.data) as Record<string, unknown>;
    } catch {
      return;
    }
    if (frame.event === 'error') {
      // status / retryAfterSec (Dec 2026) let the caller tell a busy / rate-limited AI from a real failure
      throw Object.assign(new Error(typeof data.error === 'string' ? data.error : 'AI transcription failed.'), {
        ...(typeof data.status === 'number' ? { status: data.status } : {}),
        ...(typeof data.retryAfterSec === 'number' ? { retryAfterSec: data.retryAfterSec } : {}),
        ...(typeof data.code === 'string' ? { code: data.code } : {}),
        // (2026-12-25) the server says asking again can't help (depleted credits, no key): the
        // request is not repeated (it used to be retried 3 more times the same way)
        ...(data.retryable === false ? { permanent: true } : {}),
      });
    }
    if (frame.event === 'result') {
      resultEnvelope = data as unknown as StreamResultEnvelope;
    }
    onEvent(frame.event, data);
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    const chunk = decoder.decode(value, { stream: true });
    buffer += chunk;
    if (rawCaptured.length < 32768) {
      rawCaptured += chunk;
    }

    const { frames, rest } = extractSseFrames(buffer, false);
    buffer = rest;
    for (const frame of frames) {
      dispatchFrame(frame);
    }

    // Abort early if a proxy/auth gateway returned HTML despite missing/misleading header
    if (!sawAnySseFrame && /^\s*<!doctype\s+html|^\s*<html[\s>]/i.test(rawCaptured)) {
      await reader.cancel().catch(() => undefined);
      throw new NonSseFallbackError('Transcription stream returned an HTML page.');
    }
  }

  buffer += decoder.decode();
  const { frames: trailingFrames } = extractSseFrames(buffer, true);
  for (const frame of trailingFrames) {
    dispatchFrame(frame);
  }

  if (resultEnvelope && (resultEnvelope as StreamResultEnvelope).result) {
    return resultEnvelope;
  }

  // Fallback check: maybe the endpoint returned a single JSON object without `Content-Type: application/json`
  if (!sawAnySseFrame && rawCaptured.trim().startsWith('{')) {
    try {
      const jsonObj = JSON.parse(rawCaptured.trim()) as StreamResultEnvelope & { error?: string };
      if (jsonObj.error) {
        throw new Error(jsonObj.error);
      }
      if (jsonObj.result) {
        return jsonObj;
      }
    } catch (err) {
      if (err instanceof Error && err.message && !/JSON/i.test(err.message)) {
        throw err;
      }
    }
  }

  if (!sawAnySseFrame) {
    throw new NonSseFallbackError('No SSE events were received from the transcription stream.');
  }

  // the stream closed before its result (a proxy cut it, or the server stopped): the caller
  // falls back to the one-shot request, then to the free listeners (2026-12-23)
  throw new NonSseFallbackError('The AI stream ended without returning synced lyrics.');
}
