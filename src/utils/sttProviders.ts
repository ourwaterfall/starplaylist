/**
 * Every free transcription / song-finding source the app knows (2026-12-26, the user: "add every
 * completely free transcribe model that finds song names, generates lyrics, timing and accuracy -
 * all the words, no missing words").
 *
 * One registry for the "Models" list in Settings → Transcription, the ensemble (sttEnsemble.ts),
 * the browser adapters (sttAdapters.ts) and the server routes. Each entry says honestly what was
 * checked live on 2026-12-26 (`verified`), what it needs (`setup`) and its free limit.
 *
 * Pure: no DOM / Node APIs.
 */

import type { KeylessSttId } from './keylessStt.ts';

export type SttCategory = 'asr' | 'separation' | 'songid' | 'lyrics';

/** Where the call is made from. */
export type SttRunsOn = 'server' | 'worker' | 'browser' | 'device';

/**
 * none     - works with no setup at all
 * key      - needs the user's own free key (Settings → API keys); off until it is set
 * redeploy - needs the Cloudflare Worker redeployed with the new worker-stt.js (no key)
 */
export type SttSetup = 'none' | 'key' | 'redeploy';

/**
 * live     - answered a real call with the test song on 2026-12-26
 * api      - its API answered (endpoint + parameters read live) but the run itself was refused from
 *            the test machine's shared IP (ZeroGPU / per-IP quota); a home connection gets its own quota
 * docs     - written from the provider's documentation (no key to test with)
 */
export type SttVerified = 'live' | 'api' | 'docs';

export type AsrProviderId =
  | 'gemini'
  | 'cf-whisper-turbo'
  | 'cf-nova-3'
  | 'cf-whisper'
  | 'ovh-whisper-turbo'
  | 'ovh-whisper-v3'
  | 'hf-qwen3-asr-demo'
  | 'hf-qwen3-asr'
  | 'hf-whisper-large-v3'
  | 'hf-openai-whisper'
  | 'hf-fast-whisper-turbo'
  | 'hf-crisper-whisper-2'
  | 'hf-parakeet-v3'
  | 'hf-granite-speech'
  | 'hf-sensevoice'
  | 'hf-moonshine'
  | 'local-whisper'
  | 'groq-whisper'
  | 'groq-whisper-turbo'
  | 'deepgram'
  | 'assemblyai'
  | 'elevenlabs-scribe'
  | 'cohere-transcribe'
  | 'mistral-voxtral'
  | 'gladia'
  | 'speechmatics'
  | KeylessSttId;

export type SeparationId = 'sep-spleeter' | 'sep-bs-roformer' | 'sep-bandpass';
export type SongIdSourceId = 'shazam' | 'netease-lyric-search' | 'lrclib-search' | 'itunes' | 'deezer' | 'musicbrainz' | 'genius' | 'gemini-id' | 'filename';
export type LyricsSourceId = 'lrclib' | 'netease' | 'kugou' | 'qq' | 'lyrics-ovh' | 'genius-lyrics' | 'megalobiz' | 'lyricsplus' | 'lrcmux-deezer' | 'music-utils' | 'popcat' | 'amll' | 'betterlyrics';
export type FreeSourceId = AsrProviderId | SeparationId | SongIdSourceId | LyricsSourceId;

export interface FreeSourceInfo {
  id: FreeSourceId;
  category: SttCategory;
  label: string;
  /** One short line: what it is and its free limit. */
  detail: string;
  runsOn: SttRunsOn;
  setup: SttSetup;
  /** Env / Settings key name when setup is 'key'. */
  keyName?: string;
  verified: SttVerified;
  /** ASR: gives a time for every word (else words are spread over the line). */
  wordTimes?: boolean;
  /** ASR: vote weight in the ensemble (1 = a good Whisper). */
  weight?: number;
  /** ASR: timing trust in the ensemble (acoustic word-timestamp models > free-form LLM JSON). */
  timeWeight?: number;
  /** Hugging Face Space id for Gradio sources. */
  space?: string;
  /** Default on (every no-setup source is on; keyed ones turn on once their key is set). */
  defaultOn: boolean;
}

const asr = (x: Omit<FreeSourceInfo, 'category'>): FreeSourceInfo => ({ ...x, category: 'asr' });

/** In default ladder order: the first available ones run side by side, the rest are fallbacks. */
export const FREE_SOURCES: FreeSourceInfo[] = [
  /* ---------------------------------- speech to text ---------------------------------- */
  asr({ id: 'gemini', label: 'Gemini (free models, rotating)', detail: 'Best at sung words. The server picks the free Flash-Lite / Flash models from models.list and rotates them on 429 so each one’s free daily quota is used', runsOn: 'server', setup: 'none', verified: 'docs', wordTimes: true, weight: 1.25, timeWeight: 0.55, defaultOn: true }),
  asr({ id: 'cf-whisper-turbo', label: 'Whisper large-v3-turbo (Cloudflare)', detail: 'The app’s Worker, Workers AI free 10,000 neurons a day (~ several hundred song windows); word timestamps', runsOn: 'worker', setup: 'none', verified: 'live', wordTimes: true, weight: 1, timeWeight: 1.15, defaultOn: true }),
  asr({ id: 'cf-nova-3', label: 'Deepgram Nova-3 (Cloudflare)', detail: 'Through the same Worker (shares the 10,000 free neurons a day, ~473 neurons per audio minute); word timestamps + confidence', runsOn: 'worker', setup: 'redeploy', verified: 'docs', wordTimes: true, weight: 1, timeWeight: 1.2, defaultOn: true }),
  asr({ id: 'hf-cohere-transcribe', label: 'Cohere Transcribe (Hugging Face, CPU)', detail: 'CohereLabs/cohere-transcribe-03-2026 Space, no key, called by the app’s server; ~2 s a window; text only (timing from the other models)', runsOn: 'server', setup: 'none', verified: 'live', wordTimes: false, weight: 1.05, defaultOn: true }),
  asr({ id: 'ovh-whisper-turbo', label: 'Whisper large-v3-turbo (OVH)', detail: 'No key, no sign-up; 2 requests a minute per IP (called from your browser, so the limit is yours)', runsOn: 'browser', setup: 'none', verified: 'api', wordTimes: true, weight: 1, timeWeight: 1.15, defaultOn: true }),
  asr({ id: 'ovh-whisper-v3', label: 'Whisper large-v3 (OVH)', detail: 'No key; its own 2 a minute per IP on top of turbo', runsOn: 'browser', setup: 'none', verified: 'api', wordTimes: true, weight: 1, timeWeight: 1.2, defaultOn: true }),
  asr({ id: 'hf-qwen3-asr-demo', label: 'Qwen3-ASR (Hugging Face demo)', detail: 'Qwen/Qwen3-ASR-Demo Space, no key, CPU queue; text only (timing from the other models)', runsOn: 'browser', setup: 'none', verified: 'live', wordTimes: false, weight: 0.95, space: 'Qwen/Qwen3-ASR-Demo', defaultOn: true }),
  asr({ id: 'nv-nemotron-karaoke', label: 'NVIDIA Nemotron karaoke (word timing)', detail: 'nvidia/nemotron-transcribe demo, no key: separates the vocals (Demucs) and times every word; slow (~40-60 s a window, CPU), 45 s max', runsOn: 'server', setup: 'none', verified: 'live', wordTimes: true, weight: 1.05, timeWeight: 1.2, defaultOn: true }),
  asr({ id: 'hf-onnx-parakeet-v2', label: 'NVIDIA Parakeet TDT v2 (ONNX, Hugging Face CPU)', detail: 'istupakov/onnx-asr Space, no key, server-side; English; text only', runsOn: 'server', setup: 'none', verified: 'live', wordTimes: false, weight: 0.95, defaultOn: true }),
  asr({ id: 'hf-music-to-lyrics', label: 'Music-To-Lyrics (Demucs + Whisper, Hugging Face)', detail: 'fffiloni/Music-To-Lyrics Space on a T4, no key: isolates the vocals itself, then Whisper; ~20 s a window; text only', runsOn: 'server', setup: 'none', verified: 'live', wordTimes: false, weight: 1, defaultOn: true }),
  asr({ id: 'k2-cohere-nano', label: 'Cohere Transcribe 2.0 nano (k2-fsa, CPU)', detail: 'k2-fsa/automatic-speech-recognition Space (sherpa-onnx), no key, server-side; 14 languages; text only', runsOn: 'server', setup: 'none', verified: 'live', wordTimes: false, weight: 0.95, defaultOn: true }),
  asr({ id: 'hf-fun-asr-nano', label: 'Fun-ASR-Nano (Hugging Face, CPU)', detail: 'FunAudioLLM/Fun-ASR-Nano Space, no key, server-side; ~3-12 s; text only', runsOn: 'server', setup: 'none', verified: 'live', wordTimes: false, weight: 0.8, defaultOn: true }),
  asr({ id: 'k2-qwen3-asr', label: 'Qwen3-ASR 0.6B (k2-fsa, CPU)', detail: 'Same k2-fsa Space, sherpa-onnx Qwen3-ASR int8; 52 languages; text only', runsOn: 'server', setup: 'none', verified: 'live', wordTimes: false, weight: 0.85, defaultOn: true }),
  asr({ id: 'hf-onnx-canary-v2', label: 'NVIDIA Canary 1B v2 (ONNX, Hugging Face CPU)', detail: 'Same onnx-asr call as Parakeet v2 (one request feeds both); text only; looser on songs', runsOn: 'server', setup: 'none', verified: 'live', wordTimes: false, weight: 0.6, defaultOn: true }),
  asr({ id: 'hf-fun-asr-mlt', label: 'Fun-ASR-MLT-Nano (Hugging Face, CPU)', detail: 'Fun-ASR-Nano Space, 31-language model; ~20 s; text only', runsOn: 'server', setup: 'none', verified: 'live', wordTimes: false, weight: 0.6, defaultOn: true }),
  asr({ id: 'hf-crisper-whisper-2', label: 'CrisperWhisper 2 turbo (Hugging Face)', detail: 'Verbatim Whisper with word timestamps; free ZeroGPU minutes per visitor a day', runsOn: 'browser', setup: 'none', verified: 'api', wordTimes: true, weight: 1, timeWeight: 1.2, space: 'hugging-apps/crisper-whisper-2-turbo', defaultOn: true }),
  asr({ id: 'hf-whisper-large-v3', label: 'Whisper large-v3 (Hugging Face)', detail: 'hf-audio/whisper-large-v3 Space; free ZeroGPU minutes per visitor a day; text only', runsOn: 'browser', setup: 'none', verified: 'api', wordTimes: false, weight: 1, space: 'hf-audio/whisper-large-v3', defaultOn: true }),
  asr({ id: 'hf-qwen3-asr', label: 'Qwen3-ASR + timestamps (Hugging Face)', detail: 'Qwen/Qwen3-ASR Space with its forced-aligner timestamps; free ZeroGPU minutes', runsOn: 'browser', setup: 'none', verified: 'api', wordTimes: true, weight: 0.95, timeWeight: 1.25, space: 'Qwen/Qwen3-ASR', defaultOn: true }),
  asr({ id: 'hf-fast-whisper-turbo', label: 'Whisper turbo (Hugging Face)', detail: 'mrfakename/fast-whisper-turbo Space; free ZeroGPU minutes; text only', runsOn: 'browser', setup: 'none', verified: 'api', wordTimes: false, weight: 0.9, space: 'mrfakename/fast-whisper-turbo', defaultOn: true }),
  asr({ id: 'hf-openai-whisper', label: 'OpenAI Whisper (Hugging Face)', detail: 'openai/whisper Space; free ZeroGPU minutes; text only', runsOn: 'browser', setup: 'none', verified: 'api', wordTimes: false, weight: 0.9, space: 'openai/whisper', defaultOn: true }),
  asr({ id: 'hf-parakeet-v3', label: 'NVIDIA Parakeet TDT v3 (Hugging Face)', detail: 'nvidia/parakeet-tdt-0.6b-v3 Space; free ZeroGPU minutes; text', runsOn: 'browser', setup: 'none', verified: 'api', wordTimes: false, weight: 0.75, space: 'nvidia/parakeet-tdt-0.6b-v3', defaultOn: true }),
  asr({ id: 'hf-granite-speech', label: 'IBM Granite Speech (Hugging Face)', detail: 'ibm-granite/granite-speech Space; free ZeroGPU minutes; text', runsOn: 'browser', setup: 'none', verified: 'api', wordTimes: false, weight: 0.7, space: 'ibm-granite/granite-speech', defaultOn: true }),
  asr({ id: 'cf-whisper', label: 'Whisper (Cloudflare, original)', detail: 'Older @cf/openai/whisper on the Worker: word timestamps but loops on music, so it only votes lightly', runsOn: 'worker', setup: 'none', verified: 'live', wordTimes: true, weight: 0.55, timeWeight: 0.75, defaultOn: true }),
  asr({ id: 'hf-sensevoice', label: 'SenseVoice (Hugging Face, CPU)', detail: 'FunAudioLLM/SenseVoice CPU endpoint, no key; text only; weak on English songs', runsOn: 'browser', setup: 'none', verified: 'live', wordTimes: false, weight: 0.45, space: 'FunAudioLLM/SenseVoice', defaultOn: true }),
  asr({ id: 'hf-moonshine', label: 'Moonshine (Hugging Face)', detail: 'mrfakename/Moonshine Space; tiny English model; free ZeroGPU minutes; text only', runsOn: 'browser', setup: 'none', verified: 'api', wordTimes: false, weight: 0.4, space: 'mrfakename/Moonshine', defaultOn: true }),
  asr({ id: 'local-whisper', label: 'Whisper on this device', detail: 'No limit, no network; slower; the size is picked under On-device model', runsOn: 'device', setup: 'none', verified: 'live', wordTimes: true, weight: 0.8, timeWeight: 0.95, defaultOn: true }),
  asr({ id: 'groq-whisper', label: 'Groq Whisper large-v3', detail: 'Free Groq key (daily request and audio-hour limits)', runsOn: 'server', setup: 'key', keyName: 'GROQ_API_KEY', verified: 'docs', wordTimes: true, weight: 1.05, timeWeight: 1.25, defaultOn: true }),
  asr({ id: 'groq-whisper-turbo', label: 'Groq Whisper large-v3-turbo', detail: 'Same free Groq key, its own limit', runsOn: 'server', setup: 'key', keyName: 'GROQ_API_KEY', verified: 'docs', wordTimes: true, weight: 1, timeWeight: 1.15, defaultOn: true }),
  asr({ id: 'elevenlabs-scribe', label: 'ElevenLabs Scribe', detail: 'Free plan key (monthly minutes); very good on sung vocals', runsOn: 'server', setup: 'key', keyName: 'ELEVENLABS_API_KEY', verified: 'docs', wordTimes: true, weight: 1.1, timeWeight: 1.25, defaultOn: true }),
  asr({ id: 'deepgram', label: 'Deepgram Nova-3 (own key)', detail: 'Free $200 credit, no card', runsOn: 'server', setup: 'key', keyName: 'DEEPGRAM_API_KEY', verified: 'docs', wordTimes: true, weight: 1, timeWeight: 1.2, defaultOn: true }),
  asr({ id: 'assemblyai', label: 'AssemblyAI', detail: 'Free $50 credit, no card', runsOn: 'server', setup: 'key', keyName: 'ASSEMBLYAI_API_KEY', verified: 'docs', wordTimes: true, weight: 1, timeWeight: 1.15, defaultOn: true }),
  asr({ id: 'cohere-transcribe', label: 'Cohere Transcribe', detail: 'Free trial key: 20 a minute, 1,000 a month (not for commercial use)', runsOn: 'server', setup: 'key', keyName: 'COHERE_API_KEY', verified: 'docs', wordTimes: true, weight: 1, timeWeight: 1.25, defaultOn: true }),
  asr({ id: 'mistral-voxtral', label: 'Mistral Voxtral', detail: 'Free Mistral “Experiment” plan key; segment timestamps', runsOn: 'server', setup: 'key', keyName: 'MISTRAL_API_KEY', verified: 'docs', wordTimes: false, weight: 1, defaultOn: true }),
  asr({ id: 'gladia', label: 'Gladia', detail: 'Free plan key (10 h a month); word timestamps', runsOn: 'server', setup: 'key', keyName: 'GLADIA_API_KEY', verified: 'docs', wordTimes: true, weight: 1, timeWeight: 1.15, defaultOn: true }),
  asr({ id: 'speechmatics', label: 'Speechmatics', detail: 'Free plan key (8 h a month); word timestamps', runsOn: 'server', setup: 'key', keyName: 'SPEECHMATICS_API_KEY', verified: 'docs', wordTimes: true, weight: 1, timeWeight: 1.15, defaultOn: true }),

  /* ---------------------------------- vocal isolation ---------------------------------- */
  { id: 'sep-spleeter', category: 'separation', label: 'Vocal isolation (Spleeter, Hugging Face CPU)', detail: 'csukuangfj/music-source-separation Space, no key, ~3 s for a 13 s clip; the models then hear the voice without the beat', runsOn: 'browser', setup: 'none', verified: 'live', space: 'csukuangfj/music-source-separation', defaultOn: true },
  { id: 'sep-bs-roformer', category: 'separation', label: 'Vocal isolation (BS-RoFormer, Hugging Face)', detail: 'Best-quality separator; free ZeroGPU minutes per visitor', runsOn: 'browser', setup: 'none', verified: 'api', space: 'hugging-apps/bs-roformer-leap-audio-separator', defaultOn: false },
  { id: 'sep-bandpass', category: 'separation', label: 'Voice band-pass (on device)', detail: 'Always available: keeps the voice frequencies when no separator answers', runsOn: 'device', setup: 'none', verified: 'live', defaultOn: true },

  /* ---------------------------------- song identification ---------------------------------- */
  { id: 'shazam', category: 'songid', label: 'Shazam (audio fingerprint)', detail: 'Fingerprint made in the app, matched by the server; no key', runsOn: 'server', setup: 'none', verified: 'live', defaultOn: true },
  { id: 'netease-lyric-search', category: 'songid', label: 'NetEase lyric search', detail: 'Finds the song from the words heard (lyric full-text search), no key', runsOn: 'server', setup: 'none', verified: 'live', defaultOn: true },
  { id: 'lrclib-search', category: 'songid', label: 'LRCLIB search', detail: 'Name / heard-words search, no key', runsOn: 'server', setup: 'none', verified: 'live', defaultOn: true },
  { id: 'itunes', category: 'songid', label: 'iTunes Search', detail: 'Name search (title, artist, length, cover), no key', runsOn: 'server', setup: 'none', verified: 'live', defaultOn: true },
  { id: 'deezer', category: 'songid', label: 'Deezer search', detail: 'Name search, no key', runsOn: 'server', setup: 'none', verified: 'live', defaultOn: true },
  { id: 'musicbrainz', category: 'songid', label: 'MusicBrainz', detail: 'Open music database, 1 request a second', runsOn: 'server', setup: 'none', verified: 'live', defaultOn: true },
  { id: 'genius', category: 'songid', label: 'Genius', detail: 'Lyric / name search (existing provider)', runsOn: 'server', setup: 'none', verified: 'docs', defaultOn: true },
  { id: 'gemini-id', category: 'songid', label: 'Gemini (listens + web search)', detail: 'The existing find-song agent', runsOn: 'server', setup: 'none', verified: 'docs', defaultOn: true },
  { id: 'filename', category: 'songid', label: 'File name / tags', detail: '“Artist - Title” in the file name', runsOn: 'device', setup: 'none', verified: 'live', defaultOn: true },

  /* ---------------------------------- lyrics ---------------------------------- */
  { id: 'lrclib', category: 'lyrics', label: 'LRCLIB', detail: 'Synced (LRC) and plain lyrics, no key', runsOn: 'server', setup: 'none', verified: 'live', defaultOn: true },
  { id: 'netease', category: 'lyrics', label: 'NetEase Cloud Music', detail: 'Synced LRC, no key', runsOn: 'server', setup: 'none', verified: 'live', defaultOn: true },
  { id: 'kugou', category: 'lyrics', label: 'Kugou', detail: 'Synced LRC, no key', runsOn: 'server', setup: 'none', verified: 'live', defaultOn: true },
  { id: 'qq', category: 'lyrics', label: 'QQ Music', detail: 'Synced LRC, no key', runsOn: 'server', setup: 'none', verified: 'live', defaultOn: true },
  { id: 'lyrics-ovh', category: 'lyrics', label: 'lyrics.ovh', detail: 'Plain lyrics, no key', runsOn: 'server', setup: 'none', verified: 'live', defaultOn: true },
  { id: 'genius-lyrics', category: 'lyrics', label: 'Genius', detail: 'Plain lyrics (existing provider)', runsOn: 'server', setup: 'none', verified: 'docs', defaultOn: true },
  { id: 'megalobiz', category: 'lyrics', label: 'Megalobiz', detail: 'Official free API, no key (30 a minute per IP): hand-synced LRC', runsOn: 'server', setup: 'none', verified: 'live', defaultOn: true },
  { id: 'lyricsplus', category: 'lyrics', label: 'LyricsPlus (Apple Music timing)', detail: 'Open-source YouLy+ backend, no key: Apple Music lyrics, word-synced for most songs', runsOn: 'server', setup: 'none', verified: 'live', defaultOn: true },
  { id: 'lrcmux-deezer', category: 'lyrics', label: 'lrcmux (Deezer word sync)', detail: 'Free public aggregator, no key (60 a minute): Deezer’s word-level synced lyrics', runsOn: 'server', setup: 'none', verified: 'live', defaultOn: true },
  { id: 'music-utils', category: 'lyrics', label: 'music-utils (LRCLIB-style aggregator)', detail: 'music.gru0.dev, no key: synced lyrics gathered from LRCLIB, Kugou, NetEase, AMLL and more', runsOn: 'server', setup: 'none', verified: 'live', defaultOn: true },
  { id: 'popcat', category: 'lyrics', label: 'popcat', detail: 'Plain lyrics (YouTube Music’s lyrics), no key', runsOn: 'server', setup: 'none', verified: 'live', defaultOn: true },
  { id: 'amll', category: 'lyrics', label: 'AMLL TTML database', detail: 'Community word-synced lyrics on GitHub, found by the NetEase song id; fewer songs', runsOn: 'server', setup: 'none', verified: 'live', defaultOn: true },
  { id: 'betterlyrics', category: 'lyrics', label: 'BetterLyrics (cached songs)', detail: 'Apple TTML; keyless only for songs already in its cache', runsOn: 'server', setup: 'none', verified: 'live', defaultOn: true },
];

export const SOURCE_BY_ID: Record<string, FreeSourceInfo> = Object.fromEntries(FREE_SOURCES.map((s) => [s.id, s]));
export const ASR_SOURCES = FREE_SOURCES.filter((s) => s.category === 'asr');

export const CATEGORY_LABEL: Record<SttCategory, string> = {
  asr: 'Speech to text',
  separation: 'Vocal isolation',
  songid: 'Find the song',
  lyrics: 'Lyrics',
};

/* ---------------------------------- prefs ---------------------------------- */

export interface FreeSourcePrefs {
  /** Explicit on/off per source (missing = its default). */
  enabled: Partial<Record<FreeSourceId, boolean>>;
  /** ASR order chosen by the user (missing ids keep the default order after these). */
  order: AsrProviderId[];
  /** How many ASR models listen to each window side by side (2-4). */
  parallel: number;
}

export const DEFAULT_FREE_SOURCE_PREFS: FreeSourcePrefs = { enabled: {}, order: [], parallel: 3 };

export function normalizeFreeSourcePrefs(raw: unknown): FreeSourcePrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<FreeSourcePrefs>;
  const enabled: Partial<Record<FreeSourceId, boolean>> = {};
  if (r.enabled && typeof r.enabled === 'object') {
    for (const [k, v] of Object.entries(r.enabled)) if (SOURCE_BY_ID[k] && typeof v === 'boolean') enabled[k as FreeSourceId] = v;
  }
  const seen = new Set<string>();
  const order = (Array.isArray(r.order) ? r.order : []).filter((id): id is AsrProviderId => typeof id === 'string' && SOURCE_BY_ID[id]?.category === 'asr' && !seen.has(id) && Boolean(seen.add(id)));
  const parallel = Math.max(1, Math.min(4, Math.round(Number(r.parallel) || DEFAULT_FREE_SOURCE_PREFS.parallel)));
  return { enabled, order, parallel };
}

export function isSourceOn(prefs: FreeSourcePrefs, id: FreeSourceId): boolean {
  const v = prefs.enabled[id];
  return typeof v === 'boolean' ? v : Boolean(SOURCE_BY_ID[id]?.defaultOn);
}

/** ASR ids in the user's order, then the rest in registry order. */
export function orderedAsr(prefs: FreeSourcePrefs): AsrProviderId[] {
  const rest = ASR_SOURCES.map((s) => s.id as AsrProviderId).filter((id) => !prefs.order.includes(id));
  return [...prefs.order, ...rest];
}

/** Moves one ASR id up (-1) or down (+1) in the order; returns new prefs. */
export function moveAsr(prefs: FreeSourcePrefs, id: AsrProviderId, dir: -1 | 1): FreeSourcePrefs {
  const list = orderedAsr(prefs);
  const i = list.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return prefs;
  [list[i], list[j]] = [list[j], list[i]];
  return { ...prefs, order: list };
}

/* ---------------------------------- status ---------------------------------- */

export type SourceStatus = 'ready' | 'needs-key' | 'needs-redeploy' | 'busy' | 'limit' | 'off';

export const STATUS_LABEL: Record<SourceStatus, string> = {
  ready: 'ready',
  'needs-key': 'needs free key',
  'needs-redeploy': 'needs Worker update',
  busy: 'busy',
  limit: 'limit reached',
  off: 'off',
};

export interface StatusContext {
  /** Key names that are set (server env or the user's saved keys). */
  keys?: Partial<Record<string, boolean>>;
  /** Model names the Worker reports at GET (nova-3 appears after the redeploy). */
  workerModels?: ReadonlyArray<string> | null;
  /** Sources cooling down after a 429, until (ms). */
  coolUntil?: Partial<Record<string, number>>;
  /** Sources that failed (5xx / network) recently. */
  busy?: ReadonlySet<string>;
  /** On-device Whisper possible here. */
  localOk?: boolean;
  /** Sources the server cannot run (e.g. no GEMINI_API_KEY on it). */
  missing?: ReadonlySet<string>;
  now?: number;
}

const WORKER_MODEL: Partial<Record<AsrProviderId, string>> = { 'cf-whisper-turbo': 'whisper-large-v3-turbo', 'cf-whisper': 'whisper', 'cf-nova-3': 'nova-3' };

export function sourceStatus(info: FreeSourceInfo, prefs: FreeSourcePrefs, ctx: StatusContext = {}): SourceStatus {
  if (!isSourceOn(prefs, info.id)) return 'off';
  if (info.setup === 'key' && info.keyName && !ctx.keys?.[info.keyName]) return 'needs-key';
  if (ctx.missing?.has(info.id)) return 'needs-key';
  const wm = WORKER_MODEL[info.id as AsrProviderId];
  if (wm && ctx.workerModels && !ctx.workerModels.includes(wm)) return 'needs-redeploy';
  if (info.id === 'local-whisper' && ctx.localOk === false) return 'off';
  const now = ctx.now ?? Date.now();
  if ((ctx.coolUntil?.[info.id] || 0) > now) return 'limit';
  if (ctx.busy?.has(info.id)) return 'busy';
  return 'ready';
}

/** The ASR sources to use, in order, that are ready (or merely busy: they get another try). */
export function usableAsr(prefs: FreeSourcePrefs, ctx: StatusContext = {}): AsrProviderId[] {
  return orderedAsr(prefs).filter((id) => {
    const st = sourceStatus(SOURCE_BY_ID[id], prefs, ctx);
    return st === 'ready' || st === 'busy';
  });
}

/** Counts for the report / UI header: how many work with no setup, how many need a key. */
export function sourceCounts(): { noSetup: number; liveVerified: number; needKey: number; total: number } {
  return {
    noSetup: FREE_SOURCES.filter((s) => s.setup !== 'key').length,
    liveVerified: FREE_SOURCES.filter((s) => s.verified === 'live').length,
    needKey: FREE_SOURCES.filter((s) => s.setup === 'key').length,
    total: FREE_SOURCES.length,
  };
}
