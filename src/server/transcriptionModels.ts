/**
 * Network side of the switchable transcription models (Gemini Transcribe 1, Groq Whisper
 * large-v3, WhisperX on Replicate). Each returns the common ModelTranscript (words + times);
 * src/utils/transcriptionModels.ts turns that into lines that the official-lyrics correction and
 * the sync pipeline use. `fetchFn` is injectable so tests run on mocked HTTP.
 */
import { parseWavHeader } from '../utils/wavSlice.ts';
import { toMono16k } from '../utils/shazamSignature.ts';
import {
  buildCustomVocabulary,
  buildWhisperPrompt,
  parseGeminiTranscribe,
  parseGpuServerOutput,
  parseGpuServerSecret,
  parseGroqVerbose,
  parseWhisperxOutput,
  type ModelTranscript,
} from '../utils/transcriptionModels.ts';

type FetchLike = typeof fetch;

export interface TranscribeInput {
  audio: Buffer;
  mimeType: string;
  fileName?: string;
  title?: string;
  artist?: string;
  officialLyrics?: string;
  /** BCP-47 / ISO-639-1 hint ("en", "en-US"); optional. */
  language?: string;
  /** A ready Whisper prompt (overrides the one built from title / artist / lyrics). */
  prompt?: string;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
}

async function withTimeout<T>(p: (signal: AbortSignal) => Promise<T>, ms: number, label: string, outer?: AbortSignal): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  const onOuter = () => ctrl.abort();
  outer?.addEventListener('abort', onOuter, { once: true });
  try {
    return await p(ctrl.signal);
  } catch (err) {
    if (ctrl.signal.aborted) throw new Error(`${label} timed out after ${Math.round(ms / 1000)} s`);
    throw err;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onOuter);
  }
}

async function readError(resp: Response, label: string): Promise<Error> {
  let detail = '';
  try {
    const j = (await resp.json()) as { error?: { message?: string } | string; detail?: string };
    detail = typeof j.error === 'string' ? j.error : j.error?.message || j.detail || '';
  } catch {
    /* not JSON */
  }
  const e = new Error(`${label}: HTTP ${resp.status}${detail ? ` — ${String(detail).slice(0, 200)}` : ''}`) as Error & { status?: number };
  e.status = resp.status;
  return e;
}

/* --------------------------------------- Audio helpers --------------------------------------- */

/** 16-bit PCM WAV → 16 kHz mono 16-bit WAV pieces of at most `maxBytes` (null when not PCM WAV). */
export function wavTo16kMonoChunks(buf: Buffer, maxBytes = 24 * 1024 * 1024): Array<{ wav: Buffer; offsetSec: number }> | null {
  const info = parseWavHeader(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
  if (!info || info.bitsPerSample !== 16) return null;
  const frames = Math.floor(info.dataLength / (2 * info.channels));
  const view = new DataView(buf.buffer, buf.byteOffset + info.dataOffset, Math.min(info.dataLength, buf.length - info.dataOffset));
  const channels: Float32Array[] = Array.from({ length: info.channels }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) for (let c = 0; c < info.channels; c++) channels[c][i] = view.getInt16((i * info.channels + c) * 2, true) / 32768;
  const mono = toMono16k(channels, info.sampleRate);
  const perChunk = Math.floor((maxBytes - 44) / 2);
  const out: Array<{ wav: Buffer; offsetSec: number }> = [];
  for (let s = 0; s < mono.length; s += perChunk) {
    const part = mono.subarray(s, Math.min(mono.length, s + perChunk));
    out.push({ wav: encodeWav16(part, 16000), offsetSec: s / 16000 });
  }
  return out;
}

export function encodeWav16(samples: Float32Array, rate: number): Buffer {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + samples.length * 2, 4);
  b.write('WAVE', 8);
  b.write('fmt ', 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2);
  return b;
}

const ISO_639_2_TO_1: Record<string, string> = {
  ara: 'ar', bul: 'bg', cat: 'ca', ces: 'cs', cze: 'cs', cym: 'cy', wel: 'cy',
  dan: 'da', deu: 'de', ger: 'de', ell: 'el', gre: 'el', eng: 'en', spa: 'es',
  est: 'et', fas: 'fa', per: 'fa', fin: 'fi', fra: 'fr', fre: 'fr', heb: 'he',
  hin: 'hi', hrv: 'hr', hun: 'hu', hye: 'hy', arm: 'hy', ind: 'id', isl: 'is',
  ice: 'is', ita: 'it', jpn: 'ja', kat: 'ka', geo: 'ka', kaz: 'kk', kor: 'ko',
  lit: 'lt', lav: 'lv', mkd: 'mk', mac: 'mk', msa: 'ms', may: 'ms', nld: 'nl',
  dut: 'nl', nor: 'no', pol: 'pl', por: 'pt', ron: 'ro', rum: 'ro', rus: 'ru',
  slk: 'sk', slo: 'sk', slv: 'sl', srp: 'sr', swe: 'sv', swa: 'sw', tam: 'ta',
  tel: 'te', tgl: 'tl', tha: 'th', tur: 'tr', ukr: 'uk', urd: 'ur', vie: 'vi',
  zho: 'zh', chi: 'zh',
};

/** Normalizes BCP-47 / ISO-639-2 codes (e.g. "en-US", "eng") to 2-letter ISO-639-1; unknown 3-letter codes become ''. */
export function toIso639_1(l?: string): string {
  if (!l) return '';
  const tag = l.trim().toLowerCase().split(/[-_]/)[0] || '';
  if (/^[a-z]{2}$/.test(tag)) return tag;
  if (/^[a-z]{3}$/.test(tag)) return ISO_639_2_TO_1[tag] || '';
  return '';
}

const shortLang = toIso639_1;

/* ------------------------------------ Gemini Transcribe 1 ------------------------------------ */

/**
 * gemini-transcribe-1 through the Interactions API (v1beta): verbatim mode, word timestamps,
 * custom vocabulary = song title / artist + official-lyrics words (≤ 1,000 terms).
 */
export async function transcribeGeminiTranscribe1(
  input: TranscribeInput & { apiKey: string; uploadLarge?: (buf: Buffer, mime: string) => Promise<{ uri: string; mimeType: string }> }
): Promise<ModelTranscript> {
  const f = input.fetchFn || fetch;
  const audioItem =
    input.audio.length <= 14 * 1024 * 1024 || !input.uploadLarge
      ? { type: 'audio', data: input.audio.toString('base64'), mime_type: input.mimeType }
      : await input.uploadLarge(input.audio, input.mimeType).then((u) => ({ type: 'audio', uri: u.uri, mime_type: u.mimeType }));
  const vocab = buildCustomVocabulary({ title: input.title, artist: input.artist, officialLyrics: input.officialLyrics });
  const lang = input.language && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/i.test(input.language) && input.language.includes('-') ? [input.language] : [];
  const body = {
    model: 'gemini-transcribe-1',
    input: [audioItem],
    generation_config: {
      transcription_config: {
        mode: { type: 'verbatim', timestamp_granularities: ['word'] },
        ...(vocab.length ? { custom_vocabulary: vocab } : {}),
        ...(lang.length ? { language_codes: lang } : {}),
      },
    },
  };
  const json = await withTimeout(
    async (signal) => {
      const resp = await f('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': input.apiKey },
        body: JSON.stringify(body),
        signal,
      });
      if (!resp.ok) throw await readError(resp, 'Gemini Transcribe 1');
      return resp.json();
    },
    150_000,
    'Gemini Transcribe 1',
    input.signal
  );
  const t = parseGeminiTranscribe(json);
  if (t.words.length === 0) throw new Error('Gemini Transcribe 1 returned no word timestamps.');
  return t;
}

/* --------------------------------------- Groq Whisper ---------------------------------------- */

/** Groq whisper-large-v3 (OpenAI-compatible). Big uploads are cut into ≤ 24 MB 16 kHz mono WAV pieces. */
export async function transcribeGroqWhisper(input: TranscribeInput & { apiKey: string }): Promise<ModelTranscript> {
  return transcribeOpenAiWhisper(input, { url: 'https://api.groq.com/openai/v1/audio/transcriptions', model: 'whisper-large-v3', label: 'Groq Whisper', tag: 'groq-whisper' });
}

/** Groq whisper-large-v3-turbo: its own free limit (per model), same key as large-v3. */
export async function transcribeGroqWhisperTurbo(input: TranscribeInput & { apiKey: string }): Promise<ModelTranscript> {
  return transcribeOpenAiWhisper(input, { url: 'https://api.groq.com/openai/v1/audio/transcriptions', model: 'whisper-large-v3-turbo', label: 'Groq Whisper turbo', tag: 'groq-whisper-turbo' });
}

/** Cohere's audio endpoint takes these containers only (no m4a / aac / webm). */
const COHERE_TYPES = /^audio\/(flac|x-flac|mpeg|mp3|mpga|ogg|wav|x-wav|wave|vnd\.wave)$/i;

/**
 * Cohere Transcribe 2 (cohere-transcribe-2.0) on Cohere's API: verbose_json + word timestamps,
 * verbatim mode, language "auto" unless known. Free trial key: 20 requests a minute, 1,000 a month.
 */
export async function transcribeCohere(input: TranscribeInput & { apiKey: string }): Promise<ModelTranscript> {
  const mime = String(input.mimeType || '').split(';')[0].trim();
  if (mime && !COHERE_TYPES.test(mime) && !/\.(flac|mp3|mpeg|mpga|ogg|wav)$/i.test(input.fileName || '')) {
    throw new Error(`Cohere Transcribe takes FLAC, MP3, OGG or WAV audio, not ${mime}.`);
  }
  return transcribeOpenAiWhisper(input, {
    url: 'https://api.cohere.com/v2/audio/transcriptions',
    model: 'cohere-transcribe-2.0',
    label: 'Cohere Transcribe',
    tag: 'cohere-transcribe',
    prompt: false,
    granularities: ['word'],
    defaultLanguage: 'auto',
    extra: { transcript_mode: 'verbatim' },
  });
}

/** Hugging Face Inference Providers models served on the OpenAI-compatible router. */
export const HF_ASR_MODELS = {
  'hf-whisper-large-v3-turbo': 'openai/whisper-large-v3-turbo',
  'hf-whisper-large-v3': 'openai/whisper-large-v3',
  'hf-qwen3-asr': 'Qwen/Qwen3-ASR-1.7B',
  'hf-parakeet': 'nvidia/parakeet-tdt-0.6b-v3',
} as const;

/** One of HF_ASR_MODELS through https://router.huggingface.co/v1/audio/transcriptions (HF token). */
export async function transcribeHuggingFace(input: TranscribeInput & { apiKey: string }, id: keyof typeof HF_ASR_MODELS): Promise<ModelTranscript> {
  return transcribeOpenAiWhisper(input, {
    url: 'https://router.huggingface.co/v1/audio/transcriptions',
    model: HF_ASR_MODELS[id],
    label: `Hugging Face (${HF_ASR_MODELS[id]})`,
    tag: id,
    // Whisper takes a prompt; the others may not, and a provider that rejects a field gets the bare form
    prompt: id.startsWith('hf-whisper'),
    simplifyOn400: true,
  });
}

/** Routes on the user's own GPU server (scripts/stt-server/modal_app.py). */
export const GPU_SERVER_ROUTES = {
  'gpu-whisper': 'whisper',
  'gpu-cohere': 'cohere',
  'gpu-vibevoice': 'vibevoice',
  'gpu-vocalparse': 'vocalparse',
  'gpu-align': 'align',
} as const;

/**
 * The user's own GPU server (Modal, see scripts/stt-server): POST /v1/<route> with the audio, the
 * language, the Whisper prompt and the official lyrics; answers the app's common words + times.
 * `apiKey` is the STT_SERVER value: "https://… <token>".
 */
export async function transcribeGpuServer(input: TranscribeInput & { apiKey: string }, id: keyof typeof GPU_SERVER_ROUTES): Promise<ModelTranscript> {
  const f = input.fetchFn || fetch;
  const cfg = parseGpuServerSecret(input.apiKey);
  if (!cfg) throw new Error('My GPU server: set STT_SERVER to "https://<your-app>.modal.run <token>" in Settings → API keys.');
  const route = GPU_SERVER_ROUTES[id];
  const lyrics = stripLyricsForAlign(input.officialLyrics || '');
  if (route === 'align' && !lyrics) throw new Error('My GPU server (align) needs the song’s official lyrics.');
  const label = `My GPU server (${route})`;
  const json = await withTimeout(
    async (signal) => {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(input.audio)], { type: input.mimeType || 'audio/wav' }), input.fileName || 'audio.wav');
      const lang = toIso639_1(input.language);
      if (lang) form.append('language', lang);
      const prompt = buildWhisperPrompt({ title: input.title, artist: input.artist, officialLyrics: input.officialLyrics });
      if (prompt && route !== 'align') form.append('prompt', prompt);
      if (lyrics) form.append('lyrics', lyrics);
      const resp = await f(`${cfg.url}/v1/${route}`, { method: 'POST', headers: cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {}, body: form, signal });
      if (!resp.ok) throw await readError(resp, label);
      return resp.json();
    },
    // a cold GPU start (model download + load) can take a few minutes the first time
    240_000,
    label,
    input.signal
  );
  const t = parseGpuServerOutput(json, id);
  if (!t.words.length) throw new Error(`${label} returned no word timestamps.`);
  return t;
}

/** Official lyrics as plain sung lines for the aligner: no [Verse] headers, no LRC times. */
function stripLyricsForAlign(text: string): string {
  return String(text || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\[[^\]]*\]/g, '').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, 20000);
}

/** OpenRouter's Whisper large-v3 (OpenAI-compatible multipart, word timestamps). */
export async function transcribeOpenRouterWhisper(input: TranscribeInput & { apiKey: string }): Promise<ModelTranscript> {
  return transcribeOpenAiWhisper(input, { url: 'https://openrouter.ai/api/v1/audio/transcriptions', model: 'openai/whisper-large-v3', label: 'OpenRouter Whisper', tag: 'openrouter-whisper' });
}

/** Any OpenAI-compatible Whisper endpoint with verbose_json word timestamps. */
export async function transcribeOpenAiWhisper(
  input: TranscribeInput & { apiKey: string },
  api: {
    url: string;
    model: string;
    label: string;
    tag: string;
    /** Send the Whisper prompt (default true). */
    prompt?: boolean;
    /** Granularities to ask for (default word + segment). */
    granularities?: Array<'word' | 'segment'>;
    /** Language field when none is known (Cohere wants "auto"). */
    defaultLanguage?: string;
    /** More form fields (Cohere: transcript_mode=verbatim). */
    extra?: Record<string, string>;
    /** On a 400 (a router / provider that rejects an optional field) retry once with the bare form. */
    simplifyOn400?: boolean;
  }
): Promise<ModelTranscript> {
  const f = input.fetchFn || fetch;
  const LIMIT = 24 * 1024 * 1024;
  let pieces: Array<{ wav: Buffer; offsetSec: number; mime: string; name: string }>;
  if (input.audio.length <= LIMIT) {
    pieces = [{ wav: input.audio, offsetSec: 0, mime: input.mimeType, name: input.fileName || 'audio.wav' }];
  } else {
    const chunks = wavTo16kMonoChunks(input.audio, LIMIT);
    if (!chunks) throw new Error('This audio is over Groq’s 25 MB limit and is not a WAV the server can shrink. Use the default Gemini model for it.');
    pieces = chunks.map((c, i) => ({ wav: c.wav, offsetSec: c.offsetSec, mime: 'audio/wav', name: `part${i + 1}.wav` }));
  }
  const prompt = api.prompt === false ? '' : input.prompt !== undefined ? input.prompt.slice(0, 900) : buildWhisperPrompt({ title: input.title, artist: input.artist, officialLyrics: input.officialLyrics });
  const granularities = api.granularities || ['word', 'segment'];
  const merged: ModelTranscript = { model: api.tag, text: '', words: [], segments: [] };
  for (const p of pieces) {
    const json = await withTimeout(
      async (signal) => {
        let sendLang = toIso639_1(input.language);
        let droppedLang = false;
        let bare = false;
        for (let attempt = 0; ; attempt++) {
          const form = new FormData();
          form.append('file', new Blob([new Uint8Array(p.wav)], { type: p.mime }), p.name);
          form.append('model', api.model);
          form.append('response_format', 'verbose_json');
          for (const g of bare ? (['word'] as const) : granularities) form.append('timestamp_granularities[]', g);
          if (!bare) form.append('temperature', '0');
          if (prompt && !bare) form.append('prompt', prompt);
          if (sendLang) form.append('language', sendLang);
          else if (api.defaultLanguage) form.append('language', api.defaultLanguage);
          if (!bare) for (const [k, v] of Object.entries(api.extra || {})) form.append(k, v);
          const resp = await f(api.url, { method: 'POST', headers: input.apiKey ? { Authorization: `Bearer ${input.apiKey}` } : {}, body: form, signal });
          // a quick retry for a burst limit only; a used-up free quota goes straight to the next model
          if (resp.status === 429 && attempt < 2 && (Number(resp.headers.get('retry-after')) || 3) <= 15) {
            const ra = Number(resp.headers.get('retry-after')) || 3;
            await new Promise((r) => setTimeout(r, Math.min(15, ra) * 1000));
            continue;
          }
          if (!resp.ok) {
            const err = await readError(resp, api.label);
            if (resp.status === 400 && sendLang && !droppedLang && /unsupported language|invalid.*language/i.test(err.message)) {
              sendLang = '';
              droppedLang = true;
              continue;
            }
            if (resp.status === 400 && api.simplifyOn400 && !bare) {
              bare = true;
              continue;
            }
            throw err;
          }
          return resp.json();
        }
      },
      120_000,
      api.label,
      input.signal
    );
    const t = parseGroqVerbose(json);
    merged.text = [merged.text, t.text].filter(Boolean).join('\n');
    merged.language = merged.language || t.language;
    merged.words.push(...t.words.map((w) => ({ ...w, start: w.start + p.offsetSec, end: w.end + p.offsetSec })));
    merged.segments.push(...t.segments.map((s) => ({ ...s, start: s.start + p.offsetSec, end: s.end + p.offsetSec })));
  }
  if (merged.words.length === 0) throw new Error(`${api.label} returned no word timestamps.`);
  return merged;
}

/* ------------------------------------ WhisperX (Replicate) ----------------------------------- */

let whisperxVersion: { at: number; id: string } | null = null;

/** The model's latest version (REPLICATE_WHISPERX_VERSION overrides). */
export async function replicateWhisperxVersion(f: FetchLike, token: string): Promise<string> {
  const pinned = String(process.env.REPLICATE_WHISPERX_VERSION || '').trim();
  if (pinned) return pinned;
  if (whisperxVersion && Date.now() - whisperxVersion.at < 6 * 3600_000) return whisperxVersion.id;
  const resp = await f('https://api.replicate.com/v1/models/victor-upmeet/whisperx', { headers: { Authorization: `Bearer ${token}` } });
  if (!resp.ok) throw await readError(resp, 'Replicate (model info)');
  const j = (await resp.json()) as { latest_version?: { id?: string } };
  const id = j.latest_version?.id;
  if (!id) throw new Error('Replicate did not say which WhisperX version to run.');
  whisperxVersion = { at: Date.now(), id };
  return id;
}

const replicateBillingCooldown = new Map<string, number>();
const replicateSerialQueue = new Map<string, Promise<unknown>>();

export function resetReplicateCooldown(): void {
  replicateBillingCooldown.clear();
  replicateSerialQueue.clear();
}

function isReplicateBillingError(err: unknown): boolean {
  const status = (err as { status?: number } | null)?.status;
  const msg = err instanceof Error ? err.message : String(err);
  return status === 402 || /insufficient credit|billing|payment required/i.test(msg);
}

/** Runs one Replicate job at a time per token so burst=1 free tiers don't trip HTTP 429. */
function runReplicateSerial<T>(token: string, fn: () => Promise<T>): Promise<T> {
  const prev = replicateSerialQueue.get(token) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  replicateSerialQueue.set(token, next);
  return next.finally(() => {
    if (replicateSerialQueue.get(token) === next) replicateSerialQueue.delete(token);
  });
}

/** victor-upmeet/whisperx on Replicate with align_output=true (word timestamps by forced alignment). */
export async function transcribeWhisperx(input: TranscribeInput & { apiKey: string; pollMs?: number; maxWaitMs?: number }): Promise<ModelTranscript> {
  const pausedUntil = replicateBillingCooldown.get(input.apiKey) || 0;
  if (!input.fetchFn && pausedUntil > Date.now()) {
    const err = new Error('Replicate (WhisperX): skipped — account has insufficient credit (add billing credit on Replicate to re-enable).') as Error & { status?: number };
    err.status = 402;
    throw err;
  }

  return runReplicateSerial(input.apiKey, async () => {
    const pausedInside = replicateBillingCooldown.get(input.apiKey) || 0;
    if (!input.fetchFn && pausedInside > Date.now()) {
      const err = new Error('Replicate (WhisperX): skipped — account has insufficient credit (add billing credit on Replicate to re-enable).') as Error & { status?: number };
      err.status = 402;
      throw err;
    }

    const f = input.fetchFn || fetch;
    const auth = { Authorization: `Bearer ${input.apiKey}` };
    try {
      const version = await replicateWhisperxVersion(f, input.apiKey);
      // 1) upload the audio to Replicate's file store (100 MB limit)
      const form = new FormData();
      form.append('content', new Blob([new Uint8Array(input.audio)], { type: input.mimeType }), input.fileName || 'audio.wav');
      const up = await f('https://api.replicate.com/v1/files', { method: 'POST', headers: auth, body: form });
      if (!up.ok) throw await readError(up, 'Replicate (upload)');
      const upJ = (await up.json()) as { urls?: { get?: string } };
      const fileUrl = upJ.urls?.get;
      if (!fileUrl) throw new Error('Replicate did not return a URL for the uploaded audio.');
      // 2) start the prediction (retry once on HTTP 429 burst throttling)
      const prompt = buildWhisperPrompt({ title: input.title, artist: input.artist, officialLyrics: input.officialLyrics });
      const lang = shortLang(input.language);
      const createBody = JSON.stringify({
        version,
        input: { audio_file: fileUrl, align_output: true, batch_size: 32, temperature: 0, ...(prompt ? { initial_prompt: prompt } : {}), ...(lang ? { language: lang } : {}) },
      });
      let create: Response | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        create = await f('https://api.replicate.com/v1/predictions', {
          method: 'POST',
          headers: { ...auth, 'Content-Type': 'application/json', Prefer: 'wait=55' },
          body: createBody,
        });
        if (create.status === 429 && attempt === 0) {
          const retrySec = Math.max(2, Math.min(12, Number(create.headers.get('retry-after')) || 10));
          await new Promise((r) => setTimeout(r, retrySec * 1000));
          if (input.signal?.aborted) throw new Error('Cancelled');
          continue;
        }
        break;
      }
      if (!create || !create.ok) throw await readError(create!, 'Replicate (WhisperX)');
      let pred = (await create.json()) as { id?: string; status?: string; output?: unknown; error?: unknown; urls?: { get?: string } };
      // 3) poll until done
      const deadline = Date.now() + (input.maxWaitMs ?? 240_000);
      while (pred.status !== 'succeeded') {
        if (pred.status === 'failed' || pred.status === 'canceled') throw new Error(`WhisperX on Replicate ${pred.status}: ${String(pred.error || '').slice(0, 200)}`);
        if (Date.now() > deadline) throw new Error('WhisperX on Replicate took too long (still running).');
        if (input.signal?.aborted) throw new Error('Cancelled');
        await new Promise((r) => setTimeout(r, input.pollMs ?? 2000));
        const url = pred.urls?.get || (pred.id ? `https://api.replicate.com/v1/predictions/${pred.id}` : '');
        if (!url) throw new Error('Replicate gave no prediction URL to check.');
        const g = await f(url, { headers: auth });
        if (!g.ok) throw await readError(g, 'Replicate (status)');
        pred = await g.json();
      }
      const t = parseWhisperxOutput(pred.output);
      if (t.words.length === 0) throw new Error('WhisperX returned no words.');
      return t;
    } catch (err) {
      if (!input.fetchFn && isReplicateBillingError(err)) {
        // Pause Replicate calls for 30 min so subsequent sync passes fall back silently & instantly
        replicateBillingCooldown.set(input.apiKey, Date.now() + 30 * 60_000);
      }
      throw err;
    }
  });
}

/* ------------------------- Free extra listeners (2026-12-23, not Gemini) ------------------------- */

const cleanWord = (t: unknown) => String(t ?? '').replace(/\s+/g, ' ').trim();
const asTranscript = (tag: string, words: Array<{ text: string; start: number; end: number; confidence?: number }>, language?: string): ModelTranscript => {
  const ws = words.filter((w) => w.text && Number.isFinite(w.start) && Number.isFinite(w.end)).map((w) => ({ ...w, end: Math.max(w.end, w.start + 0.05) }));
  return { model: tag, text: ws.map((w) => w.text).join(' '), words: ws, segments: [], language };
};

/** OVH AI Endpoints Whisper large-v3: free, no key (anonymous, about 2 requests a minute per IP). */
export async function transcribeOvhWhisper(input: TranscribeInput & { apiKey?: string }): Promise<ModelTranscript> {
  return transcribeOpenAiWhisper(
    { ...input, apiKey: input.apiKey || '' },
    { url: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/audio/transcriptions', model: 'whisper-large-v3', label: 'OVH Whisper', tag: 'ovh-whisper' }
  );
}

/** Deepgram Nova-3 (free $200 credit, no card): word timestamps, song words as key terms. */
export async function transcribeDeepgram(input: TranscribeInput & { apiKey: string }): Promise<ModelTranscript> {
  const f = input.fetchFn || fetch;
  const q = new URLSearchParams({ model: 'nova-3', smart_format: 'true', punctuate: 'true' });
  const lang = shortLang(input.language);
  if (lang) q.set('language', lang);
  else q.set('detect_language', 'true');
  for (const t of buildCustomVocabulary({ title: input.title, artist: input.artist, officialLyrics: input.officialLyrics }, 40)) if (/^[\p{L}\p{N}' -]{2,40}$/u.test(t)) q.append('keyterm', t);
  const json = (await withTimeout(
    async (signal) => {
      const resp = await f(`https://api.deepgram.com/v1/listen?${q.toString()}`, {
        method: 'POST',
        headers: { Authorization: `Token ${input.apiKey}`, 'Content-Type': input.mimeType || 'audio/wav' },
        body: new Uint8Array(input.audio),
        signal,
      });
      if (!resp.ok) throw await readError(resp, 'Deepgram');
      return resp.json();
    },
    120_000,
    'Deepgram',
    input.signal
  )) as { results?: { channels?: Array<{ detected_language?: string; alternatives?: Array<{ words?: Array<{ word?: string; punctuated_word?: string; start?: number; end?: number; confidence?: number }> }> }> } };
  const ch = json.results?.channels?.[0];
  const words = (ch?.alternatives?.[0]?.words || []).map((w) => ({ text: cleanWord(w.punctuated_word || w.word), start: Number(w.start), end: Number(w.end), confidence: w.confidence }));
  const t = asTranscript('deepgram', words, ch?.detected_language);
  if (!t.words.length) throw new Error('Deepgram returned no words.');
  return t;
}

/** ElevenLabs Scribe (free monthly allowance): word timestamps, strong on sung vocals. */
export async function transcribeElevenLabs(input: TranscribeInput & { apiKey: string }): Promise<ModelTranscript> {
  const f = input.fetchFn || fetch;
  const run = async (model: string) =>
    withTimeout(
      async (signal) => {
        const form = new FormData();
        form.append('model_id', model);
        form.append('file', new Blob([new Uint8Array(input.audio)], { type: input.mimeType || 'audio/wav' }), input.fileName || 'audio.wav');
        form.append('timestamps_granularity', 'word');
        form.append('tag_audio_events', 'false');
        const lang = shortLang(input.language);
        if (lang) form.append('language_code', lang);
        const resp = await f('https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': input.apiKey }, body: form, signal });
        if (!resp.ok) throw await readError(resp, 'ElevenLabs Scribe');
        return resp.json();
      },
      150_000,
      'ElevenLabs Scribe',
      input.signal
    );
  let json: { language_code?: string; words?: Array<{ text?: string; start?: number; end?: number; type?: string; logprob?: number }> };
  try {
    json = (await run('scribe_v2')) as typeof json;
  } catch (err) {
    if ((err as { status?: number }).status === 400 || (err as { status?: number }).status === 422) json = (await run('scribe_v1')) as typeof json;
    else throw err;
  }
  const words = (json.words || []).filter((w) => (w.type || 'word') === 'word').map((w) => ({ text: cleanWord(w.text), start: Number(w.start), end: Number(w.end) }));
  const t = asTranscript('elevenlabs-scribe', words, json.language_code);
  if (!t.words.length) throw new Error('ElevenLabs Scribe returned no words.');
  return t;
}

/** AssemblyAI (free $50 credit, no card): upload, start, poll; word timestamps in ms. */
export async function transcribeAssemblyAi(input: TranscribeInput & { apiKey: string; pollMs?: number }): Promise<ModelTranscript> {
  const f = input.fetchFn || fetch;
  const base = 'https://api.assemblyai.com/v2';
  return withTimeout(
    async (signal) => {
      const up = await f(`${base}/upload`, { method: 'POST', headers: { authorization: input.apiKey, 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(input.audio), signal });
      if (!up.ok) throw await readError(up, 'AssemblyAI upload');
      const { upload_url } = (await up.json()) as { upload_url?: string };
      if (!upload_url) throw new Error('AssemblyAI did not accept the audio.');
      const lang = shortLang(input.language);
      const vocab = buildCustomVocabulary({ title: input.title, artist: input.artist, officialLyrics: input.officialLyrics }, 100).filter((t) => t.length <= 6 * 8);
      const start = await f(`${base}/transcript`, {
        method: 'POST',
        headers: { authorization: input.apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ audio_url: upload_url, punctuate: true, format_text: true, ...(lang ? { language_code: lang } : { language_detection: true }), ...(vocab.length ? { word_boost: vocab.slice(0, 100) } : {}) }),
        signal,
      });
      if (!start.ok) throw await readError(start, 'AssemblyAI');
      const { id } = (await start.json()) as { id?: string };
      if (!id) throw new Error('AssemblyAI did not start the transcript.');
      for (;;) {
        await new Promise((r) => setTimeout(r, input.pollMs ?? 2500));
        const r = await f(`${base}/transcript/${id}`, { headers: { authorization: input.apiKey }, signal });
        if (!r.ok) throw await readError(r, 'AssemblyAI');
        const j = (await r.json()) as { status?: string; error?: string; language_code?: string; words?: Array<{ text?: string; start?: number; end?: number; confidence?: number }> };
        if (j.status === 'error') throw new Error(`AssemblyAI: ${String(j.error || 'failed').slice(0, 200)}`);
        if (j.status === 'completed') {
          const t = asTranscript('assemblyai', (j.words || []).map((w) => ({ text: cleanWord(w.text), start: Number(w.start) / 1000, end: Number(w.end) / 1000, confidence: w.confidence })), j.language_code);
          if (!t.words.length) throw new Error('AssemblyAI returned no words.');
          return t;
        }
      }
    },
    180_000,
    'AssemblyAI',
    input.signal
  );
}
