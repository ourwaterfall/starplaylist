/**
 * The browser side of the keyless server models (keylessStt.ts): one window → POST /api/stt/free
 * on the app's own server (same origin, so no CORS), back as a ModelTranscript for the ensemble.
 * Text-only answers are spread over the window like the other text-only models (their times are
 * flagged made-up); Nemotron's word times are kept.
 */
import type { AsrAdapter } from './sttAdapters.ts';
import { textOnlyTranscript } from './sttAdapters.ts';
import { KEYLESS_TIMEOUT_MS, type KeylessResult, type KeylessSttId } from './keylessStt.ts';
import { SttError, sttFetch, type FetchFn } from './sttLadder.ts';
import type { ModelTranscript } from './transcriptionModels.ts';

/** A server answer → the ensemble's transcript (window-relative times). */
export function keylessToTranscript(r: KeylessResult | null | undefined, id: KeylessSttId, durationSec: number): ModelTranscript {
  if (!r || typeof r.text !== 'string') throw new SttError('server', `${id} sent no transcript`);
  if (r.timed && Array.isArray(r.words) && r.words.length) {
    const words = r.words
      .filter((w) => w && typeof w.text === 'string' && Number.isFinite(w.start) && Number.isFinite(w.end))
      .map((w) => ({ text: w.text, start: Math.max(0, w.start), end: Math.max(w.start, w.end), ...(typeof w.confidence === 'number' ? { confidence: w.confidence } : {}) }));
    return { model: id, text: words.map((w) => w.text).join(' '), words, segments: [] };
  }
  if (!r.text.trim()) throw new SttError('empty', `${id} heard no words`);
  return textOnlyTranscript(r.text, durationSec, id);
}

export function keylessServerAdapter(id: KeylessSttId, opts: { fetchFn: FetchFn; timeoutMs?: number }): AsrAdapter {
  return {
    id,
    transcribe: async (req) => {
      const form = new FormData();
      form.append('audio', req.audio, req.mime.includes('wav') ? 'audio.wav' : 'audio.mp3');
      form.append('model', id);
      form.append('mimeType', req.mime);
      form.append('durationSec', String(req.durationSec));
      if (req.language) form.append('language', req.language);
      // a little more than the server's own limit, so its reason (not ours) reaches the card
      const timeoutMs = opts.timeoutMs ?? KEYLESS_TIMEOUT_MS[id] + 15_000;
      const json = (await sttFetch(opts.fetchFn, '/api/stt/free', { method: 'POST', headers: { Accept: 'application/json' }, body: form }, { timeoutMs, label: id, signal: req.signal })) as { result?: KeylessResult };
      return keylessToTranscript(json?.result, id, req.durationSec);
    },
  };
}
