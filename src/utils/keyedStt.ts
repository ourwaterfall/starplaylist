/**
 * Keyed free-tier transcription slots added 2026-12-26 (off until the user saves a free key):
 * Mistral Voxtral, Gladia, Speechmatics. Written from each provider's API documentation - no key
 * was available to call them live, so the parsers are tested on documented answer shapes.
 *
 *   Mistral      POST https://api.mistral.ai/v1/audio/transcriptions (multipart, model
 *                voxtral-mini-latest, timestamp_granularities=segment) → { text, segments }
 *   Gladia       POST https://api.gladia.io/v2/upload (multipart) → audio_url;
 *                POST /v2/pre-recorded { audio_url } → { id, result_url }; poll result_url →
 *                result.transcription.utterances[].words[{ word, start, end, confidence }]
 *   Speechmatics POST https://asr.api.speechmatics.com/v2/jobs (multipart data_file + config) →
 *                { id }; poll /v2/jobs/{id}; GET /v2/jobs/{id}/transcript?format=json-v2 →
 *                results[{ type: word|punctuation, start_time, end_time, alternatives[{content, confidence}] }]
 *
 * Pure: fetch / sleep injected (the server calls these with the user's key).
 */
import type { ModelTranscript, ModelWord } from './transcriptionModels.ts';
import { spreadBySyllables } from './sttLadder.ts';

export type KeyedSttId = 'mistral-voxtral' | 'gladia' | 'speechmatics';

export const KEYED_STT_ENV: Record<KeyedSttId, string> = { 'mistral-voxtral': 'MISTRAL_API_KEY', gladia: 'GLADIA_API_KEY', speechmatics: 'SPEECHMATICS_API_KEY' };

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface KeyedSttParams {
  audio: Blob;
  fileName: string;
  language?: string;
  prompt?: string;
  apiKey: string;
  fetchFn: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  /** Overall deadline (ms from now) for the polling APIs. */
  timeoutMs?: number;
}

class HttpError extends Error {
  status: number;
  constructor(status: number, msg: string) {
    super(msg);
    this.status = status;
  }
}

async function jsonOrThrow(resp: Response, label: string): Promise<unknown> {
  if (!resp.ok) {
    const t = await resp.text().catch(() => '');
    throw new HttpError(resp.status, `${label} ${resp.status}: ${t.replace(/\s+/g, ' ').slice(0, 160)}`);
  }
  return resp.json();
}

const lang2 = (v?: string) => {
  const s = String(v || '').trim().toLowerCase().slice(0, 2);
  return /^[a-z]{2}$/.test(s) ? s : '';
};

export function parseMistral(j: unknown): ModelTranscript {
  const o = (j || {}) as { text?: string; segments?: Array<{ text?: string; start?: number; end?: number }>; language?: string };
  const segments = (o.segments || []).map((s) => ({ text: String(s.text || '').trim(), start: Number(s.start) || 0, end: Number(s.end) || 0 })).filter((s) => s.text && s.end > s.start);
  const words = segments.flatMap((s) => spreadBySyllables(s.text, s.start, s.end));
  return { model: 'mistral-voxtral', text: String(o.text || segments.map((s) => s.text).join(' ')).trim(), words, segments, language: o.language };
}

export function parseGladia(j: unknown): ModelTranscript {
  const utt = ((j as { result?: { transcription?: { utterances?: unknown[] } } })?.result?.transcription?.utterances || []) as Array<{ text?: string; start?: number; end?: number; words?: Array<{ word?: string; start?: number; end?: number; confidence?: number }> }>;
  const words: ModelWord[] = [];
  for (const u of utt) for (const w of u.words || []) if (String(w.word || '').trim()) words.push({ text: String(w.word).trim(), start: Number(w.start) || 0, end: Number(w.end) || 0, confidence: typeof w.confidence === 'number' ? w.confidence : undefined });
  return { model: 'gladia', text: words.map((w) => w.text).join(' '), words, segments: utt.map((u) => ({ text: String(u.text || '').trim(), start: Number(u.start) || 0, end: Number(u.end) || 0 })) };
}

export function parseSpeechmatics(j: unknown): ModelTranscript {
  const res = ((j as { results?: unknown[] })?.results || []) as Array<{ type?: string; start_time?: number; end_time?: number; alternatives?: Array<{ content?: string; confidence?: number }> }>;
  const words: ModelWord[] = [];
  for (const r of res) {
    const alt = r.alternatives?.[0];
    const c = String(alt?.content || '').trim();
    if (!c) continue;
    if (r.type === 'punctuation') {
      if (words.length) words[words.length - 1].text += c;
      continue;
    }
    words.push({ text: c, start: Number(r.start_time) || 0, end: Number(r.end_time) || 0, confidence: alt?.confidence });
  }
  return { model: 'speechmatics', text: words.map((w) => w.text).join(' '), words, segments: [] };
}

export async function transcribeKeyed(id: KeyedSttId, p: KeyedSttParams): Promise<ModelTranscript> {
  const sleep = p.sleep || ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const deadline = Date.now() + (p.timeoutMs ?? 90_000);
  const l = lang2(p.language);
  if (id === 'mistral-voxtral') {
    const form = new FormData();
    form.append('file', p.audio, p.fileName);
    form.append('model', 'voxtral-mini-latest');
    form.append('timestamp_granularities', 'segment');
    if (l) form.append('language', l);
    return parseMistral(await jsonOrThrow(await p.fetchFn('https://api.mistral.ai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${p.apiKey}` }, body: form }), 'Mistral'));
  }
  if (id === 'gladia') {
    const form = new FormData();
    form.append('audio', p.audio, p.fileName);
    const up = (await jsonOrThrow(await p.fetchFn('https://api.gladia.io/v2/upload', { method: 'POST', headers: { 'x-gladia-key': p.apiKey }, body: form }), 'Gladia upload')) as { audio_url?: string };
    if (!up.audio_url) throw new Error('Gladia upload gave no audio_url');
    const body: Record<string, unknown> = { audio_url: up.audio_url };
    if (l) body.language_config = { languages: [l] };
    if (p.prompt) {
      body.custom_vocabulary = true;
      body.custom_vocabulary_config = { vocabulary: p.prompt.split(/[\s,]+/).filter((w) => w.length > 3).slice(0, 50) };
    }
    const job = (await jsonOrThrow(await p.fetchFn('https://api.gladia.io/v2/pre-recorded', { method: 'POST', headers: { 'x-gladia-key': p.apiKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), 'Gladia')) as { result_url?: string };
    if (!job.result_url) throw new Error('Gladia gave no result_url');
    while (Date.now() < deadline) {
      await sleep(1500);
      const r = (await jsonOrThrow(await p.fetchFn(job.result_url, { headers: { 'x-gladia-key': p.apiKey } }), 'Gladia result')) as { status?: string };
      if (r.status === 'done') return parseGladia(r);
      if (r.status === 'error') throw new Error('Gladia could not transcribe this audio');
    }
    throw new Error('Gladia timed out');
  }
  // speechmatics
  const form = new FormData();
  form.append('data_file', p.audio, p.fileName);
  form.append('config', JSON.stringify({ type: 'transcription', transcription_config: { language: l || 'en', operating_point: 'enhanced' } }));
  const auth = { Authorization: `Bearer ${p.apiKey}` };
  const job = (await jsonOrThrow(await p.fetchFn('https://asr.api.speechmatics.com/v2/jobs', { method: 'POST', headers: auth, body: form }), 'Speechmatics')) as { id?: string };
  if (!job.id) throw new Error('Speechmatics gave no job id');
  while (Date.now() < deadline) {
    await sleep(1500);
    const st = (await jsonOrThrow(await p.fetchFn(`https://asr.api.speechmatics.com/v2/jobs/${job.id}`, { headers: auth }), 'Speechmatics job')) as { job?: { status?: string } };
    if (st.job?.status === 'done') return parseSpeechmatics(await jsonOrThrow(await p.fetchFn(`https://asr.api.speechmatics.com/v2/jobs/${job.id}/transcript?format=json-v2`, { headers: auth }), 'Speechmatics transcript'));
    if (st.job?.status === 'rejected' || st.job?.status === 'deleted') throw new Error('Speechmatics rejected the audio');
  }
  throw new Error('Speechmatics timed out');
}
