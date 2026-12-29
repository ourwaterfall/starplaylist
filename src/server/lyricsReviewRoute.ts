/**
 * POST /api/lyrics-review: streams the Lyrics Review agent (src/server/lyricsReview.ts) as
 * Server-Sent Events. multipart/form-data:
 *   audio            the selected clip's audio (WAV from the browser)
 *   linesJson        the current lyric lines [{ id, text, start, end, words, locked, section }]
 *   durationSec      clip length
 *   vocalPhrasesJson vocal activity of the decoded audio [{ start, end }] (optional)
 *   titleHint, artistHint, lrclibId, officialLyrics   for the reference (optional)
 *   maxRounds (1-5), includeLocked ("true"), finalCheck ("false" to skip)
 * Events: step, log, progress, window, fix, lines, verify, report, error (see ReviewEvent), and a
 * ": ping" comment every 10 s so proxies keep the connection.
 *
 * The network (the free AI provider chain: Cloudflare Workers AI -> Groq -> Gemini; LRCLIB, Genius)
 * comes from `makeDeps`, so tests run it on mocks.
 */
import express from 'express';
import type { Multer } from 'multer';
import { runLyricsReview, type ReviewDeps, type ReviewEvent } from './lyricsReview.ts';
import type { ReviewLine } from '../utils/lyricsReview.ts';
import type { Span } from '../utils/lyricCoverage.ts';

export interface LyricsReviewRequestInfo {
  audio: Buffer;
  mimeType: string;
  durationSec: number;
  title: string;
  artist: string;
  lrclibId: number | null;
  officialLyrics: string;
  lines: ReviewLine[];
  /** Signed-in user (their saved provider keys), when known. */
  uid?: string | null;
}

export interface LyricsReviewRouteOptions {
  upload: Multer;
  /** `log` writes a line to the live log (e.g. which AI provider handled a step). */
  makeDeps: (info: LyricsReviewRequestInfo, signal: AbortSignal, log: (text: string, tone?: 'info' | 'warn' | 'ok') => void) => ReviewDeps | Promise<ReviewDeps>;
  /** Who is asking (for their saved API keys); optional. */
  resolveUid?: (req: express.Request) => Promise<string | null>;
  /** Override for tests. */
  heartbeatMs?: number;
}

export function parseReviewLines(raw: unknown): ReviewLine[] {
  let arr: unknown;
  try {
    arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return [];
  }
  if (!Array.isArray(arr)) return [];
  const out: ReviewLine[] = [];
  for (const l of arr.slice(0, 2000)) {
    if (!l || typeof l !== 'object') continue;
    const o = l as Record<string, unknown>;
    const text = String(o.text ?? '').slice(0, 400);
    const words = (Array.isArray(o.words) ? o.words : [])
      .slice(0, 200)
      .map((w) => w as Record<string, unknown>)
      .filter((w) => w && typeof w.text === 'string' && String(w.text).trim() && Number.isFinite(Number(w.start)))
      .map((w) => ({ text: String(w.text).slice(0, 80), start: Number(w.start), end: Number.isFinite(Number(w.end)) ? Number(w.end) : Number(w.start) + 0.2, ...(w.backing === true ? { backing: true } : {}) }));
    const start = Number(o.start);
    const end = Number(o.end);
    if (!text.trim() && !words.length) continue;
    out.push({
      id: String(o.id ?? `line-${out.length}`).slice(0, 80),
      text,
      start: Number.isFinite(start) ? start : words[0]?.start ?? 0,
      end: Number.isFinite(end) ? end : words[words.length - 1]?.end ?? 0,
      words,
      ...(o.locked === true ? { locked: true } : {}),
      ...(typeof o.section === 'string' && o.section ? { section: String(o.section).slice(0, 48) } : {}),
    });
  }
  return out;
}

export function parseSpans(raw: unknown): Span[] | undefined {
  try {
    const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(arr)) return undefined;
    const out = arr
      .slice(0, 4000)
      .map((s) => ({ start: Number((s as Span)?.start), end: Number((s as Span)?.end) }))
      .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start);
    return out.length ? out : undefined;
  } catch {
    return undefined;
  }
}

export function createLyricsReviewRouter(opts: LyricsReviewRouteOptions): express.Router {
  const router = express.Router();
  router.post('/api/lyrics-review', opts.upload.single('audio'), async (req, res) => {
    const file = req.file;
    const lines = parseReviewLines(req.body?.linesJson);
    const durationSec = Math.max(1, Math.min(7200, Number(req.body?.durationSec) || 0));
    if (!file?.buffer?.length) {
      res.status(400).json({ error: 'Attach the clip audio to review.' });
      return;
    }
    if (!lines.length) {
      res.status(400).json({ error: 'There are no lyrics to review yet. Generate or paste the lyrics first.' });
      return;
    }
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    const ctrl = new AbortController();
    // the client closed the stream (Cancel / left the page): stop starting new work
    res.on('close', () => {
      if (!res.writableEnded) ctrl.abort();
    });
    const send = (e: ReviewEvent) => {
      if (res.writableEnded || res.destroyed) return;
      const { type, ...data } = e;
      res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const ping = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n');
    }, opts.heartbeatMs ?? 10_000);
    try {
      const info: LyricsReviewRequestInfo = {
        audio: file.buffer,
        mimeType: String(req.body?.mimeType || file.mimetype || 'audio/wav'),
        durationSec,
        title: String(req.body?.titleHint || '').trim().slice(0, 160),
        artist: String(req.body?.artistHint || '').trim().slice(0, 160),
        lrclibId: Number.isInteger(Number(req.body?.lrclibId)) && Number(req.body?.lrclibId) > 0 ? Number(req.body.lrclibId) : null,
        officialLyrics: String(req.body?.officialLyrics || '').slice(0, 60000),
        lines,
        uid: opts.resolveUid ? await opts.resolveUid(req).catch(() => null) : null,
      };
      const deps = await opts.makeDeps(info, ctrl.signal, (text, tone = 'info') => send({ type: 'log', text, tone }));
      await runLyricsReview(
        {
          lines,
          durationSec,
          vocalPhrases: parseSpans(req.body?.vocalPhrasesJson),
          maxRounds: Number(req.body?.maxRounds) || undefined,
          includeLocked: req.body?.includeLocked === 'true',
          finalCheck: req.body?.finalCheck !== 'false',
          signal: ctrl.signal,
        },
        deps,
        send
      );
    } catch (err) {
      send({ type: 'error', message: err instanceof Error ? err.message.slice(0, 200) : 'The review failed.', code: 'unknown' });
    } finally {
      clearInterval(ping);
      if (!res.writableEnded) res.end();
    }
  });
  return router;
}
