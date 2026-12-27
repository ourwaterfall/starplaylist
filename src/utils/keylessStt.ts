/**
 * More free speech-to-text sources that need no key and no sign-up (2026-12-27). All of them were
 * called live from a server that day with real clips from the user's uploads (a sung pop hook,
 * a rap verse, the WER test song) and answered; they run on CPU or paid hardware, so the server's
 * shared IP does not hit a per-visitor ZeroGPU quota (the reason they are server-side, unlike the
 * ZeroGPU Spaces in sttAdapters.ts, which the browser calls with the visitor's own quota).
 *
 *   hf-cohere-transcribe   CohereLabs/cohere-transcribe-03-2026 (Gradio, CPU)   ~1.5 s / 25 s clip
 *   hf-onnx-parakeet-v2    istupakov/onnx-asr /recognize_en (NVIDIA Parakeet TDT 0.6B v2, ONNX)
 *   hf-onnx-canary-v2      same call, NVIDIA Canary 1B v2 row                  ~15-26 s (one call)
 *   hf-fun-asr-nano        FunAudioLLM/Fun-ASR-Nano (CPU)                       ~3-12 s
 *   hf-fun-asr-mlt         same Space, Fun-ASR-MLT-Nano (31 languages)          ~20 s
 *   hf-music-to-lyrics     fffiloni/Music-To-Lyrics (Demucs vocals + Whisper on a T4) ~20 s
 *   k2-cohere-nano         k2-fsa/automatic-speech-recognition, sherpa-onnx Cohere Transcribe
 *                          2.0 nano (Gradio queue with a session: the model list is per session)
 *   k2-qwen3-asr           same Space, sherpa-onnx Qwen3-ASR 0.6B int8          ~12-15 s
 *   nv-nemotron-karaoke    nvidia/nemotron-transcribe karaoke demo: Demucs vocal stem + Nemotron
 *                          3.5 transcribe with CTC WORD timestamps; MP3 only, 45 s max ~40-65 s
 *
 * Text-only answers come back with timed=false (the client spreads them like the other text-only
 * models, sttAdapters.textOnlyTranscript). Nemotron's words keep their own times.
 *
 * Tried 2026-12-27 and not used: uncloseai Parakeet (401 public beta closed), DeepInfra without a
 * key ("missing API key"), Rev Reverb demo (answers, but dropped most sung words), ZeroGPU Spaces
 * from a server (parakeet-tdt-0.6b-v2, canary-1b-flash: quota "null" errors on a shared IP),
 * paused / broken Spaces (whisper-large-v3-turbo, canary-1b/-v2, canary-qwen-2.5b, Voxtral,
 * MiMo-ASR, phi-4-multimodal, Dolphin, whisperX, StepAudio-3-Music, omniASR).
 *
 * Pure: fetch is injected; no Node / DOM APIs beyond fetch, Blob, FormData and streams.
 */
import type { ModelTranscript, ModelWord } from './transcriptionModels.ts';
import { gradioRun, spaceHost } from './sttAdapters.ts';
import { SttError, type FetchFn } from './sttLadder.ts';

export type KeylessSttId =
  | 'hf-cohere-transcribe'
  | 'hf-onnx-parakeet-v2'
  | 'hf-onnx-canary-v2'
  | 'hf-fun-asr-nano'
  | 'hf-fun-asr-mlt'
  | 'hf-music-to-lyrics'
  | 'k2-cohere-nano'
  | 'k2-qwen3-asr'
  | 'nv-nemotron-karaoke';

export const KEYLESS_STT_IDS: KeylessSttId[] = [
  'hf-cohere-transcribe',
  'hf-onnx-parakeet-v2',
  'hf-onnx-canary-v2',
  'hf-fun-asr-nano',
  'hf-fun-asr-mlt',
  'hf-music-to-lyrics',
  'k2-cohere-nano',
  'k2-qwen3-asr',
  'nv-nemotron-karaoke',
];

export const isKeylessSttId = (v: unknown): v is KeylessSttId => typeof v === 'string' && (KEYLESS_STT_IDS as string[]).includes(v);

/** What the server sends back for one window. */
export interface KeylessResult {
  model: KeylessSttId;
  text: string;
  /** Real word times (Nemotron); empty for text-only models. */
  words: ModelWord[];
  /** true = `words` carry the model's own times. */
  timed: boolean;
  /** Server-side time spent (ms). */
  ms?: number;
}

export interface KeylessRequest {
  audio: Blob;
  /** File name with the right extension (audio.wav / audio.mp3). */
  fileName: string;
  language?: string;
  durationSec: number;
  signal?: AbortSignal;
  /** MP3 bytes of the same audio (Nemotron only accepts MP3); made by the server. */
  mp3?: () => Promise<Blob>;
}

const lang2 = (v?: string) => {
  const s = String(v || '').trim().toLowerCase().slice(0, 2);
  return /^[a-z]{2}$/.test(s) ? s : '';
};

/** Tags, emoji and "[Music]" off a model's text. */
export function cleanKeylessText(text: unknown): string {
  return String(text ?? '')
    .replace(/<\|[^|]*\|>/g, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{23F1}]/gu, ' ')
    .replace(/\[(?:music|applause|laughter|silence|blank_audio|no speech)\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const textResult = (model: KeylessSttId, text: unknown): KeylessResult => ({ model, text: cleanKeylessText(text), words: [], timed: false });

/* ------------------------------------- simple Gradio Spaces ------------------------------------- */

export const COHERE_LANGS = ['en', 'fr', 'de', 'es', 'pt', 'it', 'nl', 'pl', 'el', 'ar', 'ja', 'ko', 'zh', 'vi'];
export const FUN_ASR_LANGS = ['zh', 'en', 'yue', 'ja', 'ko', 'vi', 'id', 'th', 'ms', 'fil', 'ar', 'hi', 'bg', 'hr', 'cs', 'da', 'nl', 'et', 'fi', 'el', 'hu', 'ga', 'lv', 'lt', 'mt', 'pl', 'pt', 'ro', 'sk', 'sl', 'sv'];

/** onnx-asr's /recognize_en answers a table of [model, result] rows (4 models at once). */
export function parseOnnxAsrTable(out: unknown[], modelName: string): string | null {
  const v = out?.[0] as { headers?: unknown[]; data?: unknown[][] } | undefined;
  const rows = Array.isArray(v?.data) ? v!.data : [];
  const row = rows.find((r) => Array.isArray(r) && String(r[0]) === modelName);
  if (!row) return null;
  return String(row[1] ?? '');
}

/** Music-To-Lyrics answers [vocals file, lyrics text]. */
export const parseMusicToLyrics = (out: unknown[]) => String(out?.[1] ?? '').replace(/\s*\n\s*/g, '\n').trim();

/** One onnx-asr call feeds both the Parakeet and the Canary row: kept for a minute per audio. */
const onnxShared = new Map<string, { at: number; p: Promise<unknown[]> }>();
async function audioKey(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let h = 2166136261;
  for (let i = 0; i < buf.length; i += Math.max(1, Math.floor(buf.length / 4096))) h = Math.imul(h ^ buf[i], 16777619);
  return `${buf.length}:${(h >>> 0).toString(16)}`;
}

/* ------------------------------------- k2-fsa Space (session queue) ------------------------------------- */

export const K2_SPACE = 'k2-fsa/automatic-speech-recognition';
export const K2_MODELS: Record<'k2-cohere-nano' | 'k2-qwen3-asr', { language: string; repo: string }> = {
  'k2-cohere-nano': { language: '14 languages (Cohere Transcribe)', repo: 'csukuangfj/sherpa-onnx-cohere-transcribe-2.0-nano-int8' },
  'k2-qwen3-asr': { language: '52 languages (Qwen3 ASR)', repo: 'csukuangfj2/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25' },
};

/** fn_index of each api_name in a Gradio /config. */
export function gradioFnIndex(config: unknown, apiName: string): number | null {
  const deps = ((config as { dependencies?: unknown[] })?.dependencies || []) as Array<{ api_name?: unknown; id?: unknown }>;
  for (let i = 0; i < deps.length; i++) {
    if (String(deps[i]?.api_name ?? '') === apiName) return typeof deps[i].id === 'number' ? (deps[i].id as number) : i;
  }
  return null;
}

/** The SSE messages of a Gradio /queue/data stream (one JSON per "data:" line). */
export function parseQueueMessages(text: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    try {
      const m = JSON.parse(line.slice(5).trim());
      if (m && typeof m === 'object') out.push(m as Record<string, unknown>);
    } catch {
      /* partial line */
    }
  }
  return out;
}

/** The finished event's output (or an SttError for a failed / quota answer). */
export function queueResult(msgs: ReadonlyArray<Record<string, unknown>>, eventId: string, label: string): unknown[] | null {
  for (const m of msgs) {
    if (m.msg !== 'process_completed' || (m.event_id && m.event_id !== eventId)) continue;
    const out = m.output as { data?: unknown[]; error?: unknown } | undefined;
    if (m.success === false || !Array.isArray(out?.data)) {
      const err = String(out?.error ?? m.title ?? '');
      throw new SttError(/quota|limit|exceeded|too many/i.test(err) ? 'rate' : 'server', `${label}: ${err || 'the Space failed'}`.slice(0, 180));
    }
    return out!.data!;
  }
  for (const m of msgs) if (m.msg === 'queue_full') throw new SttError('rate', `${label}: the Space's queue is full`);
  return null;
}

async function readStreamUntil(resp: Response, done: (text: string) => boolean, signal: AbortSignal): Promise<string> {
  const reader = resp.body?.getReader();
  if (!reader) return await resp.text();
  const dec = new TextDecoder();
  let text = '';
  try {
    for (;;) {
      if (signal.aborted) break;
      const { value, done: end } = await reader.read();
      if (value) text += dec.decode(value, { stream: true });
      if (end || done(text)) break;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  return text;
}

/** The k2 Space: pick the language group (fills that session's model list), then run the model. */
async function k2Run(fetchFn: FetchFn, id: 'k2-cohere-nano' | 'k2-qwen3-asr', req: KeylessRequest, timeoutMs: number): Promise<KeylessResult> {
  const host = spaceHost(K2_SPACE);
  const label = id === 'k2-cohere-nano' ? 'Cohere Transcribe 2.0 nano (k2)' : 'Qwen3-ASR (k2)';
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);
  const onAbort = () => ctrl.abort();
  req.signal?.addEventListener('abort', onAbort, { once: true });
  const fail = (e: unknown): never => {
    if (e instanceof SttError) throw e;
    if (req.signal?.aborted) throw new SttError('aborted', 'Aborted');
    if (timedOut) throw new SttError('timeout', `${label} timed out`);
    throw new SttError('network', `${label} could not be reached (${e instanceof Error ? e.message : String(e)})`.slice(0, 180));
  };
  try {
    const cfgResp = await fetchFn(`${host}/config`, { method: 'GET', signal: ctrl.signal });
    if (!cfgResp.ok) throw new SttError(cfgResp.status === 429 ? 'rate' : 'server', `${label}: Space answered ${cfgResp.status}`, { status: cfgResp.status });
    const config = await cfgResp.json();
    const fnPick = gradioFnIndex(config, 'update_model_dropdown');
    const fnRun = gradioFnIndex(config, 'process_uploaded_file');
    if (fnPick === null || fnRun === null) throw new SttError('server', `${label}: the Space changed (endpoints missing)`);
    const session = Math.random().toString(36).slice(2, 12);
    const m = K2_MODELS[id];
    const join = async (fn: number, data: unknown[]): Promise<unknown[]> => {
      const r = await fetchFn(`${host}/gradio_api/queue/join`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data, fn_index: fn, session_hash: session, event_data: null, trigger_id: null }), signal: ctrl.signal });
      if (r.status === 429) throw new SttError('rate', `${label} is rate-limited (429)`, { status: 429 });
      if (!r.ok) throw new SttError('server', `${label}: queue answered ${r.status}`, { status: r.status });
      const { event_id } = (await r.json()) as { event_id?: string };
      if (!event_id) throw new SttError('server', `${label}: no event id`);
      const s = await fetchFn(`${host}/gradio_api/queue/data?session_hash=${session}`, { method: 'GET', headers: { Accept: 'text/event-stream' }, signal: ctrl.signal });
      if (!s.ok) throw new SttError('server', `${label}: stream answered ${s.status}`, { status: s.status });
      const got: { out: unknown[] | null } = { out: null };
      await readStreamUntil(s, (t) => (got.out = queueResult(parseQueueMessages(t), event_id, label)) !== null, ctrl.signal);
      if (!got.out) throw new SttError(timedOut ? 'timeout' : 'server', `${label} ${timedOut ? 'timed out' : 'ended without an answer'}`);
      return got.out;
    };
    await join(fnPick, [m.language]);
    const form = new FormData();
    form.append('files', req.audio, req.fileName);
    const up = await fetchFn(`${host}/gradio_api/upload`, { method: 'POST', body: form, signal: ctrl.signal });
    if (!up.ok) throw new SttError(up.status === 429 ? 'rate' : 'server', `${label}: upload answered ${up.status}`, { status: up.status });
    const path = String(((await up.json()) as unknown[])?.[0] || '');
    if (!path) throw new SttError('server', `${label}: upload failed`);
    const file = { path, meta: { _type: 'gradio.FileData' }, orig_name: req.fileName };
    const l = lang2(req.language);
    const out = await join(fnRun, [m.language, m.repo, COHERE_LANGS.includes(l) ? l : 'en', 'greedy_search', 4, 'No', file]);
    const info = String(out[1] ?? '');
    if (/result_item_error/.test(info)) throw new SttError('server', `${label}: ${info.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}`.slice(0, 180));
    return textResult(id, out[0]);
  } catch (e) {
    return fail(e);
  } finally {
    clearTimeout(timer);
    req.signal?.removeEventListener('abort', onAbort);
  }
}

/* ------------------------------------- NVIDIA Nemotron karaoke ------------------------------------- */

export const NEMOTRON_HOST = 'https://nvidia-nemotron-transcribe.hf.space';
/** The demo trims uploaded songs to their first 45 s (KARAOKE_IMPORT_PREVIEW_SECONDS). */
export const NEMOTRON_MAX_SEC = 45;

export interface NemotronWord {
  word: string;
  start: number;
  end: number;
  inferred?: boolean;
}

/** The karaoke stream's "result" (or "error") event → words, or an SttError. */
export function parseNemotronStream(text: string): { words: ModelWord[]; text: string; inferred: number } {
  let result: Record<string, unknown> | null = null;
  for (const block of String(text || '').split(/\r?\n\r?\n/)) {
    const event = /^event:\s*(.+)$/m.exec(block)?.[1]?.trim();
    const data = /^data:\s*(.+)$/m.exec(block)?.[1];
    if (!event || !data) continue;
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(data);
    } catch {
      continue;
    }
    if (event === 'error') {
      const msg = String(payload.message || 'karaoke preparation failed');
      const ra = Number(payload.retryAfterSeconds);
      throw new SttError(/busy|wait|limit|queue|try again/i.test(msg) || ra > 0 ? 'rate' : /valid mp3|too (?:long|large)/i.test(msg) ? 'bad' : 'server', `Nemotron: ${msg}`.slice(0, 180), { retryAfterSec: ra > 0 ? ra : undefined });
    }
    if (event === 'result') result = payload;
  }
  if (!result) throw new SttError('server', 'Nemotron returned no timeline');
  const raw = (Array.isArray(result.words) ? result.words : []) as NemotronWord[];
  const words: ModelWord[] = raw
    .filter((w) => w && String(w.word || '').trim() && Number.isFinite(Number(w.start)) && Number.isFinite(Number(w.end)) && Number(w.end) >= Number(w.start))
    .map((w) => ({ text: String(w.word).trim(), start: Number(w.start), end: Number(w.end), confidence: w.inferred ? 0.4 : undefined }));
  const lines = (result.track as { lyrics?: unknown[] } | undefined)?.lyrics;
  const t = Array.isArray(lines) ? lines.map(String).join(' ') : typeof result.transcript === 'string' ? result.transcript : words.map((w) => w.text).join(' ');
  return { words, text: cleanKeylessText(t), inferred: Number(result.inferredWordCount) || 0 };
}

async function nemotronRun(fetchFn: FetchFn, req: KeylessRequest, timeoutMs: number): Promise<KeylessResult> {
  if (req.durationSec > NEMOTRON_MAX_SEC + 1) throw new SttError('bad', `Nemotron takes at most ${NEMOTRON_MAX_SEC} s (this part is ${Math.round(req.durationSec)} s)`);
  if (!req.mp3) throw new SttError('config', 'Nemotron needs MP3 audio');
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);
  const onAbort = () => ctrl.abort();
  req.signal?.addEventListener('abort', onAbort, { once: true });
  const action = '/api/karaoke/upload-stream';
  try {
    const mp3 = await req.mp3();
    // the demo's admission queue (an anonymous session + one job slot); "disabled" when it is quiet
    const sResp = await fetchFn(`${NEMOTRON_HOST}/api/demo/session`, { method: 'GET', signal: ctrl.signal });
    const sJson = (await sResp.json().catch(() => ({}))) as { session?: string; admissionEnabled?: boolean; error?: string };
    if (!sResp.ok || !sJson.session) throw new SttError(sResp.status === 429 ? 'rate' : 'server', `Nemotron: ${sJson.error || `session answered ${sResp.status}`}`);
    const headers: Record<string, string> = { 'X-Demo-Session': sJson.session };
    if (sJson.admissionEnabled !== false) {
      const jResp = await fetchFn(`${NEMOTRON_HOST}/api/demo/jobs`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ action, source: null }), signal: ctrl.signal });
      let job = (await jResp.json().catch(() => ({}))) as { id?: string; state?: string; error?: string; retryAfterSeconds?: number };
      if (!jResp.ok) throw new SttError(jResp.status === 429 ? 'rate' : 'server', `Nemotron: ${job.error || `queue answered ${jResp.status}`}`, { retryAfterSec: job.retryAfterSeconds });
      while (job.state === 'queued') {
        await new Promise((r) => setTimeout(r, 1000));
        if (ctrl.signal.aborted) throw new SttError(timedOut ? 'timeout' : 'aborted', timedOut ? 'Nemotron: waited too long in the queue' : 'Aborted');
        const p = await fetchFn(`${NEMOTRON_HOST}/api/demo/jobs/${encodeURIComponent(String(job.id))}`, { method: 'GET', headers, signal: ctrl.signal });
        job = (await p.json().catch(() => ({}))) as typeof job;
        if (!p.ok) throw new SttError(p.status === 429 ? 'rate' : 'server', `Nemotron: ${job.error || `queue answered ${p.status}`}`);
      }
      if (job.state !== 'ready' || !job.id) throw new SttError('rate', 'Nemotron: no processing slot free');
      headers['X-Demo-Job'] = job.id;
    }
    const r = await fetchFn(`${NEMOTRON_HOST}${action}?title=${encodeURIComponent('clip.mp3')}`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'audio/mpeg', 'X-Content-Rights-Confirmed': 'true', Accept: 'text/event-stream' },
      body: mp3,
      signal: ctrl.signal,
    });
    if (!r.ok) {
      const j = (await r.json().catch(() => ({}))) as { error?: unknown; retryAfterSeconds?: number };
      const msg = typeof j.error === 'string' ? j.error : (j.error as { message?: string } | undefined)?.message || `answered ${r.status}`;
      throw new SttError(r.status === 429 ? 'rate' : r.status >= 500 ? 'server' : 'bad', `Nemotron: ${msg}`.slice(0, 180), { status: r.status, retryAfterSec: j.retryAfterSeconds });
    }
    const text = await readStreamUntil(r, (t) => /event:\s*(?:result|error)\b[^\n]*\n[^\n]*data:[^\n]*\n\n/.test(t), ctrl.signal);
    const parsed = parseNemotronStream(text);
    if (!parsed.words.length) return textResult('nv-nemotron-karaoke', parsed.text);
    return { model: 'nv-nemotron-karaoke', text: parsed.words.map((w) => w.text).join(' '), words: parsed.words, timed: true };
  } catch (e) {
    if (e instanceof SttError) throw e;
    if (req.signal?.aborted) throw new SttError('aborted', 'Aborted');
    if (timedOut) throw new SttError('timeout', 'Nemotron timed out (vocal separation runs on CPU)');
    throw new SttError('network', `Nemotron could not be reached (${e instanceof Error ? e.message : String(e)})`.slice(0, 180));
  } finally {
    clearTimeout(timer);
    req.signal?.removeEventListener('abort', onAbort);
  }
}

/* ------------------------------------- one call per id ------------------------------------- */

/** Time limits per source (they include the Space's queue). */
export const KEYLESS_TIMEOUT_MS: Record<KeylessSttId, number> = {
  'hf-cohere-transcribe': 45_000,
  'hf-onnx-parakeet-v2': 70_000,
  'hf-onnx-canary-v2': 70_000,
  'hf-fun-asr-nano': 50_000,
  'hf-fun-asr-mlt': 70_000,
  'hf-music-to-lyrics': 80_000,
  'k2-cohere-nano': 60_000,
  'k2-qwen3-asr': 60_000,
  'nv-nemotron-karaoke': 110_000,
};

export async function transcribeKeyless(id: KeylessSttId, req: KeylessRequest, fetchFn: FetchFn): Promise<KeylessResult> {
  const timeoutMs = KEYLESS_TIMEOUT_MS[id];
  const l = lang2(req.language);
  const g = (space: string, endpoint: string, data: (f: Record<string, unknown>) => unknown[], label: string) =>
    gradioRun(fetchFn, { space, endpoint, data }, req.audio, { label, timeoutMs, signal: req.signal, fileName: req.fileName });
  switch (id) {
    case 'hf-cohere-transcribe': {
      const out = await g('CohereLabs/cohere-transcribe-03-2026', '/transcribe', (f) => [f, COHERE_LANGS.includes(l) ? l : 'en'], 'Cohere Transcribe (HF)');
      return textResult(id, out[0]);
    }
    case 'hf-onnx-parakeet-v2':
    case 'hf-onnx-canary-v2': {
      const key = await audioKey(req.audio);
      const now = Date.now();
      for (const [k, v] of onnxShared) if (now - v.at > 60_000) onnxShared.delete(k);
      let shared = onnxShared.get(key);
      if (!shared) {
        shared = { at: now, p: g('istupakov/onnx-asr', '/recognize_en', (f) => [f], 'onnx-asr (HF)') };
        onnxShared.set(key, shared);
        shared.p.catch(() => onnxShared.delete(key));
      }
      const out = await shared.p;
      const name = id === 'hf-onnx-parakeet-v2' ? 'nemo-parakeet-tdt-0.6b-v2' : 'nemo-canary-1b-v2';
      const text = parseOnnxAsrTable(out, name);
      if (text === null) throw new SttError('server', `onnx-asr (HF) no longer lists ${name}`);
      return textResult(id, text);
    }
    case 'hf-fun-asr-nano':
    case 'hf-fun-asr-mlt': {
      const model = id === 'hf-fun-asr-nano' ? 'fun-asr-nano' : 'fun-asr-mlt-nano';
      const out = await g('FunAudioLLM/Fun-ASR-Nano', '/transcribe', (f) => [f, model, FUN_ASR_LANGS.includes(l) ? l : 'auto'], id === 'hf-fun-asr-nano' ? 'Fun-ASR-Nano (HF)' : 'Fun-ASR-MLT-Nano (HF)');
      return textResult(id, out[0]);
    }
    case 'hf-music-to-lyrics': {
      const out = await g('fffiloni/Music-To-Lyrics', '/infer', (f) => [f], 'Music-To-Lyrics (HF)');
      return textResult(id, parseMusicToLyrics(out));
    }
    case 'k2-cohere-nano':
    case 'k2-qwen3-asr':
      return k2Run(fetchFn, id, req, timeoutMs);
    case 'nv-nemotron-karaoke':
      return nemotronRun(fetchFn, req, timeoutMs);
  }
}

