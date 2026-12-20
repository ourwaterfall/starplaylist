import express from 'express';
import multer from 'multer';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { GoogleGenAI } from '@google/genai';
import {
  applyIndexedWordTimes,
  planAudioChunks,
  repairAlignedLines,
  selectChunkWordIndices,
  stitchIndexedChunks,
  tokenizeLine,
  type ChunkPlan,
  type IndexedWordTime,
} from './src/utils/syncCore.ts';
import { parseWavHeader, sliceWav } from './src/utils/wavSlice.ts';
import {
  buildLyricsSyncSnippet,
  extractStreamedLyricLines,
  parseSongHintFromFileName,
  type StreamedLyricLine,
} from './src/utils/songSearch.ts';
import { collectSongGuesses, rankLrclibCandidates } from './src/utils/lyricsAgent.ts';
import { buildModelChain, withModelFallback } from './src/utils/modelFallback.ts';
import {
  assessAlignment,
  buildAlignmentRetryNote,
  buildNumberedWordList,
  cleanTranscriptText,
  countLyricWords,
  parseModelJson,
  readVocalWindow,
  type AlignmentAssessment,
} from './src/utils/lyricsQuality.ts';
import {
  formatVideoReferenceLyrics,
  normalizeDetectedVideoLyrics,
  parseSafeFrameDataUrl,
  shouldUseVideoLyricsAsReference,
} from './src/utils/videoLyricsDetect.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Initialize Firebase Admin solely for stateless ID token verification (requires no IAM role)
let firebaseProjectId = '';
try {
  const cfgRaw = fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8');
  const cfg = JSON.parse(cfgRaw) as { projectId?: string };
  if (cfg.projectId && cfg.projectId !== 'remixed-project-id') {
    firebaseProjectId = cfg.projectId;
  }
} catch {
  // Handled cleanly if config missing
}

const adminApp = firebaseProjectId
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId: firebaseProjectId })
  : null;

const PUBLIC_MEDIA_DIR = path.resolve(__dirname, '.cadence-media');
fs.mkdirSync(PUBLIC_MEDIA_DIR, { recursive: true });
const MEDIA_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

// Shared Gemini client for structured alignment & song identification.
// Disable SDK internal 5x/60s retry backoff so our own fallback chain switches immediately
// to gemini-3.5-flash-lite on 429/503/timeout instead of stalling past proxy timeouts.
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
    timeout: 45_000,
    retryOptions: {
      attempts: 1,
    },
  },
});

// Dedicated v1beta client for gemini-3.5-transcribe (optional fast verbatim draft pass).
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
    timeout: 18_000,
    retryOptions: {
      attempts: 1,
    },
  },
});

// Model chains for lyrics work: primary model first, fast Gemini 3.5 Flash Lite immediately on
// 404/429/500/503/timeout. Stage 1 transcribe only tries gemini-3.5-transcribe so any timeout
// skips straight to direct multimodal listening with HELIUM_MODELS.
const HELIUM_MODELS = buildModelChain('gemini-helium');
const TRANSCRIBE_MODELS = ['gemini-3.5-transcribe'];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 28 * 1024 * 1024, // 28 MB max extracted audio payload
  },
});

const publicMediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 80 * 1024 * 1024, // 80 MB max shared song file
  },
});

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/ogg',
  'audio/flac',
  'audio/webm',
  'audio/x-flac',
]);

const ALLOWED_PUBLIC_MEDIA_MIMES = new Set([
  ...ALLOWED_AUDIO_MIMES,
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);

function normalizeMimeType(rawMime: string | undefined, fileName: string | undefined): string {
  const clean = (rawMime || '').split(';')[0].trim().toLowerCase();
  if (clean === 'audio/x-wav' || clean === 'audio/wave') return 'audio/wav';
  if (clean === 'audio/x-m4a' || clean === 'audio/m4a') return 'audio/mp4';
  if (clean === 'audio/x-flac') return 'audio/flac';
  if (clean === 'audio/mpeg') return 'audio/mp3';
  if (clean && ALLOWED_AUDIO_MIMES.has(clean)) return clean;

  const ext = (fileName || '').split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'wav':
      return 'audio/wav';
    case 'mp3':
      return 'audio/mp3';
    case 'm4a':
    case 'mp4':
      return 'audio/mp4';
    case 'ogg':
      return 'audio/ogg';
    case 'flac':
      return 'audio/flac';
    case 'aac':
      return 'audio/aac';
    case 'webm':
      return 'audio/webm';
    default:
      return 'audio/mp3';
  }
}

/**
 * The audio length the model hears. The client's decoded duration when it sent one; otherwise
 * the WAV header's; otherwise unknown (`known: false`): prompts then use a 180 s placeholder but
 * timing repair never clamps or drops lines against a guessed length.
 */
function resolveAudioDuration(rawClientValue: unknown, buffer: Buffer | undefined, mimeType: string): { durationSec: number; known: boolean } {
  const client = Number(rawClientValue);
  if (Number.isFinite(client) && client > 1) return { durationSec: Math.min(7200, client), known: true };
  if (buffer && mimeType === 'audio/wav') {
    const info = parseWavHeader(new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength));
    if (info && info.durationSec > 1) return { durationSec: Math.min(7200, info.durationSec), known: true };
  }
  return { durationSec: 180, known: false };
}

function normalizePublicMediaMime(rawMime: string | undefined, fileName: string | undefined): string | null {
  const clean = (rawMime || '').split(';')[0].trim().toLowerCase();
  if (clean === 'audio/x-wav' || clean === 'audio/wave') return 'audio/wav';
  if (clean === 'audio/x-m4a' || clean === 'audio/m4a') return 'audio/mp4';
  if (clean === 'audio/x-flac') return 'audio/flac';
  if (
    clean === 'audio/mp3' ||
    clean === 'audio/x-mp3' ||
    clean === 'audio/x-mpeg' ||
    clean === 'audio/mpeg3' ||
    clean === 'audio/x-mpeg-3' ||
    clean === 'audio/mpeg'
  ) {
    return 'audio/mpeg';
  }
  if (clean && ALLOWED_PUBLIC_MEDIA_MIMES.has(clean)) return clean;

  const ext = (fileName || '').split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'wav':
    case 'wave':
      return 'audio/wav';
    case 'mp3':
      return 'audio/mpeg';
    case 'm4a':
      return 'audio/mp4';
    case 'mp4':
      return clean.startsWith('video/') ? 'video/mp4' : 'audio/mp4';
    case 'mov':
      return 'video/quicktime';
    case 'ogg':
    case 'oga':
      return 'audio/ogg';
    case 'flac':
      return 'audio/flac';
    case 'aac':
      return 'audio/aac';
    case 'webm':
      return clean.startsWith('video/') ? 'video/webm' : 'audio/webm';
    default:
      return null;
  }
}

async function verifyBearerUser(req: express.Request, requireVerifiedEmail: boolean) {
  if (!adminApp) {
    throw new Error('Firebase authentication is not configured on the server.');
  }
  const authHeader = String(req.headers.authorization || '');
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match || !match[1]) {
    const err = new Error('Authentication required.') as Error & { status?: number };
    err.status = 401;
    throw err;
  }
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(match[1]);
    if (requireVerifiedEmail && decoded.email_verified !== true) {
      const err = new Error('Verified account email required.') as Error & { status?: number };
      err.status = 403;
      throw err;
    }
    return decoded;
  } catch (e) {
    if (e && typeof e === 'object' && 'status' in e) throw e;
    const err = new Error('Invalid or expired session token.') as Error & { status?: number };
    err.status = 401;
    throw err;
  }
}

const LYRICS_ALIGNMENT_SCHEMA = {
  type: 'object',
  properties: {
    title: {
      type: 'string',
      description: 'The actual song title identified from the vocals/melody/lyrics, or a fitting title if original.',
    },
    artist: {
      type: 'string',
      description: 'The actual performing artist name if recognized, otherwise "Unknown Artist".',
    },
    album: {
      type: 'string',
      description: 'Album or release name if recognized, otherwise empty string.',
    },
    genre: {
      type: 'string',
      description: 'Primary musical genre (e.g., Indie Pop, Synthwave, Hip-Hop, R&B, Folk, Rock).',
    },
    language: {
      type: 'string',
      description: 'Primary language of the lyrics (e.g., English, Spanish, Korean, Japanese).',
    },
    mood: {
      type: 'string',
      description: 'Concise 1-2 word emotional mood (e.g., Melancholic, Euphoric, Reflective, Energetic).',
    },
    bpm: {
      type: 'number',
      description: 'Estimated tempo in beats per minute (BPM), 0 if undetermined.',
    },
    isIdentified: {
      type: 'boolean',
      description: 'True only if you confidently recognize this as a known published song.',
    },
    lines: {
      type: 'array',
      description: 'Chronological, accurately timed sung lyric lines covering the entire vocal performance.',
      items: {
        type: 'object',
        properties: {
          text: {
            type: 'string',
            description: 'Exact sung lyric line with natural capitalization and minimal punctuation.',
          },
          section: {
            type: 'string',
            description: 'Musical section label such as Intro, Verse 1, Pre-Chorus, Chorus, Verse 2, Bridge, Outro.',
          },
          start: {
            type: 'number',
            description:
              'Plain seconds from the very start of THIS audio file, 2 decimals (e.g. 65.32 = 1 min 5.32 s; never minutes:seconds), when the first syllable of this line is sung.',
          },
          end: {
            type: 'number',
            description: 'Plain seconds from the start of THIS audio file, 2 decimals, when the final syllable of this line stops sounding.',
          },
          words: {
            type: 'array',
            description: 'One entry per whitespace-separated token of `text`, same order and spelling, timed inside [start, end].',
            items: {
              type: 'object',
              properties: {
                text: { type: 'string', description: 'The token exactly as written in `text`.' },
                start: { type: 'number', description: 'Plain seconds (2 decimals) when this word starts being sung.' },
                end: { type: 'number', description: 'Plain seconds (2 decimals) when this word stops being sung (later for held notes).' },
              },
              required: ['text', 'start', 'end'],
            },
          },
        },
        required: ['text', 'section', 'start', 'end', 'words'],
      },
    },
  },
  required: ['title', 'artist', 'genre', 'language', 'mood', 'bpm', 'isIdentified', 'lines'],
} as const;

function sanitizeJsonString(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('```')) {
    return trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
  }
  return trimmed;
}

function getReadableApiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|invalid api key/i.test(raw)) {
    return {
      status: 400,
      message: 'Your Gemini API key looks invalid. Please check it in Settings > Secrets.',
    };
  }
  if (/PERMISSION_DENIED|403/i.test(raw)) {
    return {
      status: 403,
      message: 'Permission denied by the Gemini API. Please verify your API key in Settings > Secrets.',
    };
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(raw)) {
    return {
      status: 429,
      message: 'Gemini API rate limit or quota reached. Please wait a moment and try again, or check your billing tier in Settings > Secrets.',
    };
  }
  return {
    status: 500,
    message: raw.length > 260 ? `${raw.slice(0, 260)}...` : raw || 'Failed to transcribe audio.',
  };
}

/**
 * Validate and repair the model's timing JSON: ms vs seconds, string numbers, missing /
 * misspelt / out-of-order words, words outside their line, overlapping lines, negative or tiny
 * durations. Words always equal the line's tokens afterwards. See src/utils/syncCore.ts.
 */
function postProcessAlignedResult(raw: unknown, durationSec: number, opts: { keepAllLines?: boolean } = {}) {
  if (!raw || typeof raw !== 'object') return raw;
  const data = raw as { lines?: unknown; [k: string]: unknown };
  if (!Array.isArray(data.lines)) return data;
  const { lines, report } = repairAlignedLines(data.lines, durationSec, opts);
  return {
    ...data,
    lines: lines.map((l) => ({
      text: l.text,
      ...(l.section ? { section: l.section } : {}),
      start: l.start,
      end: l.end,
      words: l.words,
    })),
    syncMeta: { repair: report, evenlySpaced: lines.map((l) => l.evenlySpaced) },
  };
}

/** Parse + repair an alignment answer; null when the model's output holds no usable JSON. */
function parseAlignmentOutput(rawOutput: string | undefined | null, durationSec: number, opts: { keepAllLines?: boolean } = {}): unknown | null {
  if (!rawOutput || !rawOutput.trim()) return null;
  try {
    const { value, repaired } = parseModelJson(rawOutput);
    if (repaired) console.warn('Alignment JSON needed repair (truncated or wrapped output).');
    return postProcessAlignedResult(value, durationSec, opts);
  } catch {
    return null;
  }
}

/** Prompt for the stage-1 verbatim transcript (free text, lyric lines only). */
function buildVerbatimTranscribePrompt(languageHint: string): string {
  return [
    'Transcribe the sung and rapped lyrics of this audio verbatim, exactly as performed in THIS recording.',
    'Rules:',
    '- One sung phrase per line, in the order sung. Output ONLY lyric lines: no title, no commentary, no section labels like [Chorus], no timestamps, no markdown.',
    '- Write every repeat each time it is actually sung; never add a chorus, verse or line that is not audible in this audio, and never complete a line from memory of the song.',
    '- Keep ad-libs and backing vocals in (parentheses) where they are heard.',
    '- Keep the original language and script of each line (do not translate or romanize); keep slang, contractions and dialect spellings as sung.',
    '- If a word is truly unintelligible, write your best phonetic guess rather than skipping it.',
    '- If there are no vocals at all, output nothing.',
    languageHint ? `Primary language hint: ${languageHint}.` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Check an aligned result (no lines, guessed even spacing, skipped verses compared with the
 * reference transcript, stopping long before the vocals end, crushed words) and, when it fails,
 * ask the model once more with the problems spelled out and higher thinking. The better-scoring
 * answer wins. Never throws; returns the first answer when the re-ask fails.
 */
async function checkAndReaskAlignment(params: {
  parsed: unknown | null;
  base64Audio: string;
  mimeType: string;
  promptLines: string[];
  systemInstruction: string;
  durationSec: number;
  referenceText: string;
  rawEnergyHints: string;
  onRetry?: () => void;
}): Promise<{ parsed: unknown | null; assessment: AlignmentAssessment; retried: boolean }> {
  const vocal = readVocalWindow(params.rawEnergyHints);
  const referenceWords = params.referenceText ? countLyricWords(params.referenceText) : 0;
  const assess = (p: unknown | null): AlignmentAssessment => {
    const d = (p && typeof p === 'object' ? p : {}) as { lines?: unknown; syncMeta?: { evenlySpaced?: boolean[] } };
    return assessAlignment({
      lines: Array.isArray(d.lines) ? (d.lines as AlignmentLinesIn) : [],
      durationSec: params.durationSec,
      evenlySpaced: d.syncMeta?.evenlySpaced,
      referenceWords,
      vocalStartSec: vocal?.startSec,
      vocalEndSec: vocal?.endSec,
    });
  };
  const first = assess(params.parsed);
  if (!first.needsRetry) return { parsed: params.parsed, assessment: first, retried: false };
  console.warn(`Alignment failed checks (${first.issues.join(', ')}); asking again.`);
  params.onRetry?.();
  try {
    const note = buildAlignmentRetryNote(first.issues, { referenceWords, words: first.words, vocalEndSec: vocal?.endSec });
    const interaction = await runTimed(
      retryWithFallback(HELIUM_MODELS, 'Lyrics alignment re-ask', (model) =>
        withSamplingFallback('high', (generation_config) =>
          ai.interactions.create({
            model,
            system_instruction: params.systemInstruction,
            input: [
              { type: 'audio', data: params.base64Audio, mime_type: params.mimeType },
              { type: 'text', text: [...params.promptLines, note].join('\n') },
            ],
            generation_config,
            response_format: { type: 'text', mime_type: 'application/json', schema: LYRICS_ALIGNMENT_SCHEMA },
            store: false,
          })
        )
      ),
      40_000,
      null
    );
    const second = parseAlignmentOutput(interaction?.output_text, params.durationSec);
    const secondAssessment = assess(second);
    if (second && secondAssessment.score > first.score) return { parsed: second, assessment: secondAssessment, retried: true };
  } catch (err) {
    console.warn('Alignment re-ask failed:', err instanceof Error ? err.message : String(err));
  }
  return { parsed: params.parsed, assessment: first, retried: true };
}

type AlignmentLinesIn = Array<{ text: string; start: number; end: number; words?: Array<{ start: number; end: number }> }>;

/** Attach the quality check outcome to the result's syncMeta (for debugging in the client). */
function withCheckMeta(parsed: unknown, check: { assessment: AlignmentAssessment; retried: boolean }): unknown {
  if (!parsed || typeof parsed !== 'object') return parsed;
  const p = parsed as { syncMeta?: object };
  return {
    ...p,
    syncMeta: { ...(p.syncMeta || {}), check: { issues: check.assessment.issues, score: Number(check.assessment.score.toFixed(3)), retried: check.retried } },
  };
}

const ALIGNMENT_SYSTEM_INSTRUCTION =
  'You are an elite mastering engineer and broadcast LRC/TTML karaoke timing specialist. ' +
  'Your word-level timestamps are famous for zero drift and exact syllable onset synchronization against the raw audio waveform. ' +
  'You transcribe only what is actually sung in the given audio, verbatim, and never invent lines. ' +
  'Always respond with valid JSON conforming strictly to the provided schema.';

/* ------------------------------ Sampling settings & fallbacks ------------------------------ */

// Only send temperature/seed when explicitly opted in via SYNC_TEMPERATURE (Interactions API
// deprecates sampling overrides on Gemini Helium / Flash models).
const SYNC_TEMPERATURE_RAW = process.env.SYNC_TEMPERATURE;
const SYNC_TEMPERATURE: number | null =
  SYNC_TEMPERATURE_RAW === undefined || SYNC_TEMPERATURE_RAW === 'default'
    ? null
    : Number(SYNC_TEMPERATURE_RAW);

function syncGenerationConfig(thinking: 'low' | 'medium' | 'high') {
  return {
    thinking_level: thinking,
    ...(SYNC_TEMPERATURE !== null && Number.isFinite(SYNC_TEMPERATURE) ? { temperature: SYNC_TEMPERATURE, seed: 7 } : {}),
  };
}

type SyncGenConfig = ReturnType<typeof syncGenerationConfig>;

/**
 * Run a Gemini call with the configured generation_config; if the model rejects optional
 * sampling overrides (400 INVALID_ARGUMENT), retry once with just thinking_level.
 */
async function withSamplingFallback<T>(
  thinking: 'low' | 'medium' | 'high',
  make: (generationConfig: Partial<SyncGenConfig> & { thinking_level: 'low' | 'medium' | 'high' }) => Promise<T>
): Promise<T> {
  const cfg = syncGenerationConfig(thinking);
  try {
    return await make(cfg);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (
      SYNC_TEMPERATURE !== null &&
      /temperature|seed|generation_config|INVALID_ARGUMENT|\b400\b/i.test(msg)
    ) {
      console.warn('Retrying Gemini call without temperature/seed:', msg.slice(0, 160));
      return await make({ thinking_level: thinking });
    }
    throw err;
  }
}

/** Quality requested by the client ('fast' = one pass, 'precise' = + chunked per-word pass). */
function readQuality(v: unknown): 'fast' | 'precise' {
  return v === 'fast' ? 'fast' : 'precise';
}

/* --------------------------------------- LRCLIB ----------------------------------------- */

interface LrclibTrack {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
}

const LRCLIB_UA = 'Cadence lyric video app (https://github.com/ourwaterfall/starplaylist)';

function simpleNorm(s: string): string {
  return s.toLowerCase().replace(/\(.*?\)|\[.*?\]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

interface ItunesTrackMeta {
  title: string;
  artist: string;
  album: string;
  genre: string;
  durationSec?: number;
  url?: string;
}

async function runTimed<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runTimedOrThrow<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Fast canonical song metadata lookup via iTunes Search API (free, no key, ~150-400ms).
 * Never throws.
 */
async function fetchItunesMetadata(title: string, artist: string): Promise<ItunesTrackMeta | null> {
  const term = [artist && !/^unknown artist$/i.test(artist) ? artist : '', title].filter(Boolean).join(' ').trim();
  if (!term || term.length < 2) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const params = new URLSearchParams({
      term,
      media: 'music',
      entity: 'song',
      limit: '5',
    });
    const resp = await fetch(`https://itunes.apple.com/search?${params.toString()}`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      results?: Array<{
        trackName?: string;
        artistName?: string;
        collectionName?: string;
        primaryGenreName?: string;
        trackTimeMillis?: number;
        trackViewUrl?: string;
      }>;
    };
    const results = Array.isArray(data.results) ? data.results : [];
    if (results.length === 0) return null;
    const nt = simpleNorm(title);
    const na = simpleNorm(artist);
    const scored = results
      .map((r) => {
        const rt = simpleNorm(r.trackName || '');
        const ra = simpleNorm(r.artistName || '');
        let score = 0;
        if (nt && rt === nt) score += 3;
        else if (nt && (rt.includes(nt) || nt.includes(rt))) score += 1.5;
        if (na && (ra === na || ra.includes(na) || na.includes(ra))) score += 2;
        return { r, score };
      })
      .sort((p, q) => q.score - p.score);
    const best = scored[0];
    if (!best || (nt && best.score < 1.5)) return null;
    const r = best.r;
    if (!r.trackName) return null;
    return {
      title: r.trackName,
      artist: r.artistName || '',
      album: r.collectionName || '',
      genre: r.primaryGenreName || '',
      durationSec: r.trackTimeMillis ? Math.round(r.trackTimeMillis / 1000) : undefined,
      url: r.trackViewUrl && /^https?:\/\//i.test(r.trackViewUrl) ? r.trackViewUrl : undefined,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Human-made synced lyrics from LRCLIB (free, no key). Fast 3.5s cap with automatic
 * free-text `q=` fallback when strict `track_name` + `artist_name` returns no hits.
 */
async function fetchLrclib(title: string, artist: string): Promise<LrclibTrack | null> {
  const t = title.trim();
  const a = artist.trim();
  if (!t) return null;

  const pickBest = (list: LrclibTrack[]): LrclibTrack | null => {
    if (!Array.isArray(list) || list.length === 0) return null;
    const nt = simpleNorm(t);
    const na = simpleNorm(a);
    const scored = list
      .filter((x) => x && (x.syncedLyrics || x.plainLyrics))
      .map((x) => {
        const xt = simpleNorm(x.trackName || '');
        const xa = simpleNorm(x.artistName || '');
        let score = 0;
        if (xt === nt) score += 3;
        else if (xt.includes(nt) || nt.includes(xt)) score += 1.5;
        if (na && (xa === na || xa.includes(na) || na.includes(xa))) score += 2;
        if (x.syncedLyrics) score += 1;
        return { x, score };
      })
      .sort((p, q) => q.score - p.score);
    const best = scored[0];
    if (!best || best.score < (na ? 3 : 2.5)) return null;
    const x = best.x;
    return {
      id: x.id,
      trackName: x.trackName,
      artistName: x.artistName,
      albumName: x.albumName,
      duration: x.duration,
      syncedLyrics: typeof x.syncedLyrics === 'string' ? x.syncedLyrics.slice(0, 60000) : null,
      plainLyrics: typeof x.plainLyrics === 'string' ? x.plainLyrics.slice(0, 30000) : null,
    };
  };

  const queryOnce = async (params: URLSearchParams): Promise<LrclibTrack | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const resp = await fetch(`https://lrclib.net/api/search?${params.toString()}`, {
        headers: { 'User-Agent': LRCLIB_UA, Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!resp.ok) return null;
      const list = (await resp.json()) as LrclibTrack[];
      return pickBest(list);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const strictParams = new URLSearchParams({ track_name: t });
  if (a && !/^unknown artist$/i.test(a)) strictParams.set('artist_name', a);
  const directHit = await queryOnce(strictParams);
  if (directHit) return directHit;

  // Free-text fallback catches slight spelling/feat differences
  const fallbackQ = [t, a && !/^unknown artist$/i.test(a) ? a : ''].filter(Boolean).join(' ').trim();
  if (fallbackQ.length >= 3) {
    return await queryOnce(new URLSearchParams({ q: fallbackQ }));
  }
  return null;
}

/**
 * Extracts a likely `"Title / Artist"` pair from Gemini's concise verification text so we
 * can trigger an instant follow-up LRCLIB/iTunes lookup right after Stage 2.
 */
function parseIdentifiedFromNotes(notes: string): { title: string; artist: string } {
  if (!notes) return { title: '', artist: '' };
  const titleMatch = /(?:^|\n)\s*(?:1\.\s*)?(?:\*{0,2})?(?:identified\s+)?(?:song\s+)?title(?:\*{0,2})?\s*[:\-]\s*["'\u201C]?([^\n/"'\u201D(]{2,80})/i.exec(notes);
  const artistMatch = /(?:^|\n)\s*(?:[12]\.\s*)?(?:\*{0,2})?(?:performing\s+)?artist(?:\*{0,2})?\s*[:\-]\s*["'\u201C]?([^\n/"'\u201D(]{2,80})/i.exec(notes);
  let title = titleMatch?.[1]?.trim() || '';
  let artist = artistMatch?.[1]?.trim() || '';
  if (!title) {
    const slashMatch = /(?:^|\n)\s*1\.\s*([^\n/]{2,70})\s*\/\s*([^\n/]{2,70})/.exec(notes);
    if (slashMatch) {
      title = slashMatch[1].replace(/\*/g, '').trim();
      artist = slashMatch[2].replace(/\*/g, '').trim();
    }
  }
  if (/unconfirmed|unknown|original|not found|n\/a|none/i.test(title)) title = '';
  if (/unconfirmed|unknown|original|not found|n\/a|none/i.test(artist)) artist = '';
  return { title, artist };
}

/* ------------------------- Indexed, chunked word-level sync (Gemini) ------------------------ */

const WORD_SYNC_SCHEMA = {
  type: 'object',
  properties: {
    words: {
      type: 'array',
      description: 'Every listed word that is audibly sung in THIS audio, in order. Omit words not sung in this audio.',
      items: {
        type: 'object',
        properties: {
          i: { type: 'integer', description: 'The word number from the numbered list.' },
          s: { type: 'number', description: 'Start in SECONDS from the start of this audio file, 2 decimals (e.g. 12.34). Never minutes:seconds.' },
          e: { type: 'number', description: 'End in SECONDS from the start of this audio file, 2 decimals (later for held notes).' },
        },
        required: ['i', 's', 'e'],
      },
    },
  },
  required: ['words'],
} as const;

function buildWordSyncPrompt(params: {
  numbered: string;
  chunk: ChunkPlan;
  totalSec: number;
  isChunked: boolean;
  /** The list holds only the words expected near this excerpt ("…" marks skipped words). */
  partialList?: boolean;
  /** false when the audio length is not known (no cap is stated). */
  lengthKnown?: boolean;
}): string {
  const { numbered, chunk, totalSec, isChunked } = params;
  const len = chunk.endSec - chunk.startSec;
  const partialList = Boolean(params.partialList);
  const lengthKnown = params.lengthKnown !== false && len > 1;
  return [
    `You are given ${isChunked ? `a ${len.toFixed(2)} s excerpt of a ${totalSec.toFixed(2)} s song` : lengthKnown ? `a ${len.toFixed(2)} s audio file` : 'an audio file'} and its lyrics as a numbered word list.`,
    'Task: forced alignment. For every listed word that is sung in THIS audio, give the exact moment its first sound starts (s) and the moment it stops sounding (e), as plain SECONDS with 2 decimals measured from the start of THIS audio file (0.00 = its first sample; 65.32 means 1 min 5.32 s). Never write minutes:seconds, minutes.seconds or milliseconds.',
    'Rules:',
    '1. Listen to the vocals; do NOT spread words evenly and do NOT guess from tempo. Fast rap syllables, pauses, breaths and syncopation must show in the times.',
    '2. Times strictly increase with i. A word never starts before the previous word started.',
    '3. Held / sustained notes: e is when the note actually stops (can be seconds later).',
    '4. Words in [brackets] or (parentheses) are backing vocals; time them where the backing voice sings them.',
    '5. Repeated words: use their order in the list to tell repeats apart.',
    lengthKnown ? `6. Every s and e must be between 0.00 and ${len.toFixed(2)}.` : '6. Every s and e is measured from 0.00 at the start of this audio.',
    isChunked ? '7. Only return words sung inside this excerpt; a word cut by the excerpt edge may be omitted.' : '7. Return every listed word you can hear.',
    '8. Use the word numbers exactly as listed (they are not consecutive from 0). Never return a number that is not in the list, and never time a word you cannot hear.',
    partialList ? '9. The list covers only the lyrics expected around this excerpt; "…" marks lyrics sung elsewhere in the song.' : '',
    '',
    'Numbered lyric words (i: word), lines separated by "/":',
    numbered,
  ].join('\n');
}

/**
 * Time every word of known lyrics with Gemini. Long WAVs are sent in overlapping chunks (60 s
 * with 6 s overlap) and stitched; output is validated, repaired and interpolated.
 * Returns null when nothing usable came back (callers fall back to the line-level pass).
 */
async function geminiWordSync(params: {
  audio: Buffer;
  mimeType: string;
  lines: Array<{ text: string; section?: string; start?: number; end?: number }>;
  durationSec: number;
  /** false: the length is a placeholder; nothing is clamped to it and the prompt states no cap. */
  durationKnown?: boolean;
  quality: 'fast' | 'precise';
  onProgress?: (info: {
    done: number;
    total: number;
    wordsTimed: number;
    totalWords: number;
    linesDone: number;
    totalLines: number;
    recentLines: StreamedLyricLine[];
  }) => void;
}) {
  const { audio, mimeType, lines, durationSec, quality } = params;
  const durationKnown = params.durationKnown !== false;
  // Length the repair passes clamp to (0 = unknown: keep everything).
  const repairDur = durationKnown ? durationSec : 0;
  const tokens: string[] = [];
  const lineOfWord: number[] = [];
  lines.forEach((l, li) => {
    for (const t of tokenizeLine(l.text)) {
      tokens.push(t);
      lineOfWord.push(li);
    }
  });
  if (tokens.length === 0) return null;
  const fullNumbered = buildNumberedWordList(tokens, lineOfWord);

  const wav = mimeType === 'audio/wav' ? parseWavHeader(new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength)) : null;
  const plans = wav && quality === 'precise' ? planAudioChunks(durationSec, 60, 6) : [{ index: 0, startSec: 0, endSec: durationSec }];
  const chunked = plans.length > 1;

  const runChunk = async (plan: ChunkPlan, attempt = 0): Promise<IndexedWordTime[]> => {
    // Long songs: ask each chunk only about the words its line-level timing puts near it, so a
    // repeated chorus cannot be pinned onto the wrong repeat. Falls back to the full list.
    // 20 s either side: the line-level pass can drift several seconds on a long song, and a word
    // left off this list can never be timed in this chunk.
    const subset = chunked ? selectChunkWordIndices(lines, lineOfWord, plan, 20) : null;
    const numbered = subset ? buildNumberedWordList(tokens, lineOfWord, subset) : fullNumbered;
    const data = chunked
      ? Buffer.from(sliceWav(new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength), plan.startSec, plan.endSec)).toString('base64')
      : audio.toString('base64');
    const interaction = await retryWithFallback(HELIUM_MODELS, 'Word sync', (model) =>
      withSamplingFallback(quality === 'precise' ? 'medium' : 'low', (generation_config) =>
        ai.interactions.create({
          model,
          system_instruction:
            'You are a forced-alignment engine for sung vocals. You output only JSON matching the schema, with word timings in seconds (2 decimals) measured from the start of the given audio.',
          input: [
            { type: 'audio', data, mime_type: chunked ? 'audio/wav' : mimeType },
            { type: 'text', text: buildWordSyncPrompt({ numbered, chunk: plan, totalSec: durationSec, isChunked: chunked, partialList: Boolean(subset), lengthKnown: durationKnown }) },
          ],
          generation_config,
          response_format: { type: 'text', mime_type: 'application/json', schema: WORD_SYNC_SCHEMA },
          store: false,
        })
      )
    );
    const text = interaction.output_text;
    let words: IndexedWordTime[] | null = null;
    try {
      const parsed = parseModelJson(text || '').value as { words?: IndexedWordTime[] } | IndexedWordTime[];
      words = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.words) ? parsed.words : null;
    } catch {
      words = null;
    }
    // Empty or unreadable answer: ask once more before giving up on this chunk.
    if (words === null) {
      if (attempt === 0) return runChunk(plan, 1);
      return [];
    }
    // Only the indices this chunk was asked about.
    if (subset) {
      const allowed = new Set(subset);
      words = words.filter((w) => allowed.has(Math.round(Number(w?.i))));
    }
    return words;
  };

  // Three chunks in flight cuts fine-timing latency dramatically while staying gentle on rate limits.
  const results: Array<{ plan: ChunkPlan; words: IndexedWordTime[] }> = [];
  let done = 0;
  for (let k = 0; k < plans.length; k += 3) {
    const batch = plans.slice(k, k + 3);
    const out = await Promise.all(
      batch.map(async (plan) => {
        try {
          return { plan, words: await runTimed(runChunk(plan), 22000, [] as IndexedWordTime[]) };
        } catch (err) {
          console.warn(`Word sync chunk ${plan.index} failed:`, err instanceof Error ? err.message : String(err));
          return { plan, words: [] as IndexedWordTime[] };
        }
      })
    );
    results.push(...out);
    done += batch.length;
    const partialTimes = stitchIndexedChunks(results, tokens.length, durationKnown ? durationSec : Infinity);
    const partialFound = partialTimes.filter(Boolean).length;
    const partialFallback = lines.map((l) => ({ text: l.text, section: l.section, start: Number(l.start), end: Number(l.end) }));
    const { lines: partialRepaired } = applyIndexedWordTimes(partialFallback, partialTimes, repairDur);
    const linesDoneSet = new Set<number>();
    partialTimes.forEach((wt, wi) => {
      if (wt) linesDoneSet.add(lineOfWord[wi]);
    });
    const recentIdxs = Array.from(linesDoneSet).sort((a, b) => a - b).slice(-6);
    const recentLines: StreamedLyricLine[] = recentIdxs
      .map((li) => partialRepaired[li])
      .filter(Boolean)
      .map((l) => ({
        text: l.text,
        ...(l.section ? { section: l.section } : {}),
        start: l.start,
        end: l.end,
        words: l.words,
      }));
    params.onProgress?.({
      done,
      total: plans.length,
      wordsTimed: partialFound,
      totalWords: tokens.length,
      linesDone: linesDoneSet.size,
      totalLines: lines.length,
      recentLines,
    });
  }
  const times = stitchIndexedChunks(results, tokens.length, durationKnown ? durationSec : Infinity);
  const found = times.filter(Boolean).length;
  if (found < Math.max(1, Math.ceil(tokens.length * 0.3))) return null;
  const fallbackLines = lines.map((l) => ({ text: l.text, section: l.section, start: Number(l.start), end: Number(l.end) }));
  const { lines: repaired, report } = applyIndexedWordTimes(fallbackLines, times, repairDur);
  return {
    lines: repaired.map((l) => ({ text: l.text, ...(l.section ? { section: l.section } : {}), start: l.start, end: l.end, words: l.words })),
    syncMeta: { repair: report, evenlySpaced: repaired.map((l) => l.evenlySpaced), wordsTimedByModel: found, totalWords: tokens.length, chunks: plans.length },
  };
}

/** Try each model in the chain; fail fast to the next model on error, retrying only the last model once. */
async function retryWithFallback<T>(chain: string[], label: string, make: (model: string) => Promise<T>): Promise<T> {
  return withModelFallback(
    chain,
    (model) => {
      const isLast = model === chain[chain.length - 1];
      return runWithRetry(() => make(model), isLast ? 2 : 1);
    },
    label
  );
}

async function runWithRetry<T>(fn: () => Promise<T>, attempts = 2): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : '';
      const retryable = /503|500|502|504|429|timeout|timed? ?out|temporar|overloaded/i.test(msg);
      if (!retryable || i === attempts - 1) throw err;
      await new Promise((resolve) => setTimeout(resolve, 600 * (i + 1)));
    }
  }
  throw lastError;
}

interface SearchSource {
  url: string;
  title?: string;
}

function buildEnergySummaryText(rawEnergyHints: string, durationSec: number): string {
  if (!rawEnergyHints) return '';
  try {
    const eh = JSON.parse(rawEnergyHints) as {
      firstActiveSec?: number;
      lastActiveSec?: number;
      silenceGaps?: Array<{ start: number; end: number }>;
      energyOnsets?: number[];
      vocalPhrases?: Array<{ start: number; end: number }>;
      onsetResolutionMs?: number;
    };
    const gaps = (eh.silenceGaps || []).slice(0, 14).map((g) => `${g.start}-${g.end}s`).join(', ');
    const phrases = (eh.vocalPhrases || []).slice(0, 32).map((p) => `${p.start.toFixed(2)}-${p.end.toFixed(2)}s`).join(', ');
    const onsets = (eh.energyOnsets || []).slice(0, 64).map((t) => `${t}s`).join(', ');
    const resLabel = eh.onsetResolutionMs ? ` (${eh.onsetResolutionMs}ms vocal-band analysis)` : '';
    return (
      `\nAcoustic energy analysis from the audio waveform${resLabel}:\n` +
      `- Audio becomes active at: ${Number(eh.firstActiveSec || 0).toFixed(2)}s (ends at ${Number(eh.lastActiveSec || durationSec).toFixed(2)}s)\n` +
      (phrases ? `- Detected vocal-band phrase windows: ${phrases}\n` : '') +
      (gaps ? `- Quiet/instrumental breaks detected at: ${gaps}\n` : '') +
      (onsets ? `- Sharpest vocal/syllable onset markers: ${onsets}\n` : '')
    );
  } catch {
    return '';
  }
}

function extractTextFromBlocks(blocks: unknown): string {
  if (typeof blocks === 'string') return blocks;
  if (Array.isArray(blocks)) {
    return blocks
      .map((item) => {
        if (item && typeof item === 'object' && 'text' in item && typeof (item as { text?: unknown }).text === 'string') {
          return (item as { text: string }).text;
        }
        return '';
      })
      .join('');
  }
  if (blocks && typeof blocks === 'object' && 'text' in blocks && typeof (blocks as { text?: unknown }).text === 'string') {
    return (blocks as { text: string }).text;
  }
  return '';
}

function extractSourcesAndQueriesFromStep(
  step: unknown,
  seenUrls: Map<string, SearchSource>,
  seenQueries: Set<string>,
  onNewSource: (src: SearchSource) => void,
  onNewQuery: (q: string) => void
) {
  if (!step || typeof step !== 'object') return;
  const s = step as Record<string, unknown>;

  if (s.type === 'google_search_call') {
    const args = (s.arguments && typeof s.arguments === 'object' ? s.arguments : s) as Record<string, unknown>;
    const rawQueries = args.queries ?? args.query;
    const list = Array.isArray(rawQueries) ? rawQueries : typeof rawQueries === 'string' ? [rawQueries] : [];
    for (const q of list) {
      const clean = String(q || '').trim();
      if (clean && !seenQueries.has(clean)) {
        seenQueries.add(clean);
        onNewQuery(clean);
      }
    }
  } else if (s.type === 'google_search_result' && Array.isArray(s.result)) {
    for (const item of s.result) {
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const url = typeof rec.url === 'string' ? rec.url.trim() : '';
        if (url && /^https?:\/\//i.test(url) && !seenUrls.has(url)) {
          const src: SearchSource = {
            url,
            ...(typeof rec.title === 'string' && rec.title.trim() ? { title: rec.title.trim() } : {}),
          };
          seenUrls.set(url, src);
          onNewSource(src);
        }
      }
    }
  } else if (s.type === 'model_output' && Array.isArray(s.content)) {
    for (const block of s.content) {
      if (block && typeof block === 'object' && (block as { type?: unknown }).type === 'text') {
        const annotations = (block as { annotations?: unknown }).annotations;
        if (Array.isArray(annotations)) {
          for (const ann of annotations) {
            if (ann && typeof ann === 'object') {
              const a = ann as Record<string, unknown>;
              const url = typeof a.url === 'string' ? a.url.trim() : '';
              if (a.type === 'url_citation' && url && /^https?:\/\//i.test(url) && !seenUrls.has(url)) {
                const src: SearchSource = {
                  url,
                  ...(typeof a.title === 'string' && a.title.trim() ? { title: a.title.trim() } : {}),
                };
                seenUrls.set(url, src);
                onNewSource(src);
              }
            }
          }
        }
      }
    }
  }
}

function buildAlignmentPromptLines(params: {
  durationSec: number;
  fileName: string;
  titleHint: string;
  artistHint: string;
  languageHint: string;
  energySummaryText: string;
  verbatimTranscript: string;
  webVerifiedNotes?: string;
  officialLyrics?: string;
  videoReferenceUsed?: boolean;
}): string[] {
  const {
    durationSec,
    fileName,
    titleHint,
    artistHint,
    languageHint,
    energySummaryText,
    verbatimTranscript,
    webVerifiedNotes,
    officialLyrics,
    videoReferenceUsed,
  } = params;

  return [
    `Analyze the attached audio carefully. Exact audio duration is ${durationSec.toFixed(2)} seconds.`,
    'Transcribe and time EVERY sung line from the first vocal to the last. Missing a line is worse than a small spelling slip.',
    `Original file name: "${fileName}".`,
    titleHint ? `User title hint: "${titleHint}".` : '',
    artistHint ? `User artist hint: "${artistHint}".` : '',
    languageHint ? `Language hint: "${languageHint}".` : '',
    energySummaryText,
    webVerifiedNotes
      ? `\nWeb-verified song identity & official lyric reference:\n"""\n${webVerifiedNotes.slice(0, 6500)}\n"""\nUse this reference to confirm exact spelling, slang, song title, artist, album, and BPM — ONLY include lines actually sung in THIS audio clip in the exact order heard.`
      : '',
    officialLyrics
      ? `\nOfficial lyrics from LRCLIB (human-made; spellings to prefer, but only lines actually sung in THIS clip, in the order heard):\n"""\n${officialLyrics.slice(0, 6000)}\n"""`
      : '',
    verbatimTranscript
      ? videoReferenceUsed
        ? `\nOn-screen lyrics automatically read from the imported video (high-accuracy wording reference):\n"""\n${verbatimTranscript}\n"""\nUse these on-screen video lyrics as your primary wording and spelling reference, while listening closely to the vocals to fix any minor OCR typos, restore any repeated/skipped/ad-lib lines actually sung in the audio, and lock EVERY word precisely to the sung audio timestamps.`
        : `\nDraft transcript of this audio (it may be INCOMPLETE or contain mistakes):\n"""\n${verbatimTranscript}\n"""\nUse it for wording, but the audio decides: include every line that is sung in the audio even when the draft leaves it out, and every repeat of a hook or chorus each time it is sung.`
      : '\nListen closely to transcribe every sung lyric line accurately, including repeated choruses, ad-libs, contractions, and vocal hooks.',
    '\nTiming rules (karaoke grade — every number is checked against the waveform):',
    `1. All times are plain SECONDS measured from the first sample of THIS audio file, written as a number with 2 decimals (e.g. 65.32 for 1 min 5.32 s), between 0.00 and ${durationSec.toFixed(2)}. Never write minutes:seconds ("1:05"), minutes.seconds (1.05) or milliseconds.`,
    '2. Detect real instrumental intros, drops and outros — never start lyrics at 0.000 unless singing literally begins at 0.000.',
    '3. Line `start` = the moment the first consonant/vowel of the line is heard (use the vocal-band phrase windows and onset markers as hints). Line `end` = when its last syllable stops sounding.',
    '4. Lines never overlap: line[i].start >= line[i-1].end. Times always increase.',
    '5. Break long sung lines into natural rhythmic phrases (2–7 words).',
    '6. `words` must list every whitespace-separated token of `text`, same order and spelling, one entry each. Time each word where it is actually sung: fast rap syllables, breaths, pauses, syncopation and held notes must show. NEVER space words evenly or derive them from the tempo.',
    '7. Held / sustained notes ("OOOHHH", "MEEE"): the word ends when the note stops, not when the next word starts.',
    '8. Backing vocals / ad-libs go in [brackets] inside the line where they are heard; repeated hooks are written out each time they are sung.',
    '9. Re-anchor on every phrase: no drift later or earlier across verses and choruses.',
    '10. Identify the actual song title and artist if confidently recognized (`isIdentified: true` only when certain).',
    '11. Every line you write must be audible in THIS audio, in the order sung: do not add lines that are only in the references, and do not put lyrics over an instrumental section. But never leave out a line that IS sung, including repeated choruses, hooks and ad-libs, even if the references omit it.',
    '12. Keep each line in the language and script it is sung in (no translation, no romanization); keep slang, contractions and dialect spellings as sung.',
    '13. `text` holds sung words only: no section labels, speaker names or stage directions such as [Music] or (Chorus).',
  ].filter(Boolean);
}

/**
 * After the identify+align pass: fetch LRCLIB synced lyrics (human line anchors, applied on the
 * client) and, in Precise mode, re-time every word with the indexed / chunked word-sync pass.
 */
async function finishWithLrclibAndWordSync(params: {
  parsed: unknown;
  titleHint: string;
  artistHint: string;
  audio: Buffer;
  mimeType: string;
  durationSec: number;
  durationKnown?: boolean;
  quality: 'fast' | 'precise';
  knownLrclib?: LrclibTrack | null;
  onStage?: (label: string, progress: number) => void;
  onWordProgress?: (info: {
    done: number;
    total: number;
    wordsTimed: number;
    totalWords: number;
    linesDone: number;
    totalLines: number;
    recentLines: StreamedLyricLine[];
  }) => void;
}): Promise<{ result: unknown; lrclib: LrclibTrack | null }> {
  const data = (params.parsed && typeof params.parsed === 'object' ? params.parsed : {}) as {
    title?: string;
    artist?: string;
    isIdentified?: boolean;
    lines?: Array<{ text: string; section?: string; start: number; end: number }>;
    [k: string]: unknown;
  };
  const title = params.titleHint || (data.isIdentified ? String(data.title || '') : '');
  const artist = params.artistHint || (data.isIdentified ? String(data.artist || '') : '');
  const lrclibPromise = params.knownLrclib !== undefined && params.knownLrclib !== null
    ? Promise.resolve(params.knownLrclib)
    : title
      ? runTimed(fetchLrclib(title, artist), 3000, null)
      : Promise.resolve(null);

  let result: unknown = data;
  if (params.quality === 'precise' && Array.isArray(data.lines) && data.lines.length > 0) {
    params.onStage?.('Fine-timing every word against the vocals', 88);
    try {
      const synced = await geminiWordSync({
        audio: params.audio,
        mimeType: params.mimeType,
        lines: data.lines,
        durationSec: params.durationSec,
        durationKnown: params.durationKnown,
        quality: 'precise',
        onProgress: params.onWordProgress,
      });
      if (synced) result = { ...data, lines: synced.lines, syncMeta: { ...(data.syncMeta as object), wordSync: synced.syncMeta } };
    } catch (err) {
      console.warn('Word-sync pass skipped:', err instanceof Error ? err.message : String(err));
    }
  }
  const lrclib = await lrclibPromise;
  return { result, lrclib };
}

const app = express();
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, hasApiKey: Boolean(process.env.GEMINI_API_KEY) });
});

const VIDEO_LYRICS_DETECT_SCHEMA = {
  type: 'object',
  properties: {
    hasOnScreenLyrics: {
      type: 'boolean',
      description: 'True ONLY if multiple actual sung lyric lines/captions appear on screen across the video frames (not just watermarks, usernames, UI chrome, or a single title card).',
    },
    confidence: {
      type: 'number',
      description: '0..1 confidence that the extracted text represents real sung lyrics displayed in the video.',
    },
    detectedTitle: {
      type: 'string',
      description: 'Song title shown on screen if clearly visible, otherwise empty string.',
    },
    detectedArtist: {
      type: 'string',
      description: 'Artist name shown on screen if clearly visible, otherwise empty string.',
    },
    reason: {
      type: 'string',
      description: 'Short 1-sentence explanation of what text was or was not seen.',
    },
    lines: {
      type: 'array',
      description: 'Distinct sung lyric lines visible across the tiles, in chronological order.',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Exact lyric line read from the frame (exclude watermarks, handles, UI labels).' },
          approxTimeSec: { type: 'number', description: 'Timestamp in seconds shown in the top-left badge of the tile where this lyric first appears.' },
        },
        required: ['text', 'approxTimeSec'],
      },
    },
  },
  required: ['hasOnScreenLyrics', 'confidence', 'detectedTitle', 'detectedArtist', 'reason', 'lines'],
} as const;

const VISION_MODELS = ['gemini-3.5-flash-lite', 'gemini-helium'];

// Detect burned-in / on-screen lyrics in compact 2x2 video contact sheets
app.post('/api/detect-video-lyrics', express.json({ limit: '6mb' }), async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }

    const rawFrames = Array.isArray(req.body?.frames) ? req.body.frames : [];
    const durationSec = Math.max(1, Math.min(7200, Number(req.body?.durationSec) || 60));
    const languageHint = String(req.body?.languageHint || '').trim().slice(0, 64);

    if (rawFrames.length === 0) {
      res.json({
        hasOnScreenLyrics: false,
        confidence: 0,
        detectedTitle: '',
        detectedArtist: '',
        reason: 'No video frames provided.',
        lines: [],
        referenceText: '',
      });
      return;
    }

    const limitedFrames = rawFrames.slice(0, 10);
    const inputParts: Array<Record<string, unknown>> = [];
    const sheetDescriptions: string[] = [];
    let totalBase64Chars = 0;

    for (let i = 0; i < limitedFrames.length; i++) {
      const f = limitedFrames[i] as { dataUrl?: unknown; times?: unknown };
      const parsed = parseSafeFrameDataUrl(String(f?.dataUrl || ''));
      if (!parsed) continue;
      totalBase64Chars += parsed.data.length;
      if (totalBase64Chars > 5_000_000) break;

      const timesList = Array.isArray(f?.times)
        ? f.times.map((t) => Number(t)).filter((n) => Number.isFinite(n)).map((n) => `${n.toFixed(1)}s`).join(', ')
        : '';
      sheetDescriptions.push(`Sheet ${inputParts.length + 1}: tiles at [${timesList || 'labeled in image'}]`);
      inputParts.push({
        type: 'image',
        data: parsed.data,
        mime_type: parsed.mimeType,
      });
    }

    if (inputParts.length === 0) {
      res.json({
        hasOnScreenLyrics: false,
        confidence: 0,
        detectedTitle: '',
        detectedArtist: '',
        reason: 'No readable JPEG/WebP frames found.',
        lines: [],
        referenceText: '',
      });
      return;
    }

    inputParts.push({
      type: 'text',
      text: [
        `These ${inputParts.length} images are 2x2 contact sheets of chronological frames sampled from a ${durationSec.toFixed(1)}-second video.`,
        'Each tile has its exact video timestamp in the top-left corner badge.',
        ...sheetDescriptions,
        languageHint ? `Expected language hint: "${languageHint}".` : '',
        '',
        'Task: Determine if this video displays burned-in / on-screen song LYRICS (captions, karaoke text, kinetic typography).',
        'Rules:',
        '1. IGNORE social handles (@user), watermarks, logos, timestamps, "Subscribe / Like / Follow", or software credits.',
        '2. A single static song title card or artist name is NOT on-screen lyrics — set hasOnScreenLyrics=false (though you may still fill detectedTitle/detectedArtist).',
        '3. If real sung lyrics appear on screen and change across frames, set hasOnScreenLyrics=true and transcribe EVERY distinct sung lyric line verbatim in chronological order, using the tile timestamp badge for approxTimeSec.',
        '4. Preserve punctuation, casing, slang, contractions, and original language accurately.',
        '5. If the same line stays on screen across consecutive tiles, list it only once at its first appearance. Keep repeated choruses that reappear later in the video.',
        '6. If a line animates word-by-word across consecutive tiles, output the complete line once.',
      ]
        .filter(Boolean)
        .join('\n'),
    });

    const interaction = await withModelFallback(
      VISION_MODELS,
      (model) =>
        runTimedOrThrow(
          ai.interactions.create({
            model,
            system_instruction:
              'You are a careful video OCR assistant specializing in lyric videos. Distinguish true changing song lyrics from watermarks, titles, or UI clutter. Always output strict JSON matching the schema.',
            input: inputParts as never,
            generation_config: { thinking_level: 'low' },
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: VIDEO_LYRICS_DETECT_SCHEMA,
            },
            store: false,
          } as never),
          16_000,
          `Video lyrics detect (${model})`
        ),
      'Video lyrics detect'
    );

    const rawText = (interaction as { output_text?: string }).output_text || '';
    let parsed: {
      hasOnScreenLyrics?: boolean;
      confidence?: number;
      detectedTitle?: string;
      detectedArtist?: string;
      reason?: string;
      lines?: Array<{ text?: unknown; approxTimeSec?: unknown }>;
    } = {};
    try {
      parsed = JSON.parse(sanitizeJsonString(rawText));
    } catch {
      parsed = {};
    }

    const lines = normalizeDetectedVideoLyrics(parsed.lines, durationSec);
    const confidence = Math.max(0, Math.min(1, Number(parsed.confidence) || 0));
    const hasOnScreenLyrics = shouldUseVideoLyricsAsReference({
      hasOnScreenLyrics: Boolean(parsed.hasOnScreenLyrics),
      confidence,
      lines,
    });

    res.json({
      hasOnScreenLyrics,
      confidence,
      detectedTitle: String(parsed.detectedTitle || '').trim().slice(0, 140),
      detectedArtist: String(parsed.detectedArtist || '').trim().slice(0, 140),
      reason: String(parsed.reason || '').trim().slice(0, 240),
      lines: hasOnScreenLyrics ? lines : [],
      referenceText: hasOnScreenLyrics ? formatVideoReferenceLyrics(lines) : '',
    });
  } catch (err) {
    console.warn('Video lyrics detect skipped:', err instanceof Error ? err.message : String(err));
    res.json({
      hasOnScreenLyrics: false,
      confidence: 0,
      detectedTitle: '',
      detectedArtist: '',
      reason: 'Could not scan video frames; falling back to audio transcription.',
      lines: [],
      referenceText: '',
    });
  }
});

app.post('/api/transcribe', upload.single('audio'), async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'GEMINI_API_KEY is not configured on the server. Please add it in Settings > Secrets.',
      });
      return;
    }

    const file = req.file;
    if (!file || !file.buffer || file.buffer.length === 0) {
      res.status(400).json({ error: 'Please upload a valid audio or video file.' });
      return;
    }

    const fileName = String(req.body.fileName || file.originalname || 'track').slice(0, 200);
    const resolvedDuration = resolveAudioDuration(req.body.durationSec, file.buffer, normalizeMimeType(req.body.mimeType || file.mimetype, fileName));
    const durationSec = resolvedDuration.durationSec;
    // 0 = unknown length: timing repair keeps every line instead of clamping to a guess.
    const repairDurationSec = resolvedDuration.known ? durationSec : 0;
    const fileHints = parseSongHintFromFileName(fileName);
    const languageHint = String(req.body.languageHint || '').trim().slice(0, 64);
    const titleHint = String(req.body.titleHint || '').trim().slice(0, 120) || fileHints.title;
    const artistHint = String(req.body.artistHint || '').trim().slice(0, 120) || fileHints.artist;
    const existingLyrics = String(req.body.existingLyrics || '').trim().slice(0, 15000);
    const videoReferenceUsed = String(req.body.videoReferenceUsed || '') === 'true';
    const rawEnergyHints = String(req.body.energyHints || '').trim().slice(0, 64000);
    const energySummaryText = buildEnergySummaryText(rawEnergyHints, durationSec);
    const mimeType = normalizeMimeType(req.body.mimeType || file.mimetype, fileName);
    const base64Audio = file.buffer.toString('base64');

    // Fire instant LRCLIB + iTunes lookups in parallel with Stage 1 transcription
    const unaryLrclibId = Number(req.body.lrclibId);
    const lrclibLookupPromise =
      Number.isInteger(unaryLrclibId) && unaryLrclibId > 0
        ? runTimed(fetchLrclibById(unaryLrclibId).then((hit) => hit || (titleHint ? fetchLrclib(titleHint, artistHint) : null)), 4500, null)
        : titleHint
          ? runTimed(fetchLrclib(titleHint, artistHint), 3500, null)
          : Promise.resolve(null);
    const itunesLookupPromise = titleHint ? runTimed(fetchItunesMetadata(titleHint, artistHint), 3500, null) : Promise.resolve(null);

    // Stage 1: High-accuracy verbatim transcript pass with gemini-3.5-transcribe (v1beta)
    let verbatimTranscript = existingLyrics;
    let stageUsed = existingLyrics
      ? videoReferenceUsed
        ? 'video_lyrics_ref_plus_alignment'
        : 'user_lyrics_plus_alignment'
      : 'gemini_helium_direct';

    if (!verbatimTranscript) {
      try {
        const transcribeInteraction = await runTimed(
          withModelFallback(TRANSCRIBE_MODELS, (model) => audioAi.interactions.create({
            model,
            input: [
              {
                type: 'audio',
                data: base64Audio,
                mime_type: mimeType,
              },
              {
                type: 'text',
                text: buildVerbatimTranscribePrompt(languageHint),
              },
            ],
            store: false,
          }), 'Transcribe'),
          14000,
          null
        );
        const text = cleanTranscriptText(transcribeInteraction?.output_text || '', { durationSec });
        if (text && text.length > 0) {
          verbatimTranscript = text;
          stageUsed = 'two_stage_transcribe_plus_alignment';
        }
      } catch (transcribeErr) {
        // Gracefully fall back to direct multimodal audio understanding with gemini-helium
        console.warn('Stage 1 gemini-3.5-transcribe fallback to gemini-helium:', transcribeErr instanceof Error ? transcribeErr.message : String(transcribeErr));
      }
    }

    const [earlyLrclib, earlyItunes] = await Promise.all([lrclibLookupPromise, itunesLookupPromise]);

    // Stage 2: Song recognition + precision musical timestamp alignment with gemini-helium
    const promptLines = buildAlignmentPromptLines({
      durationSec,
      fileName,
      titleHint: earlyItunes?.title || earlyLrclib?.trackName || titleHint,
      artistHint: earlyItunes?.artist || earlyLrclib?.artistName || artistHint,
      languageHint,
      energySummaryText,
      verbatimTranscript,
      officialLyrics: earlyLrclib?.plainLyrics || undefined,
      videoReferenceUsed,
    });

    const alignmentInteraction = await retryWithFallback(HELIUM_MODELS, 'Lyrics alignment', (model) =>
      withSamplingFallback('medium', (generation_config) =>
        ai.interactions.create({
          model,
          system_instruction: ALIGNMENT_SYSTEM_INSTRUCTION,
          input: [
            {
              type: 'audio',
              data: base64Audio,
              mime_type: mimeType,
            },
            {
              type: 'text',
              text: promptLines.join('\n'),
            },
          ],
          generation_config,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: LYRICS_ALIGNMENT_SCHEMA,
          },
          store: false,
        })
      )
    );

    const rawOutput = alignmentInteraction.output_text;
    // Tolerant parse, then sanity checks; a failed check (or unreadable output) is re-asked once.
    const checked = await checkAndReaskAlignment({
      parsed: parseAlignmentOutput(rawOutput, repairDurationSec),
      base64Audio,
      mimeType,
      promptLines,
      systemInstruction: ALIGNMENT_SYSTEM_INSTRUCTION,
      durationSec: repairDurationSec,
      referenceText: verbatimTranscript,
      rawEnergyHints,
    });
    if (!checked.parsed) {
      res.status(502).json({
        error: rawOutput
          ? 'Could not parse AI timing output. Please try transcribing again.'
          : 'The AI returned an empty transcription. Please try again with a clearer vocal track.',
      });
      return;
    }
    const parsed: unknown = withCheckMeta(checked.parsed, checked);

    const quality = readQuality(req.body.quality);
    const finished = await finishWithLrclibAndWordSync({
      parsed,
      titleHint: earlyItunes?.title || earlyLrclib?.trackName || titleHint,
      artistHint: earlyItunes?.artist || earlyLrclib?.artistName || artistHint,
      audio: file.buffer,
      mimeType,
      durationSec,
      durationKnown: resolvedDuration.known,
      quality,
      knownLrclib: earlyLrclib,
    });

    res.json({
      result: finished.result,
      lrclib: finished.lrclib,
      stageUsed,
      hasVerbatimPass: stageUsed === 'two_stage_transcribe_plus_alignment',
    });
  } catch (err) {
    const { status, message } = getReadableApiError(err);
    console.error('Transcribe API error:', message);
    res.status(status).json({ error: message });
  }
});

// Streaming free-tier AI agent: transcribe -> web search & verify -> high-thinking precision alignment
app.post('/api/transcribe-stream', upload.single('audio'), async (req, res) => {
  if (!process.env.GEMINI_API_KEY) {
    res.status(500).json({
      error: 'GEMINI_API_KEY is not configured on the server. Please add it in Settings > Secrets.',
    });
    return;
  }

  const file = req.file;
  if (!file || !file.buffer || file.buffer.length === 0) {
    res.status(400).json({ error: 'Please upload a valid audio or video file.' });
    return;
  }

  const fileName = String(req.body.fileName || file.originalname || 'track').slice(0, 200);
  const resolvedDuration = resolveAudioDuration(req.body.durationSec, file.buffer, normalizeMimeType(req.body.mimeType || file.mimetype, fileName));
  const durationSec = resolvedDuration.durationSec;
  // 0 = unknown length: timing repair keeps every line instead of clamping to a guess.
  const repairDurationSec = resolvedDuration.known ? durationSec : 0;
  const fileHints = parseSongHintFromFileName(fileName);
  const languageHint = String(req.body.languageHint || '').trim().slice(0, 64);
  const titleHint = String(req.body.titleHint || '').trim().slice(0, 120) || fileHints.title;
  const artistHint = String(req.body.artistHint || '').trim().slice(0, 120) || fileHints.artist;
  const existingLyrics = String(req.body.existingLyrics || '').trim().slice(0, 15000);
  const videoReferenceUsed = String(req.body.videoReferenceUsed || '') === 'true';
  const rawEnergyHints = String(req.body.energyHints || '').trim().slice(0, 64000);
  const energySummaryText = buildEnergySummaryText(rawEnergyHints, durationSec);
  const mimeType = normalizeMimeType(req.body.mimeType || file.mimetype, fileName);
  const base64Audio = file.buffer.toString('base64');

  // Switch response to SSE stream
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let clientClosed = false;
  const safeWrite = (chunk: string) => {
    if (clientClosed || res.writableEnded || res.destroyed) return;
    try {
      res.write(chunk);
    } catch {
      clientClosed = true;
    }
  };

  const heartbeatTimer = setInterval(() => {
    safeWrite(': keepalive\n\n');
  }, 5000);

  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
    }
    clearInterval(heartbeatTimer);
  });

  safeWrite(': stream-open\n\n');

  const sendEvent = (eventType: string, payload: Record<string, unknown>) => {
    safeWrite(`event: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`);
  };

  const seenUrls = new Map<string, SearchSource>();
  const seenQueries = new Set<string>();
  const allThoughts: string[] = [];

  try {
    // Start instant parallel LRCLIB + iTunes lookup right away while Stage 1 listens
    // An exact LRCLIB track id (from the find-song agent) beats a fresh name search.
    const streamLrclibId = Number(req.body.lrclibId);
    const fastLrclibPromise = Number.isInteger(streamLrclibId) && streamLrclibId > 0 || titleHint
      ? runTimed(
          Number.isInteger(streamLrclibId) && streamLrclibId > 0
            ? fetchLrclibById(streamLrclibId).then((hit) => hit || (titleHint ? fetchLrclib(titleHint, artistHint) : null))
            : fetchLrclib(titleHint, artistHint),
          4500,
          null
        ).then((hit) => {
          if (hit?.trackName) {
            const label = hit.syncedLyrics ? `LRCLIB Synced · ${hit.trackName}` : `LRCLIB Lyrics · ${hit.trackName}`;
            const url = hit.id ? `https://lrclib.net/api/get/${hit.id}` : 'https://lrclib.net';
            if (!seenUrls.has(url)) {
              const src: SearchSource = { url, title: label };
              seenUrls.set(url, src);
              sendEvent('search_source', { source: src });
            }
          }
          return hit;
        })
      : Promise.resolve(null);

    const fastItunesPromise = titleHint
      ? runTimed(fetchItunesMetadata(titleHint, artistHint), 3500, null).then((meta) => {
          if (meta?.title) {
            const queryText = `${meta.artist ? `${meta.artist} - ` : ''}${meta.title}`;
            if (!seenQueries.has(queryText)) {
              seenQueries.add(queryText);
              sendEvent('search_query', { query: queryText });
            }
            if (meta.url && !seenUrls.has(meta.url)) {
              const src: SearchSource = { url: meta.url, title: `${meta.title} · ${meta.artist || 'Apple Music'}` };
              seenUrls.set(meta.url, src);
              sendEvent('search_source', { source: src });
            }
          }
          return meta;
        })
      : Promise.resolve(null);

    // Stage 1: Verbatim vocal transcription with free-tier gemini-3.5-transcribe (v1beta)
    let verbatimTranscript = existingLyrics;
    let stageUsed = existingLyrics
      ? videoReferenceUsed
        ? 'video_lyrics_ref_agent_alignment'
        : 'user_lyrics_agent_alignment'
      : 'helium_agent_direct';

    if (existingLyrics) {
      sendEvent('stage', {
        step: 'transcribe',
        status: 'done',
        label: videoReferenceUsed
          ? 'Using on-screen video lyrics as reference'
          : 'Using your provided lyrics as reference',
        progress: 40,
      });
    } else {
      sendEvent('stage', {
        step: 'transcribe',
        status: 'active',
        label: 'Listening closely and transcribing vocals',
        progress: 24,
      });

      try {
        const transcribeInteraction = await runTimed(
          withModelFallback(TRANSCRIBE_MODELS, (model) => audioAi.interactions.create({
          model,
          input: [
            {
              type: 'audio',
              data: base64Audio,
              mime_type: mimeType,
            },
            {
              type: 'text',
              text: buildVerbatimTranscribePrompt(languageHint),
            },
          ],
          store: false,
          }), 'Stream transcribe'),
          12000,
          null
        );
        const text = cleanTranscriptText(transcribeInteraction?.output_text || '', { durationSec });
        if (text && text.length > 0) {
          verbatimTranscript = text;
          stageUsed = 'agent_transcribe_search_align';
          sendEvent('draft_text', {
            snippet: text.length > 260 ? `${text.slice(0, 260)}…` : text,
            lineCount: text.split(/\r?\n/).filter((l) => l.trim().length > 0).length,
          });
          sendEvent('stage', {
            step: 'transcribe',
            status: 'done',
            label: 'Draft vocal transcript captured',
            progress: 48,
          });
        } else {
          sendEvent('stage', {
            step: 'transcribe',
            status: 'skipped',
            label: 'Switching to direct multimodal listening',
            progress: 48,
          });
        }
      } catch (transcribeErr) {
        console.warn('Stream Stage 1 gemini-3.5-transcribe fallback:', transcribeErr instanceof Error ? transcribeErr.message : String(transcribeErr));
        sendEvent('stage', {
          step: 'transcribe',
          status: 'skipped',
          label: 'Direct listening mode activated',
          progress: 48,
        });
      }
    }

    if (clientClosed) return;

    // Stage 2: Instant LRCLIB + iTunes match + fast bounded Gemini google_search verification
    sendEvent('stage', {
      step: 'search',
      status: 'active',
      label: 'Instantly matching song name & official lyrics',
      progress: 48,
    });

    let earlyLrclib = await fastLrclibPromise;
    let earlyItunes = await fastItunesPromise;
    let resolvedTitle = earlyItunes?.title || earlyLrclib?.trackName || titleHint;
    let resolvedArtist = earlyItunes?.artist || earlyLrclib?.artistName || artistHint;

    let webVerifiedNotes = '';
    if (earlyItunes || earlyLrclib) {
      const bits = [
        resolvedTitle ? `Title: ${resolvedTitle}` : '',
        resolvedArtist ? `Artist: ${resolvedArtist}` : '',
        earlyItunes?.album || earlyLrclib?.albumName ? `Album: ${earlyItunes?.album || earlyLrclib?.albumName}` : '',
        earlyItunes?.genre ? `Genre: ${earlyItunes.genre}` : '',
      ].filter(Boolean);
      webVerifiedNotes = bits.join('\n');
    }

    // If we ALREADY got human-synced or plain official lyrics from LRCLIB, skip slow web search!
    const hasOfficialLyricsAlready = Boolean(earlyLrclib?.syncedLyrics || earlyLrclib?.plainLyrics || existingLyrics);
    if (hasOfficialLyricsAlready && resolvedTitle) {
      sendEvent('stage', {
        step: 'search',
        status: 'done',
        label: `Instant match: ${resolvedTitle}${resolvedArtist ? ` — ${resolvedArtist}` : ''}`,
        progress: 62,
      });
    } else {
      sendEvent('stage', {
        step: 'search',
        status: 'active',
        label: 'Fast web search for song name & official lyrics',
        progress: 52,
      });
      const snippet = buildLyricsSyncSnippet(verbatimTranscript, 1200);
      let searchStopped = false;
      const runFastWebSearch = async () => {
        const searchPromptLines = [
          'Identify this song FAST and verify key lyric corrections.',
          resolvedTitle ? `Title hint: "${resolvedTitle}"` : '',
          resolvedArtist ? `Artist hint: "${resolvedArtist}"` : '',
          !resolvedTitle && fileHints.title ? `File hint: "${fileHints.title}"` : '',
          languageHint ? `Language: "${languageHint}"` : '',
          snippet
            ? `Distinctive sung lines:\n"""\n${snippet}\n"""`
            : 'Listen to the audio snippet to identify the song title and artist.',
          'Reply VERY concisely (under 180 words):',
          'Title: <exact title or Unconfirmed>',
          'Artist: <exact artist or Unconfirmed>',
          'Album: <album or empty>',
          'BPM: <number or 0>',
          'Corrections: <only misheard lyric lines corrected>',
        ].filter(Boolean);

        const searchInput: Array<Record<string, unknown>> = [];
        if (!snippet) {
          searchInput.push({ type: 'audio', data: base64Audio, mime_type: mimeType });
        }
        searchInput.push({ type: 'text', text: searchPromptLines.join('\n') });

        const searchStream = await withModelFallback(HELIUM_MODELS, (model) => ai.interactions.create({
          model,
          input: searchInput as never,
          tools: [{ type: 'google_search' }],
          generation_config: {
            thinking_level: 'low',
          },
          stream: true,
          store: false,
        }), 'Stream web search');

        const searchTextParts: string[] = [];
        for await (const event of searchStream) {
          if (clientClosed || searchStopped) break;
          const ev = event as unknown as Record<string, unknown>;
          const evType = ev.event_type;

          if (evType === 'step.delta') {
            const delta = ev.delta as Record<string, unknown> | undefined;
            if (!delta) continue;
            if (delta.type === 'thought_summary' || delta.type === 'thought') {
              const chunk = extractTextFromBlocks(delta.content ?? delta.text);
              if (chunk) {
                allThoughts.push(chunk);
                sendEvent('thought', { step: 'search', text: chunk });
              }
            } else if (delta.type === 'text') {
              const chunk = extractTextFromBlocks(delta.text ?? delta.content);
              if (chunk) {
                searchTextParts.push(chunk);
              }
            }
          } else if (evType === 'step.start' || evType === 'step.stop') {
            const step = ev.step;
            extractSourcesAndQueriesFromStep(
              step,
              seenUrls,
              seenQueries,
              (src) => sendEvent('search_source', { source: src }),
              (q) => sendEvent('search_query', { query: q })
            );
            if (evType === 'step.stop' && step && typeof step === 'object' && (step as { type?: unknown }).type === 'thought') {
              const summaryText = extractTextFromBlocks((step as { summary?: unknown }).summary);
              if (summaryText && !allThoughts.join('').includes(summaryText.slice(0, 40))) {
                allThoughts.push(summaryText);
                sendEvent('thought', { step: 'search', text: `${summaryText}\n` });
              }
            }
          } else if (evType === 'interaction.completed') {
            const interaction = ev.interaction as { steps?: unknown[] } | undefined;
            for (const st of interaction?.steps ?? []) {
              extractSourcesAndQueriesFromStep(
                st,
                seenUrls,
                seenQueries,
                (src) => sendEvent('search_source', { source: src }),
                (q) => sendEvent('search_query', { query: q })
              );
            }
          }
        }
        return searchTextParts.join('').trim();
      };

      try {
        // Hard 10s cap ensures web search NEVER stalls for >1 minute
        const fastNotes = await runTimed(runFastWebSearch(), 10000, '').finally(() => {
          searchStopped = true;
        });
        if (fastNotes) {
          webVerifiedNotes = [webVerifiedNotes, fastNotes].filter(Boolean).join('\n');
          const discovered = parseIdentifiedFromNotes(fastNotes);
          if (discovered.title && !resolvedTitle) resolvedTitle = discovered.title;
          if (discovered.artist && !resolvedArtist) resolvedArtist = discovered.artist;
          if (discovered.title && !earlyLrclib) {
            const [newLrclib, newItunes] = await Promise.all([
              runTimed(fetchLrclib(discovered.title, discovered.artist || resolvedArtist), 2500, null),
              !earlyItunes ? runTimed(fetchItunesMetadata(discovered.title, discovered.artist || resolvedArtist), 2500, null) : Promise.resolve(earlyItunes),
            ]);
            if (newLrclib) {
              earlyLrclib = newLrclib;
              const url = newLrclib.id ? `https://lrclib.net/api/get/${newLrclib.id}` : 'https://lrclib.net';
              if (!seenUrls.has(url)) {
                const src: SearchSource = { url, title: `LRCLIB · ${newLrclib.trackName || discovered.title}` };
                seenUrls.set(url, src);
                sendEvent('search_source', { source: src });
              }
            }
            if (newItunes) {
              earlyItunes = newItunes;
              resolvedTitle = newItunes.title || resolvedTitle;
              resolvedArtist = newItunes.artist || resolvedArtist;
            }
          }
        }
        sendEvent('stage', {
          step: 'search',
          status: seenUrls.size > 0 || webVerifiedNotes.length > 0 ? 'done' : 'skipped',
          label:
            seenUrls.size > 0
              ? `Verified via ${seenUrls.size} ${seenUrls.size === 1 ? 'source' : 'sources'}${resolvedTitle ? ` · ${resolvedTitle}` : ''}`
              : resolvedTitle
                ? `Identified: ${resolvedTitle}${resolvedArtist ? ` — ${resolvedArtist}` : ''}`
                : 'Continuing directly from vocal audio',
          progress: 62,
        });
      } catch (searchErr) {
        console.warn('Stream Stage 2 google_search fallback:', searchErr instanceof Error ? searchErr.message : String(searchErr));
        sendEvent('stage', {
          step: 'search',
          status: earlyItunes || earlyLrclib ? 'done' : 'skipped',
          label:
            earlyItunes || earlyLrclib
              ? `Matched ${resolvedTitle}`
              : 'Continuing directly from vocal audio',
          progress: 62,
        });
      }
    }

    if (clientClosed) return;

    // Stage 3: Fast, karaoke-grade word alignment with live streamed word_progress events
    const estimatedTotalLines = Math.max(
      4,
      (verbatimTranscript || existingLyrics || earlyLrclib?.plainLyrics || '')
        .split(/\r?\n/)
        .filter((l) => l.trim().length > 0).length || 12
    );

    sendEvent('stage', {
      step: 'align',
      status: 'active',
      label: 'Syncing lyrics word-by-word to vocal onsets',
      progress: 66,
    });
    sendEvent('word_progress', {
      phase: 'aligning',
      linesDone: 0,
      wordsDone: 0,
      estimatedTotalLines,
      progressPct: 4,
      recentLines: [],
    });

    const quality = readQuality(req.body.quality);

    const alignPromptLines = buildAlignmentPromptLines({
      durationSec,
      fileName,
      titleHint: resolvedTitle,
      artistHint: resolvedArtist,
      languageHint,
      energySummaryText,
      verbatimTranscript,
      webVerifiedNotes,
      officialLyrics: earlyLrclib?.plainLyrics || undefined,
      videoReferenceUsed,
    });

    const alignStream = await retryWithFallback(HELIUM_MODELS, 'Stream alignment', (model) =>
      withSamplingFallback('medium', (generation_config) =>
        runTimedOrThrow(
          ai.interactions.create({
            model,
            system_instruction: ALIGNMENT_SYSTEM_INSTRUCTION,
            input: [
              {
                type: 'audio',
                data: base64Audio,
                mime_type: mimeType,
              },
              {
                type: 'text',
                text: alignPromptLines.join('\n'),
              },
            ],
            generation_config,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: LYRICS_ALIGNMENT_SCHEMA,
            },
            stream: true,
            store: false,
          }),
          24_000,
          `Stream alignment (${model})`
        )
      )
    );

    const outputParts: string[] = [];
    let streamedChars = 0;
    let lastProgressTick = 66;
    let lastEmitMs = 0;
    let lastEmittedLineCount = 0;

    for await (const event of alignStream) {
      if (clientClosed) break;
      const ev = event as unknown as Record<string, unknown>;
      const evType = ev.event_type;

      if (evType === 'step.delta') {
        const delta = ev.delta as Record<string, unknown> | undefined;
        if (!delta) continue;
        if (delta.type === 'thought_summary' || delta.type === 'thought') {
          const chunk = extractTextFromBlocks(delta.content ?? delta.text);
          if (chunk) {
            allThoughts.push(chunk);
            sendEvent('thought', { step: 'align', text: chunk });
            if (lastProgressTick < 74) {
              lastProgressTick += 1;
              sendEvent('progress', { progress: lastProgressTick });
            }
          }
        } else if (delta.type === 'text') {
          const chunk = extractTextFromBlocks(delta.text ?? delta.content);
          if (chunk) {
            outputParts.push(chunk);
            streamedChars += chunk.length;
            const nowMs = Date.now();
            if (nowMs - lastEmitMs >= 160 || chunk.includes('}')) {
              const preview = extractStreamedLyricLines(outputParts.join(''));
              if (preview.lines.length > lastEmittedLineCount || nowMs - lastEmitMs >= 320) {
                lastEmitMs = nowMs;
                lastEmittedLineCount = preview.lines.length;
                const lastLine = preview.lines[preview.lines.length - 1];
                const timePct = lastLine && durationSec > 1 ? Math.min(1, lastLine.end / durationSec) : 0;
                const countPct = Math.min(1, preview.lines.length / estimatedTotalLines);
                const wordPct = Math.max(countPct, timePct);
                const pct = preview.lines.length === 0 ? 5 : Math.max(8, Math.min(86, Math.round(wordPct * 86)));
                sendEvent('word_progress', {
                  phase: 'aligning',
                  linesDone: preview.lines.length,
                  wordsDone: preview.wordsCount,
                  estimatedTotalLines: Math.max(estimatedTotalLines, preview.lines.length),
                  progressPct: pct,
                  recentLines: preview.lines.slice(-6),
                  title: preview.title || resolvedTitle || undefined,
                  artist: preview.artist || resolvedArtist || undefined,
                });
                const overallEst = Math.max(lastProgressTick, Math.min(86, 66 + Math.round(wordPct * 20)));
                if (overallEst > lastProgressTick) {
                  lastProgressTick = overallEst;
                  sendEvent('progress', { progress: overallEst });
                }
              }
            }
          }
        }
      } else if (evType === 'step.stop') {
        const step = ev.step;
        if (step && typeof step === 'object' && (step as { type?: unknown }).type === 'thought') {
          const summaryText = extractTextFromBlocks((step as { summary?: unknown }).summary);
          if (summaryText && !allThoughts.join('').includes(summaryText.slice(0, 40))) {
            allThoughts.push(summaryText);
            sendEvent('thought', { step: 'align', text: `${summaryText}\n` });
          }
        }
      }
    }

    if (clientClosed) return;

    const rawOutput = outputParts.join('').trim();
    // Tolerant parse (a dropped stream keeps every complete line), then sanity checks; a failed
    // check or unreadable output is re-asked once with the problems spelled out.
    const checked = await checkAndReaskAlignment({
      parsed: parseAlignmentOutput(rawOutput, repairDurationSec),
      base64Audio,
      mimeType,
      promptLines: alignPromptLines,
      systemInstruction: ALIGNMENT_SYSTEM_INSTRUCTION,
      durationSec: repairDurationSec,
      referenceText: verbatimTranscript,
      rawEnergyHints,
      onRetry: () =>
        sendEvent('stage', { step: 'align', status: 'active', label: 'Double-checking the lyrics against the vocals', progress: 86 }),
    });
    if (clientClosed) return;
    if (!checked.parsed) {
      sendEvent('error', {
        error: rawOutput
          ? 'Could not parse AI timing output. Please try transcribing again.'
          : 'The AI returned an empty transcription. Please try again with a clearer vocal track.',
      });
      res.end();
      return;
    }
    const parsed: unknown = withCheckMeta(checked.parsed, checked);

    // Backfill canonical title/artist from iTunes/LRCLIB if Gemini didn't identify it
    if (parsed && typeof parsed === 'object') {
      const pObj = parsed as { title?: string; artist?: string; album?: string; genre?: string; isIdentified?: boolean };
      if (!pObj.title && resolvedTitle) pObj.title = resolvedTitle;
      if ((!pObj.artist || /^unknown artist$/i.test(pObj.artist)) && resolvedArtist) pObj.artist = resolvedArtist;
      if (!pObj.album && (earlyItunes?.album || earlyLrclib?.albumName)) pObj.album = earlyItunes?.album || earlyLrclib?.albumName;
      if (!pObj.genre && earlyItunes?.genre) pObj.genre = earlyItunes.genre;
      if ((earlyItunes || earlyLrclib) && pObj.isIdentified === false) pObj.isIdentified = true;
    }

    const finished = await finishWithLrclibAndWordSync({
      parsed,
      titleHint: resolvedTitle,
      artistHint: resolvedArtist,
      audio: file.buffer,
      mimeType,
      durationSec,
      durationKnown: resolvedDuration.known,
      quality,
      knownLrclib: earlyLrclib,
      onStage: (label, progress) => sendEvent('stage', { step: 'align', status: 'active', label, progress }),
      onWordProgress: (info) => {
        const pct = Math.min(99, 86 + Math.round((info.done / Math.max(1, info.total)) * 13));
        sendEvent('word_progress', {
          phase: 'refining',
          linesDone: info.linesDone,
          wordsDone: info.wordsTimed,
          estimatedTotalLines: Math.max(info.totalLines, info.linesDone),
          chunkDone: info.done,
          chunkTotal: info.total,
          progressPct: pct,
          recentLines: info.recentLines,
        });
        sendEvent('progress', { progress: Math.max(88, Math.min(97, pct)) });
      },
    });
    if (clientClosed) return;

    const finalLines = ((finished.result as { lines?: StreamedLyricLine[] } | undefined)?.lines || []);
    const finalWordCount = finalLines.reduce((sum, l) => sum + (Array.isArray(l.words) ? l.words.length : 0), 0);
    sendEvent('word_progress', {
      phase: 'done',
      linesDone: finalLines.length,
      wordsDone: finalWordCount,
      estimatedTotalLines: finalLines.length,
      progressPct: 100,
      recentLines: finalLines.slice(-6),
    });

    sendEvent('stage', {
      step: 'align',
      status: 'done',
      label: finished.lrclib?.syncedLyrics
        ? 'Word timing complete · human line timing found on LRCLIB'
        : 'Precision word-level timing complete',
      progress: 98,
    });

    sendEvent('result', {
      result: finished.result,
      lrclib: finished.lrclib,
      stageUsed,
      sources: Array.from(seenUrls.values()),
      searchQueries: Array.from(seenQueries.values()),
      thoughtSummary: allThoughts.join('').trim(),
      progress: 100,
    });
    res.end();
  } catch (err) {
    const { message } = getReadableApiError(err);
    console.error('Transcribe stream API error:', message);
    sendEvent('error', { error: message });
    if (!res.writableEnded) res.end();
  } finally {
    clearInterval(heartbeatTimer);
  }
});

/* ------------------------------ AI agent: find song + sync -------------------------------- */

/** One exact LRCLIB track by id (never throws). */
async function fetchLrclibById(id: number): Promise<LrclibTrack | null> {
  if (!Number.isInteger(id) || id <= 0) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const resp = await fetch(`https://lrclib.net/api/get/${id}`, {
      headers: { 'User-Agent': LRCLIB_UA, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const x = (await resp.json()) as LrclibTrack;
    if (!x || (!x.syncedLyrics && !x.plainLyrics)) return null;
    return {
      id: x.id,
      trackName: x.trackName,
      artistName: x.artistName,
      albumName: x.albumName,
      duration: x.duration,
      syncedLyrics: typeof x.syncedLyrics === 'string' ? x.syncedLyrics.slice(0, 60000) : null,
      plainLyrics: typeof x.plainLyrics === 'string' ? x.plainLyrics.slice(0, 30000) : null,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Every LRCLIB search hit for a guess (strict title+artist, then free text). Never throws. */
async function searchLrclibCandidates(title: string, artist: string): Promise<LrclibTrack[]> {
  const t = title.trim();
  const a = artist.trim();
  if (!t) return [];
  const run = async (params: URLSearchParams): Promise<LrclibTrack[]> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const resp = await fetch(`https://lrclib.net/api/search?${params.toString()}`, {
        headers: { 'User-Agent': LRCLIB_UA, Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!resp.ok) return [];
      const list = (await resp.json()) as LrclibTrack[];
      return Array.isArray(list) ? list.slice(0, 12) : [];
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  };
  const strict = new URLSearchParams({ track_name: t });
  if (a) strict.set('artist_name', a);
  const q = [t, a].filter(Boolean).join(' ');
  const [x, y] = await Promise.all([run(strict), q.length >= 3 ? run(new URLSearchParams({ q })) : Promise.resolve([])]);
  return [...x, ...y].map((c) => ({
    id: c.id,
    trackName: c.trackName,
    artistName: c.artistName,
    albumName: c.albumName,
    duration: c.duration,
    syncedLyrics: typeof c.syncedLyrics === 'string' ? c.syncedLyrics.slice(0, 60000) : null,
    plainLyrics: typeof c.plainLyrics === 'string' ? c.plainLyrics.slice(0, 30000) : null,
  }));
}

const SONG_ID_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Exact original song title, or "" if you do not recognise it.' },
    artist: { type: 'string', description: 'Original performing artist, or "".' },
    confidence: { type: 'number', description: '0..1 how sure you are this is the song.' },
    tempo: { type: 'string', enum: ['normal', 'sped_up', 'slowed'], description: 'Is this a sped-up / nightcore or slowed edit of the original?' },
    heardLyrics: { type: 'string', description: 'The first sung lines you hear, verbatim, one per line.' },
  },
  required: ['title', 'artist', 'confidence', 'tempo', 'heardLyrics'],
} as const;

/** Gemini listens to the audio and names the song (works on sped-up / nightcore edits too). */
async function geminiIdentifySong(params: {
  base64Audio: string;
  mimeType: string;
  titleHint: string;
  artistHint: string;
  fileName: string;
}): Promise<{ title: string; artist: string; confidence: number; tempo: string; heardLyrics: string } | null> {
  try {
    const interaction = await withModelFallback(HELIUM_MODELS, (model) =>
      runTimedOrThrow(
        ai.interactions.create({
          model,
          input: [
            { type: 'audio', data: params.base64Audio, mime_type: params.mimeType },
            {
              type: 'text',
              text: [
                'Identify the song in this audio. It may be a sped-up, nightcore, slowed or pitched edit of a released song, or a short clip from the middle of it.',
                'Name the ORIGINAL song and its original artist. Do not invent: if you do not recognise it, return empty title and artist with low confidence.',
                params.titleHint ? `The user says the title is: "${params.titleHint}".` : '',
                params.artistHint ? `The user says the artist is: "${params.artistHint}".` : '',
                params.fileName ? `File name: "${params.fileName}".` : '',
                'Also write down the first sung lines you hear, verbatim.',
              ]
                .filter(Boolean)
                .join('\n'),
            },
          ],
          generation_config: { thinking_level: 'low' },
          response_format: { type: 'text', mime_type: 'application/json', schema: SONG_ID_SCHEMA },
          store: false,
        } as never),
        12_000,
        `Song identify (${model})`
      ), 'Song identify');
    const raw = (interaction as { output_text?: string }).output_text;
    if (!raw) return null;
    const j = parseModelJson(raw).value as Record<string, unknown>;
    return {
      title: String(j.title || '').trim().slice(0, 160),
      artist: String(j.artist || '').trim().slice(0, 160),
      confidence: Math.max(0, Math.min(1, Number(j.confidence) || 0)),
      tempo: String(j.tempo || 'normal'),
      heardLyrics: String(j.heardLyrics || '').trim().slice(0, 4000),
    };
  } catch (err) {
    console.warn('Song identify (audio) failed:', err instanceof Error ? err.message : String(err));
    return null;
  }
}

/** Verbatim transcript of the sung vocals (the same transcribe model the import stream uses). */
async function geminiTranscribeVocals(base64Audio: string, mimeType: string, languageHint: string): Promise<string> {
  try {
    const out = await runTimed(
      withModelFallback(TRANSCRIBE_MODELS, (model) => audioAi.interactions.create({
        model,
        input: [
          { type: 'audio', data: base64Audio, mime_type: mimeType },
          {
            type: 'text',
            text: buildVerbatimTranscribePrompt(languageHint),
          },
        ],
        store: false,
      } as never), 'Agent transcribe'),
      10_000,
      null
    );
    // Lyric lines only: chatter or "[Chorus]" labels would otherwise count as heard lyrics.
    return cleanTranscriptText(String((out as { output_text?: string } | null)?.output_text || ''));
  } catch (err) {
    console.warn('Agent transcription failed:', err instanceof Error ? err.message : String(err));
    return '';
  }
}

/** Web search on the transcript when nothing else named the song. */
async function webIdentifyFromLyrics(transcript: string): Promise<{ title: string; artist: string }> {
  const snippet = buildLyricsSyncSnippet(transcript, 700);
  if (!snippet) return { title: '', artist: '' };
  try {
    const interaction = await withModelFallback(HELIUM_MODELS, (model) =>
      runTimedOrThrow(
        ai.interactions.create({
          model,
          input: [
            {
              type: 'text',
              text: [
                'Which released song has these sung lyrics? Search the web. Reply in exactly two lines:',
                'Title: <exact title or Unconfirmed>',
                'Artist: <exact artist or Unconfirmed>',
                `Lyrics:\n"""\n${snippet}\n"""`,
              ].join('\n'),
            },
          ],
          tools: [{ type: 'google_search' }],
          generation_config: { thinking_level: 'low' },
          store: false,
        } as never),
        10_000,
        `Web identify (${model})`
      ), 'Web identify');
    return parseIdentifiedFromNotes(String((interaction as { output_text?: string }).output_text || ''));
  } catch (err) {
    console.warn('Web identify failed:', err instanceof Error ? err.message : String(err));
    return { title: '', artist: '' };
  }
}

/**
 * Step 1 + 2 of "AI: find song + sync": identify the song in the audio and find its real lyrics.
 *   - guesses: what the user typed > Gemini listening to the audio > file name > web search
 *   - LRCLIB candidates for every guess, ranked by how much of a Gemini transcript of the audio
 *     appears in their lyrics (so the right title with the wrong lyrics is rejected)
 * The client then times the confirmed lyrics against the audio (/api/refine-timing with lrclibId)
 * and anchors / tempo-scales them with LRCLIB's timestamps.
 */
app.post('/api/identify-song', upload.single('audio'), async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }
    const file = req.file;
    if (!file || !file.buffer || file.buffer.length === 0) {
      res.status(400).json({ error: 'Attach the track audio so the agent can listen to it.' });
      return;
    }
    const fileName = String(req.body.fileName || file.originalname || '').slice(0, 200);
    const durationSec = Math.max(1, Math.min(7200, Number(req.body.durationSec) || 180));
    const titleHint = String(req.body.titleHint || '').trim().slice(0, 160);
    const artistHint = String(req.body.artistHint || '').trim().slice(0, 160);
    const languageHint = String(req.body.languageHint || '').trim().slice(0, 64);
    const fileHints = parseSongHintFromFileName(fileName);
    const mimeType = normalizeMimeType(req.body.mimeType || file.mimetype, fileName);
    const base64Audio = file.buffer.toString('base64');

    // Listen (identify) and transcribe in parallel; hint-based LRCLIB searches start right away.
    const hintSearch = Promise.all([
      titleHint ? searchLrclibCandidates(titleHint, artistHint) : Promise.resolve([] as LrclibTrack[]),
      fileHints.title && fileHints.title !== titleHint ? searchLrclibCandidates(fileHints.title, fileHints.artist) : Promise.resolve([] as LrclibTrack[]),
    ]);
    const [heard, transcriptRaw] = await Promise.all([
      runTimed(geminiIdentifySong({ base64Audio, mimeType, titleHint, artistHint, fileName }), 18000, null),
      runTimed(geminiTranscribeVocals(base64Audio, mimeType, languageHint), 12000, ''),
    ]);
    const transcript = transcriptRaw || heard?.heardLyrics || '';

    let guesses = collectSongGuesses([
      { title: titleHint, artist: artistHint, source: 'user' },
      heard && heard.confidence >= 0.3 ? { title: heard.title, artist: heard.artist, source: 'audio' } : null,
      { title: fileHints.title, artist: fileHints.artist, source: 'filename' },
    ]);
    const [hintA, hintB] = await hintSearch;
    const candidates: LrclibTrack[] = [...hintA, ...hintB];
    const audioGuess = guesses.find((g) => g.source === 'audio');
    if (audioGuess) candidates.push(...(await searchLrclibCandidates(audioGuess.title, audioGuess.artist)));

    let ranked = rankLrclibCandidates({ candidates, guesses, transcript, clipDurationSec: durationSec });
    let usedWeb = false;
    if ((!ranked[0] || !ranked[0].confirmed) && transcript) {
      // Nothing confirmed: ask the web which song has these lyrics, then search LRCLIB again.
      const web = await runTimed(webIdentifyFromLyrics(transcript), 15000, { title: '', artist: '' });
      if (web.title) {
        usedWeb = true;
        guesses = collectSongGuesses([...guesses, { ...web, source: 'web' }]);
        candidates.push(...(await searchLrclibCandidates(web.title, web.artist)));
        ranked = rankLrclibCandidates({ candidates, guesses, transcript, clipDurationSec: durationSec });
      }
    }

    const best = ranked[0] || null;
    const topGuess = guesses[0] || null;
    const song = best
      ? {
          title: best.candidate.trackName || topGuess?.title || '',
          artist: best.candidate.artistName || topGuess?.artist || '',
          album: best.candidate.albumName || '',
          source: best.matchedSource || topGuess?.source || 'audio',
        }
      : topGuess
        ? { title: topGuess.title, artist: topGuess.artist, album: '', source: topGuess.source }
        : null;

    res.json({
      song,
      confirmed: Boolean(best?.confirmed),
      lyricScore: best?.lyricScore ?? null,
      tempoHint: heard?.tempo || 'normal',
      usedWebSearch: usedWeb,
      lrclib: best ? best.candidate : null,
      candidates: ranked
        .filter((r, i, all) => {
          // Same song, same length = same choice for the user: list it once.
          const key = (x: typeof r) =>
            `${simpleNorm(x.candidate.trackName || '')}|${simpleNorm(x.candidate.artistName || '')}|${Math.round((x.candidate.duration || 0) / 4)}`;
          return all.findIndex((o) => key(o) === key(r)) === i;
        })
        .slice(0, 6)
        .map((r) => ({
        id: r.candidate.id,
        trackName: r.candidate.trackName,
        artistName: r.candidate.artistName,
        albumName: r.candidate.albumName,
        duration: r.candidate.duration,
        hasSynced: Boolean(r.candidate.syncedLyrics),
        lyricScore: r.lyricScore,
        score: r.score,
        confirmed: r.confirmed,
      })),
      transcript: transcript.slice(0, 8000),
      // Only a full transcription of the whole upload may stand in for the lyrics of the song. The
      // identify call's "first lines you hear" is a snippet: used as the alignment reference it
      // made the model time only those few lines (the rest of the song went missing).
      transcriptComplete: Boolean(transcriptRaw) && transcript.length <= 8000,
    });
  } catch (err) {
    const { status, message } = getReadableApiError(err);
    console.error('Identify song API error:', message);
    res.status(status).json({ error: message });
  }
});

// LRCLIB lookup for the client (Re-sync of an existing project). `id` fetches one exact track
// (the song the user picked in "AI: find song + sync").
app.get('/api/lrclib', async (req, res) => {
  const title = String(req.query.title || '').trim().slice(0, 160);
  const artist = String(req.query.artist || '').trim().slice(0, 160);
  const idNum = Number(req.query.id);
  if (Number.isInteger(idNum) && idNum > 0) {
    res.json({ track: await fetchLrclibById(idNum) });
    return;
  }
  if (!title) {
    res.status(400).json({ error: 'title is required' });
    return;
  }
  res.json({ track: await fetchLrclib(title, artist) });
});

// Re-time user-edited lyrics against the uploaded audio: indexed per-word sync (chunked for long
// songs in Precise mode), with the older line-level pass as a fallback, plus LRCLIB anchors.
app.post('/api/refine-timing', upload.single('audio'), async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }

    const file = req.file;
    const lyricsText = String(req.body.lyricsText || '').trim().slice(0, 15000);
    const fileName = String(req.body.fileName || file?.originalname || 'track').slice(0, 200);
    const resolvedDuration = resolveAudioDuration(req.body.durationSec, file?.buffer, normalizeMimeType(req.body.mimeType || file?.mimetype, fileName));
    const durationSec = resolvedDuration.durationSec;
    const repairDurationSec = resolvedDuration.known ? durationSec : 0;
    const quality = readQuality(req.body.quality);
    const titleHint = String(req.body.titleHint || '').trim().slice(0, 160);
    const artistHint = String(req.body.artistHint || '').trim().slice(0, 160);

    if (!file || !file.buffer) {
      res.status(400).json({ error: 'Attach the track audio to re-sync lyric timing.' });
      return;
    }
    if (!lyricsText) {
      res.status(400).json({ error: 'Provide lyrics text to align.' });
      return;
    }

    const mimeType = normalizeMimeType(req.body.mimeType || file.mimetype, fileName);
    // Current line timing (if sent) is the fallback for words the model could not place.
    let knownLines: Array<{ text: string; section?: string; start?: number; end?: number }> = lyricsText
      .split(/\r?\n/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((text) => ({ text }));
    try {
      const lj = JSON.parse(String(req.body.linesJson || 'null')) as Array<{ text?: string; section?: string; start?: number; end?: number }> | null;
      if (Array.isArray(lj) && lj.length > 0) {
        knownLines = lj
          .filter((l) => l && typeof l.text === 'string' && l.text.trim())
          .slice(0, 300)
          .map((l) => ({ text: String(l.text).trim(), section: l.section ? String(l.section) : undefined, start: Number(l.start), end: Number(l.end) }));
      }
    } catch {
      /* ignore malformed linesJson */
    }

    // An exact LRCLIB track (picked by the find-song agent or the user) beats a fresh name search.
    const lrclibIdNum = Number(req.body.lrclibId);
    const lrclibPromise =
      Number.isInteger(lrclibIdNum) && lrclibIdNum > 0
        ? fetchLrclibById(lrclibIdNum).then((hit) => hit || (titleHint ? fetchLrclib(titleHint, artistHint) : null))
        : titleHint
          ? fetchLrclib(titleHint, artistHint)
          : Promise.resolve(null);

    let result: unknown = null;
    try {
      result = await geminiWordSync({ audio: file.buffer, mimeType, lines: knownLines, durationSec, durationKnown: resolvedDuration.known, quality });
    } catch (err) {
      console.warn('Indexed word sync failed, using line-level pass:', err instanceof Error ? err.message : String(err));
    }

    if (!result) {
      const base64Audio = file.buffer.toString('base64');
      const interaction = await retryWithFallback(HELIUM_MODELS, 'Refine timing', (model) =>
        withSamplingFallback('high', (generation_config) =>
          ai.interactions.create({
            model,
            system_instruction:
              'You are a precision lyric alignment specialist. Keep the user-provided lyric lines verbatim in the exact order given, and time every line and word where it is actually sung in the audio.',
            input: [
              { type: 'audio', data: base64Audio, mime_type: mimeType },
              {
                type: 'text',
                text:
                  (resolvedDuration.known ? `Audio duration: ${durationSec.toFixed(2)} seconds.\n` : '') +
                  'Keep these exact lines. Give line and word start/end as plain SECONDS from the start of this audio file, a number with 2 decimals (65.32 means 1 min 5.32 s; never write minutes:seconds or minutes.seconds). ' +
                  'One word entry per whitespace-separated token, same order and spelling. Never space words evenly; held notes end when the note stops. ' +
                  'Do not add, drop or reword lines; lines that are not sung in this audio keep their place with your best estimate.\n\n' +
                  knownLines.map((l) => l.text).join('\n'),
              },
            ],
            generation_config,
            response_format: { type: 'text', mime_type: 'application/json', schema: LYRICS_ALIGNMENT_SCHEMA },
            store: false,
          })
        )
      );
      const rawOutput = interaction.output_text;
      if (!rawOutput) {
        res.status(502).json({ error: 'Empty response while refining timing.' });
        return;
      }
      result = parseAlignmentOutput(rawOutput, repairDurationSec, { keepAllLines: true });
      if (!result) {
        res.status(502).json({ error: 'Could not read the AI timing output. Please try again.' });
        return;
      }
    }
    res.json({ result, lrclib: await lrclibPromise, quality });
  } catch (err) {
    const { status, message } = getReadableApiError(err);
    console.error('Refine timing API error:', message);
    res.status(status).json({ error: message });
  }
});

// Upload shared public song media (authenticated & verified users only)
app.post('/api/public-media', async (req, res, next) => {
  try {
    const decoded = await verifyBearerUser(req, true);
    publicMediaUpload.single('media')(req, res, async (uploadErr) => {
      if (uploadErr) {
        next(uploadErr);
        return;
      }
      try {
        const file = req.file;
        if (!file || !file.buffer || file.buffer.length === 0) {
          res.status(400).json({ error: 'Attach an audio or video file to upload.' });
          return;
        }
        const safeName = String(file.originalname || 'track.mp3').slice(0, 240);
        const mimeType = normalizePublicMediaMime(String(req.body?.mimeType || file.mimetype), safeName);
        if (!mimeType) {
          res.status(400).json({ error: 'Unsupported media format.' });
          return;
        }

        const mediaId = `med_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
        const binPath = path.resolve(PUBLIC_MEDIA_DIR, `${mediaId}.bin`);
        const metaPath = path.resolve(PUBLIC_MEDIA_DIR, `${mediaId}.json`);
        const tmpBinPath = path.resolve(PUBLIC_MEDIA_DIR, `${mediaId}.bin.tmp`);
        const tmpMetaPath = path.resolve(PUBLIC_MEDIA_DIR, `${mediaId}.json.tmp`);
        if (
          !binPath.startsWith(PUBLIC_MEDIA_DIR + path.sep) ||
          !metaPath.startsWith(PUBLIC_MEDIA_DIR + path.sep)
        ) {
          res.status(400).json({ error: 'Invalid media storage path.' });
          return;
        }

        await fs.promises.mkdir(PUBLIC_MEDIA_DIR, { recursive: true });
        await fs.promises.writeFile(tmpBinPath, file.buffer);
        const writtenStat = await fs.promises.stat(tmpBinPath);
        if (writtenStat.size !== file.buffer.length || writtenStat.size === 0) {
          await fs.promises.unlink(tmpBinPath).catch(() => undefined);
          res.status(500).json({ error: 'Media write verification failed. Please try again.' });
          return;
        }
        await fs.promises.rename(tmpBinPath, binPath);

        await fs.promises.writeFile(
          tmpMetaPath,
          JSON.stringify({
            mediaId,
            mimeType,
            sizeBytes: writtenStat.size,
            uploadedBy: decoded.uid,
            createdAt: Date.now(),
          })
        );
        await fs.promises.rename(tmpMetaPath, metaPath);

        res.status(201).json({
          mediaId,
          mimeType,
          sizeBytes: writtenStat.size,
        });
      } catch (innerErr) {
        const msg = innerErr instanceof Error ? innerErr.message : 'Unable to store public song file.';
        res.status(500).json({ error: msg });
      }
    });
  } catch (authErr) {
    const status = authErr && typeof authErr === 'object' && 'status' in authErr ? Number((authErr as { status: number }).status) : 401;
    const message = authErr instanceof Error ? authErr.message : 'Authentication required.';
    res.status(status).json({ error: message });
  }
});

// Fast existence check for shared public song media (authenticated users only)
app.head('/api/public-media/:mediaId', async (req, res) => {
  try {
    await verifyBearerUser(req, false);
  } catch (authErr) {
    const status = authErr && typeof authErr === 'object' && 'status' in authErr ? Number((authErr as { status: number }).status) : 401;
    res.status(status).end();
    return;
  }

  const rawId = String(req.params.mediaId || '').trim();
  if (!MEDIA_ID_RE.test(rawId)) {
    res.status(400).end();
    return;
  }

  const binPath = path.resolve(PUBLIC_MEDIA_DIR, `${rawId}.bin`);
  const metaPath = path.resolve(PUBLIC_MEDIA_DIR, `${rawId}.json`);
  if (!binPath.startsWith(PUBLIC_MEDIA_DIR + path.sep) || !metaPath.startsWith(PUBLIC_MEDIA_DIR + path.sep)) {
    res.status(400).end();
    return;
  }

  try {
    const [stat, metaRaw] = await Promise.all([
      fs.promises.stat(binPath),
      fs.promises.readFile(metaPath, 'utf8'),
    ]);
    if (stat.size <= 0) {
      res.status(404).end();
      return;
    }
    const meta = JSON.parse(metaRaw) as { mimeType?: string };
    const normalized = normalizePublicMediaMime(meta.mimeType, undefined) || 'audio/mpeg';
    res.setHeader('Content-Type', normalized);
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Accept-Ranges', 'bytes');
    res.status(200).end();
  } catch {
    res.status(404).end();
  }
});

// Download or range-stream shared public song media (authenticated users only)
app.get('/api/public-media/:mediaId', async (req, res) => {
  try {
    await verifyBearerUser(req, false);
  } catch (authErr) {
    const status = authErr && typeof authErr === 'object' && 'status' in authErr ? Number((authErr as { status: number }).status) : 401;
    const message = authErr instanceof Error ? authErr.message : 'Authentication required.';
    res.status(status).json({ error: message });
    return;
  }

  const rawId = String(req.params.mediaId || '').trim();
  if (!MEDIA_ID_RE.test(rawId)) {
    res.status(400).json({ error: 'Invalid media identifier.' });
    return;
  }

  const binPath = path.resolve(PUBLIC_MEDIA_DIR, `${rawId}.bin`);
  const metaPath = path.resolve(PUBLIC_MEDIA_DIR, `${rawId}.json`);
  if (!binPath.startsWith(PUBLIC_MEDIA_DIR + path.sep) || !metaPath.startsWith(PUBLIC_MEDIA_DIR + path.sep)) {
    res.status(400).json({ error: 'Invalid media path.' });
    return;
  }

  try {
    const [stat, metaRaw] = await Promise.all([
      fs.promises.stat(binPath),
      fs.promises.readFile(metaPath, 'utf8'),
    ]);
    if (stat.size <= 0) {
      res.status(404).json({ error: 'Public song file is empty or corrupted.' });
      return;
    }
    const meta = JSON.parse(metaRaw) as { mimeType?: string };
    const contentType = normalizePublicMediaMime(meta.mimeType, undefined) || 'audio/mpeg';
    const fileSize = stat.size;

    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=86400');

    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
      if (!m) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
        return;
      }
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(fileSize - 1, Number(m[2])) : fileSize - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= fileSize) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(binPath, { start, end }).pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(fileSize));
    fs.createReadStream(binPath).pipe(res);
  } catch {
    res.status(404).json({ error: 'Public song file not found.' });
  }
});

// Prevent unmatched /api/* routes from falling through to SPA HTML
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Express error handler (handles multer & middleware errors cleanly as JSON)
app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (res.headersSent || res.writableEnded) return;
  if (err instanceof multer.MulterError) {
    const isMediaRoute = req.path.startsWith('/api/public-media');
    if (err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({
        error: isMediaRoute
          ? 'Song media file exceeds 80 MB limit.'
          : 'Audio payload exceeds 28 MB. Please trim the track or upload a compressed MP3/M4A file.',
      });
      return;
    }
    res.status(400).json({ error: `Upload error: ${err.message}` });
    return;
  }
  const message = err instanceof Error ? err.message : 'Unexpected server error.';
  res.status(500).json({ error: message });
});

async function start() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Cadence server listening on http://localhost:${PORT}`);
  });
  // Keep sockets open longer than reverse proxies (Cloud Run / Envoy) to avoid 5s ECONNRESET races
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 300_000;
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
