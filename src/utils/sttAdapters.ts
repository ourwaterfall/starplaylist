/**
 * Adapters for the free transcription sources in sttProviders.ts (2026-12-26): each one turns a
 * window of audio into a ModelTranscript (window-relative times), throwing SttError on failure so
 * the ensemble / ladder can move on. Recorded real answers live in __fixtures__/stt/ and are
 * parsed by sttAdapters.test.ts.
 *
 *   Cloudflare Worker   whisper-large-v3-turbo / whisper / nova-3 (vad off for songs)
 *   OVH                 whisper-large-v3-turbo / whisper-large-v3, keyless (sttLadder.ovhProvider)
 *   Hugging Face Spaces Gradio HTTP API: POST /upload → POST /call/<endpoint> → GET the event
 *                       stream; CORS reflects the page's origin, so the browser calls them with the
 *                       visitor's own (ZeroGPU) quota
 *   Gemini              the app's server, /api/stt/gemini (rotates free models on 429)
 *   keyed models        the app's server, /api/stt/model (the user's own free keys)
 *
 * Pure: fetch is injected.
 */
import type { ModelTranscript, ModelWord } from './transcriptionModels.ts';
import { isApproximateTiming, markApproximateTiming, parseCloudflareWhisper, parseOpenAiVerbose, spreadBySyllables, SttError, sttFetch, type FetchFn, type SttRequest } from './sttLadder.ts';
import { parseGroqVerbose } from './transcriptionModels.ts';
import type { AsrProviderId } from './sttProviders.ts';

/** A transcription source as the ensemble sees it. */
export interface AsrAdapter {
  id: AsrProviderId;
  transcribe: (req: SttRequest) => Promise<ModelTranscript>;
}

const lang2 = (v?: string) => {
  const s = String(v || '').trim().toLowerCase().slice(0, 2);
  return /^[a-z]{2}$/.test(s) ? s : '';
};

/* ------------------------------------- text helpers ------------------------------------- */

/** SenseVoice / Qwen tags and emoji ("<|en|>", "🎼", "<|BGM|>") off a text-only answer. */
export function cleanAsrText(text: unknown): string {
  return String(text ?? '')
    .replace(/<\|[^|]*\|>/g, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, ' ')
    .replace(/\[(?:music|applause|laughter|silence|blank_audio)\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * A text-only answer → a transcript whose words are spread over the sung part of the window
 * (syllable-weighted). The ensemble treats these times as made up (timed = false).
 */
export function textOnlyTranscript(text: string, durationSec: number, model: string): ModelTranscript {
  const clean = cleanAsrText(text);
  const lead = Math.min(0.3, durationSec * 0.03);
  const words = clean ? spreadBySyllables(clean, lead, Math.max(lead + 0.5, durationSec - lead)) : [];
  const t: ModelTranscript = { model, text: clean, words, segments: clean ? [{ text: clean, start: words[0]?.start ?? 0, end: words[words.length - 1]?.end ?? durationSec }] : [] };
  UNTIMED.add(t);
  return t;
}

/** Transcripts whose word times were made up here (text-only models). */
const UNTIMED = new WeakSet<object>();
export function isUntimed(t: ModelTranscript): boolean {
  return UNTIMED.has(t);
}

/* ------------------------------------- Cloudflare ------------------------------------- */

/** Worker model names (see scripts/stt-worker/worker-stt.js). */
export const CF_MODEL: Partial<Record<AsrProviderId, string>> = { 'cf-whisper-turbo': 'whisper-large-v3-turbo', 'cf-whisper': 'whisper', 'cf-nova-3': 'nova-3' };

/** nova-3 through the Worker comes back as { text, words:[{word,start,end,confidence}] }. */
export function parseCloudflareAny(json: unknown, model: string): ModelTranscript {
  const outer = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  const r = (outer.result && typeof outer.result === 'object' ? outer.result : outer) as Record<string, unknown>;
  // the raw Deepgram shape too, in case an older Worker passes it through
  const alt = (r.results as { channels?: Array<{ alternatives?: Array<Record<string, unknown>> }> } | undefined)?.channels?.[0]?.alternatives?.[0];
  if (alt) return { ...parseGroqVerbose({ text: alt.transcript, words: (alt.words as Array<Record<string, unknown>> | undefined)?.map((w) => ({ word: w.punctuated_word || w.word, start: w.start, end: w.end, confidence: w.confidence })) || [] }), model };
  const t = parseCloudflareWhisper(json);
  const conf = Array.isArray(r.words) ? (r.words as Array<Record<string, unknown>>).map((w) => (typeof w.confidence === 'number' ? w.confidence : undefined)) : [];
  if (conf.some((c) => c !== undefined) && conf.length === t.words.length) t.words = t.words.map((w, i) => ({ ...w, confidence: conf[i] }));
  const out: ModelTranscript = { ...t, model };
  if (isApproximateTiming(t)) markApproximateTiming(out);
  return out;
}

export function cloudflareAdapter(id: AsrProviderId, opts: { url: string; fetchFn: FetchFn; timeoutMs?: number }): AsrAdapter {
  const model = CF_MODEL[id] || 'whisper-large-v3-turbo';
  return {
    id,
    transcribe: async (req) => {
      const q = new URLSearchParams({ model, vad: '0' });
      const l = lang2(req.language);
      if (l) q.set('language', l);
      const headers: Record<string, string> = { 'Content-Type': req.mime || 'audio/wav' };
      if (req.prompt && model !== 'nova-3') headers['X-STT-Prompt'] = encodeURIComponent(req.prompt);
      // no keyterms for nova-3 (2026-12-26): Workers AI answers 400 "8007: The selected Nova-3 model
      // does not support keyterm prompting" to every call that has them, so nova-3 never voted
      const json = await sttFetch(opts.fetchFn, `${opts.url}?${q.toString()}`, { method: 'POST', headers, body: req.audio }, { timeoutMs: opts.timeoutMs ?? 60_000, label: `Cloudflare ${model}`, signal: req.signal });
      return parseCloudflareAny(json, id);
    },
  };
}

/** A few distinctive song words for Deepgram's keyterm boost. */
export function keytermsFromPrompt(prompt: string, max = 30): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of String(prompt || '').split(/[\s,.;:!?()"]+/)) {
    const k = w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
    if (k.length < 4 || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
    if (out.length >= max) break;
  }
  return out.join(',');
}

/* ------------------------------------- OVH ------------------------------------- */

export const OVH_URL = 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/audio/transcriptions';

export function ovhAdapter(id: 'ovh-whisper-turbo' | 'ovh-whisper-v3', opts: { fetchFn: FetchFn; timeoutMs?: number }): AsrAdapter {
  return {
    id,
    transcribe: async (req) => {
      const form = new FormData();
      form.append('file', req.audio, req.mime.includes('wav') ? 'audio.wav' : 'audio.mp3');
      form.append('model', id === 'ovh-whisper-v3' ? 'whisper-large-v3' : 'whisper-large-v3-turbo');
      form.append('response_format', 'verbose_json');
      form.append('timestamp_granularities[]', 'word');
      form.append('timestamp_granularities[]', 'segment');
      form.append('temperature', '0');
      const l = lang2(req.language);
      if (l) form.append('language', l);
      if (req.prompt) form.append('prompt', req.prompt);
      const json = await sttFetch(opts.fetchFn, OVH_URL, { method: 'POST', body: form }, { timeoutMs: opts.timeoutMs ?? 60_000, label: 'OVH Whisper', signal: req.signal });
      return parseOpenAiVerbose(json, id);
    },
  };
}

/* ------------------------------------- Gradio (Hugging Face Spaces) ------------------------------------- */

/** owner/name → https://owner-name.hf.space */
export function spaceHost(space: string): string {
  return `https://${space.toLowerCase().replace(/[^a-z0-9/-]/g, '-').replace('/', '-')}.hf.space`;
}

/** The last event of a Gradio /call stream: its data, or an SttError (quota → rate). */
export function parseGradioSse(text: string, label: string): unknown[] {
  const events: Array<{ event: string; data: string }> = [];
  let cur: { event: string; data: string } | null = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    if (line.startsWith('event:')) {
      cur = { event: line.slice(6).trim(), data: '' };
      events.push(cur);
    } else if (line.startsWith('data:') && cur) cur.data += line.slice(5).trim();
  }
  const done = events.filter((e) => e.event === 'complete').pop();
  if (done) {
    try {
      const d = JSON.parse(done.data);
      if (Array.isArray(d)) return d;
    } catch {
      /* fall through */
    }
    throw new SttError('server', `${label} sent an unreadable answer`);
  }
  const err = events.filter((e) => e.event === 'error').pop();
  if (err) {
    let msg = '';
    try {
      const d = JSON.parse(err.data);
      msg = d && typeof d === 'object' ? String((d as { error?: unknown; title?: unknown }).error ?? (d as { title?: unknown }).title ?? '') : '';
    } catch {
      msg = err.data;
    }
    if (/quota|exceeded|limit|too many/i.test(msg) || msg === 'null' || !msg) {
      // a bare "error: null" is what ZeroGPU sends when the visitor's free GPU time is used up
      throw new SttError('rate', `${label}: ${msg && msg !== 'null' ? msg.slice(0, 140) : 'free GPU quota used up or the Space is busy'}`);
    }
    throw new SttError('server', `${label}: ${msg.slice(0, 160)}`);
  }
  throw new SttError('server', `${label} ended without an answer`);
}

export interface GradioCall {
  space: string;
  endpoint: string;
  /** Build the inputs from the uploaded file reference. */
  data: (file: Record<string, unknown>) => unknown[];
  /** Older Spaces (Gradio 4) have no /gradio_api prefix. */
  prefix?: '/gradio_api' | '';
}

/** Upload → call → read the event stream. Returns the output array. */
export async function gradioRun(fetchFn: FetchFn, call: GradioCall, audio: Blob, opts: { label: string; timeoutMs?: number; signal?: AbortSignal; fileName?: string }): Promise<unknown[]> {
  const host = spaceHost(call.space);
  const pre = call.prefix ?? '/gradio_api';
  const timeoutMs = opts.timeoutMs ?? 90_000;
  const form = new FormData();
  form.append('files', audio, opts.fileName || 'audio.wav');
  const paths = (await sttFetch(fetchFn, `${host}${pre}/upload`, { method: 'POST', body: form }, { timeoutMs: 30_000, label: opts.label, signal: opts.signal })) as unknown;
  const path = Array.isArray(paths) ? String(paths[0] || '') : '';
  if (!path) throw new SttError('server', `${opts.label}: upload failed`);
  const file = { path, meta: { _type: 'gradio.FileData' }, orig_name: opts.fileName || 'audio.wav' };
  const started = (await sttFetch(fetchFn, `${host}${pre}/call${call.endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: call.data(file) }) }, { timeoutMs: 30_000, label: opts.label, signal: opts.signal })) as { event_id?: string };
  if (!started?.event_id) throw new SttError('server', `${opts.label}: no event id`);
  const text = await sttFetchText(fetchFn, `${host}${pre}/call${call.endpoint}/${started.event_id}`, { timeoutMs, label: opts.label, signal: opts.signal });
  return parseGradioSse(text, opts.label);
}

/** Like sttFetch but returns the body as text (the Gradio event stream). */
async function sttFetchText(fetchFn: FetchFn, url: string, opts: { timeoutMs: number; label: string; signal?: AbortSignal }): Promise<string> {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, opts.timeoutMs);
  const onAbort = () => ctrl.abort();
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const resp = await fetchFn(url, { method: 'GET', signal: ctrl.signal });
    if (resp.status === 429) throw new SttError('rate', `${opts.label} is rate-limited (429)`, { status: 429 });
    if (!resp.ok) throw new SttError(resp.status >= 500 ? 'server' : 'bad', `${opts.label} failed (${resp.status})`, { status: resp.status });
    return await resp.text();
  } catch (e) {
    if (e instanceof SttError) throw e;
    if (opts.signal?.aborted) throw new SttError('aborted', 'Aborted');
    if (timedOut) throw new SttError('timeout', `${opts.label} timed out`);
    throw new SttError('network', `${opts.label} could not be reached`);
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
}

const num = (v: unknown) => {
  const n = typeof v === 'string' ? Number(v.replace(/s$/, '')) : Number(v);
  return Number.isFinite(n) ? n : NaN;
};

/** "[0.00s -> 0.42s] word", "word (0.00 - 0.42)", "0.00-0.42: word", or JSON → timed words. */
export function parseWordTimesText(raw: unknown): ModelWord[] {
  if (Array.isArray(raw)) return parseTimestampJson(raw);
  const text = String(raw ?? '').trim();
  if (!text) return [];
  if (/^[[{]/.test(text)) {
    try {
      return parseTimestampJson(JSON.parse(text));
    } catch {
      /* not JSON */
    }
  }
  const out: ModelWord[] = [];
  const T = String.raw`(\d+(?:\.\d+)?)s?`;
  const a = new RegExp(String.raw`^\s*\[?\s*${T}\s*(?:-->|->|-|–|to)\s*${T}\s*\]?\s*:?\s*(.+?)\s*$`);
  const b = new RegExp(String.raw`^\s*(.+?)\s*[([]\s*${T}\s*(?:-->|->|-|–|to)\s*${T}\s*[)\]]\s*$`);
  for (const line of text.split(/\r?\n/)) {
    let m = a.exec(line);
    if (m) {
      out.push({ text: m[3].trim(), start: num(m[1]), end: num(m[2]) });
      continue;
    }
    m = b.exec(line);
    if (m) out.push({ text: m[1].trim(), start: num(m[2]), end: num(m[3]) });
  }
  return out.filter((w) => w.text && Number.isFinite(w.start) && Number.isFinite(w.end));
}

/** [{text|word|token, start|start_time|begin, end|end_time}] (any nesting under words/segments/chunks). */
export function parseTimestampJson(j: unknown): ModelWord[] {
  const list: unknown[] = Array.isArray(j) ? j : j && typeof j === 'object' ? ((j as Record<string, unknown>).words || (j as Record<string, unknown>).chunks || (j as Record<string, unknown>).timestamps || (j as Record<string, unknown>).segments || []) as unknown[] : [];
  const raw: Array<{ text: string; start: number; end: number }> = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const o = it as Record<string, unknown>;
    const text = String(o.text ?? o.word ?? o.token ?? o.char ?? '').trim();
    let start = num(o.start ?? o.start_time ?? o.begin ?? o.from);
    let end = num(o.end ?? o.end_time ?? o.stop ?? o.to);
    if (Array.isArray(o.timestamp)) {
      start = num(o.timestamp[0]);
      end = num(o.timestamp[1]);
    }
    if (text && Number.isFinite(start) && Number.isFinite(end)) raw.push({ text, start, end });
  }
  // Global millisecond detection (avoid treating early ms values like 400 as 400 seconds)
  const looksMs = raw.some((w) => w.end > 1000 && Number.isInteger(w.start) && Number.isInteger(w.end)) && raw.every((w) => Number.isInteger(w.start) && Number.isInteger(w.end));
  const out: ModelWord[] = [];
  for (const w of raw) {
    const start = looksMs ? w.start / 1000 : w.start;
    const end = looksMs ? w.end / 1000 : w.end;
    if (/\s/.test(w.text) && end > start) out.push(...spreadBySyllables(w.text, start, end));
    else out.push({ text: w.text, start, end });
  }
  return out;
}

/** A Gradio Dataframe value { headers, data:[[start,end,text]] } → segments (times as "0.00" or "0:01.20"). */
export function parseDataframeSegments(v: unknown): Array<{ text: string; start: number; end: number }> {
  const o = (v && typeof v === 'object' ? v : {}) as { headers?: unknown[]; data?: unknown[][]; value?: { headers?: unknown[]; data?: unknown[][] } };
  const headers = (o.headers || o.value?.headers || []).map((h) => String(h).toLowerCase());
  const rows = o.data || o.value?.data || [];
  const iS = Math.max(0, headers.findIndex((h) => h.includes('start')));
  const iE = headers.findIndex((h) => h.includes('end')) >= 0 ? headers.findIndex((h) => h.includes('end')) : 1;
  const iT = headers.findIndex((h) => /segment|text|transcri/.test(h)) >= 0 ? headers.findIndex((h) => /segment|text|transcri/.test(h)) : 2;
  const toSec = (x: unknown) => {
    const s = String(x ?? '').trim();
    if (s.includes(':')) {
      const p = s.split(':').map(Number);
      return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
    }
    return num(s);
  };
  return rows
    .map((r) => ({ text: String(r[iT] ?? '').trim(), start: toSec(r[iS]), end: toSec(r[iE]) }))
    .filter((s) => s.text && Number.isFinite(s.start) && Number.isFinite(s.end));
}

export interface SpaceSpec {
  id: AsrProviderId;
  call: (req: SttRequest) => GradioCall;
  /** Output array → transcript (window-relative). */
  parse: (out: unknown[], durationSec: number) => ModelTranscript;
}

const textAt = (i: number, id: string) => (out: unknown[], d: number) => textOnlyTranscript(String(out[i] ?? ''), d, id);

/** The Spaces checked on 2026-12-26 (inputs / outputs read from their live /gradio_api/info). */
export const SPACE_SPECS: Partial<Record<AsrProviderId, SpaceSpec>> = {
  'hf-qwen3-asr-demo': {
    id: 'hf-qwen3-asr-demo',
    // context: the song's words (title / official lyrics) - Qwen3-ASR uses it like Whisper's prompt
    call: (req) => ({ space: 'Qwen/Qwen3-ASR-Demo', endpoint: '/asr_inference', data: (f) => [f, String(req.prompt || '').slice(0, 1500), lang2(req.language) || 'auto', false] }),
    parse: textAt(0, 'hf-qwen3-asr-demo'),
  },
  'hf-sensevoice': {
    id: 'hf-sensevoice',
    call: (req) => ({ space: 'FunAudioLLM/SenseVoice', endpoint: '/recognize_cpu', data: (f) => [f, ['zh', 'yue', 'en', 'ja', 'ko'].includes(lang2(req.language)) ? lang2(req.language) : 'auto'] }),
    parse: textAt(0, 'hf-sensevoice'),
  },
  'hf-whisper-large-v3': {
    id: 'hf-whisper-large-v3',
    call: () => ({ space: 'hf-audio/whisper-large-v3', endpoint: '/transcribe_1', data: (f) => [f, 'transcribe'] }),
    parse: textAt(0, 'hf-whisper-large-v3'),
  },
  'hf-openai-whisper': {
    id: 'hf-openai-whisper',
    call: () => ({ space: 'openai/whisper', endpoint: '/predict', data: (f) => [f, 'transcribe'] }),
    parse: textAt(0, 'hf-openai-whisper'),
  },
  'hf-fast-whisper-turbo': {
    id: 'hf-fast-whisper-turbo',
    call: () => ({ space: 'mrfakename/fast-whisper-turbo', endpoint: '/transcribe', data: (f) => [f, 'transcribe'] }),
    parse: textAt(0, 'hf-fast-whisper-turbo'),
  },
  'hf-moonshine': {
    id: 'hf-moonshine',
    call: () => ({ space: 'mrfakename/Moonshine', endpoint: '/transcribe', data: (f) => [f, 'moonshine/base'] }),
    parse: textAt(0, 'hf-moonshine'),
  },
  'hf-granite-speech': {
    id: 'hf-granite-speech',
    call: () => ({ space: 'ibm-granite/granite-speech', endpoint: '/transcribe', data: (f) => [f, 'Transcribe the speech to text', false, true] }),
    parse: textAt(0, 'hf-granite-speech'),
  },
  'hf-crisper-whisper-2': {
    id: 'hf-crisper-whisper-2',
    call: (req) => ({ space: 'hugging-apps/crisper-whisper-2-turbo', endpoint: '/transcribe', data: (f) => [f, ['en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'ja', 'zh', 'ru', 'ar', 'hi', 'ko'].includes(lang2(req.language)) ? lang2(req.language) : 'en', 'verbatim', true, ''] }),
    parse: (out, d) => {
      const words = parseWordTimesText(out[1]);
      if (words.length) return { model: 'hf-crisper-whisper-2', text: words.map((w) => w.text).join(' '), words, segments: [] };
      return textOnlyTranscript(String(out[0] ?? ''), d, 'hf-crisper-whisper-2');
    },
  },
  'hf-qwen3-asr': {
    id: 'hf-qwen3-asr',
    call: () => ({ space: 'Qwen/Qwen3-ASR', endpoint: '/transcribe', data: (f) => [f, 'Auto', true] }),
    parse: (out, d) => {
      const words = parseWordTimesText(out[2]);
      if (words.length) return { model: 'hf-qwen3-asr', text: words.map((w) => w.text).join(' '), words, segments: [] };
      return textOnlyTranscript(String(out[1] ?? ''), d, 'hf-qwen3-asr');
    },
  },
  'hf-parakeet-v3': {
    id: 'hf-parakeet-v3',
    call: () => ({ space: 'nvidia/parakeet-tdt-0.6b-v3', endpoint: '/transcribe_file', data: (f) => [f] }),
    parse: (out) => {
      const segs = parseDataframeSegments(out[0]);
      const words = segs.flatMap((s) => spreadBySyllables(s.text, s.start, s.end));
      const t: ModelTranscript = { model: 'hf-parakeet-v3', text: segs.map((s) => s.text).join(' '), words, segments: segs };
      UNTIMED.add(t);
      markApproximateTiming(t);
      return t;
    },
  },
};

export function spaceAdapter(id: AsrProviderId, opts: { fetchFn: FetchFn; timeoutMs?: number }): AsrAdapter | null {
  const spec = SPACE_SPECS[id];
  if (!spec) return null;
  return {
    id,
    transcribe: async (req) => {
      const out = await gradioRun(opts.fetchFn, spec.call(req), req.audio, { label: id, timeoutMs: opts.timeoutMs, signal: req.signal, fileName: req.mime.includes('wav') ? 'audio.wav' : 'audio.mp3' });
      return spec.parse(out, req.durationSec);
    },
  };
}

/* ------------------------------------- vocal isolation ------------------------------------- */

/**
 * Spleeter 2-stem on csukuangfj/music-source-separation (Gradio 4, CPU, no key): the vocals stem
 * as a Blob (MP3), or null when the Space is down / slow (the caller keeps the band-passed mix).
 */
export async function isolateVocals(fetchFn: FetchFn, audio: Blob, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<Blob | null> {
  const space = 'csukuangfj/music-source-separation';
  try {
    const out = await gradioRun(fetchFn, { space, endpoint: '/process_uploaded_file', prefix: '', data: (f) => [f] }, audio, { label: 'Vocal isolation', timeoutMs: opts.timeoutMs ?? 40_000, signal: opts.signal });
    const url = vocalStemUrl(out, spaceHost(space));
    if (!url) return null;
    const resp = await fetchFn(url, { method: 'GET', signal: opts.signal });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    return blob.size > 2000 ? blob : null;
  } catch {
    return null;
  }
}

/** The vocals file's URL in a separation answer ("/file=<path>" on Gradio 4; the url field there is wrong). */
export function vocalStemUrl(out: unknown[], host: string): string {
  const first = out.find((x) => x && typeof x === 'object' && /vocal/i.test(String((x as { path?: unknown }).path || (x as { orig_name?: unknown }).orig_name || ''))) || out[0];
  const path = first && typeof first === 'object' ? String((first as { path?: unknown }).path || '') : '';
  if (!path) return '';
  return /^https?:/.test(path) ? path : `${host}/file=${path}`;
}

/* ------------------------------------- the app's server ------------------------------------- */

/** Gemini (free models, rotated on the server) or a keyed model, through the app's server. */
export function serverAdapter(id: AsrProviderId, opts: { fetchFn: FetchFn; headers?: () => Promise<Record<string, string>>; timeoutMs?: number }): AsrAdapter {
  return {
    id,
    transcribe: async (req) => {
      const form = new FormData();
      form.append('audio', req.audio, req.mime.includes('wav') ? 'audio.wav' : 'audio.mp3');
      form.append('mimeType', req.mime);
      form.append('durationSec', String(req.durationSec));
      form.append('model', id);
      if (req.prompt) form.append('prompt', req.prompt);
      if (req.language) form.append('language', req.language);
      const headers = opts.headers ? await opts.headers().catch(() => ({})) : {};
      const url = id === 'gemini' ? '/api/stt/gemini' : '/api/stt/model';
      const json = (await sttFetch(opts.fetchFn, url, { method: 'POST', headers: { Accept: 'application/json', ...headers }, body: form }, { timeoutMs: opts.timeoutMs ?? 90_000, label: id, signal: req.signal })) as { transcript?: ModelTranscript; model?: string };
      const t = json?.transcript;
      if (!t || !Array.isArray(t.words)) throw new SttError('server', `${id} sent no transcript`);
      return { ...t, model: json.model || id, segments: t.segments || [] };
    },
  };
}
