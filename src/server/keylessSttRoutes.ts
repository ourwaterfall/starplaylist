/**
 * POST /api/stt/free     one window → one keyless model (src/utils/keylessStt.ts), called server to
 *                        server (no browser CORS involved). multipart: audio, model, language,
 *                        durationSec. → { result: KeylessResult } or { error, code, model } with
 *                        429 (busy / quota, Retry-After), 504 (timed out) or 502 (failed) - the
 *                        message is what the transcription card's "Why?" list shows.
 * GET  /api/stt/free     each keyless model's last outcome (ok / reason / ms) and its budget.
 *
 * Each model has a server-wide per-minute budget (the server's IP is shared by every visitor and
 * the Spaces are free community hardware) and a cool-down after a 429; each visitor IP has its own
 * per-minute budget too. Nothing here needs a key.
 */
import express from 'express';
import type { Multer } from 'multer';
import { isKeylessSttId, KEYLESS_STT_IDS, transcribeKeyless, type KeylessResult, type KeylessSttId } from '../utils/keylessStt.ts';
import { SttError, type FetchFn } from '../utils/sttLadder.ts';
import { toMp3 } from './mp3Encode.ts';

/** Server-wide calls a minute per model. */
export const KEYLESS_BUDGET: Record<KeylessSttId, number> = {
  'hf-cohere-transcribe': 30,
  'hf-onnx-parakeet-v2': 20,
  'hf-onnx-canary-v2': 20,
  'hf-fun-asr-nano': 20,
  'hf-fun-asr-mlt': 10,
  'hf-music-to-lyrics': 10,
  'k2-cohere-nano': 15,
  'k2-qwen3-asr': 15,
  'nv-nemotron-karaoke': 6,
};

export interface KeylessStatusRow {
  model: KeylessSttId;
  ok: boolean | null;
  reason: string;
  ms: number;
  at: number;
}

export function createKeylessSttRouter(deps: { upload: Multer; fetchFn: FetchFn; now?: () => number; log?: (m: string) => void }): express.Router {
  const router = express.Router();
  const now = deps.now || Date.now;
  const hits = new Map<string, number[]>();
  const coolUntil = new Map<string, number>();
  const last = new Map<KeylessSttId, KeylessStatusRow>();
  const take = (key: string, perMin: number) => {
    const t = now();
    const list = (hits.get(key) || []).filter((x) => t - x < 60_000);
    if (list.length >= perMin) {
      hits.set(key, list);
      return false;
    }
    list.push(t);
    hits.set(key, list);
    if (hits.size > 5000) hits.clear();
    return true;
  };
  const ip = (req: express.Request) => String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim();

  router.get('/api/stt/free', (_req, res) => {
    const t = now();
    res.json({
      models: KEYLESS_STT_IDS.map((m) => ({ ...(last.get(m) || { model: m, ok: null, reason: 'not used yet', ms: 0, at: 0 }), coolingSec: Math.max(0, Math.ceil(((coolUntil.get(m) || 0) - t) / 1000)), budgetPerMinute: KEYLESS_BUDGET[m] })),
    });
  });

  router.post('/api/stt/free', deps.upload.single('audio'), async (req, res) => {
    const model = String(req.body?.model || '');
    if (!isKeylessSttId(model)) return void res.status(400).json({ error: `Unknown keyless model ${model.slice(0, 40)}`, code: 'bad_request' });
    const file = req.file;
    if (!file?.buffer?.length) return void res.status(400).json({ error: 'Attach the audio.', code: 'bad_request', model });
    const t0 = now();
    const record = (ok: boolean, reason: string) => last.set(model, { model, ok, reason: reason.slice(0, 200), ms: now() - t0, at: t0 });
    const cool = (coolUntil.get(model) || 0) - t0;
    if (cool > 0) {
      const sec = Math.ceil(cool / 1000);
      return void res.status(429).set('Retry-After', String(sec)).json({ error: `${model} is cooling down after its free limit (${sec} s left)`, code: 'rate_limit', model });
    }
    if (!take(`ip:${ip(req)}`, 60)) return void res.status(429).set('Retry-After', '60').json({ error: 'Too many requests from this connection, wait a minute.', code: 'rate_limit', model });
    if (!take(`m:${model}`, KEYLESS_BUDGET[model])) {
      record(false, 'server budget used up this minute');
      return void res.status(429).set('Retry-After', '30').json({ error: `${model}: the app's per-minute share of this free model is used up, trying the others`, code: 'rate_limit', model });
    }
    const mime = String(req.body?.mimeType || file.mimetype || 'audio/wav');
    const isMp3 = /mpeg|mp3/i.test(mime) || /\.mp3$/i.test(file.originalname || '');
    const fileName = isMp3 ? 'audio.mp3' : 'audio.wav';
    const buf = new Uint8Array(file.buffer);
    const ctrl = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) ctrl.abort();
    });
    try {
      const out: KeylessResult = await transcribeKeyless(
        model,
        {
          audio: new Blob([buf], { type: isMp3 ? 'audio/mpeg' : 'audio/wav' }),
          fileName,
          language: String(req.body?.language || '').slice(0, 20),
          durationSec: Math.max(0.5, Math.min(600, Number(req.body?.durationSec) || 30)),
          signal: ctrl.signal,
          mp3: async () => {
            const mp3 = toMp3(buf);
            if (!mp3) throw new SttError('bad', 'This audio could not be turned into MP3 (WAV or MP3 expected)');
            return new Blob([new Uint8Array(mp3)], { type: 'audio/mpeg' });
          },
        },
        deps.fetchFn
      );
      out.ms = now() - t0;
      record(Boolean(out.text), out.text ? `answered (${out.timed ? `${out.words.length} timed words` : 'text only'})` : 'answered with no words');
      res.json({ result: out });
    } catch (e) {
      const err = e instanceof SttError ? e : new SttError('server', e instanceof Error ? e.message : String(e));
      if (err.kind === 'aborted') return void res.end();
      if (err.kind === 'rate') coolUntil.set(model, now() + Math.min(600, Math.max(30, err.retryAfterSec || 90)) * 1000);
      record(false, `${err.kind}: ${err.message}`);
      deps.log?.(`[stt/free] ${model} ${err.kind}: ${err.message}`);
      const status = err.kind === 'rate' ? 429 : err.kind === 'timeout' ? 504 : err.kind === 'bad' ? 422 : 502;
      if (status === 429) res.set('Retry-After', String(Math.max(30, err.retryAfterSec || 90)));
      res.status(status).json({ error: err.message.slice(0, 200), code: err.kind, model });
    }
  });

  return router;
}
