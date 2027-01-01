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
  stitchIndexedChunks,
  tokenizeLine,
  type ChunkPlan,
  type IndexedWordTime,
} from './src/utils/syncCore.ts';
import { parseWavHeader, sliceWav } from './src/utils/wavSlice.ts';
import { buildAlignmentPromptLines, readLyricsKind, verbatimTranscribePrompt, type LyricsReferenceKind } from './src/utils/lyricPrompts.ts';
import { createPool } from './src/server/presetDb.ts';
import { createPresetRoutes } from './src/server/presetRoutes.ts';
import { createProjectRoutes } from './src/server/projectRoutes.ts';
import { createExportFileRoutes } from './src/server/exportFiles.ts';
import { createExportMediaStash } from './src/server/exportMediaStash.ts';
import { clearGzipCache, distBuilderFor, isDistFresh, mountGzipStaticDist } from './src/server/staticServe.ts';
import { hasDist } from './src/server/distBuild.ts';
import { mergeWindowTimes, planLineWindows, validateWindowAnswer, type WindowLine } from './src/utils/lineWindowRefine.ts';
import {
  buildLyricsSyncSnippet,
  extractStreamedLyricLines,
  parseSongHintFromFileName,
  type StreamedLyricLine,
} from './src/utils/songSearch.ts';
import { serverAudioMime } from './src/utils/uploadMedia.ts';
import { GeminiBillingGuard, humanizeAiError, isBillingAiError, isPermanentAiError } from './src/utils/aiErrors.ts';
import { parseModelJson } from './src/utils/modelJson.ts';
import { disableInteractionsSdkRetries } from './src/server/sdkRetries.ts';
import {
  buildModelChain,
  generationConfigFor,
  isLastResortModel,
  LYRICS_FALLBACK_MODEL,
  LYRICS_LAST_RESORT_MODEL,
  prioritizeAvailableModels,
  usualModels,
  withModelFallback,
  wordSyncAttemptTimeoutMs,
  wordSyncThinkingLevel,
} from './src/utils/modelFallback.ts';
import { ModelCooldownTracker } from './src/utils/realtimeSync.ts';
import {
  finishReasonOf,
  isRateLimitReason,
  lrcToClipLines,
  parseLenientLyrics,
  parseLrcText,
  planSegments,
  plainLyricsToClipLines,
  rescuePrompt,
  runRescueLadder,
  stitchSegments,
  synthesizeTimings,
  withEvenWords,
  alignOfficialToHeard,
  officialLinesFromLrclib,
  tidyTimings,
  type RescueStep,
  type Span,
  type TranscriptQuality,
} from './src/utils/transcribeRescue.ts';
import {
  applyGroundedCorrections,
  buildVerificationSnippet,
  groundingSourceUrls,
  inOrderOverlap,
  lrclibLookup,
  lrclibLyricsText,
  lyricsOvhLookup,
  orderCandidates,
  parseCorrections,
  parseGroundedIdentify,
  verifyRealSong,
  type FetchFn,
  type GroundedIdentifyResult,
  type SongIdCandidate,
} from './src/utils/songVerify.ts';
import {
  correctTranscriptWithOfficial,
  describeIdentity,
  parseWebLyricCheck,
  runSongIdentification,
  type WebLyricCheck,
} from './src/utils/songIdentify.ts';
import {
  formatVideoReferenceLyrics,
  normalizeDetectedVideoLyrics,
  parseSafeFrameDataUrl,
  shouldUseVideoLyricsAsReference,
} from './src/utils/videoLyricsDetect.ts';
import {
  LRCLIB_USER_AGENT,
  PROVIDER_LABELS,
  API_KEY_ENV,
  TRANSCRIPTION_FALLBACKS,
  TRANSCRIPTION_MODELS,
  QuotaCooldown,
  freeRotationOrder,
  isQuotaError,
  identifyOrder,
  lyricsOrder,
  normalizeProviderPrefs,
  sameSong,
  type ApiKeyProvider,
  type ProviderCandidate,
  type TranscriptionModelId,
} from './src/utils/songProviders.ts';
import { runStageOne } from './src/utils/songPipeline.ts';
import { buildShazamSamples } from './src/utils/shazamSignature.ts';
import { transcriptToParsed, type ModelTranscript } from './src/utils/transcriptionModels.ts';
import { sungPartOfLyrics } from './src/utils/sungSection.ts';
import { cleanLyricsText, cleanTimedLines, isPlaceholderLyrics } from './src/utils/lyricQuality.ts';
import { geminiWordPasses } from './src/server/wordPasses.ts';
import { createLyricsReviewRouter } from './src/server/lyricsReviewRoute.ts';
import { createFreeSttRouter } from './src/server/freeSttRoutes.ts';
import { createKeylessSttRouter } from './src/server/keylessSttRoutes.ts';
import { createTranslateRouter } from './src/server/translateRoutes.ts';
import { createMoreLyricsRouter } from './src/server/moreLyricsSources.ts';
import { createLyricsDiagRouter } from './src/server/lyricsDiag.ts';
import { createSongEnsembleRouter } from './src/server/songEnsemble.ts';
import { resolveGeminiKeyFromEnv } from './src/server/geminiKey.ts';
import type { ReviewDeps } from './src/server/lyricsReview.ts';
import { buildCheckPrompt, buildListenPrompt, CHECK_SCHEMA, CHECK_SYSTEM, checkPieces, LISTEN_SCHEMA, LISTEN_SYSTEM, parseCheckAnswer, parseListenAnswer } from './src/server/lyricsReviewPrompts.ts';
import { lrcToPlainText } from './src/utils/lyricsAgent.ts';
import {
  cleanShazamSamples,
  createSongProviderRoutes,
  geniusCandidates,
  geniusLyrics,
  lrclibText,
  lrclibVersions,
  shazamRecognize,
} from './src/server/songProviders.ts';
import { createApiKeyRoutes, createApiKeyStore } from './src/server/apiKeys.ts';
import {
  GPU_SERVER_ROUTES,
  HF_ASR_MODELS,
  transcribeAssemblyAi,
  transcribeCohere,
  transcribeDeepgram,
  transcribeElevenLabs,
  transcribeGeminiTranscribe1,
  transcribeGpuServer,
  transcribeGroqWhisper,
  transcribeGroqWhisperTurbo,
  transcribeHuggingFace,
  transcribeOpenRouterWhisper,
  transcribeOvhWhisper,
  transcribeWhisperx,
} from './src/server/transcriptionModels.ts';

dotenv.config();
// The Gemini key (2026-12-26): AI Studio injects GEMINI_API_KEY from its Secrets panel; some setups
// name it API_KEY / GOOGLE_API_KEY. A placeholder copied from .env.example ("MY_GEMINI_API_KEY") is
// no key at all: treat it as missing so the app says so instead of sending it to Google.
{
  const resolvedGeminiKey = resolveGeminiKeyFromEnv(process.env);
  if (resolvedGeminiKey) process.env.GEMINI_API_KEY = resolvedGeminiKey;
  else delete process.env.GEMINI_API_KEY;
}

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

// Content key of a stored media file: its size + SHA-256 of its first and last 512 KB — the same
// key the app builds with `audioKey`. HEAD /api/public-media/:id returns it as X-Media-Key so the
// app only reuses a project's existing media id when the stored file really is the audio being
// saved; a replaced song is uploaded fresh and gets its own media id.
const MEDIA_CONTENT_KEY_CUT = 512 * 1024;
const MEDIA_CONTENT_KEY_RE = /^[a-z0-9._-]{4,160}$/i;

function publicMediaContentKeyOfBuffer(buf: Buffer): string {
  const hash = crypto.createHash('sha256');
  if (buf.length <= MEDIA_CONTENT_KEY_CUT * 2) {
    hash.update(buf);
  } else {
    hash.update(buf.subarray(0, MEDIA_CONTENT_KEY_CUT));
    hash.update(buf.subarray(buf.length - MEDIA_CONTENT_KEY_CUT));
  }
  return `${buf.length}-${hash.digest('hex')}`;
}

async function publicMediaContentKeyFromFile(binPath: string, size: number): Promise<string | null> {
  try {
    const handle = await fs.promises.open(binPath, 'r');
    try {
      const whole = size <= MEDIA_CONTENT_KEY_CUT * 2;
      const headLen = whole ? size : MEDIA_CONTENT_KEY_CUT;
      const tailLen = whole ? 0 : MEDIA_CONTENT_KEY_CUT;
      const head = Buffer.alloc(headLen);
      if (headLen > 0) await handle.read(head, 0, headLen, 0);
      const tail = Buffer.alloc(tailLen);
      if (tailLen > 0) await handle.read(tail, 0, tailLen, size - tailLen);
      const hash = crypto.createHash('sha256');
      hash.update(head);
      if (tailLen > 0) hash.update(tail);
      return `${size}-${hash.digest('hex')}`;
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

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
    timeout: 30_000,
    retryOptions: {
      attempts: 1,
    },
  },
});

disableInteractionsSdkRetries(ai);
disableInteractionsSdkRetries(audioAi);

// Model chains for lyrics work: primary model first, fast Gemini 3.5 Flash Lite immediately on
// 404/429/500/503/timeout, then Gemini 3.8 Flash as the last resort. Stage 1 transcribe only tries gemini-3.5-transcribe so any timeout
// skips straight to direct multimodal listening with HELIUM_MODELS.
const HELIUM_MODELS = buildModelChain('gemini-helium');
// Stage 1 verbatim transcription of a whole song regularly needs more than the old 12-14 s, and when
// it timed out the aligner had to transcribe and time at once (the least accurate path). Both lyrics
// routes keep the connection alive meanwhile (SSE heartbeat / one request), so it gets 25 s.
const STAGE1_TRANSCRIBE_MS = 25_000;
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
  'video/3gpp',
  'video/x-matroska',
  'audio/3gpp',
  'audio/amr',
  'audio/aiff',
  'audio/opus',
]);

function normalizeMimeType(rawMime: string | undefined, fileName: string | undefined): string {
  // Shared with the client (src/utils/uploadMedia.ts): an empty / octet-stream type falls back to the
  // extension, and an .m4a is never relabelled as MP3.
  return serverAudioMime(rawMime, fileName);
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
    case 'm4v':
      return 'video/mp4';
    case '3gp':
    case '3gpp':
      return clean.startsWith('audio/') ? 'audio/3gpp' : 'video/3gpp';
    case 'mkv':
      return 'video/x-matroska';
    case 'ogg':
    case 'oga':
    case 'opus':
      return 'audio/ogg';
    case 'weba':
      return 'audio/webm';
    case 'amr':
      return 'audio/amr';
    case 'aif':
    case 'aiff':
      return 'audio/aiff';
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
    playbackSpeed: {
      type: 'number',
      description:
        'How fast THIS upload plays compared with the original recording: 1 = original, 1.25 = sped up / nightcore (higher pitch, faster), 0.8 = slowed. Judge from the pitch and tempo of the voice when you recognise the song; 1 when unsure.',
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
              'Seconds from the very start of THIS audio file (not the original song), millisecond precision (3 decimals, e.g. 12.345), when the first syllable of this line is sung.',
          },
          end: {
            type: 'number',
            description: 'Seconds from the start of THIS audio file, 3 decimals, when the final syllable of this line stops sounding.',
          },
          words: {
            type: 'array',
            description: 'One entry per whitespace-separated token of `text`, same order and spelling, timed inside [start, end].',
            items: {
              type: 'object',
              properties: {
                text: { type: 'string', description: 'The token exactly as written in `text`.' },
                start: { type: 'number', description: 'Seconds (3 decimals) when this word starts being sung.' },
                end: { type: 'number', description: 'Seconds (3 decimals) when this word stops being sung (later for held notes).' },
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

const geminiBillingGuard = new GeminiBillingGuard(
  () => Date.now(),
  () => process.env.GEMINI_API_KEY || ''
);

/** Sends a readable AI failure (with Retry-After for a rate limit). */
function sendAiError(res: express.Response, err: unknown, label: string): void {
  const h = humanizeAiError(err);
  if (h.code === 'billing') {
    const first = geminiBillingGuard.noteError(err);
    if (first) {
      console.info(`${label}: Gemini prepayment credits depleted — pausing Gemini calls for 5m until credits or API key are updated.`);
    }
  } else if (h.code === 'rate_limit' || h.code === 'no_key') {
    console.info(`${label}: ${h.code} (${h.message})`);
  } else {
    console.warn(`${label}: ${h.code} (${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)})`);
  }
  if (res.headersSent) return;
  if (h.retryAfterSec) res.setHeader('Retry-After', String(h.retryAfterSec));
  res.status(h.status).json({ error: h.message, code: h.code, retryable: h.retryable, ...(h.retryAfterSec ? { retryAfterSec: h.retryAfterSec } : {}) });
}

/** Readable status + message for an AI failure (plain words; see src/utils/aiErrors.ts). */
function getReadableApiError(err: unknown): { status: number; message: string } {
  const h = humanizeAiError(err);
  return { status: h.status, message: h.message };
}

/** The answer every AI route gives when the server has no Gemini key. */
function noGeminiKey(res: express.Response): void {
  sendAiError(res, new Error('GEMINI_API_KEY is not configured on the server.'), 'AI route');
}

/**
 * Validate and repair the model's timing JSON: ms vs seconds, string numbers, missing /
 * misspelt / out-of-order words, words outside their line, overlapping lines, negative or tiny
 * durations. Words always equal the line's tokens afterwards. See src/utils/syncCore.ts.
 */
function postProcessAlignedResult(raw: unknown, durationSec: number) {
  if (!raw || typeof raw !== 'object') return raw;
  const data = raw as { lines?: unknown; [k: string]: unknown };
  if (!Array.isArray(data.lines)) return data;
  const repaired = repairAlignedLines(data.lines, durationSec);
  const report = repaired.report;
  // never a "[Music]" / "♪" / "(applause)" line or a made-up caption in the lyrics (2026-12-24)
  const lines = cleanTimedLines(repaired.lines);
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

/**
 * Sync quality. v3 (Dec 2026): every AI lyrics path runs at maximum quality (all passes, strongest
 * thinking, close-up per-line word pass, validation + retry), whatever an older client sends.
 */
function readQuality(_v: unknown): 'fast' | 'precise' {
  return 'precise';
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

// One User-Agent for every LRCLIB call (LRCLIB asks for app name, version and homepage).
const LRCLIB_UA = LRCLIB_USER_AGENT;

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
      description: 'Every listed word that is audibly sung in THIS audio, in order (short words included). Omit only words that are not sung in this audio at all.',
      items: {
        type: 'object',
        properties: {
          i: { type: 'integer', description: 'The word number from the numbered list.' },
          s: { type: 'integer', description: 'Start in integer MILLISECONDS from the start of this audio file.' },
          e: { type: 'integer', description: 'End in integer MILLISECONDS from the start of this audio file (later for held notes).' },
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
}): string {
  const { numbered, chunk, totalSec, isChunked } = params;
  const len = chunk.endSec - chunk.startSec;
  return [
    `You are given ${isChunked ? `a ${len.toFixed(2)} s excerpt (from ${chunk.startSec.toFixed(2)} s to ${chunk.endSec.toFixed(2)} s) of a ${totalSec.toFixed(2)} s song` : `a ${len.toFixed(2)} s audio file`} and its lyrics as a numbered word list.`,
    'Task: forced alignment. For every listed word that is sung in THIS audio, give the exact moment its first sound starts (s) and the moment it stops sounding (e), in INTEGER MILLISECONDS measured from the start of THIS audio file (0 = first sample of this file).',
    'Rules:',
    '1. Listen to the vocals; do NOT spread words evenly and do NOT guess from tempo. Fast rap syllables, pauses, breaths and syncopation must show in the times.',
    '2. Times strictly increase with i. A word never starts before the previous word started.',
    '3. Held / sustained notes: e is when the note actually stops (can be seconds later).',
    '4. Words in [brackets] or (parentheses) are backing vocals; time them where the backing voice sings them.',
    '5. Repeated words: use their order in the list to tell repeats apart.',
    '5b. The audio may be sped up, slowed or edited and may start mid-song: measure from THIS audio only, never from the original recording you may know. Short words (a, I, to, the, so) are sung too: give them their own times.',
    `6. Every s and e must be between 0 and ${Math.round(len * 1000)}.`,
    isChunked ? '7. Only return words sung inside this excerpt; a word cut by the excerpt edge may be omitted.' : '7. Return every listed word you can hear.',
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
  quality: 'fast' | 'precise';
  /** Improve sync: other audio windows than the default 60 s / 6 s chunks (a second, independent pass). */
  chunkSec?: number;
  overlapSec?: number;
  /** Close-up line pass after the whole-song pass (default on for 'precise'). */
  closeUp?: boolean;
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
  const tokens: string[] = [];
  const lineOfWord: number[] = [];
  lines.forEach((l, li) => {
    for (const t of tokenizeLine(l.text)) {
      tokens.push(t);
      lineOfWord.push(li);
    }
  });
  if (tokens.length === 0) return null;
  let numbered = '';
  tokens.forEach((t, i) => {
    numbered += `${i}: ${t}${i < tokens.length - 1 && lineOfWord[i + 1] !== lineOfWord[i] ? ' /' : ''}\n`;
  });

  const wav = mimeType === 'audio/wav' ? parseWavHeader(new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength)) : null;
  const plans = wav && quality === 'precise' ? planAudioChunks(durationSec, params.chunkSec ?? 60, params.overlapSec ?? 6) : [{ index: 0, startSec: 0, endSec: durationSec }];
  const chunked = plans.length > 1;

  const runChunk = async (plan: ChunkPlan, outerSignal?: AbortSignal): Promise<IndexedWordTime[]> => {
    const data = chunked
      ? Buffer.from(sliceWav(new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength), plan.startSec, plan.endSec)).toString('base64')
      : audio.toString('base64');
    const orderedModels = prioritizeAvailableModels(HELIUM_MODELS, (m) => wordSyncCooldown.isCoolingDown(m));
    const interaction = await retryWithFallback(
      orderedModels,
      'Word sync',
      (model) => {
        const timeoutMs = wordSyncAttemptTimeoutMs(model, 'chunk');
        const attemptSignal = outerSignal
          ? AbortSignal.any([outerSignal, AbortSignal.timeout(timeoutMs)])
          : AbortSignal.timeout(timeoutMs);
        const thinking = wordSyncThinkingLevel(model, 'chunk');
        return withSamplingFallback(thinking, (generation_config) =>
          ai.interactions.create(
            {
              model,
              system_instruction:
                'You are a forced-alignment engine for sung vocals. You output only JSON matching the schema, with millisecond word timings measured from the start of the given audio.',
              input: [
                { type: 'audio', data, mime_type: chunked ? 'audio/wav' : mimeType },
                { type: 'text', text: buildWordSyncPrompt({ numbered, chunk: plan, totalSec: durationSec, isChunked: chunked }) },
              ],
              generation_config: generationConfigFor(model, generation_config),
              response_format: { type: 'text', mime_type: 'application/json', schema: WORD_SYNC_SCHEMA },
              store: false,
            },
            { signal: attemptSignal, timeout: timeoutMs }
          )
        );
      },
      {
        signal: outerSignal,
        onUnavailable: (model) => wordSyncCooldown.markFailure(model, Date.now(), 60_000),
      }
    );
    const text = interaction.output_text;
    if (!text) return [];
    try {
      const parsed = parseModelJson(text) as { words?: IndexedWordTime[] };
      return Array.isArray(parsed.words) ? parsed.words : [];
    } catch {
      return [];
    }
  };

  if (geminiBillingGuard.isPaused()) {
    throw geminiBillingGuard.createPausedError();
  }

  // Three chunks in flight cuts fine-timing latency dramatically while staying gentle on rate limits.
  const results: Array<{ plan: ChunkPlan; words: IndexedWordTime[] }> = [];
  let done = 0;
  for (let k = 0; k < plans.length; k += 3) {
    const batch = plans.slice(k, k + 3);
    let fatalErr: unknown = null;
    const out = await Promise.all(
      batch.map(async (plan) => {
        const chunkCtrl = new AbortController();
        const chunkTimer = setTimeout(() => chunkCtrl.abort(new Error('Word sync chunk budget exceeded')), 38_000);
        try {
          return { plan, words: await runChunk(plan, chunkCtrl.signal) };
        } catch (err) {
          if (isPermanentAiError(err)) {
            geminiBillingGuard.noteError(err);
            if (!fatalErr) fatalErr = err;
            return { plan, words: [] as IndexedWordTime[] };
          }
          if (!chunkCtrl.signal.aborted) {
            console.warn(`Word sync chunk ${plan.index} failed:`, err instanceof Error ? err.message : String(err));
          }
          return { plan, words: [] as IndexedWordTime[] };
        } finally {
          clearTimeout(chunkTimer);
        }
      })
    );
    if (fatalErr) throw fatalErr;
    results.push(...out);
    done += batch.length;
    const partialTimes = stitchIndexedChunks(results, tokens.length, durationSec);
    const partialFound = partialTimes.filter(Boolean).length;
    const partialFallback = lines.map((l) => ({ text: l.text, section: l.section, start: Number(l.start) || 0, end: Number(l.end) || 0 }));
    const { lines: partialRepaired } = applyIndexedWordTimes(partialFallback, partialTimes, durationSec);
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
  let times = stitchIndexedChunks(results, tokens.length, durationSec);
  let found = times.filter(Boolean).length;
  // v3 verification + retry: a pass that timed under 60 % of the words looked wrong (a chunk timed
  // out, the model stopped early); run it again on shorter chunks and keep the better answer.
  if (wav && quality === 'precise' && found < Math.ceil(tokens.length * 0.6)) {
    const retryPlans = planAudioChunks(durationSec, 30, 4);
    const retry: Array<{ plan: ChunkPlan; words: IndexedWordTime[] }> = [];
    for (let k = 0; k < retryPlans.length; k += 3) {
      const batch = retryPlans.slice(k, k + 3);
      let fatalRetryErr: unknown = null;
      retry.push(
        ...(await Promise.all(
          batch.map(async (plan) => {
            const retryCtrl = new AbortController();
            const retryTimer = setTimeout(() => retryCtrl.abort(new Error('Word sync retry chunk budget exceeded')), 34_000);
            try {
              return { plan, words: await runChunk(plan, retryCtrl.signal) };
            } catch (err) {
              if (isPermanentAiError(err)) {
                geminiBillingGuard.noteError(err);
                if (!fatalRetryErr) fatalRetryErr = err;
              }
              return { plan, words: [] as IndexedWordTime[] };
            } finally {
              clearTimeout(retryTimer);
            }
          })
        ))
      );
      if (fatalRetryErr) throw fatalRetryErr;
    }
    const retryTimes = stitchIndexedChunks(retry, tokens.length, durationSec);
    const retryFound = retryTimes.filter(Boolean).length;
    if (retryFound > found) {
      times = retryTimes;
      found = retryFound;
    }
  }
  if (found < Math.max(1, Math.ceil(tokens.length * 0.3))) return null;
  const fallbackLines = lines.map((l) => ({ text: l.text, section: l.section, start: Number(l.start) || 0, end: Number(l.end) || 0 }));
  const { lines: repaired, report } = applyIndexedWordTimes(fallbackLines, times, durationSec);
  let outLines: WindowLine[] = repaired.map((l) => ({ text: l.text, start: l.start, end: l.end, words: l.words }));
  let refinedLines = 0;
  if (wav && quality === 'precise' && params.closeUp !== false) {
    try {
      const r = await geminiLineWindowPass({ audio, lines: outLines, durationSec });
      outLines = r.lines;
      refinedLines = r.refinedLines;
    } catch (err) {
      if (!isBillingAiError(err)) {
        console.warn('Close-up line pass skipped:', err instanceof Error ? err.message : String(err));
      }
    }
  }
  return {
    lines: outLines.map((l, i) => ({ text: l.text, ...(repaired[i]?.section ? { section: repaired[i].section } : {}), start: l.start, end: l.end, words: l.words })),
    syncMeta: { repair: report, evenlySpaced: repaired.map((l) => l.evenlySpaced), wordsTimedByModel: found, totalWords: tokens.length, chunks: plans.length, closeUpLines: refinedLines, engine: 'v3' },
    /** Per word (all lines, in order): true when the model itself timed it (not filled in). */
    timed: times.map((t) => Boolean(t)),
  };
}

const LINE_WINDOW_SCHEMA = WORD_SYNC_SCHEMA;

/**
 * v3 close-up pass: each line re-timed on a short window of audio around it (validated; a line
 * whose answer fails keeps its first-pass times). Bounded: 4 calls in flight, 18 s per call, 45 s
 * in total (so a unary request stays under proxy timeouts), at most 80 lines; whatever is not done in time keeps the first pass.
 */
async function geminiLineWindowPass(params: {
  audio: Buffer;
  lines: WindowLine[];
  durationSec: number;
  padSec?: number;
  maxLines?: number;
  budgetMs?: number;
  skip?: Set<number>;
}): Promise<{ lines: WindowLine[]; refinedLines: number; answeredLines: number[] }> {
  const { audio, lines, durationSec } = params;
  const bytes = new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength);
  const windows = planLineWindows(lines, durationSec, params.padSec ?? 0.8)
    .filter((w) => !params.skip?.has(w.line))
    .slice(0, params.maxLines ?? 80);
  const answers = new Map<number, Array<{ start: number; end: number } | null>>();
  const deadline = Date.now() + (params.budgetMs ?? 45_000);
  const runOne = async (win: (typeof windows)[number], outerSignal?: AbortSignal) => {
    const line = lines[win.line];
    const numbered = line.words.map((w, k) => `${k}: ${w.text}`).join('\n');
    const data = Buffer.from(sliceWav(bytes, win.startSec, win.endSec)).toString('base64');
    const len = win.endSec - win.startSec;
    const prompt = [
      `You are given a ${len.toFixed(2)} s excerpt of a song and ONE lyric line sung in it, as a numbered word list.`,
      'Task: forced alignment, at the highest precision you can. For every listed word give the moment its first sound starts (s) and stops (e), in INTEGER MILLISECONDS from the start of THIS excerpt.',
      'Rules: listen to the voice, never spread words evenly; times strictly increase with i; short words (a, I, to, so) get their own times; a held note ends when it stops sounding;',
      `every s and e is between 0 and ${Math.round(len * 1000)}; the excerpt may be sped up or slowed: measure THIS audio only. Omit a word only if it is not sung in this excerpt.`,
      '',
      numbered,
    ].join('\n');
    const orderedModels = prioritizeAvailableModels(HELIUM_MODELS, (m) => wordSyncCooldown.isCoolingDown(m));
    const interaction = await retryWithFallback(
      orderedModels,
      'Close-up word sync',
      (model) => {
        const timeoutMs = wordSyncAttemptTimeoutMs(model, 'closeup');
        const attemptSignal = outerSignal
          ? AbortSignal.any([outerSignal, AbortSignal.timeout(timeoutMs)])
          : AbortSignal.timeout(timeoutMs);
        const thinking = wordSyncThinkingLevel(model, 'closeup');
        return withSamplingFallback(thinking, (generation_config) =>
          ai.interactions.create(
            {
              model,
              system_instruction: 'You are a forced-alignment engine for sung vocals. You output only JSON matching the schema.',
              input: [
                { type: 'audio', data, mime_type: 'audio/wav' },
                { type: 'text', text: prompt },
              ],
              generation_config: generationConfigFor(model, generation_config),
              response_format: { type: 'text', mime_type: 'application/json', schema: LINE_WINDOW_SCHEMA },
              store: false,
            },
            { signal: attemptSignal, timeout: timeoutMs }
          )
        );
      },
      {
        signal: outerSignal,
        onUnavailable: (model) => wordSyncCooldown.markFailure(model, Date.now(), 60_000),
      }
    );
    const text = interaction.output_text;
    if (!text) return;
    let parsed: unknown;
    try {
      parsed = parseModelJson(text);
    } catch {
      return;
    }
    const ok = validateWindowAnswer(parsed, line.words.length, win, line);
    if (ok) answers.set(win.line, ok);
  };
  let stopPermanent = false;
  for (let k = 0; k < windows.length; k += 4) {
    if (stopPermanent || Date.now() > deadline || geminiBillingGuard.isPaused()) break;
    await Promise.all(
      windows.slice(k, k + 4).map(async (w) => {
        const winCtrl = new AbortController();
        const winTimer = setTimeout(() => winCtrl.abort(new Error('Close-up window budget exceeded')), 24_000);
        try {
          await runOne(w, winCtrl.signal);
        } catch (err) {
          if (isPermanentAiError(err)) {
            geminiBillingGuard.noteError(err);
            stopPermanent = true;
          }
        } finally {
          clearTimeout(winTimer);
        }
      })
    );
  }
  return { ...mergeWindowTimes(lines, answers), answeredLines: Array.from(answers.keys()).sort((a, b) => a - b) };
}

const wordSyncCooldown = new ModelCooldownTracker();

/**
 * Try each model in the chain; fail fast to the next model on error, retrying only the last usual
 * model once. Gemini 3.8 Flash (the last resort) runs once, only after those retries are used up.
 */
async function retryWithFallback<T>(
  chain: string[],
  label: string,
  make: (model: string) => Promise<T>,
  opts?: { signal?: AbortSignal; onUnavailable?: (model: string, err: unknown) => void }
): Promise<T> {
  if (geminiBillingGuard.isPaused()) {
    throw geminiBillingGuard.createPausedError();
  }
  const usual = usualModels(chain);
  try {
    return await withModelFallback(
      chain,
      (model) => {
        if (isLastResortModel(model)) return make(model);
        const isLast = model === usual[usual.length - 1];
        return runWithRetry(() => make(model), isLast ? 2 : 1);
      },
      label,
      (msg) => console.log(msg),
      opts
    );
  } catch (err) {
    geminiBillingGuard.noteError(err);
    throw err;
  }
}

async function runWithRetry<T>(fn: () => Promise<T>, attempts = 2): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : '';
      // Never retry quota/429 or timeouts on the same model — advance straight to the next model
      const isQuota = /\b429\b|RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg);
      const isTimeout = /timed? ?out|timeout|DEADLINE_EXCEEDED|aborted|ETIMEDOUT/i.test(msg);
      const retryable = !isQuota && !isTimeout && /503|500|502|504|temporar|overloaded/i.test(msg);
      if (!retryable || i === attempts - 1) throw err;
      await new Promise((resolve) => setTimeout(resolve, 600 * (i + 1)));
    }
  }
  throw lastError;
}

let streamAlignLastResortCooldownUntil = 0;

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

/**
 * verifiedOnly mode: the aligner's own guess at the song's title/artist is not verified, so it is
 * removed unless it is the verified (or user-typed) name the client sent.
 */
function dropUnverifiedIdentity(parsed: unknown, verifiedTitle: string, verifiedArtist: string): void {
  if (!parsed || typeof parsed !== 'object') return;
  const p = parsed as { title?: string; artist?: string; isIdentified?: boolean };
  p.title = verifiedTitle || '';
  p.artist = verifiedArtist || '';
  if (!verifiedTitle) p.isIdentified = false;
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
  quality: 'fast' | 'precise';
  knownLrclib?: LrclibTrack | null;
  /** false (verifiedOnly): never look up LRCLIB by a name the AI guessed. */
  allowNameLookup?: boolean;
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
    : title && params.allowNameLookup !== false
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
        quality: 'precise',
        onProgress: params.onWordProgress,
      });
      if (synced) result = { ...data, lines: synced.lines, syncMeta: { ...(data.syncMeta as object), wordSync: synced.syncMeta } };
    } catch (err) {
      if (!isBillingAiError(err)) {
        console.warn('Word-sync pass skipped:', err instanceof Error ? err.message : String(err));
      }
    }
  }
  const lrclib = await lrclibPromise;
  return { result, lrclib };
}

// a background failure in a client library must never take the whole server down
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection (kept running):', reason instanceof Error ? reason.message : reason);
});

/** The signed-in user's id when the request carries a valid sign-in token, else null (never throws). */
async function optionalUid(req: express.Request): Promise<string | null> {
  if (!adminApp || !/^Bearer\s+\S+/i.test(String(req.headers.authorization || ''))) return null;
  try {
    return (await verifyBearerUser(req, false)).uid;
  } catch {
    return null;
  }
}

function safeJsonParse(v: unknown): unknown {
  if (typeof v !== 'string' || !v.trim()) return v && typeof v === 'object' ? v : null;
  try {
    return JSON.parse(v.slice(0, 2_000_000));
  } catch {
    return null;
  }
}

/** Shazam signatures from an uploaded 16-bit PCM WAV (used when the browser did not send any). */
function shazamSamplesFromWav(buf: Buffer) {
  try {
    const info = parseWavHeader(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
    if (!info || info.bitsPerSample !== 16 || info.channels < 1) return [];
    const frames = Math.floor(Math.min(info.dataLength, buf.length - info.dataOffset) / (2 * info.channels));
    const view = new DataView(buf.buffer, buf.byteOffset + info.dataOffset, frames * 2 * info.channels);
    const channels = Array.from({ length: info.channels }, () => new Float32Array(frames));
    for (let i = 0; i < frames; i++) for (let c = 0; c < info.channels; c++) channels[c][i] = view.getInt16((i * info.channels + c) * 2, true) / 32768;
    return buildShazamSamples(channels, info.sampleRate);
  } catch {
    return [];
  }
}

let geniusUrlContextCooldownUntil = 0;

/**
 * Genius blocks some servers (Cloudflare). Then Gemini reads the same genius.com page with its URL
 * context tool (from Google's side) and copies the lyrics as shown. Best effort: '' when it cannot.
 */
async function geminiReadLyricsPage(url: string): Promise<string> {
  if (!process.env.GEMINI_API_KEY) return '';
  if (Date.now() < geniusUrlContextCooldownUntil) return '';
  try {
    const resp = await withModelFallback(
      HELIUM_MODELS,
      (model) =>
        runTimedOrThrow(
          ai.models.generateContent({
            model,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: `Open ${url} and copy the song lyrics exactly as that page shows them, line by line, keeping section headers like [Chorus] on their own lines. Output only the lyrics, nothing else. If the page has no lyrics, output nothing.`,
                  },
                ],
              },
            ],
            config: { tools: [{ urlContext: {} }], temperature: 0 },
          }),
          25_000,
          `Genius page via URL context (${model})`
        ),
      'Genius page via URL context'
    );
    return String(resp.text || '').trim().slice(0, 30000);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isQuota = /\b429\b|RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(msg);
    if (isQuota) {
      geniusUrlContextCooldownUntil = Date.now() + 30 * 60_000;
      console.info('Genius page via Gemini URL context skipped: Gemini quota reached (paused for 30 min).');
    } else {
      console.warn('Genius page via Gemini URL context failed:', msg.slice(0, 200));
    }
    return '';
  }
}

/** Upload big audio once to the Gemini Files API (for gemini-transcribe-1 over 14 MB). */
/**
 * Free recognition ensemble — the Gemini "listen" voter (2026-12-31): hears one short window and
 * names the song. Only offered when the server has a Gemini key; every other engine works without one.
 */
async function geminiListenSong(p: { wavBase64: string; mime: string }): Promise<{ title: string; artist: string; confidence?: number } | null> {
  if (!process.env.GEMINI_API_KEY) return null;
  try {
    const resp = await withModelFallback(
      HELIUM_MODELS,
      (model) =>
        runTimedOrThrow(
          ai.models.generateContent({
            model,
            contents: [
              {
                role: 'user',
                parts: [
                  { inlineData: { mimeType: p.mime || 'audio/wav', data: p.wavBase64 } },
                  {
                    text: 'This is a short clip from one song. Name the song. Reply with JSON only: {"title": "...", "artist": "...", "confidence": 0.0-1.0}. If you do not recognise it, reply {"title": "", "artist": "", "confidence": 0}.',
                  },
                ],
              },
            ],
            config: { temperature: 0, responseMimeType: 'application/json' },
          }),
          25_000,
          `Song listen (${model})`
        ),
      'Song listen'
    );
    const parsed = safeJsonParse(String(resp.text || '')) as { title?: unknown; artist?: unknown; confidence?: unknown } | null;
    const title = String(parsed?.title || '').trim().slice(0, 160);
    if (!title) return null;
    const conf = Number(parsed?.confidence);
    return { title, artist: String(parsed?.artist || '').trim().slice(0, 160), ...(Number.isFinite(conf) ? { confidence: Math.max(0, Math.min(1, conf)) } : {}) };
  } catch (err) {
    console.warn('Song listen via Gemini failed:', err instanceof Error ? err.message.slice(0, 200) : String(err));
    return null;
  }
}

/** Upload big audio once to the Gemini Files API (for gemini-transcribe-1 over 14 MB). */
async function uploadAudioForTranscribe(buf: Buffer, mime: string): Promise<{ uri: string; mimeType: string }> {
  const part = await audioPartForGemini(buf, mime);
  if ('fileData' in part && part.fileData?.fileUri) return { uri: part.fileData.fileUri, mimeType: part.fileData.mimeType || mime };
  throw new Error('Could not upload the audio for Gemini Transcribe 1.');
}

/**
 * Lyrics transcription with the model the user picked (not the default Gemini): its timed words
 * are cut into the official song's lines (only what is sung) in the shape the sync pipeline uses.
 * Returns null (→ the default Gemini path) when the model is "gemini", its key is missing, or it fails.
 */
async function runPickedTranscription(params: {
  model: TranscriptionModelId;
  uid: string | null;
  audio: Buffer;
  mimeType: string;
  fileName: string;
  title: string;
  artist: string;
  officialLyrics: string;
  language: string;
  onStage: (label: string) => void;
}): Promise<{ parsed: ReturnType<typeof transcriptToParsed>; transcript: ModelTranscript } | { error: string } | null> {
  const info = TRANSCRIPTION_MODELS.find((m) => m.id === params.model);
  if (!info || info.id === 'gemini' || info.id === 'local-whisper' || info.id === 'free-auto') return null;
  const key = info.needsKey ? await apiKeyStore.resolve(info.needsKey, params.uid) : info.id === 'ovh-whisper' ? 'anonymous' : process.env.GEMINI_API_KEY;
  if (!key) return { error: `${info.label} needs ${info.needsKey ? API_KEY_ENV[info.needsKey] : 'a key'} — using the default Gemini transcription instead.` };
  const common = {
    audio: params.audio,
    mimeType: params.mimeType,
    fileName: params.fileName,
    title: params.title,
    artist: params.artist,
    officialLyrics: params.officialLyrics,
    language: params.language,
    apiKey: key,
  };
  try {
    params.onStage(`Transcribing the vocals with ${info.label}…`);
    const transcript =
      info.id === 'gemini-transcribe-1'
        ? await transcribeGeminiTranscribe1({ ...common, uploadLarge: uploadAudioForTranscribe })
        : info.id === 'groq-whisper'
          ? await transcribeGroqWhisper(common)
          : info.id === 'openrouter-whisper'
            ? await transcribeOpenRouterWhisper(common)
            : info.id === 'deepgram'
              ? await transcribeDeepgram(common)
              : info.id === 'assemblyai'
                ? await transcribeAssemblyAi(common)
                : info.id === 'elevenlabs-scribe'
                  ? await transcribeElevenLabs(common)
                  : info.id === 'ovh-whisper'
                    ? await transcribeOvhWhisper({ ...common, apiKey: '' })
                    : info.id === 'groq-whisper-turbo'
                      ? await transcribeGroqWhisperTurbo(common)
                      : info.id === 'cohere-transcribe'
                        ? await transcribeCohere(common)
                        : info.id in HF_ASR_MODELS
                          ? await transcribeHuggingFace(common, info.id as keyof typeof HF_ASR_MODELS)
                          : info.id in GPU_SERVER_ROUTES
                            ? await transcribeGpuServer(common, info.id as keyof typeof GPU_SERVER_ROUTES)
                            : await transcribeWhisperx(common);
    const parsed = transcriptToParsed(transcript, { officialLyrics: params.officialLyrics, title: params.title, artist: params.artist });
    if (parsed.lines.length === 0) return { error: `${info.label} heard no sung words — using the default Gemini transcription instead.` };
    return { parsed, transcript };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = (err as { status?: number } | null)?.status;
    // out of free quota: the next song skips this model and goes straight to the next free one
    if (isQuotaError(err)) freeQuotaCooldown.mark(info.id, key.slice(-12), status === 402 ? 60 * 60_000 : 15 * 60_000);
    const isExpectedLimit =
      status === 402 ||
      status === 429 ||
      /insufficient credit|rate limit|throttled|skipped — account has insufficient credit|returned no word timestamps|heard no sung words/i.test(msg);
    if (!isExpectedLimit) {
      console.warn(`${info.label} failed:`, msg);
    }
    const friendly =
      status === 402 || /insufficient credit/i.test(msg)
        ? `${info.label} has no Replicate credit left — using default transcription instead.`
        : status === 429 || /throttled|rate limit/i.test(msg)
          ? `${info.label} is temporarily rate-limited — using default transcription instead.`
          : /returned no word timestamps|heard no sung words/i.test(msg)
            ? `${info.label} found no timed sung words — using default transcription instead.`
            : `${info.label} failed (${msg.slice(0, 140)}) — using the default Gemini transcription instead.`;
    return { error: friendly };
  }
}

/** Models that ran out of free quota recently (per model + key), skipped by "Free models first". */
const freeQuotaCooldown = new QuotaCooldown();

/** Which keys this user has (env or saved), for the free rotation. */
async function keyAvailability(uid: string | null): Promise<Partial<Record<ApiKeyProvider, boolean>>> {
  const out: Partial<Record<ApiKeyProvider, boolean>> = {};
  await Promise.all(
    (Object.keys(API_KEY_ENV) as ApiKeyProvider[]).map(async (p) => {
      out[p] = Boolean(await apiKeyStore.resolve(p, uid).catch(() => undefined));
    })
  );
  return out;
}

/**
 * "Free models first" (2026-12-25, the user: "replace the gemini transcribe with all of these
 * models ... so I have more quota"): every free model the user has a key for, one after another,
 * the next one as soon as one is out of quota or fails; models that just hit their limit are
 * skipped for a while. Returns null when none of them produced timed words (→ Gemini last).
 */
async function runFreeRotation(params: Omit<Parameters<typeof runPickedTranscription>[0], 'model'>): Promise<{ parsed: ReturnType<typeof transcriptToParsed>; transcript: ModelTranscript; model: TranscriptionModelId; tried: string[] } | { error: string; tried: string[] }> {
  const keys = await keyAvailability(params.uid);
  const keyTail = async (m: TranscriptionModelId) => {
    const info = TRANSCRIPTION_MODELS.find((x) => x.id === m);
    const k = info?.needsKey ? (await apiKeyStore.resolve(info.needsKey, params.uid).catch(() => '')) || '' : 'anonymous';
    return k.slice(-12);
  };
  const tails = new Map<TranscriptionModelId, string>();
  for (const m of freeRotationOrder(keys, { hasOfficialLyrics: Boolean(params.officialLyrics.trim()) })) tails.set(m, await keyTail(m));
  const order = freeRotationOrder(keys, { hasOfficialLyrics: Boolean(params.officialLyrics.trim()), coolingDown: (m) => freeQuotaCooldown.active(m, tails.get(m) || '') });
  const tried: string[] = [];
  for (const model of order) {
    const r = await runPickedTranscription({ ...params, model });
    if (r && 'parsed' in r) return { ...r, model, tried };
    tried.push(`${model}: ${r && 'error' in r ? r.error.replace(/ — using (the )?default( Gemini)? transcription instead\.?/, '') : 'not available'}`);
  }
  return { error: order.length ? 'Every free model is out of quota or failed — using Gemini.' : 'No free model key is set yet (add one in Settings → API keys) — using Gemini.', tried };
}

/**
 * Backup lyrics when the default Gemini transcription can't run (no key, quota, rate limit, an
 * outage): Groq Whisper, then OpenRouter Whisper, each only when its key is set (2026-12-23,
 * "make sure it always works"). Returns the parsed result in the shape the sync pipeline uses, or
 * null when no backup is set up or every backup failed too.
 */
async function transcriptionBackup(req: express.Request, onStage?: (label: string) => void): Promise<{ result: unknown; model: TranscriptionModelId } | null> {
  const file = req.file;
  if (!file?.buffer?.length) return null;
  const fileName = String(req.body?.fileName || file.originalname || 'track').slice(0, 200);
  const mimeType = normalizeMimeType(req.body?.mimeType || file.mimetype, fileName);
  const durationSec = Math.max(1, Math.min(7200, Number(req.body?.durationSec) || 180));
  const uid = await optionalUid(req).catch(() => null);
  const picked = String(req.body?.transcriptionModel || 'gemini');
  for (const model of TRANSCRIPTION_FALLBACKS) {
    if (model === picked) continue;
    const info = TRANSCRIPTION_MODELS.find((m) => m.id === model);
    if (!info?.needsKey || !(await apiKeyStore.resolve(info.needsKey, uid))) continue;
    onStage?.(`Gemini is unavailable - making the lyrics with ${info.label}…`);
    const out = await runPickedTranscription({
      model,
      uid,
      audio: file.buffer,
      mimeType,
      fileName,
      title: String(req.body?.titleHint || '').slice(0, 160),
      artist: String(req.body?.artistHint || '').slice(0, 160),
      officialLyrics: String(req.body?.existingLyrics || '').slice(0, 15000),
      language: String(req.body?.languageHint || '').slice(0, 40),
      onStage: (l) => onStage?.(l),
    }).catch(() => null);
    if (out && 'parsed' in out) {
      const parsed = postProcessAlignedResult(out.parsed, durationSec) as { syncMeta?: object };
      return { result: { ...parsed, syncMeta: { ...(parsed.syncMeta || {}), transcriptionModel: model, backupFor: 'gemini' } }, model };
    }
  }
  return null;
}


/* ------------------------- Rescue ladder: every song gets lyrics ------------------------- */

/** Vocal phrase windows from the client's energy hints JSON ([] when none). */
function vocalPhrasesFromHints(raw: string): Span[] {
  if (!raw) return [];
  try {
    const eh = JSON.parse(raw) as { vocalPhrases?: Array<{ start: number; end: number }> };
    return (eh.vocalPhrases || []).filter((p) => Number.isFinite(p?.start) && Number.isFinite(p?.end)).slice(0, 400);
  } catch {
    return [];
  }
}

/** One plain-text Gemini listen (no JSON schema: a refusal-prone schema is not needed here). */
async function rescueListen(model: string, audioB64: string, mimeType: string, prompt: string): Promise<string> {
  const interaction = await runTimedOrThrow(
    ai.interactions.create({
      model,
      input: [
        { type: 'audio', data: audioB64, mime_type: mimeType },
        { type: 'text', text: prompt },
      ],
      generation_config: generationConfigFor(model, { thinking_level: 'low' }),
      store: false,
    } as never),
    30_000,
    `Rescue listen (${model})`
  );
  const text = String((interaction as { output_text?: string }).output_text || '').trim();
  if (!text) throw new Error(`empty answer (${finishReasonOf(interaction) || 'no finish reason'})`);
  return text;
}

/** At most this many extra Gemini calls per request for the rescue (on top of the normal path). */
const RESCUE_MAX_CALLS = 4;

/**
 * When the normal transcription of a song (or part) gave nothing usable - an empty / refused
 * answer (RECITATION / SAFETY is common for copyrighted lyrics), JSON that could not be read, or an
 * error - this tries, in order: a re-worded plain-text ask on another model, the audio cut into
 * short segments stitched by offset, the stage-1 transcript with estimated timing, and the song's
 * LRCLIB lyrics fitted to the clip. Null only when all of them gave nothing.
 */
async function rescueTranscription(p: {
  audio: Buffer;
  mimeType: string;
  durationSec: number;
  energyHintsRaw: string;
  transcript: string;
  lrclib: LrclibTrack | null;
  languageHint: string;
  title: string;
  artist: string;
  reason: string;
  allowAi: boolean;
  onStage?: (label: string) => void;
}): Promise<{ result: Record<string, unknown>; quality: TranscriptQuality } | null> {
  const phrases = vocalPhrasesFromHints(p.energyHintsRaw);
  const b64 = p.audio.toString('base64');
  const wav = parseWavHeader(new Uint8Array(p.audio.buffer, p.audio.byteOffset, p.audio.byteLength));
  const steps: RescueStep[] = [];
  if (p.allowAi) {
    steps.push({
      source: 'rephrased',
      minCalls: 1,
      run: async (ctx) => {
        p.onStage?.('Trying a simpler listening pass…');
        // best model first: after a refusal / empty / unreadable answer the strongest model gets the
        // re-worded ask; when the strongest model was the problem (unavailable, timeout) the next one does
        const modelTrouble = /\b(404|5\d\d)\b|model_missing|busy|timeout|unavailable|not found|overloaded/i.test(p.reason);
        const model = modelTrouble ? LYRICS_FALLBACK_MODEL : HELIUM_MODELS[0];
        const text = await ctx.call(() => rescueListen(model, b64, p.mimeType, rescuePrompt({ durationSec: p.durationSec, languageHint: p.languageHint })));
        return parseLenientLyrics(text, p.durationSec, phrases)?.lines || null;
      },
    });
    if (wav && p.durationSec >= 8) {
      steps.push({
        source: 'segments',
        minCalls: 1,
        run: async (ctx) => {
          const segs = planSegments(p.durationSec, 25, Math.min(3, ctx.remaining()));
          p.onStage?.(`Listening in ${segs.length} short ${segs.length === 1 ? 'piece' : 'pieces'}…`);
          const parts = await Promise.all(
            segs.map(async (seg, index) => {
              try {
                const piece = Buffer.from(sliceWav(new Uint8Array(p.audio.buffer, p.audio.byteOffset, p.audio.byteLength), seg.start, seg.end));
                const segDur = seg.end - seg.start;
                const text = await ctx.call(() =>
                  rescueListen(index % 2 ? LYRICS_LAST_RESORT_MODEL : LYRICS_FALLBACK_MODEL, piece.toString('base64'), 'audio/wav', rescuePrompt({ durationSec: segDur, languageHint: p.languageHint, segment: { index, total: segs.length } }))
                );
                return { offsetSec: seg.start, endSec: seg.end, lines: parseLenientLyrics(text, segDur)?.lines || [] };
              } catch (err) {
                console.warn(`Rescue segment ${index + 1}/${segs.length} failed:`, err instanceof Error ? err.message.slice(0, 160) : String(err));
                return { offsetSec: seg.start, endSec: seg.end, lines: [] };
              }
            })
          );
          return stitchSegments(parts, p.durationSec);
        },
      });
    }
  }
  if (p.transcript.trim()) {
    steps.push({
      source: 'transcript',
      minCalls: 0,
      run: async () => synthesizeTimings(cleanLyricsText(p.transcript).split(/\r?\n/), p.durationSec, phrases),
    });
  }
  if (p.lrclib?.syncedLyrics) {
    steps.push({
      source: 'lrclib-synced',
      minCalls: 0,
      run: async () => lrcToClipLines(parseLrcText(p.lrclib?.syncedLyrics), p.durationSec, p.lrclib?.duration, phrases)?.lines || null,
    });
  }
  if (p.lrclib?.plainLyrics) {
    steps.push({ source: 'lrclib-plain', minCalls: 0, run: async () => plainLyricsToClipLines(p.lrclib?.plainLyrics, p.durationSec, phrases) });
  }
  if (!steps.length) return null;
  const outcome = await runRescueLadder(steps, {
    durationSec: p.durationSec,
    maxCalls: RESCUE_MAX_CALLS,
    reason: p.reason,
    rateLimited: isRateLimitReason(p.reason),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    log: (m) => console.info(m),
  });
  if (!outcome) return null;
  // heard words + the song's LRCLIB lyrics: the official words go on the heard timing (only when
  // enough words match, so a wrong song never replaces what was heard)
  let rescuedLines = tidyTimings(outcome.lines, p.durationSec, phrases);
  if (['rephrased', 'segments', 'transcript'].includes(outcome.quality.source)) {
    const official = officialLinesFromLrclib(p.lrclib);
    const aligned = official.length ? alignOfficialToHeard(rescuedLines, official, p.durationSec, { phrases }) : null;
    if (aligned) {
      rescuedLines = aligned.lines;
      outcome.quality.note = `${outcome.quality.note} Words corrected with the song's lyrics from LRCLIB.`;
      console.info(`Rescue: LRCLIB words applied (${Math.round(aligned.matchRatio * 100)}% of heard words matched, lines ${aligned.officialRange[0] + 1}-${aligned.officialRange[1] + 1})`);
    }
  }
  const parsed = postProcessAlignedResult(
    {
      title: p.lrclib?.trackName || p.title || '',
      artist: p.lrclib?.artistName || p.artist || '',
      isIdentified: Boolean(p.lrclib?.trackName || p.title),
      lines: rescuedLines.map(withEvenWords),
    },
    p.durationSec
  ) as Record<string, unknown> & { syncMeta?: object; lines?: unknown[] };
  if (!Array.isArray(parsed.lines) || !parsed.lines.length) return null;
  console.info(`Transcription rescued via ${outcome.quality.source} (reason: ${p.reason || 'unknown'}; ${outcome.calls} extra call(s); tried: ${outcome.tried.join(' | ') || '-'})`);
  return { result: { ...parsed, syncMeta: { ...(parsed.syncMeta || {}), rescue: outcome.quality } }, quality: outcome.quality };
}

const app = express();
// One JSON body parser, sized per route: the routes that take big JSON (video contact sheets,
// Shazam fingerprints, whole projects) used to be cut off at 2 MB by a global parser that ran
// before their own larger limit, which answered "request entity too large" (Dec 2026).
const smallJson = express.json({ limit: '2mb' });
const largeJsonBody = express.json({ limit: '8mb' });
const LARGE_JSON_ROUTES = /^\/api\/(detect-video-lyrics|providers\/shazam|projects\/|public-songs\/|presets|community-presets|preferences)/;
app.use((req, res, next) => (LARGE_JSON_ROUTES.test(req.path) ? largeJsonBody(req, res, next) : smallJson(req, res, next)));

// ---- Presets, community presets and preferences: Postgres (Neon) -----------------------------
// Everything here lives in the database named by DATABASE_URL (see src/server/presetDb.ts). No
// Firestore, no Firestore rules, no Google service credentials: the server only checks who the
// caller is from their Google sign-in token (verifyIdToken needs no IAM role).
const databaseUrl = String(process.env.DATABASE_URL || '').trim();
const presetPool = databaseUrl ? createPool(databaseUrl) : null;
const presetRoutes = createPresetRoutes({
  db: presetPool,
  verifyUser: async (req) => {
    const decoded = await verifyBearerUser(req, false);
    return { uid: decoded.uid, name: typeof decoded.name === 'string' ? decoded.name : '' };
  },
});
app.use(presetRoutes.router);
// prepare the tables at start (idempotent); a failure here is retried on the first request
if (presetPool) void presetRoutes.ensureReady().then(() => console.log('[db] preset database ready'), () => undefined);

const projectRoutes = createProjectRoutes({
  db: presetPool,
  verifyUser: async (req) => {
    const decoded = await verifyBearerUser(req, false);
    return { uid: decoded.uid, name: typeof decoded.name === 'string' ? decoded.name : '' };
  },
});
app.use(projectRoutes.router);
if (presetPool) void projectRoutes.ensureReady().then(() => console.log('[db] project database ready'), () => undefined);

// ---- Song & lyrics providers (Shazam, Genius, LRCLIB) and the user's optional API keys ---------
// Keys: an environment secret always wins; otherwise the signed-in user's key saved in Settings →
// API keys (encrypted in Postgres, only a masked preview is ever sent back).
const apiKeyStore = createApiKeyStore(presetPool);
app.use(
  createApiKeyRoutes(
    apiKeyStore,
    async (req) => ({ uid: (await verifyBearerUser(req, false)).uid }),
    optionalUid
  )
);
app.use(
  createSongProviderRoutes({
    geniusToken: async (req) => apiKeyStore.resolve('genius', await optionalUid(req)),
    readPageWithGemini: process.env.GEMINI_API_KEY ? geminiReadLyricsPage : undefined,
    keyStatus: async (req) => {
      const st = await apiKeyStore.status(await optionalUid(req));
      return Object.fromEntries(Object.entries(st).map(([k, v]) => [k, v.available]));
    },
  })
);

// ---- Download links for finished videos (the AI Studio preview blocks in-page downloads) -------
const exportFileRoutes = createExportFileRoutes({
  verifyUser: adminApp ? (req) => verifyBearerUser(req, false) : undefined,
});
app.use(exportFileRoutes.router);

// ---- Backup copy of queued exports' songs, for browsers that will not keep them (AI Studio's frame)
const exportMediaStash = createExportMediaStash({
  verifyUser: adminApp ? (req) => verifyBearerUser(req, false) : undefined,
});
app.use(exportMediaStash.router);

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, hasApiKey: Boolean(process.env.GEMINI_API_KEY), db: presetRoutes.status() });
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

// Vision: Flash Lite first, then helium, then Gemini 3.8 Flash as the last resort.
const VISION_MODELS = buildModelChain('gemini-3.5-flash-lite', 'gemini-helium');

// Detect burned-in / on-screen lyrics in compact 2x2 video contact sheets
app.post('/api/detect-video-lyrics', express.json({ limit: '6mb' }), async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      noGeminiKey(res);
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
            generation_config: generationConfigFor(model, { thinking_level: 'low' }),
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
      parsed = parseModelJson(rawText);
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

/**
 * May Gemini transcribe for this request? (2026-12-26, the user: "I don't want Gemini to
 * transcribe"). The app sends allowGemini=1 only when the user picked a Gemini model or turned the
 * Gemini fallback on; an old client that sends no model at all still gets the old Gemini path.
 */
function geminiTranscribeAllowed(req: express.Request): boolean {
  const model = String(req.body?.transcriptionModel || 'gemini');
  if (model === 'gemini' || model === 'gemini-transcribe-1') return true;
  return String(req.body?.allowGemini || '') === '1';
}

/** Gemini word passes / agent listens are off for this request (the app's noGemini flag). */
function geminiPassesOff(req: express.Request): boolean {
  return String(req.body?.noGemini || '') === '1';
}

/**
 * With Gemini off and every non-Gemini model failed: the song's LRCLIB lyrics fitted to the clip
 * (no AI call), or null (→ the client's own rescue: on-device Whisper, LRCLIB, editable timeline).
 */
async function rescueWithoutGemini(req: express.Request, lrclib: LrclibTrack | null, reason: string): Promise<{ result: Record<string, unknown>; quality: TranscriptQuality } | null> {
  const file = req.file;
  if (!file?.buffer?.length) return null;
  const fileName = String(req.body?.fileName || file.originalname || 'track').slice(0, 200);
  return rescueTranscription({
    audio: file.buffer,
    mimeType: normalizeMimeType(req.body?.mimeType || file.mimetype, fileName),
    durationSec: Math.max(1, Math.min(7200, Number(req.body?.durationSec) || 180)),
    energyHintsRaw: String(req.body?.energyHints || '').slice(0, 64000),
    transcript: '',
    lrclib,
    languageHint: String(req.body?.languageHint || '').slice(0, 64),
    title: String(req.body?.titleHint || '').slice(0, 160),
    artist: String(req.body?.artistHint || '').slice(0, 160),
    reason,
    allowAi: false,
  }).catch(() => null);
}

/** 502 that says no non-Gemini model could make the lyrics (the client then rescues on the device). */
function noNonGeminiModel(res: express.Response, detail: string): void {
  res.status(502).json({ error: `No Whisper model could transcribe this audio (${detail.slice(0, 200)}). Gemini is off in Settings → Transcription.`, code: 'no_model' });
}

/**
 * The one-shot request (/api/transcribe, the fallback when the stream drops) honours the picked
 * model and "Free models first" too (2026-12-25): their result, or null → the Gemini path.
 */
async function firstChoiceTranscription(req: express.Request): Promise<{ result: unknown; model: TranscriptionModelId } | null> {
  const requested = String(req.body?.transcriptionModel || 'gemini') as TranscriptionModelId;
  if (requested === 'gemini' || requested === 'local-whisper' || !TRANSCRIPTION_MODELS.some((m) => m.id === requested)) return null;
  const file = req.file;
  if (!file?.buffer?.length) return null;
  const fileName = String(req.body?.fileName || file.originalname || 'track').slice(0, 200);
  const mimeType = normalizeMimeType(req.body?.mimeType || file.mimetype, fileName);
  const durationSec = Math.max(1, Math.min(7200, Number(req.body?.durationSec) || 180));
  const existing = String(req.body?.existingLyrics || '').trim().slice(0, 15000);
  const draftOnly = readLyricsKind(req.body?.lyricsSource, Boolean(existing), String(req.body?.videoReferenceUsed || '') === 'true') === 'draft';
  const params = {
    uid: await optionalUid(req).catch(() => null),
    audio: file.buffer,
    mimeType,
    fileName,
    title: String(req.body?.titleHint || '').slice(0, 160),
    artist: String(req.body?.artistHint || '').slice(0, 160),
    officialLyrics: draftOnly ? '' : existing,
    language: String(req.body?.languageHint || '').slice(0, 40),
    onStage: () => undefined,
  };
  let model: TranscriptionModelId = requested;
  let out: Awaited<ReturnType<typeof runPickedTranscription>> = requested === 'free-auto' ? null : await runPickedTranscription({ ...params, model: requested }).catch(() => null);
  if (!out || !('parsed' in out)) {
    const rot = await runFreeRotation(params).catch(() => null);
    if (!rot || !('parsed' in rot)) return null;
    model = rot.model;
    out = { parsed: rot.parsed, transcript: rot.transcript };
  }
  const parsed = postProcessAlignedResult(out.parsed, durationSec) as { syncMeta?: object };
  return { result: { ...parsed, syncMeta: { ...(parsed.syncMeta || {}), transcriptionModel: model } }, model };
}

app.post('/api/transcribe', upload.single('audio'), async (req, res) => {
  // what the rescue ladder needs when the normal path gives nothing (filled in as it runs)
  let rescueCtx: Parameters<typeof rescueTranscription>[0] | null = null;
  const sendRescued = async (reason: string): Promise<boolean> => {
    if (!rescueCtx || res.headersSent) return false;
    const rescued = await rescueTranscription({ ...rescueCtx, reason, allowAi: rescueCtx.allowAi && !isRateLimitReason(reason) }).catch((e) => {
      console.warn('Rescue ladder crashed:', e instanceof Error ? e.message : String(e));
      return null;
    });
    if (!rescued || res.headersSent) return false;
    res.json({ result: rescued.result, lrclib: rescueCtx.lrclib, stageUsed: `rescue_${rescued.quality.source}`, rescue: rescued.quality });
    return true;
  };
  try {
    const first = await firstChoiceTranscription(req).catch(() => null);
    if (first) {
      res.json({ result: first.result, lrclib: null, stageUsed: `model_${first.model}` });
      return;
    }
    if (!geminiTranscribeAllowed(req)) {
      const t = String(req.body?.titleHint || '').trim();
      const lr = t ? await runTimed(fetchLrclib(t, String(req.body?.artistHint || '')), 4500, null).catch(() => null) : null;
      const rescued = await rescueWithoutGemini(req, lr, 'every non-Gemini model failed');
      if (rescued) {
        res.json({ result: rescued.result, lrclib: lr, stageUsed: `rescue_${rescued.quality.source}`, rescue: rescued.quality });
        return;
      }
      noNonGeminiModel(res, 'every free model failed or is out of quota');
      return;
    }
    if (!process.env.GEMINI_API_KEY) {
      const backup = await transcriptionBackup(req);
      if (backup) {
        res.json({ result: backup.result, lrclib: null, stageUsed: `backup_${backup.model}` });
        return;
      }
      noGeminiKey(res);
      return;
    }

    const file = req.file;
    if (!file || !file.buffer || file.buffer.length === 0) {
      res.status(400).json({ error: 'Please upload a valid audio or video file.' });
      return;
    }

    const durationSec = Math.max(1, Math.min(7200, Number(req.body.durationSec) || 180));
    const fileName = String(req.body.fileName || file.originalname || 'track').slice(0, 200);
    const fileHints = parseSongHintFromFileName(fileName);
    const languageHint = String(req.body.languageHint || '').trim().slice(0, 64);
    // verifiedOnly: the find-song agent already checked the song; never adopt an unverified name.
    const verifiedOnly = String(req.body.verifiedOnly || '') === 'true';
    const titleHint = String(req.body.titleHint || '').trim().slice(0, 120) || (verifiedOnly ? '' : fileHints.title);
    const artistHint = String(req.body.artistHint || '').trim().slice(0, 120) || (verifiedOnly ? '' : fileHints.artist);
    const existingLyrics = String(req.body.existingLyrics || '').trim().slice(0, 15000);
    const videoReferenceUsed = String(req.body.videoReferenceUsed || '') === 'true';
    const lyricsKind = readLyricsKind(req.body.lyricsSource, Boolean(existingLyrics), videoReferenceUsed);
    const draftOnly = lyricsKind === 'draft';
    const rawEnergyHints = String(req.body.energyHints || '').trim().slice(0, 64000);
    const energySummaryText = buildEnergySummaryText(rawEnergyHints, durationSec);
    const mimeType = normalizeMimeType(req.body.mimeType || file.mimetype, fileName);
    const base64Audio = file.buffer.toString('base64');

    // Fire instant LRCLIB + iTunes lookups in parallel with Stage 1 transcription
    const unaryLrclibId = Number(req.body.lrclibId);
    const lrclibLookupPromise =
      Number.isInteger(unaryLrclibId) && unaryLrclibId > 0
        ? runTimed(fetchLrclibById(unaryLrclibId).then((hit) => hit || (titleHint && !verifiedOnly ? fetchLrclib(titleHint, artistHint) : null)), 4500, null)
        : titleHint && !verifiedOnly
          ? runTimed(fetchLrclib(titleHint, artistHint), 3500, null)
          : Promise.resolve(null);
    const itunesLookupPromise = titleHint ? runTimed(fetchItunesMetadata(titleHint, artistHint), 3500, null) : Promise.resolve(null);

    // Stage 1: High-accuracy verbatim transcript pass with gemini-3.5-transcribe (v1beta)
    let verbatimTranscript = existingLyrics;
    let transcriptKind: LyricsReferenceKind = lyricsKind;
    let stageUsed = existingLyrics && !draftOnly
      ? videoReferenceUsed
        ? 'video_lyrics_ref_plus_alignment'
        : 'user_lyrics_plus_alignment'
      : 'gemini_helium_direct';

    // Only what is sung (2026-12-23): lyrics given for the song are checked against what the clip
    // really sings, so a short clip never gets the whole song's lines.
    const cutGivenLyrics = Boolean(existingLyrics) && !draftOnly && !videoReferenceUsed;
    if (!verbatimTranscript || draftOnly || cutGivenLyrics) {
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
                text: verbatimTranscribePrompt(languageHint),
              },
            ],
            store: false,
          }), 'Transcribe'),
          STAGE1_TRANSCRIBE_MS,
          null
        );
        // "[Music]" / "(instrumental)" / one repeated word is not a transcript (2026-12-24): it must never
        // replace the given lyrics or become the alignment model's reference
        const rawText = transcribeInteraction?.output_text?.trim();
        const text = rawText && !isPlaceholderLyrics(rawText) ? cleanLyricsText(rawText) : '';
        if (text && text.length > 0 && cutGivenLyrics) {
          const sung = sungPartOfLyrics(existingLyrics, text);
          if (sung) verbatimTranscript = sung;
          else if (lyricsKind === 'verified') {
            verbatimTranscript = text;
            transcriptKind = 'transcript';
          }
        } else if (text && text.length > 0) {
          verbatimTranscript = text;
          transcriptKind = 'transcript';
          stageUsed = 'two_stage_transcribe_plus_alignment';
        }
      } catch (transcribeErr) {
        // Gracefully fall back to direct multimodal audio understanding with gemini-helium
        console.warn('Stage 1 gemini-3.5-transcribe fallback to gemini-helium:', transcribeErr instanceof Error ? transcribeErr.message : String(transcribeErr));
      }
    }

    const [earlyLrclib, earlyItunes] = await Promise.all([lrclibLookupPromise, itunesLookupPromise]);
    rescueCtx = {
      audio: file.buffer,
      mimeType,
      durationSec,
      energyHintsRaw: rawEnergyHints,
      transcript: transcriptKind === 'transcript' || (verbatimTranscript && !draftOnly) ? verbatimTranscript : '',
      lrclib: earlyLrclib,
      languageHint,
      title: earlyItunes?.title || earlyLrclib?.trackName || titleHint,
      artist: earlyItunes?.artist || earlyLrclib?.artistName || artistHint,
      reason: '',
      allowAi: true,
    };

    // Stage 2: Song recognition + precision musical timestamp alignment with gemini-helium
    const promptLines = buildAlignmentPromptLines({
      durationSec,
      fileName,
      titleHint: earlyItunes?.title || earlyLrclib?.trackName || titleHint,
      artistHint: earlyItunes?.artist || earlyLrclib?.artistName || artistHint,
      languageHint,
      energySummaryText,
      verbatimTranscript,
      referenceKind: transcriptKind,
      officialLyrics: (verbatimTranscript ? sungPartOfLyrics(earlyLrclib?.plainLyrics, verbatimTranscript) : earlyLrclib?.plainLyrics) || undefined,
      videoReferenceUsed,
    });

    const alignmentInteraction = await retryWithFallback(HELIUM_MODELS, 'Lyrics alignment', (model) =>
      withSamplingFallback(isLastResortModel(model) ? 'low' : 'medium', (generation_config) =>
        ai.interactions.create({
          model,
          system_instruction:
            'You are an elite mastering engineer and broadcast LRC/TTML karaoke timing specialist. ' +
            'Your word-level timestamps are famous for zero drift and exact syllable onset synchronization against the raw audio waveform. ' +
            'Always respond with valid JSON conforming strictly to the provided schema.',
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
          generation_config: generationConfigFor(model, generation_config),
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
    if (!rawOutput) {
      // usually a refusal (RECITATION / SAFETY) for copyrighted lyrics: the rescue ladder takes over
      const why = `empty alignment answer (${finishReasonOf(alignmentInteraction) || 'no finish reason'})`;
      console.warn(`Transcribe: ${why}`);
      if (await sendRescued(why)) return;
      res.status(502).json({ error: `The AI returned no lyrics for this audio (${finishReasonOf(alignmentInteraction) || 'empty answer'}), and no fallback found any.`, code: 'empty_output' });
      return;
    }

    let parsed: unknown;
    try {
      parsed = postProcessAlignedResult(parseModelJson(rawOutput), durationSec);
    } catch {
      // not JSON: read LRC / timestamped / plain lines out of it before giving up on the answer
      const lenient = parseLenientLyrics(rawOutput, durationSec, vocalPhrasesFromHints(rawEnergyHints));
      if (lenient) {
        console.warn(`Transcribe: alignment answer was not JSON; read ${lenient.lines.length} line(s) as ${lenient.format}`);
        parsed = postProcessAlignedResult({ lines: lenient.lines.map(withEvenWords) }, durationSec);
        if (!lenient.timed) (parsed as { syncMeta?: object }).syncMeta = { ...((parsed as { syncMeta?: object }).syncMeta || {}), rescue: { level: 'low', source: 'transcript', note: 'Words were heard, but their timing is estimated. Use Improve sync or edit the lyrics.', reason: 'unreadable JSON' } };
      } else {
        if (await sendRescued('unreadable alignment JSON')) return;
        res.status(502).json({ error: 'Could not read the AI timing output, and no fallback found lyrics.', code: 'bad_output' });
        return;
      }
    }

    if (verifiedOnly) dropUnverifiedIdentity(parsed, titleHint, artistHint);
    const quality = readQuality(req.body.quality);
    const finished = await finishWithLrclibAndWordSync({
      parsed,
      titleHint: earlyItunes?.title || earlyLrclib?.trackName || titleHint,
      artistHint: earlyItunes?.artist || earlyLrclib?.artistName || artistHint,
      audio: file.buffer,
      mimeType,
      durationSec,
      quality,
      knownLrclib: earlyLrclib,
      allowNameLookup: !verifiedOnly,
    });

    res.json({
      result: finished.result,
      lrclib: finished.lrclib,
      stageUsed,
      hasVerbatimPass: stageUsed === 'two_stage_transcribe_plus_alignment',
    });
  } catch (err) {
    const { status, message } = getReadableApiError(err);
    if (status === 429 || status === 504) console.info('Transcribe API fallback/limit:', status, message);
    else console.error('Transcribe API error:', message);
    const backup = res.headersSent ? null : await transcriptionBackup(req).catch(() => null);
    if (backup && !res.headersSent) {
      res.json({ result: backup.result, lrclib: null, stageUsed: `backup_${backup.model}` });
      return;
    }
    const h0 = humanizeAiError(err);
    if (h0.code !== 'no_key' && h0.code !== 'bad_key' && h0.code !== 'billing' && h0.code !== 'too_large' && (await sendRescued(`${h0.code}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200)))) return;
    sendAiError(res, err, 'Transcribe API error');
  }
});

// Streaming free-tier AI agent: transcribe -> web search & verify -> high-thinking precision alignment
app.post('/api/transcribe-stream', upload.single('audio'), async (req, res) => {
  if (!process.env.GEMINI_API_KEY) {
    const backup = await transcriptionBackup(req);
    if (backup) {
      res.json({ result: backup.result, lrclib: null, stageUsed: `backup_${backup.model}` });
      return;
    }
    noGeminiKey(res);
    return;
  }

  const file = req.file;
  if (!file || !file.buffer || file.buffer.length === 0) {
    res.status(400).json({ error: 'Please upload a valid audio or video file.' });
    return;
  }

  const durationSec = Math.max(1, Math.min(7200, Number(req.body.durationSec) || 180));
  const fileName = String(req.body.fileName || file.originalname || 'track').slice(0, 200);
  const fileHints = parseSongHintFromFileName(fileName);
  const languageHint = String(req.body.languageHint || '').trim().slice(0, 64);
  // verifiedOnly: the find-song agent already checked the song; never adopt an unverified name.
  const verifiedOnly = String(req.body.verifiedOnly || '') === 'true';
  const titleHint = String(req.body.titleHint || '').trim().slice(0, 120) || (verifiedOnly ? '' : fileHints.title);
  const artistHint = String(req.body.artistHint || '').trim().slice(0, 120) || (verifiedOnly ? '' : fileHints.artist);
  const existingLyrics = String(req.body.existingLyrics || '').trim().slice(0, 15000);
  const videoReferenceUsed = String(req.body.videoReferenceUsed || '') === 'true';
  const lyricsKind = readLyricsKind(req.body.lyricsSource, Boolean(existingLyrics), videoReferenceUsed);
  // A draft (the find-song agent's own transcript) can be partial: transcribe this audio anyway.
  const draftOnly = lyricsKind === 'draft';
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
  // what the rescue ladder needs when the normal path gives nothing (filled in as it runs)
  let rescueCtx: Parameters<typeof rescueTranscription>[0] | null = null;
  const sendRescued = async (reason: string): Promise<boolean> => {
    if (!rescueCtx || clientClosed) return false;
    const rescued = await rescueTranscription({
      ...rescueCtx,
      reason,
      allowAi: rescueCtx.allowAi && !isRateLimitReason(reason),
      onStage: (label) => sendEvent('stage', { step: 'align', status: 'active', label, progress: 80 }),
    }).catch((e) => {
      console.warn('Rescue ladder crashed:', e instanceof Error ? e.message : String(e));
      return null;
    });
    if (!rescued || clientClosed) return false;
    const lines = (rescued.result.lines as StreamedLyricLine[] | undefined) || [];
    sendEvent('stage', { step: 'align', status: 'done', label: rescued.quality.note, progress: 98 });
    sendEvent('result', {
      result: rescued.result,
      lrclib: rescueCtx.lrclib,
      stageUsed: `rescue_${rescued.quality.source}`,
      rescue: rescued.quality,
      sources: Array.from(seenUrls.values()),
      searchQueries: Array.from(seenQueries.values()),
      thoughtSummary: '',
      progress: 100,
    });
    void lines;
    if (!res.writableEnded) res.end();
    return true;
  };

  try {
    // Start instant parallel LRCLIB + iTunes lookup right away while Stage 1 listens
    // An exact LRCLIB track id (from the find-song agent) beats a fresh name search.
    const streamLrclibId = Number(req.body.lrclibId);
    const fastLrclibPromise = Number.isInteger(streamLrclibId) && streamLrclibId > 0 || titleHint
      ? runTimed(
          Number.isInteger(streamLrclibId) && streamLrclibId > 0
            ? fetchLrclibById(streamLrclibId).then((hit) => hit || (titleHint && !verifiedOnly ? fetchLrclib(titleHint, artistHint) : null))
            : verifiedOnly
              ? Promise.resolve(null)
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

    // A transcription model the user picked in the app (Gemini Transcribe 1 / Groq Whisper /
    // WhisperX): its timed words, cut into the official lyrics' lines, go straight to the final
    // sync step (the client then puts the official words on them: official words, heard timings).
    const requestedModel = String(req.body.transcriptionModel || 'gemini') as TranscriptionModelId;
    if (requestedModel !== 'gemini') {
      const pickParams = {
        uid: await optionalUid(req),
        audio: file.buffer,
        mimeType,
        fileName,
        title: titleHint,
        artist: artistHint,
        officialLyrics: existingLyrics && !draftOnly ? existingLyrics : '',
        language: languageHint,
        onStage: (label: string) => sendEvent('stage', { step: 'transcribe', status: 'active', label, progress: 24 }),
      };
      let pickedModel: TranscriptionModelId = requestedModel;
      let picked: Awaited<ReturnType<typeof runPickedTranscription>>;
      if (requestedModel === 'free-auto') {
        const rot = await runFreeRotation(pickParams);
        if ('parsed' in rot) {
          pickedModel = rot.model;
          picked = { parsed: rot.parsed, transcript: rot.transcript };
        } else picked = { error: rot.error };
      } else {
        picked = await runPickedTranscription({ ...pickParams, model: requestedModel });
        // the picked model is out of quota / failed: the free models next, Gemini only after them
        if (!picked || 'error' in picked) {
          if (picked) sendEvent('stage', { step: 'transcribe', status: 'active', label: picked.error.replace(/ — using (the )?default( Gemini)? transcription instead\.?/, ' — trying the free models…'), progress: 22 });
          const rot = await runFreeRotation(pickParams);
          if ('parsed' in rot) {
            pickedModel = rot.model;
            picked = { parsed: rot.parsed, transcript: rot.transcript };
          }
        }
      }
      if (picked && 'parsed' in picked) {
        const label = TRANSCRIPTION_MODELS.find((m) => m.id === pickedModel)?.label || pickedModel;
        sendEvent('stage', { step: 'transcribe', status: 'done', label: `${label}: ${picked.transcript.words.length} words with timestamps`, progress: 60 });
        const earlyLr = await fastLrclibPromise;
        const parsedAlt = postProcessAlignedResult(picked.parsed, durationSec) as { lines?: StreamedLyricLine[]; syncMeta?: object };
        const altLines = parsedAlt.lines || [];
        sendEvent('word_progress', {
          phase: 'done',
          linesDone: altLines.length,
          wordsDone: altLines.reduce((n, l) => n + (Array.isArray(l.words) ? l.words.length : 0), 0),
          estimatedTotalLines: altLines.length,
          progressPct: 100,
          recentLines: altLines.slice(-6),
        });
        sendEvent('stage', { step: 'align', status: 'done', label: `Word timing from ${label}`, progress: 98 });
        sendEvent('result', {
          result: { ...parsedAlt, syncMeta: { ...(parsedAlt.syncMeta || {}), transcriptionModel: pickedModel } },
          lrclib: earlyLr,
          stageUsed: `model_${pickedModel}`,
          sources: Array.from(seenUrls.values()),
          searchQueries: Array.from(seenQueries.values()),
          thoughtSummary: '',
          progress: 100,
        });
        res.end();
        return;
      }
      if (picked && 'error' in picked) sendEvent('stage', { step: 'transcribe', status: 'active', label: picked.error, progress: 22 });
    }

    // Gemini off (the default, 2026-12-26): no Gemini listen. LRCLIB lyrics fitted to the clip when
    // the song is known, else an error event the client answers with its own rescue.
    if (!geminiTranscribeAllowed(req)) {
      const lr = await fastLrclibPromise.catch(() => null);
      const rescued = await rescueWithoutGemini(req, lr, 'every non-Gemini model failed');
      if (rescued && !clientClosed) {
        sendEvent('stage', { step: 'align', status: 'done', label: rescued.quality.note, progress: 98 });
        sendEvent('result', { result: rescued.result, lrclib: lr, stageUsed: `rescue_${rescued.quality.source}`, rescue: rescued.quality, sources: Array.from(seenUrls.values()), searchQueries: Array.from(seenQueries.values()), thoughtSummary: '', progress: 100 });
      } else {
        sendEvent('error', { error: 'No Whisper model could transcribe this audio. Gemini is off in Settings → Transcription.', code: 'no_model', retryable: false });
      }
      if (!res.writableEnded) res.end();
      return;
    }

    // Stage 1: Verbatim vocal transcription with free-tier gemini-3.5-transcribe (v1beta)
    let verbatimTranscript = existingLyrics;
    let transcriptKind: LyricsReferenceKind = lyricsKind;
    let stageUsed = existingLyrics && !draftOnly
      ? videoReferenceUsed
        ? 'video_lyrics_ref_agent_alignment'
        : 'user_lyrics_agent_alignment'
      : 'helium_agent_direct';

    // Only what is sung (2026-12-23): lyrics given for the song are checked against what the clip
    // really sings (a blind listen first), so a short clip never gets the whole song's lines.
    const cutGivenLyricsStream = Boolean(existingLyrics) && !draftOnly && !videoReferenceUsed;
    if (existingLyrics && !draftOnly && !cutGivenLyricsStream) {
      sendEvent('stage', {
        step: 'transcribe',
        status: 'done',
        label: videoReferenceUsed
          ? 'Using on-screen video lyrics as reference'
          : lyricsKind === 'verified'
            ? "Using the song's verified lyrics as reference"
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
              text: verbatimTranscribePrompt(languageHint),
            },
          ],
          store: false,
          }), 'Stream transcribe'),
          STAGE1_TRANSCRIBE_MS,
          null
        );
        // a placeholder listen ("[Music]", "♪", one repeated word) is ignored (2026-12-24)
        const rawText = transcribeInteraction?.output_text?.trim();
        const text = rawText && !isPlaceholderLyrics(rawText) ? cleanLyricsText(rawText) : '';
        const sungGiven = text && cutGivenLyricsStream ? sungPartOfLyrics(existingLyrics, text) : null;
        if (sungGiven) {
          verbatimTranscript = sungGiven;
          sendEvent('stage', { step: 'transcribe', status: 'done', label: 'Using only the lyrics sung in this audio', progress: 48 });
        } else if (text && text.length > 0 && cutGivenLyricsStream && lyricsKind !== 'verified') {
          // the user's own lyrics did not line up with the listen: keep them as given
          sendEvent('stage', { step: 'transcribe', status: 'done', label: 'Using your provided lyrics as reference', progress: 48 });
        } else if (text && text.length > 0) {
          verbatimTranscript = text;
          transcriptKind = 'transcript';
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
    let webNotesVerified = true;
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
          generation_config: generationConfigFor(model, { thinking_level: 'low' }),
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
          // A quick search is not checked against the audio: its notes are spelling hints only.
          webNotesVerified = false;
          // verifiedOnly: a name the web search guessed is not verified, so it is not adopted.
          const discovered = verifiedOnly ? { title: '', artist: '' } : parseIdentifiedFromNotes(fastNotes);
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
    rescueCtx = {
      audio: file.buffer,
      mimeType,
      durationSec,
      energyHintsRaw: rawEnergyHints,
      transcript: transcriptKind === 'transcript' || (verbatimTranscript && !draftOnly) ? verbatimTranscript : '',
      lrclib: earlyLrclib,
      languageHint,
      title: resolvedTitle,
      artist: resolvedArtist,
      reason: '',
      allowAi: true,
    };

    const alignPromptLines = buildAlignmentPromptLines({
      durationSec,
      fileName,
      titleHint: resolvedTitle,
      artistHint: resolvedArtist,
      languageHint,
      energySummaryText,
      verbatimTranscript,
      referenceKind: transcriptKind,
      webVerifiedNotes,
      webNotesVerified,
      officialLyrics: (verbatimTranscript ? sungPartOfLyrics(earlyLrclib?.plainLyrics, verbatimTranscript) : earlyLrclib?.plainLyrics) || undefined,
      videoReferenceUsed,
    });

    const alignStream = await retryWithFallback(HELIUM_MODELS, 'Stream alignment', async (model) => {
      const lastResort = isLastResortModel(model);
      if (lastResort && Date.now() < streamAlignLastResortCooldownUntil) {
        throw new Error(`Stream alignment (${model}) timed out recently — cooling down`);
      }
      try {
        return await withSamplingFallback(lastResort ? 'low' : 'medium', (generation_config) =>
          runTimedOrThrow(
            ai.interactions.create({
              model,
              system_instruction:
                'You are an elite mastering engineer and broadcast LRC/TTML karaoke timing specialist. ' +
                'Your word-level timestamps are famous for zero drift and exact syllable onset synchronization against the raw audio waveform and vocal-band phrase markers. ' +
                'Always respond with valid JSON conforming strictly to the provided schema.',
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
              generation_config: generationConfigFor(model, generation_config),
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: LYRICS_ALIGNMENT_SCHEMA,
              },
              stream: true,
              store: false,
            }),
            lastResort ? 40_000 : 35_000,
            `Stream alignment (${model})`
          )
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (lastResort && /timed? ?out|timeout|DEADLINE_EXCEEDED|aborted|ETIMEDOUT/i.test(msg)) {
          streamAlignLastResortCooldownUntil = Date.now() + 2 * 60_000;
        }
        throw err;
      }
    });

    const outputParts: string[] = [];
    let streamFinishReason = '';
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
      } else if (evType === 'interaction.completed' || evType === 'error' || evType === 'interaction.failed') {
        streamFinishReason = finishReasonOf(ev) || streamFinishReason;
      }
    }

    if (clientClosed) return;

    const rawOutput = outputParts.join('').trim();
    if (!rawOutput) {
      // usually a refusal (RECITATION / SAFETY) for copyrighted lyrics: the rescue ladder takes over
      const why = `empty alignment answer (${streamFinishReason || 'no finish reason'})`;
      console.warn(`Transcribe stream: ${why}`);
      if (await sendRescued(why)) return;
      sendEvent('error', {
        error: `The AI returned no lyrics for this audio (${streamFinishReason || 'empty answer'}), and no fallback found any.`,
        code: 'empty_output',
        retryable: true,
      });
      res.end();
      return;
    }

    let parsed: unknown;
    try {
      parsed = postProcessAlignedResult(parseModelJson(rawOutput), durationSec);
    } catch {
      const lenient = parseLenientLyrics(rawOutput, durationSec, vocalPhrasesFromHints(rawEnergyHints));
      if (lenient) {
        console.warn(`Transcribe stream: alignment answer was not JSON; read ${lenient.lines.length} line(s) as ${lenient.format}`);
        parsed = postProcessAlignedResult({ lines: lenient.lines.map(withEvenWords) }, durationSec);
        if (!lenient.timed) (parsed as { syncMeta?: object }).syncMeta = { ...((parsed as { syncMeta?: object }).syncMeta || {}), rescue: { level: 'low', source: 'transcript', note: 'Words were heard, but their timing is estimated. Use Improve sync or edit the lyrics.', reason: 'unreadable JSON' } };
      } else {
        if (await sendRescued('unreadable alignment JSON')) return;
        sendEvent('error', { error: 'Could not read the AI timing output, and no fallback found lyrics.', code: 'bad_output', retryable: true });
        res.end();
        return;
      }
    }

    if (verifiedOnly) dropUnverifiedIdentity(parsed, resolvedTitle, resolvedArtist);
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
      quality,
      knownLrclib: earlyLrclib,
      allowNameLookup: !verifiedOnly,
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
    const { status, message } = getReadableApiError(err);
    if (status === 429 || status === 504) console.info('Transcribe stream fallback/limit:', status, message);
    else console.error('Transcribe stream API error:', message);
    if (!clientClosed) {
      const backup = await transcriptionBackup(req, (label) => sendEvent('stage', { step: 'transcribe', status: 'active', label, progress: 30 })).catch(() => null);
      if (backup && !clientClosed) {
        sendEvent('result', { result: backup.result, lrclib: null, stageUsed: `backup_${backup.model}`, sources: [], searchQueries: [], thoughtSummary: '', progress: 100 });
        if (!res.writableEnded) res.end();
        return;
      }
    }
    const h = humanizeAiError(err);
    if (!clientClosed && h.code !== 'no_key' && h.code !== 'bad_key' && h.code !== 'billing' && h.code !== 'too_large' && (await sendRescued(`${h.code}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200)))) return;
    sendEvent('error', { error: h.message, status: h.status, code: h.code, retryable: h.retryable, ...(h.retryAfterSec ? { retryAfterSec: h.retryAfterSec } : {}) });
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
  if (Date.now() < groundedQuotaCooldownUntil) return null;
  try {
    // Fast optional audio hint: stick to primary + lite models (skip slow gemini-3.8-flash here)
    const interaction = await withModelFallback(
      usualModels(HELIUM_MODELS),
      (model) =>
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
            generation_config: generationConfigFor(model, { thinking_level: 'low' }),
            response_format: { type: 'text', mime_type: 'application/json', schema: SONG_ID_SCHEMA },
            store: false,
          } as never),
          16_000,
          `Song identify (${model})`
        ),
      'Song identify',
      (msg) => {
        if (!/\b(402|429)\b|RESOURCE_EXHAUSTED|prepayment credits|credits? (?:are )?(?:depleted|exhausted)|quota|timed? ?out/i.test(msg)) console.warn(msg);
      }
    );
    const raw = (interaction as { output_text?: string }).output_text;
    if (!raw) return null;
    const j = parseModelJson(raw) as Record<string, unknown>;
    return {
      title: String(j.title || '').trim().slice(0, 160),
      artist: String(j.artist || '').trim().slice(0, 160),
      confidence: Math.max(0, Math.min(1, Number(j.confidence) || 0)),
      tempo: String(j.tempo || 'normal'),
      heardLyrics: String(j.heardLyrics || '').trim().slice(0, 4000),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (isGroundedQuotaError(err)) {
      noteGroundedCooldown(err);
    } else if (!/timed? ?out/i.test(msg)) {
      console.warn('Song identify (audio) failed:', msg);
    }
    return null;
  }
}

/** Verbatim transcript of the sung vocals (the same transcribe model the import stream uses). */
async function geminiTranscribeVocals(base64Audio: string, mimeType: string, languageHint: string): Promise<string> {
  if (Date.now() < groundedQuotaCooldownUntil) return '';
  try {
    const out = await runTimed(
      withModelFallback(TRANSCRIBE_MODELS, (model) => audioAi.interactions.create({
        model,
        input: [
          { type: 'audio', data: base64Audio, mime_type: mimeType },
          {
            type: 'text',
            text: verbatimTranscribePrompt(languageHint),
          },
        ],
        store: false,
      } as never), 'Agent transcribe'),
      20_000,
      null
    );
    return String((out as { output_text?: string } | null)?.output_text || '').trim();
  } catch (err) {
    if (isGroundedQuotaError(err)) {
      noteGroundedCooldown(err);
    } else {
      console.warn('Agent transcription failed:', err instanceof Error ? err.message : String(err));
    }
    return '';
  }
}

/* ---------------- Grounded Gemini (Google Search) — suggestions only, verified below --------------- */

type GroundedPart = { text: string } | { inlineData: { mimeType: string; data: string } } | { fileData: { fileUri: string; mimeType: string } };

let groundedQuotaCooldownUntil = 0;

function isBillingDepletedError(err: unknown): boolean {
  if (!err) return false;
  const status = (err as { status?: number }).status;
  const msg = err instanceof Error ? err.message : String(err);
  return status === 402 || /\b402\b|PAYMENT_REQUIRED|prepayment credits|credits? (?:are )?(?:depleted|exhausted)|insufficient credits?/i.test(msg);
}

function isGroundedQuotaError(err: unknown): boolean {
  if (!err) return false;
  if ((err as { isQuotaCooldown?: boolean }).isQuotaCooldown) return true;
  if (isBillingDepletedError(err)) return true;
  const status = (err as { status?: number }).status;
  const msg = err instanceof Error ? err.message : String(err);
  return status === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg);
}

function noteGroundedCooldown(err: unknown): void {
  const wasCooling = Date.now() < groundedQuotaCooldownUntil;
  groundedQuotaCooldownUntil = Date.now() + 5 * 60_000;
  if (!wasCooling) {
    if (isBillingDepletedError(err)) {
      console.info('[search] Gemini prepayment credits depleted — pausing optional Gemini lookup for 5m and continuing with Shazam/LRCLIB/local audio.');
    } else {
      console.info('[search] Grounded web lookup quota reached — pausing for 5m and continuing with LRCLIB/local audio.');
    }
  }
}

function logGroundedFailure(label: string, err: unknown): void {
  if (isGroundedQuotaError(err)) return;
  console.warn(`${label} failed:`, err instanceof Error ? err.message : String(err));
}

/**
 * One Gemini call with Google Search grounding (`tools: [{ googleSearch: {} }]`, free tier).
 * Same model chain / fallback as every other lyrics call. Returns the reply text and the grounding
 * metadata (cited web pages + which parts of the reply they support).
 */
async function groundedGenerate(label: string, parts: GroundedPart[], timeoutMs: number) {
  if (Date.now() < groundedQuotaCooldownUntil) {
    throw Object.assign(new Error('Google Search grounding paused briefly due to quota or billing limit.'), {
      isQuotaCooldown: true,
      status: 429,
    });
  }
  try {
    const resp = await withModelFallback(
      HELIUM_MODELS,
      (model) =>
        runTimedOrThrow(
          ai.models.generateContent({
            model,
            contents: [{ role: 'user', parts }],
            config: { tools: [{ googleSearch: {} }], temperature: 0.1 },
          }),
          timeoutMs,
          `${label} (${model})`
        ),
      label,
      (msg) => {
        if (!/\b(402|429)\b|RESOURCE_EXHAUSTED|prepayment credits|credits? (?:are )?(?:depleted|exhausted)|quota|rate limit/i.test(msg)) console.warn(msg);
      }
    );
    const meta = (resp.candidates?.[0]?.groundingMetadata || null) as Parameters<typeof groundingSourceUrls>[0];
    return { text: String(resp.text || ''), meta };
  } catch (err) {
    if (isGroundedQuotaError(err)) {
      noteGroundedCooldown(err);
    }
    throw err;
  }
}

const GROUNDED_ID_REPLY_FORMAT = [
  'Reply with ONLY this JSON (no prose):',
  '{"candidates":[{"title":"<exact released title>","artist":"<original artist>","confidence":<0..1>}],"heardLyrics":"<the first sung lines you hear, verbatim, one per line>"}',
  'List at most 3 candidates, best first. Only list songs you confirmed exist with Google Search; never invent a title or artist.',
  'If you cannot find the song, return "candidates":[].',
].join('\n');

/** Gemini listens to the audio and searches the web for which released song it is. */
async function geminiGroundedIdentifyAudio(params: {
  audioPart: GroundedPart;
  titleHint: string;
  artistHint: string;
  fileName: string;
}): Promise<GroundedIdentifyResult | null> {
  const prompt = [
    'Which released song is this? It may be a short clip, or a sped-up / slowed edit. Listen carefully to the vocals and',
    'write down several distinctive sung lines word for word. Then use Google Search on those exact lines (in quotes) and on',
    'any audio cues (voice, language, genre, featured artist ad-libs) to find the real song, and check its published lyrics',
    'contain the lines you heard before you list it.',
    params.titleHint ? `The user says the title is: "${params.titleHint}".` : '',
    params.artistHint ? `The user says the artist is: "${params.artistHint}".` : '',
    params.fileName ? `File name: "${params.fileName}".` : '',
    GROUNDED_ID_REPLY_FORMAT,
  ]
    .filter(Boolean)
    .join('\n');
  try {
    const { text, meta } = await groundedGenerate(
      'Grounded identify (audio)',
      [params.audioPart, { text: prompt }],
      22_000
    );
    const parsed = parseGroundedIdentify(text, 'grounded-audio');
    return { candidates: parsed.candidates, heardLyrics: parsed.heardLyrics, sourceUrls: groundingSourceUrls(meta) };
  } catch (err) {
    logGroundedFailure('Grounded identify (audio)', err);
    return null;
  }
}

/** Web search on the transcribed words when no suggestion verified. */
async function geminiGroundedIdentifyFromLyrics(snippet: string, hints: { fileName: string }): Promise<GroundedIdentifyResult | null> {
  if (!snippet.trim()) return null;
  const prompt = [
    'Use Google Search to find which released song has these sung lyrics (they may contain a few mishearings).',
    hints.fileName ? `File name (may be meaningless): "${hints.fileName}".` : '',
    `Lyrics:\n"""\n${snippet}\n"""`,
    GROUNDED_ID_REPLY_FORMAT,
  ]
    .filter(Boolean)
    .join('\n');
  try {
    const { text, meta } = await groundedGenerate('Grounded identify (lyrics)', [{ text: prompt }], 15_000);
    const parsed = parseGroundedIdentify(text, 'grounded-lyrics');
    return { candidates: parsed.candidates, sourceUrls: groundingSourceUrls(meta) };
  } catch (err) {
    logGroundedFailure('Grounded identify (lyrics)', err);
    return null;
  }
}

/**
 * Word accuracy when the song is NOT identified: search the web for the transcribed lines and fix
 * misheard words only where a found page agrees (checked against Google's grounding supports).
 */
async function geminiGroundedCorrectTranscript(transcript: string): Promise<{ text: string; applied: number; sourceUrls: string[] }> {
  const lines = transcript.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 80);
  if (lines.length === 0) return { text: transcript, applied: 0, sourceUrls: [] };
  const prompt = [
    'These lines were transcribed from a song recording and may contain misheard words.',
    'Use Google Search to look up the lines. For each line where a lyrics page you found shows the same line with',
    'different words (a mishearing), give the correction exactly as written on that page.',
    'Only correct misheard words; do not rewrite, complete, translate or reorder lines. If you found no page with the line, do not list it.',
    'Reply with ONLY this JSON: {"corrections":[{"heard":"<line exactly as given below>","corrected":"<the line as written on the page>"}]}',
    `Lines:\n"""\n${lines.join('\n')}\n"""`,
  ].join('\n');
  try {
    const { text, meta } = await groundedGenerate('Grounded lyric check', [{ text: prompt }], 15_000);
    const fixed = applyGroundedCorrections(transcript, parseCorrections(text), meta);
    return { text: fixed.text, applied: fixed.applied, sourceUrls: groundingSourceUrls(meta) };
  } catch (err) {
    logGroundedFailure('Grounded lyric check', err);
    return { text: transcript, applied: 0, sourceUrls: [] };
  }
}

/* ------------------- Find the song v4: listen → search → verify line by line ------------------- */

/** Audio up to this size goes inline; bigger audio goes through the Gemini Files API. */
const INLINE_AUDIO_MAX_BYTES = 14 * 1024 * 1024;

/** The audio as a Gemini part: inline base64, or (large files) uploaded once via the Files API. */
async function audioPartForGemini(buffer: Buffer, mimeType: string): Promise<GroundedPart> {
  if (buffer.length <= INLINE_AUDIO_MAX_BYTES) return { inlineData: { mimeType, data: buffer.toString('base64') } };
  const uploaded = await ai.files.upload({ file: new Blob([new Uint8Array(buffer)], { type: mimeType }), config: { mimeType } });
  let file = uploaded;
  for (let i = 0; i < 20 && file.state && String(file.state) === 'PROCESSING' && file.name; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    file = await ai.files.get({ name: file.name });
  }
  if (!file.uri) throw new Error('Gemini file upload returned no URI.');
  return { fileData: { fileUri: file.uri, mimeType: file.mimeType || mimeType } };
}

/**
 * Google-Search-grounded lyric check: which song has these sung lines, and how each line is
 * published. Returns null when the call fails. The answer is checked line by line in
 * src/utils/songIdentify.ts — the model's word is never taken on its own.
 */
async function geminiGroundedLyricCheck(lines: string[], hint: { title: string; artist: string } | null): Promise<WebLyricCheck | null> {
  if (lines.length === 0) return null;
  const prompt = [
    'These lines were transcribed from the singing in a recording. They may contain a few misheard words.',
    lines.map((l, i) => `${i + 1}. ${l}`).join('\n'),
    hint && hint.title
      ? `It may be "${hint.title}"${hint.artist ? ` by ${hint.artist}` : ''} — check that against the lyrics; do not assume it.`
      : '',
    'Use Google Search: search the exact lines (in quotes) and open lyrics pages (Genius, Musixmatch, AZLyrics, the artist or label site, YouTube official lyric/audio descriptions).',
    'Find the ONE released song whose published lyrics contain these lines (it may be a sped-up / slowed edit or a cover; name the original release).',
    'For EACH numbered line, copy the matching line exactly as it is published on the lyrics page, or null if that song does not contain it.',
    'Never guess or fill in words yourself: only quote what a page shows.',
    'Reply with ONLY this JSON (no prose):',
    '{"title":"<exact released title or empty>","artist":"<original artist or empty>","lines":[{"heard":"<the line exactly as numbered above>","published":"<the line as published, or null>"}]}',
  ]
    .filter(Boolean)
    .join('\n');
  try {
    const { text, meta } = await groundedGenerate('Grounded lyric check (song)', [{ text: prompt }], 20_000);
    return parseWebLyricCheck(text, meta);
  } catch (err) {
    logGroundedFailure('Grounded lyric check (song)', err);
    return null;
  }
}

/** Full published lyrics of a named song from LRCLIB / lyrics.ovh, accepted only when the heard words match them. */
async function officialLyricsFromDatabase(title: string, artist: string, transcript: string, audioDurationSec: number): Promise<{ text: string; source: string } | null> {
  const snippet = buildVerificationSnippet(transcript);
  const recs = await lrclibLookup(fetch as unknown as FetchFn, { title, artist }, audioDurationSec).catch(() => []);
  let best: { text: string; overlap: number } | null = null;
  for (const r of recs) {
    const text = lrclibLyricsText(r);
    if (!text) continue;
    const ov = inOrderOverlap(snippet, text);
    if (ov >= 0.5 && (!best || ov > best.overlap)) best = { text, overlap: ov };
  }
  if (best) return { text: best.text, source: 'LRCLIB' };
  if (artist) {
    const ovh = await lyricsOvhLookup(fetch as unknown as FetchFn, { title, artist }).catch(() => '');
    if (ovh && inOrderOverlap(snippet, ovh) >= 0.5) return { text: ovh, source: 'lyrics.ovh' };
  }
  return null;
}

/**
 * "AI: find song + sync", steps 1-2: find the REAL song and its official words.
 *   1. LISTEN  Gemini hears the audio (Google Search grounded guess + verbatim transcript).
 *   2. SEARCH  LRCLIB (duration + lyrics) / web search on the heard lines / lyrics.ovh.
 *   3. VERIFY  Google-Search-grounded check on several different sets of heard lines: the song is
 *              verified only when multiple distinct heard lines match its published lines.
 *   4. WORDS   Official lyrics of the verified (or likely) song correct the heard words.
 * The title is never blank: when nothing verifies, the best candidate is returned marked low
 * confidence with what (if anything) matched. `?stream=1` streams stage events (SSE) so the UI shows
 * listening / searching / verifying / done, with a keep-alive while Gemini works.
 */
app.post('/api/identify-song', upload.single('audio'), async (req, res) => {
  if (!process.env.GEMINI_API_KEY) {
    noGeminiKey(res);
    return;
  }
  const file = req.file;
  if (!file || !file.buffer || file.buffer.length === 0) {
    res.status(400).json({ error: 'Attach the track audio so the agent can listen to it.' });
    return;
  }
  const wantsStream = String(req.query.stream || '') === '1';
  let clientClosed = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  const safeWrite = (chunk: string) => {
    if (clientClosed || res.writableEnded || res.destroyed) return;
    try {
      res.write(chunk);
    } catch {
      clientClosed = true;
    }
  };
  if (wantsStream) {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    safeWrite(': stream-open\n\n');
    heartbeat = setInterval(() => safeWrite(': keepalive\n\n'), 5000);
    res.on('close', () => {
      if (!res.writableEnded) clientClosed = true;
      if (heartbeat) clearInterval(heartbeat);
    });
  }
  const sendEvent = (event: string, payload: Record<string, unknown>) => {
    if (wantsStream) safeWrite(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
  };
  const finish = (status: number, payload: Record<string, unknown>) => {
    if (heartbeat) clearInterval(heartbeat);
    if (wantsStream) {
      sendEvent(status >= 400 ? 'error' : 'result', status >= 400 ? { message: payload.error, status } : payload);
      if (!res.writableEnded) res.end();
    } else {
      res.status(status).json(payload);
    }
  };

  try {
    const startedAt = Date.now();
    const fileName = String(req.body.fileName || file.originalname || '').slice(0, 200);
    const durationSec = Math.max(1, Math.min(7200, Number(req.body.durationSec) || 180));
    // The clip sent may be only the first seconds; the duration check needs the whole upload's length.
    const fullDurationRaw = Number(req.body.fullDurationSec);
    const audioDurationSec = Number.isFinite(fullDurationRaw) && fullDurationRaw > 0 ? Math.min(7200, fullDurationRaw) : durationSec;
    const titleHint = String(req.body.titleHint || '').trim().slice(0, 160);
    const artistHint = String(req.body.artistHint || '').trim().slice(0, 160);
    const languageHint = String(req.body.languageHint || '').trim().slice(0, 64);
    const existingLyrics = String(req.body.existingLyrics || '').trim().slice(0, 15000);
    const fileHints = parseSongHintFromFileName(fileName);
    const mimeType = normalizeMimeType(req.body.mimeType || file.mimetype, fileName);
    const base64Audio = file.buffer.toString('base64');
    const audioPart = await audioPartForGemini(file.buffer, mimeType);
    const steps: Array<{ stage: string; label: string; atMs: number }> = [];
    const onStage = (stage: string, label: string) => {
      steps.push({ stage, label, atMs: Date.now() - startedAt });
      sendEvent('stage', { stage, label });
      console.log(`Identify song [${stage}]: ${label}`);
    };
    // Which providers the user picked in the app (Auto = Shazam → Genius → LRCLIB → Gemini web).
    const providerPrefs = normalizeProviderPrefs(safeJsonParse(req.body.providers));
    const useGeminiId = identifyOrder(providerPrefs).includes('gemini');
    const useGeminiWeb = useGeminiId || lyricsOrder(providerPrefs).includes('gemini');
    let groundedHeard: GroundedIdentifyResult | null = null;
    let tempoHint = 'normal';

    const runAgent = (shazamHint: ProviderCandidate | null) => runSongIdentification(
      { fileName, existingLyrics, maxWebAttempts: 3 },
      {
        deadline: startedAt + 150_000,
        onStage: (stage, label) => {
          if (stage !== 'done') onStage(stage, label);
        },
        listen: async () => {
          const [grounded, transcriptRaw] = await Promise.all([
            useGeminiId ? runTimed(geminiGroundedIdentifyAudio({ audioPart, titleHint, artistHint, fileName }), 24_000, null) : Promise.resolve(null),
            runTimed(geminiTranscribeVocals(base64Audio, mimeType, languageHint), 22_000, ''),
          ]);
          groundedHeard = grounded;
          // If the grounded call failed (e.g. search tool unavailable), the plain listening pass
          // still suggests a song, which must pass exactly the same verification.
          const heard = (grounded && grounded.candidates.length) || !useGeminiId
            ? null
            : await runTimed(geminiIdentifySong({ base64Audio, mimeType, titleHint, artistHint, fileName }), 15_000, null);
          if (heard?.tempo) tempoHint = heard.tempo;
          const transcript = transcriptRaw || grounded?.heardLyrics || heard?.heardLyrics || '';
          const candidates = orderCandidates(
            [
              titleHint ? { title: titleHint, artist: artistHint, confidence: 1, origin: 'user' } : null,
              shazamHint ? { title: shazamHint.title, artist: shazamHint.artist, confidence: 0.95, origin: 'shazam' } : null,
              ...(grounded?.candidates || []),
              heard && heard.title ? { title: heard.title, artist: heard.artist, confidence: heard.confidence, origin: 'audio' } : null,
              fileHints.title ? { title: fileHints.title, artist: fileHints.artist, confidence: 0.3, origin: 'filename' } : null,
            ] as Array<SongIdCandidate | null>,
            6
          );
          return { transcript, candidates, sources: grounded?.sourceUrls || [] };
        },
        verifyDatabase: async (transcript, candidates) => {
          if (!providerPrefs.enabled.lrclib && providerPrefs.lyrics !== 'lrclib') return null;
          const v = await verifyRealSong({
            fetchFn: fetch as unknown as FetchFn,
            audioDurationSec,
            transcript,
            suggestions: candidates,
            sourceUrls: groundedHeard?.sourceUrls || [],
            identifyFromLyrics: (snippet) => geminiGroundedIdentifyFromLyrics(snippet, { fileName }),
          });
          return v.status === 'verified' ? v : null;
        },
        webLyricCheck: (lines, hint) => (useGeminiWeb ? geminiGroundedLyricCheck(lines, hint) : Promise.resolve(null)),
        officialFromDatabase: (title, artist, transcript) => officialLyricsFromDatabase(title, artist, transcript, audioDurationSec),
      }
    );

    // Stage 1 with every provider: Shazam → the agent above → Genius → cross-verify → lyrics in order.
    const uid = await optionalUid(req);
    const geniusToken = await apiKeyStore.resolve('genius', uid);
    let shazamSamples = cleanShazamSamples(safeJsonParse(req.body.shazamSamples));
    if (shazamSamples.length === 0 && (identifyOrder(providerPrefs).includes('shazam') || lyricsOrder(providerPrefs).includes('shazam'))) shazamSamples = shazamSamplesFromWav(file.buffer);
    const lyricsUrl = String(req.body.lyricsUrl || '').trim().slice(0, 300);
    const stageOne = await runStageOne(providerPrefs, {
      deadline: startedAt + 165_000,
      onStage,
      shazam: shazamSamples.length ? () => shazamRecognize(fetch, shazamSamples, { deadline: Date.now() + 20_000 }) : undefined,
      agent: runAgent,
      genius: (lines, name) => runTimed(geniusCandidates(fetch, { lines, title: name?.title, artist: name?.artist }, geniusToken), 9000, []),
      lyrics: async (provider, song) => {
        if (provider === 'lrclib') {
          const v = song.agent.lrclibVerified;
          if (v && sameSong(v, song) && v.plainLyrics) {
            return [{ provider, title: v.title, artist: v.artist, text: lrclibText(v.lrclib || { plainLyrics: v.plainLyrics, syncedLyrics: v.syncedLyrics }).text || v.plainLyrics, synced: Boolean(v.syncedLyrics), syncedLyrics: v.syncedLyrics, lrclibId: v.lrclib?.id, match: v.overlap }];
          }
          const speed = song.candidates.find((c) => c.provider === 'shazam')?.speed || 1;
          // (Dec 2026) the upload's length is the SONG's length only for a whole-song upload: a 30 s
          // clip's length used to favour 30 s snippet / mis-tagged LRCLIB entries over the real song
          const songLen = audioDurationSec * speed;
          const list = await runTimed(lrclibVersions(fetch, { title: song.title, artist: song.artist, durationSec: songLen >= 90 ? songLen : undefined }), 9000, []);
          return list.map((t) => {
            const lt = lrclibText(t);
            return { provider, title: t.trackName || song.title, artist: t.artistName || song.artist, text: lt.text, synced: lt.synced, syncedLyrics: t.syncedLyrics || null, lrclibId: t.id, url: t.id ? `https://lrclib.net/api/get/${t.id}` : undefined, match: null };
          });
        }
        if (provider === 'genius') {
          const pickedUrl = /^https:\/\/genius\.com\//i.test(lyricsUrl) ? lyricsUrl : '';
          const g =
            song.candidates.find((c) => c.provider === 'genius' && c.url && sameSong(c, song)) ||
            (pickedUrl ? null : (await runTimed(geniusCandidates(fetch, { title: song.title, artist: song.artist }, geniusToken), 8000, [])).find((c) => sameSong(c, song)));
          const url = pickedUrl || g?.url;
          if (!url) return [];
          const lyr = await runTimed(geniusLyrics(fetch, url, geminiReadLyricsPage), 30_000, null);
          return lyr ? [{ provider, title: g?.title || song.title, artist: g?.artist || song.artist, text: lyr.text, synced: false, url, match: null }] : [];
        }
        if (provider === 'shazam') {
          return song.shazamLyrics ? [{ provider, title: song.title, artist: song.artist, text: song.shazamLyrics, synced: false, match: null }] : [];
        }
        // gemini: the agent's own official words (database text or the published form of each heard line)
        const o = song.agent.official;
        return o && o.text ? [{ provider, title: song.title, artist: song.artist, text: o.text, synced: false, match: null, url: o.source }] : [];
      },
    });
    steps.push({ stage: 'done', label: `${describeIdentity(stageOne.identity)}${stageOne.lyrics ? ` · lyrics from ${PROVIDER_LABELS[stageOne.lyrics.provider]}` : ''}`, atMs: Date.now() - startedAt });
    sendEvent('stage', { stage: 'done', label: steps[steps.length - 1].label });
    const chosenLyrics = stageOne.lyrics;
    const outcome = {
      ...stageOne.agent,
      identity: stageOne.identity,
      official: chosenLyrics
        ? { text: chosenLyrics.text, source: PROVIDER_LABELS[chosenLyrics.provider], lineCount: chosenLyrics.text.split(/\n/).filter((l) => l.trim()).length }
        : stageOne.agent.official,
      correctedTranscript: chosenLyrics ? correctTranscriptWithOfficial(stageOne.agent.transcript, chosenLyrics.text).text : stageOne.agent.correctedTranscript,
    };
    const { identity, official } = outcome;
    // Low confidence: still improve the heard words where a found web page agrees line by line.
    let outTranscript = outcome.correctedTranscript;
    let correctionsApplied = 0;
    let correctionSources: string[] = [];
    if (!official && outTranscript && Date.now() - startedAt < 160_000) {
      const fixed = await runTimed(geminiGroundedCorrectTranscript(outTranscript), 16_000, { text: outTranscript, applied: 0, sourceUrls: [] });
      outTranscript = fixed.text;
      correctionsApplied = fixed.applied;
      correctionSources = fixed.sourceUrls;
    } else if (official) {
      correctionsApplied = correctTranscriptWithOfficial(outcome.transcript, official.text).replaced;
    }

    const verified = outcome.lrclibVerified;
    const chosenLrclib =
      chosenLyrics && chosenLyrics.provider === 'lrclib' && chosenLyrics.lrclibId
        ? { id: chosenLyrics.lrclibId, trackName: chosenLyrics.title, artistName: chosenLyrics.artist, albumName: undefined as string | undefined, duration: undefined as number | undefined, syncedLyrics: chosenLyrics.syncedLyrics || null, plainLyrics: chosenLyrics.text }
        : null;
    const lrclib = chosenLrclib || (chosenLyrics && chosenLyrics.provider !== 'lrclib' ? null : verified?.lrclib || null);
    const coverArt = stageOne.candidates.find((c) => c.coverArt && sameSong(c, identity))?.coverArt || '';
    const confirmed = identity.confidence === 'verified';
    const statusLine = describeIdentity(identity);
    const sources = [...identity.sources, ...correctionSources].filter((u, i, all) => u && all.indexOf(u) === i).slice(0, 12);

    finish(200, {
      // Always a song name: verified, likely, or the best guess marked low confidence.
      song: { title: identity.title, artist: identity.artist, album: verified?.album || '', source: identity.method },
      identity,
      confirmed,
      lyricScore: verified ? Number(verified.overlap.toFixed(3)) : identity.heardLineCount ? Number((identity.matchedLines.length / identity.heardLineCount).toFixed(3)) : null,
      tempoHint,
      usedWebSearch: true,
      lrclib,
      verification: {
        status: confirmed ? 'verified' : 'not_identified',
        confidence: identity.confidence,
        source: verified ? verified.source : identity.method === 'web-lyrics' ? 'web' : undefined,
        title: identity.title,
        artist: identity.artist,
        overlap: verified?.overlap,
        durationDelta: verified?.durationDelta ?? null,
        message: statusLine,
      },
      // Official words: the whole published lyrics (database), or the published form of each heard line (web).
      officialLyrics: official ? { source: official.source, text: official.text, lineCount: official.lineCount } : null,
      verifiedLyrics: official && confirmed ? { source: official.source, plainLyrics: official.text, syncedLyrics: chosenLrclib ? chosenLrclib.syncedLyrics : chosenLyrics ? null : verified?.syncedLyrics || null } : null,
      // Which provider found the song / the lyrics, how sure, and the other candidates to pick from.
      providers: {
        prefs: providerPrefs,
        foundBy: stageOne.foundBy,
        verdict: stageOne.verdict,
        coverArt,
        lyricsFrom: chosenLyrics
          ? { provider: chosenLyrics.provider, title: chosenLyrics.title, artist: chosenLyrics.artist, synced: chosenLyrics.synced, url: chosenLyrics.url || '', lrclibId: chosenLyrics.lrclibId ?? null, match: chosenLyrics.match }
          : null,
        lyricsTried: stageOne.lyricsTried,
        candidates: stageOne.candidates.slice(0, 10),
        shazam: stageOne.shazam,
        speed: stageOne.candidates.find((c) => c.provider === 'shazam')?.speed ?? null,
        trace: stageOne.trace,
      },
      sources,
      correctionsApplied,
      steps,
      attempts: outcome.attempts,
      candidates: lrclib
        ? [
            {
              id: lrclib.id,
              trackName: lrclib.trackName,
              artistName: lrclib.artistName,
              albumName: lrclib.albumName,
              duration: lrclib.duration,
              hasSynced: Boolean(lrclib.syncedLyrics),
              lyricScore: verified ? verified.overlap : null,
              score: 1,
              confirmed: true,
            },
          ]
        : [],
      transcript: outTranscript.slice(0, 8000),
    });
  } catch (err) {
    const h = humanizeAiError(err);
    console.warn(`Identify song API error: ${h.code} (${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)})`);
    finish(h.status, { error: h.message, code: h.code, retryable: h.retryable });
  }
});

// LRCLIB lookup for the client (Re-sync of an existing project). `id` fetches one exact track
// (the song the user picked in "AI: find song + sync").
/**
 * Groq whisper-large-v3 for the app's Whisper ladder (2026-12-26): one ~30 s window in, its timed
 * words out. Only when GROQ_API_KEY (or the user's saved Groq key) is set; a 429 stays a 429 so
 * the app moves to the next service.
 */
app.post('/api/stt/groq', upload.single('audio'), async (req, res) => {
  const file = req.file;
  if (!file?.buffer?.length) {
    res.status(400).json({ error: 'Attach the audio.' });
    return;
  }
  const uid = await optionalUid(req).catch(() => null);
  const key = await apiKeyStore.resolve('groq', uid).catch(() => undefined);
  if (!key) {
    res.status(503).json({ error: 'GROQ_API_KEY is not set on the server.', code: 'no_key' });
    return;
  }
  try {
    const transcript = await transcribeGroqWhisper({
      audio: file.buffer,
      mimeType: normalizeMimeType(req.body?.mimeType || file.mimetype, file.originalname || 'audio.wav'),
      fileName: file.originalname || 'audio.wav',
      language: String(req.body?.language || '').slice(0, 40),
      prompt: String(req.body?.prompt || '').slice(0, 900),
      apiKey: key,
    });
    res.json({ transcript });
  } catch (err) {
    const status = (err as { status?: number } | null)?.status;
    const msg = err instanceof Error ? err.message : String(err);
    if (isQuotaError(err)) freeQuotaCooldown.mark('groq-whisper', key.slice(-12), 15 * 60_000);
    res.status(status === 429 || isQuotaError(err) ? 429 : 502).json({ error: msg.slice(0, 200) });
  }
});

/**
 * The free transcription ensemble's server side (2026-12-26): Gemini's free models in rotation per
 * window, keyed free models with the user's own key, the Models list status, and the free lyric /
 * song search (NetEase, QQ, Kugou, lyrics.ovh, iTunes, Deezer, MusicBrainz). See freeSttRoutes.ts.
 */
const EXISTING_MODEL_KEY: Record<string, string> = { 'groq-whisper': 'groq', 'groq-whisper-turbo': 'groq', deepgram: 'deepgram', assemblyai: 'assemblyai', 'elevenlabs-scribe': 'elevenlabs', 'cohere-transcribe': 'cohere' };
app.use(
  createFreeSttRouter({
    upload,
    fetchFn: (url, init) => fetch(url, init),
    sttWorkerUrl: process.env.STT_WORKER_URL || process.env.VITE_STT_WORKER_URL || undefined,
    hasGeminiKey: () => Boolean(process.env.GEMINI_API_KEY),
    listGeminiModels: async () => {
      const pager = await runTimedOrThrow(ai.models.list({ config: { pageSize: 200 } }), 10_000, 'Gemini models.list');
      const out: Array<{ name: string; supportedActions?: string[] }> = [];
      for await (const m of pager) {
        out.push({ name: String(m.name || ''), supportedActions: (m as { supportedActions?: string[] }).supportedActions });
        if (out.length > 400) break;
      }
      return out;
    },
    geminiGenerate: async ({ model, prompt, audioBase64, mimeType }) => {
      const resp = await runTimedOrThrow(
        ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts: [{ inlineData: { mimeType, data: audioBase64 } }, { text: prompt }] }],
          config: { temperature: 0, responseMimeType: 'application/json' },
        }),
        45_000,
        `Gemini window transcription (${model})`
      );
      return { text: String(resp.text || ''), finishReason: String(resp.candidates?.[0]?.finishReason || resp.promptFeedback?.blockReason || '') };
    },
    uid: (req) => optionalUid(req),
    resolveKey: async (name, uid) => ((Object.keys(API_KEY_ENV) as string[]).includes(name) ? apiKeyStore.resolve(name as ApiKeyProvider, uid) : process.env[name] || undefined),
    runExistingModel: async (id, p) => {
      const common = { audio: p.audio, mimeType: normalizeMimeType(p.mimeType, p.fileName), fileName: p.fileName, language: p.language, prompt: p.prompt || undefined, apiKey: p.apiKey };
      const out =
        id === 'groq-whisper'
          ? await transcribeGroqWhisper(common)
          : id === 'groq-whisper-turbo'
            ? await transcribeGroqWhisperTurbo(common)
            : id === 'deepgram'
              ? await transcribeDeepgram(common)
              : id === 'assemblyai'
                ? await transcribeAssemblyAi(common)
                : id === 'elevenlabs-scribe'
                  ? await transcribeElevenLabs(common)
                  : await transcribeCohere(common);
      return out;
    },
    existingModelKey: EXISTING_MODEL_KEY,
    log: (m) => console.info(m),
  })
);
// More keyless speech-to-text models + lyric sources (2026-12-27): keylessSttRoutes.ts, moreLyricsSources.ts
app.use(createKeylessSttRouter({ upload, fetchFn: (url, init) => fetch(url, init), log: (m) => console.info(m) }));
app.use(createMoreLyricsRouter({ fetchFn: (url, init) => fetch(url, init) }));
app.use(createTranslateRouter({ fetchFn: (url, init) => fetch(url, init) }));
// live check of every lyric / song source from THIS server (the deployed egress), for the user's browser
app.use(createLyricsDiagRouter({ fetchFn: (url, init) => fetch(url, init), root: __dirname }));
// Free recognition ensemble + multi-song audio (2026-12-31): 14 engines voting on one song
// (songEnsemble.ts), the Shazam multi-window scan and the preview-audio proxy. Every engine is
// free; only Gemini listen uses a server key (optional) and Genius uses the user's own key if saved.
app.use(
  createSongEnsembleRouter({
    fetchFn: (url, init) => fetch(url, init),
    hasGeminiKey: () => Boolean(process.env.GEMINI_API_KEY),
    geminiListen: process.env.GEMINI_API_KEY ? geminiListenSong : undefined,
    resolveGeniusToken: async (req) => {
      const uid = await optionalUid(req).catch(() => null);
      const own = await apiKeyStore.resolve('genius', uid).catch(() => undefined);
      return own || process.env.GENIUS_TOKEN || undefined;
    },
  })
);

/** LRCLIB full-text search by a few heard lyric words: the best few tracks with lyrics. */
async function searchLrclibByLyrics(q: string): Promise<LrclibTrack[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const resp = await fetch(`https://lrclib.net/api/search?${new URLSearchParams({ q }).toString()}`, { headers: { 'User-Agent': LRCLIB_UA, Accept: 'application/json' }, signal: controller.signal });
    if (!resp.ok) return [];
    const list = (await resp.json()) as LrclibTrack[];
    return (Array.isArray(list) ? list : [])
      .filter((x) => x && !(x as { instrumental?: boolean }).instrumental && (x.syncedLyrics || x.plainLyrics))
      .sort((a, b) => Number(Boolean(b.syncedLyrics)) - Number(Boolean(a.syncedLyrics)))
      .slice(0, 5)
      .map((x) => ({
        id: x.id,
        trackName: x.trackName,
        artistName: x.artistName,
        albumName: x.albumName,
        duration: x.duration,
        syncedLyrics: typeof x.syncedLyrics === 'string' ? x.syncedLyrics.slice(0, 60000) : null,
        plainLyrics: typeof x.plainLyrics === 'string' ? x.plainLyrics.slice(0, 30000) : null,
      }));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

app.get('/api/lrclib', async (req, res) => {
  const lyricsQ = String(req.query.lyrics || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (lyricsQ) {
    res.json({ tracks: lyricsQ.split(' ').length >= 4 ? await searchLrclibByLyrics(lyricsQ) : [] });
    return;
  }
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
      noGeminiKey(res);
      return;
    }

    const file = req.file;
    const lyricsText = String(req.body.lyricsText || '').trim().slice(0, 15000);
    const durationSec = Math.max(1, Math.min(7200, Number(req.body.durationSec) || 180));
    const fileName = String(req.body.fileName || file?.originalname || 'track').slice(0, 200);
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
      result = await geminiWordSync({ audio: file.buffer, mimeType, lines: knownLines, durationSec, quality });
    } catch (err) {
      // Permanent errors (depleted prepayment credits, bad/missing key, permission) will fail the
      // line-level Gemini fallback identically — stop immediately instead of firing another doomed call.
      if (isPermanentAiError(err)) throw err;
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
                  `Audio duration: ${durationSec.toFixed(3)} seconds.\n` +
                  'Keep these exact lines. Give line and word start/end in SECONDS from the start of this audio file with millisecond precision (3 decimals). ' +
                  'One word entry per whitespace-separated token, same order and spelling. Never space words evenly; held notes end when the note stops.\n\n' +
                  knownLines.map((l) => l.text).join('\n'),
              },
            ],
            generation_config: generationConfigFor(model, generation_config),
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
      result = postProcessAlignedResult(parseModelJson(rawOutput), durationSec);
    }
    res.json({ result, lrclib: await lrclibPromise, quality });
  } catch (err) {
    sendAiError(res, err, 'Refine timing API error');
  }
});

/* ------------------------------------ AI Resync (expert pass) ------------------------------------ */

/**
 * AI Resync: one expert pass over a project's lyrics, as a human editor would do it.
 *  1. Editor pass (audio + current lyrics + the real lyrics when known): fixes misheard words, adds
 *     missing words / repeated lines / ad-libs, removes words that are not sung, keeps locked lines
 *     verbatim, and gives line + word times measured from THIS audio (tempo-aware).
 *  2. Word pass: every word of the corrected sheet is re-timed against the vocals (indexed / chunked).
 * The client then reconciles with LRCLIB, anchors lines, restores locked lines and applies it as
 * one undo step.
 */
function buildAiResyncPrompt(params: {
  durationSec: number;
  lines: Array<{ text: string; start?: number; end?: number; locked?: boolean; focus?: boolean }>;
  officialLyrics?: string;
  titleHint?: string;
  artistHint?: string;
}): string {
  const fmt = (n: number | undefined) => (Number.isFinite(n) ? (n as number).toFixed(3) : '?');
  const sheet = params.lines
    .map((l, i) => `${i + 1}. ${l.locked ? '[LOCKED] ' : ''}${l.focus ? '[FOCUS] ' : ''}[${fmt(l.start)} - ${fmt(l.end)}] ${l.text}`)
    .join('\n');
  const anyFocus = params.lines.some((l) => l.focus);
  return [
    `Audio duration: ${params.durationSec.toFixed(3)} seconds.`,
    params.titleHint ? `Song: "${params.titleHint}"${params.artistHint ? ` by ${params.artistHint}` : ''}.` : '',
    '',
    'Current lyric sheet for this audio (line number, [start - end] in seconds, text). It may have missing words, missing or merged lines, misheard words and wrong timing:',
    sheet,
    params.officialLyrics
      ? `\nThe song's real lyrics (human-made reference for wording and spelling; the clip may be only part of the song, may repeat lines, and its timing has nothing to do with any timestamps):\n"""\n${params.officialLyrics.slice(0, 6000)}\n"""`
      : '',
    '',
    'Do a complete expert edit, as a professional lyric editor and karaoke timer would after listening to the whole clip several times:',
    '1. Words: write every word that is actually sung, in order, once each. Fix misheard words (prefer the real lyrics\' spelling), add missing words (including short ones: a, I, to, the, so, and), add skipped or repeated lines and repeated choruses each time they are sung, put backing vocals / ad-libs in (parentheses) where they are heard, and remove words that are not sung.',
    '2. Lines: natural sung phrases of 2-8 words; a new line starts after a breath or pause.',
    '3. Lines marked [LOCKED] were checked by the user: copy their text and times exactly and build around them.',
    anyFocus ? '4. Lines marked [FOCUS] are the ones the user wants fixed; still return the whole sheet.' : '4. Return the whole sheet.',
    `5. Timing: start = first sound of the first syllable, end = when the last syllable stops (held notes run long). Seconds from the first sample of THIS audio, 3 decimals, between 0 and ${params.durationSec.toFixed(3)}. Lines never overlap and times always increase. Never space words evenly.`,
    '6. This upload may be sped up, slowed, pitched or edited and may start mid-song: never reuse timings you remember from the original recording; measure from this audio and report the speed in `playbackSpeed`.',
    '7. `words` lists every whitespace-separated token of `text`, same order and spelling, each with its own start and end.',
  ]
    .filter((x) => x !== '')
    .join('\n');
}

// ---------------------------------------------------------------------------------------------
// Improve sync (2026-12-22): ~3x the work of a normal sync. Stage "gather" runs every timing source
// the server has a key for, side by side - Groq Whisper large-v3, WhisperX, Gemini Transcribe 1 and
// two independent Gemini word passes on different audio windows - and returns each as a candidate
// (words + times). Stage "closeup" re-times every line on a short window around where the
// candidates agree it is sung. The client (src/utils/improveSync.ts) votes, removes systematic
// offsets, fills and polishes. A missing key or a failed source is skipped and reported; nothing
// here changes the user's lyrics.
// ---------------------------------------------------------------------------------------------
type ImproveSource = { source: string; words: Array<{ text: string; start: number; end: number }> };

function readImproveLines(raw: unknown): Array<{ text: string; start: number; end: number; locked: boolean; words: Array<{ text: string; start: number; end: number }> }> {
  try {
    const lj = JSON.parse(String(raw || '[]')) as Array<Record<string, unknown>>;
    if (!Array.isArray(lj)) return [];
    return lj
      .filter((l) => l && typeof l.text === 'string' && String(l.text).trim())
      .slice(0, 400)
      .map((l) => ({
        text: String(l.text).trim().slice(0, 300),
        start: Number(l.start) || 0,
        end: Number(l.end) || 0,
        locked: l.locked === true,
        words: Array.isArray(l.words)
          ? (l.words as Array<Record<string, unknown>>)
              .slice(0, 80)
              .map((w) => ({ text: String(w?.text || ''), start: Number(w?.start), end: Number(w?.end) }))
              .filter((w) => w.text && Number.isFinite(w.start) && Number.isFinite(w.end))
          : [],
      }));
  } catch {
    return [];
  }
}

const GEMINI_PASS_CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.GEMINI_PASS_CONCURRENCY) || 4));
/** No new Gemini pass starts after this long into a request (each has its own 85 s cap). */
const GEMINI_PASS_START_CUTOFF_MS = 150_000;

const cleanWords = (ws: Array<{ text: string; start: number; end: number }>) =>
  ws.filter((w) => w && typeof w.text === 'string' && w.text.trim() && Number.isFinite(w.start) && Number.isFinite(w.end)).map((w) => ({ text: w.text.trim(), start: w.start, end: Math.max(w.end, w.start + 0.04) }));

app.post('/api/improve-sync', upload.fields([{ name: 'audio', maxCount: 1 }, { name: 'vocalAudio', maxCount: 1 }]), async (req, res) => {
  try {
    const files = (req.files || {}) as Record<string, Express.Multer.File[] | undefined>;
    const file = files.audio?.[0];
    // optional: the client's vocal-focus copy (src/utils/vocalFocus.ts, 16 kHz mono WAV)
    const vocal = files.vocalAudio?.[0];
    if (!file || !file.buffer) {
      res.status(400).json({ error: 'Attach the track audio for Improve sync.' });
      return;
    }
    const stage = String(req.body.stage || 'gather') === 'closeup' ? 'closeup' : 'gather';
    const durationSec = Math.max(1, Math.min(7200, Number(req.body.durationSec) || 180));
    const fileName = String(req.body.fileName || file.originalname || 'track').slice(0, 200);
    const mimeType = normalizeMimeType(req.body.mimeType || file.mimetype, fileName);
    const lines = readImproveLines(req.body.linesJson);
    if (!lines.length) {
      res.status(400).json({ error: 'There are no lyrics to improve.' });
      return;
    }
    const candidates: ImproveSource[] = [];
    const skipped: Array<{ source: string; reason: string }> = [];

    if (stage === 'closeup') {
      if (geminiPassesOff(req)) {
        res.json({ candidates, skipped: [{ source: 'gemini-closeup', reason: 'Gemini is off in Settings → Transcription.' }] });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        res.json({ candidates, skipped: [{ source: 'gemini-closeup', reason: 'GEMINI_API_KEY is not configured on the server.' }] });
        return;
      }
      const windowLines: WindowLine[] = lines.map((l) => ({ text: l.text, start: l.start, end: l.end, words: l.words }));
      const skip = new Set<number>(lines.map((l, i) => (l.locked || !l.words.length ? i : -1)).filter((i) => i >= 0));
      const r = await geminiLineWindowPass({ audio: file.buffer, lines: windowLines, durationSec, padSec: 1.2, maxLines: 120, budgetMs: 70_000, skip });
      const words = r.answeredLines.flatMap((i) => r.lines[i].words);
      if (words.length) candidates.push({ source: 'gemini-closeup', words: cleanWords(words) });
      else skipped.push({ source: 'gemini-closeup', reason: 'no line answer passed the checks' });
      res.json({ candidates, skipped, closeUpLines: r.answeredLines.length });
      return;
    }

    const uid = await optionalUid(req);
    const titleHint = String(req.body.titleHint || '').trim().slice(0, 160);
    const artistHint = String(req.body.artistHint || '').trim().slice(0, 160);
    const officialLyrics = lines.map((l) => l.text).join('\n');
    const jobs: Array<Promise<void>> = [];
    const add = (source: string, words: Array<{ text: string; start: number; end: number }> | null | undefined, reason = 'no words') => {
      const w = cleanWords(words || []);
      if (w.length) candidates.push({ source, words: w });
      else skipped.push({ source, reason });
    };
    // Deep sync (Dec 2026): the same Whisper models once more on the vocal-focus audio, and Groq
    // without the lyrics prompt (a prompted Whisper can copy the prompt instead of listening) -
    // independent votes. A source without its key is skipped like the others.
    const extraPasses: Array<{ source: string; model: Parameters<typeof runPickedTranscription>[0]['model']; audio: Buffer; mime: string; name: string; lyrics: string }> = [];
    const effortName = String(req.body.effort || '');
    const allowGeminiTranscribe1 = String(req.body.geminiTranscribe1 || '') === '1';
    if (vocal?.buffer?.length) {
      extraPasses.push({ source: 'groq-whisper-focus', model: 'groq-whisper', audio: vocal.buffer, mime: 'audio/wav', name: 'vocals.wav', lyrics: '' });
      extraPasses.push({ source: 'whisperx-focus', model: 'whisperx', audio: vocal.buffer, mime: 'audio/wav', name: 'vocals.wav', lyrics: '' });
      // 5x effort (2026-12-24): Powerful / Ultra Max also hear the isolated vocals with every other
      // model that has a key (each one more independent vote; a model without its key is skipped)
      if (effortName === 'power' || effortName === 'ultra') {
        for (const m of ['groq-whisper-turbo', 'cohere-transcribe', 'deepgram', 'elevenlabs-scribe', 'assemblyai', 'gpu-whisper', 'gpu-cohere', 'hf-whisper-large-v3-turbo', 'openrouter-whisper', 'ovh-whisper'] as const) {
          extraPasses.push({ source: `${m}-focus`, model: m, audio: vocal.buffer, mime: 'audio/wav', name: 'vocals.wav', lyrics: '' });
        }
      }
      // Gemini Transcribe 1 is opt-in since 2026-12-25 (Settings → "Gemini Transcribe 1 also votes")
      if (effortName === 'ultra' && allowGeminiTranscribe1) extraPasses.push({ source: 'gemini-transcribe-1-focus', model: 'gemini-transcribe-1', audio: vocal.buffer, mime: 'audio/wav', name: 'vocals.wav', lyrics: '' });
    }
    extraPasses.push({ source: 'groq-whisper-plain', model: 'groq-whisper', audio: file.buffer, mime: mimeType, name: fileName, lyrics: '' });
    for (const x of extraPasses) {
      jobs.push(
        (async () => {
          const r = await runTimed(
            runPickedTranscription({ model: x.model, uid, audio: x.audio, mimeType: x.mime, fileName: x.name, title: titleHint, artist: artistHint, officialLyrics: x.lyrics, language: '', onStage: () => undefined }),
            80_000,
            { error: 'timed out' } as Awaited<ReturnType<typeof runPickedTranscription>>
          );
          if (!r) skipped.push({ source: x.source, reason: 'not available' });
          else if ('error' in r) skipped.push({ source: x.source, reason: r.error.replace(/ — using the default Gemini transcription instead\.?/, '') });
          else add(x.source, r.transcript.words);
        })()
      );
    }
    // Speed (2026-12-31): the Gemini word passes do not use the LRCLIB reference below (they time the
    // current lines), so they start now instead of after its lookup (up to 4 s earlier).
    if (process.env.GEMINI_API_KEY && !geminiPassesOff(req)) {
      const sheet = lines.map((l) => ({ text: l.text, start: l.start, end: l.end }));
      const flat = (r: Awaited<ReturnType<typeof geminiWordSync>>) => (r ? r.lines.flatMap((l) => l.words).filter((_, k) => r.timed[k]) : []);
      // Powerful / Ultra Max (2026-12-24): more Gemini word passes, each on its own audio windows, so
      // the vote has independent answers (a 60 s window on a 45 s clip is the very pass the import
      // already ran - the reason extra effort used to come back with the same times).
      // 5x effort (2026-12-24): many more passes, a few at a time, none started late in the request
      const queue = geminiWordPasses(String(req.body.effort || ''), durationSec).slice();
      const t0 = Date.now();
      const worker = async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
          const [source, chunkSec, overlapSec] = next;
          if (Date.now() - t0 > GEMINI_PASS_START_CUTOFF_MS) {
            skipped.push({ source, reason: 'not available' });
            continue;
          }
          try {
            const r = await runTimed(geminiWordSync({ audio: file.buffer, mimeType, lines: sheet, durationSec, quality: 'precise', chunkSec, overlapSec, closeUp: false }), 85_000, null);
            add(source, flat(r), r ? 'no words' : 'timed out');
          } catch (err) {
            skipped.push({ source, reason: err instanceof Error ? err.message.slice(0, 160) : 'failed' });
          }
        }
      };
      for (let w = 0; w < GEMINI_PASS_CONCURRENCY; w++) jobs.push(worker());
    } else skipped.push({ source: 'gemini-words', reason: 'GEMINI_API_KEY is not configured on the server.' });
    // the official lyrics for the lyric check (LRCLIB by id, else by title / artist). Looked up
    // FIRST (at most 4 s): the Whisper passes are prompted with the official words, never with the
    // project's own lines - a prompted Whisper copies its prompt, so wrong lines (an intro the AI
    // made up) came back "confirmed" and could never be fixed.
    let reference: { syncedLyrics?: string | null; plainLyrics?: string | null; id?: number } | null = null;
    const lrclibIdNum = Number(req.body.lrclibId);
    try {
      const t =
        Number.isInteger(lrclibIdNum) && lrclibIdNum > 0
          ? await runTimed(fetchLrclibById(lrclibIdNum), 4000, null)
          : titleHint
            ? await runTimed(fetchLrclib(titleHint, artistHint), 4000, null)
            : null;
      if (t && (t.syncedLyrics || t.plainLyrics)) reference = { id: t.id, syncedLyrics: t.syncedLyrics || null, plainLyrics: t.plainLyrics || null };
    } catch {
      reference = null;
    }
    const refPlain: string =
      (reference as { plainLyrics?: string | null } | null)?.plainLyrics ||
      String((reference as { syncedLyrics?: string | null } | null)?.syncedLyrics || '')
        .split(/\r?\n/)
        .map((l) => l.replace(/\[[^\]]*\]/g, '').trim())
        .filter(Boolean)
        .join('\n');
    const deepModels: TranscriptionModelId[] = ['groq-whisper', 'groq-whisper-turbo', 'cohere-transcribe', 'whisperx', 'elevenlabs-scribe', 'deepgram', 'assemblyai', 'gpu-whisper', 'gpu-cohere', 'gpu-align', 'hf-whisper-large-v3-turbo', 'openrouter-whisper', 'ovh-whisper'];
    if (allowGeminiTranscribe1) deepModels.splice(3, 0, 'gemini-transcribe-1');
    for (const model of deepModels) {
      // Whisper: the official lyrics as its prompt / vocabulary when found, else none; Gemini reads
      // the current lines as a text hint (it does not copy them the way a Whisper prompt does)
      // the GPU aligner times the official words themselves (the lyric check's reference, else the current lines)
      const prompt = model === 'gemini-transcribe-1' || model === 'gpu-align' ? refPlain || officialLyrics : refPlain;
      jobs.push(
        (async () => {
          const r = await runTimed(
            runPickedTranscription({ model, uid, audio: file.buffer, mimeType, fileName, title: titleHint, artist: artistHint, officialLyrics: prompt, language: '', onStage: () => undefined }),
            80_000,
            { error: 'timed out' } as Awaited<ReturnType<typeof runPickedTranscription>>
          );
          if (!r) skipped.push({ source: model, reason: 'not available' });
          else if ('error' in r) skipped.push({ source: model, reason: r.error.replace(/ — using the default Gemini transcription instead\.?/, '') });
          else add(model, r.transcript.words);
        })()
      );
    }
    await Promise.all(jobs);
    res.json({ candidates, skipped, reference });
  } catch (err) {
    sendAiError(res, err, 'Improve sync API error');
  }
});

/**
 * Add missing words (2026-12-23): one stretch of the song where words are missing, heard by EVERY
 * model with a key at once (Gemini Transcribe 1, Groq Whisper, OpenRouter Whisper, WhisperX).
 * Answers each model's lines (times from the stretch start); the client picks the one the others
 * agree with most. Made-up captions are already removed by transcriptToParsed.
 */
app.post('/api/fill-missing', upload.single('audio'), async (req, res) => {
  try {
    const file = req.file;
    if (!file || !file.buffer) {
      res.status(400).json({ error: 'Attach the audio stretch.' });
      return;
    }
    const uid = await optionalUid(req);
    const fileName = String(req.body.fileName || file.originalname || 'part.wav').slice(0, 200);
    const mimeType = normalizeMimeType(req.body.mimeType || file.mimetype, fileName);
    const title = String(req.body.titleHint || '').trim().slice(0, 160);
    const artist = String(req.body.artistHint || '').trim().slice(0, 160);
    const officialLyrics = String(req.body.officialLyrics || '').slice(0, 20000);
    const language = String(req.body.language || '').slice(0, 20);
    // Gemini Transcribe 1 only when the user opted in (2026-12-25); every free model with a key votes
    const models: TranscriptionModelId[] = ['groq-whisper', 'groq-whisper-turbo', 'cohere-transcribe', 'elevenlabs-scribe', 'deepgram', 'assemblyai', 'gpu-whisper', 'gpu-cohere', 'hf-whisper-large-v3-turbo', 'openrouter-whisper', 'whisperx', 'ovh-whisper'];
    if (String(req.body.geminiTranscribe1 || '') === '1') models.unshift('gemini-transcribe-1');
    const results: Array<{ source: string; lines: unknown[] }> = [];
    const skipped: Array<{ source: string; reason: string }> = [];
    // the lyrics already in the project for this stretch (times relative to it): the agent pass
    // reads them and writes back the COMPLETE lyrics for the stretch
    let knownLines: Array<{ text: string; start: number; end: number }> = [];
    try {
      const lj = JSON.parse(String(req.body.linesJson || '[]')) as Array<{ text?: unknown; start?: unknown; end?: unknown }>;
      if (Array.isArray(lj)) knownLines = lj.filter((l) => l && typeof l.text === 'string' && String(l.text).trim()).slice(0, 120).map((l) => ({ text: String(l.text).trim().slice(0, 300), start: Number(l.start) || 0, end: Number(l.end) || 0 }));
    } catch {
      knownLines = [];
    }
    const stretchSec = Math.max(1, Math.min(600, Number(req.body.durationSec) || 40));
    // Agent pass (2026-12-23, the user: "uses the agents to find the missing words and adds them"):
    // the expert lyric editor hears the stretch with the lines it already has, writes every word
    // that is sung (the missing ones included), then the word pass times each word.
    const agentPass = async (): Promise<void> => {
      if (geminiPassesOff(req)) {
        skipped.push({ source: 'gemini-agent', reason: 'Gemini is off in Settings → Transcription' });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        skipped.push({ source: 'gemini-agent', reason: 'no Gemini key on the server' });
        return;
      }
      try {
        const prompt = `${buildAiResyncPrompt({ durationSec: stretchSec, lines: knownLines, officialLyrics: officialLyrics || undefined, titleHint: title, artistHint: artist })}\n\nIMPORTANT: the lyric lines above are INCOMPLETE - words and whole lines are missing. Write EVERY word sung in this audio, in order, including the ones missing above, each line timed where it is sung. Do not add words that are not sung here.`;
        const interaction = await retryWithFallback(HELIUM_MODELS, 'Fill missing agent', (model) =>
          withSamplingFallback('high', (generation_config) =>
            ai.interactions.create({
              model,
              system_instruction:
                'You are an expert human lyric editor and karaoke timer. You listen to the vocals and write every sung word, spelled correctly, timed exactly where it is sung in THIS audio. You output only JSON matching the schema.',
              input: [
                { type: 'audio', data: file.buffer.toString('base64'), mime_type: mimeType },
                { type: 'text', text: prompt },
              ],
              generation_config: generationConfigFor(model, generation_config),
              response_format: { type: 'text', mime_type: 'application/json', schema: LYRICS_ALIGNMENT_SCHEMA },
              store: false,
            })
          )
        );
        const raw = interaction.output_text;
        if (!raw) throw new Error('no answer');
        const edited = parseModelJson(raw);
        let lines = ((postProcessAlignedResult(edited, stretchSec) as { lines?: Array<{ text: string; start: number; end: number }> }).lines || []) as unknown[];
        if (lines.length) {
          const synced = await geminiWordSync({ audio: file.buffer, mimeType, lines: lines as Array<{ text: string; start: number; end: number }>, durationSec: stretchSec, quality: 'precise' }).catch(() => null);
          if (synced?.lines?.length) lines = synced.lines as unknown[];
          results.push({ source: 'gemini-agent', lines });
        } else skipped.push({ source: 'gemini-agent', reason: 'heard no words' });
      } catch (err) {
        skipped.push({ source: 'gemini-agent', reason: err instanceof Error ? err.message.slice(0, 140) : 'failed' });
      }
    };
    await Promise.all([
      runTimed(agentPass(), 110_000, undefined).then(() => undefined),
      ...models.map(async (model) => {
        const r = await runTimed(
          runPickedTranscription({ model, uid, audio: file.buffer, mimeType, fileName, title, artist, officialLyrics, language, onStage: () => undefined }),
          75_000,
          { error: 'timed out' } as Awaited<ReturnType<typeof runPickedTranscription>>
        );
        if (!r) skipped.push({ source: model, reason: 'not available' });
        else if ('error' in r) skipped.push({ source: model, reason: r.error.replace(/ — using the default Gemini transcription instead\.?/, '').replace(/ — using default transcription instead\.?/, '') });
        else results.push({ source: model, lines: r.parsed.lines as unknown[] });
      }),
    ]);
    res.json({ results, skipped });
  } catch (err) {
    const { status, message } = getReadableApiError(err);
    console.error('Fill missing API error:', message);
    res.status(status).json({ error: message });
  }
});

/**
 * Lyrics Review agent (Dec 2026, the user: "an AI that reviews the whole entire edit then
 * automatically decides what to add ... add every missing word ... make sure I can see it work").
 * Streams every step as SSE; see src/server/lyricsReview.ts. Free: Gemini through the server's
 * GEMINI_API_KEY with the usual model fallback chain, official lyrics from LRCLIB / Genius (no key).
 */
app.use(
  createLyricsReviewRouter({
    upload,
    makeDeps: (info, signal): ReviewDeps => {
      const bytes = new Uint8Array(info.audio.buffer, info.audio.byteOffset, info.audio.byteLength);
      const wav = /wav/i.test(info.mimeType) ? parseWavHeader(bytes) : null;
      const mime = wav ? 'audio/wav' : normalizeMimeType(info.mimeType, 'clip');
      const askJson = async (label: string, audio: Buffer, audioMime: string, system: string, prompt: string, schema: object): Promise<unknown> => {
        if (signal.aborted) throw new Error('aborted');
        const interaction = await runTimedOrThrow(
          retryWithFallback(HELIUM_MODELS, label, (model) =>
            withSamplingFallback('high', (generation_config) =>
              ai.interactions.create({
                model,
                system_instruction: system,
                input: [
                  { type: 'audio', data: audio.toString('base64'), mime_type: audioMime },
                  { type: 'text', text: prompt },
                ],
                generation_config: generationConfigFor(model, generation_config),
                response_format: { type: 'text', mime_type: 'application/json', schema },
                store: false,
              })
            )
          ),
          75_000,
          label
        );
        const text = interaction.output_text;
        if (!text) throw new Error(`${label}: the AI sent back nothing`);
        return parseModelJson(text);
      };
      const hasKey = Boolean(process.env.GEMINI_API_KEY);
      return {
        reference: async () => {
          if (info.officialLyrics.trim()) return { text: info.officialLyrics, source: 'official lyrics' };
          const hit = info.lrclibId ? await runTimed(fetchLrclibById(info.lrclibId), 4500, null) : null;
          const lr = hit || (info.title ? await runTimed(fetchLrclib(info.title, info.artist), 4500, null) : null);
          // synced lyrics write every repeat out; plain sheets often only mark them
          if (lr?.syncedLyrics && lrcToPlainText(lr.syncedLyrics).trim()) return { text: lrcToPlainText(lr.syncedLyrics), source: 'LRCLIB synced' };
          if (lr?.plainLyrics?.trim()) return { text: lr.plainLyrics, source: 'LRCLIB' };
          if (info.title) {
            const token = await apiKeyStore.resolve('genius', null).catch(() => undefined);
            const cands = await runTimed(geniusCandidates(fetch, { title: info.title, artist: info.artist }, token || undefined), 9000, []);
            const url = cands.find((c) => c.url)?.url;
            const g = url ? await runTimed(geniusLyrics(fetch, url, geminiReadLyricsPage), 15_000, null) : null;
            if (g?.withHeaders?.trim()) return { text: g.withHeaders, source: 'Genius' };
          }
          return null;
        },
        listen: hasKey
          ? async (req) => {
              const sliced = wav ? Buffer.from(sliceWav(bytes, req.start, req.end)) : null;
              const prompt = buildListenPrompt({ start: req.start, end: req.end, wholeFile: !sliced, totalSec: info.durationSec, context: req.context, expected: req.expected });
              const parsed = await askJson('Lyrics review listen', sliced || info.audio, sliced ? 'audio/wav' : mime, LISTEN_SYSTEM, prompt, LISTEN_SCHEMA);
              return parseListenAnswer(parsed, { start: req.start, end: req.end, wholeFile: !sliced });
            }
          : undefined,
        finalCheck: hasKey
          ? async (lines) => {
              const pieces = wav ? checkPieces(info.durationSec) : [{ start: 0, end: info.durationSec }];
              const issues = [];
              for (const piece of pieces) {
                if (signal.aborted) break;
                const whole = piece.start <= 0.01 && piece.end >= info.durationSec - 0.01;
                const audio = whole || !wav ? info.audio : Buffer.from(sliceWav(bytes, piece.start, piece.end));
                const parsed = await askJson('Lyrics review final check', audio, whole || !wav ? mime : 'audio/wav', CHECK_SYSTEM, buildCheckPrompt({ lines, start: piece.start, end: piece.end, totalSec: info.durationSec }), CHECK_SCHEMA);
                issues.push(...parseCheckAnswer(parsed, piece.start, piece.end - piece.start));
              }
              return issues;
            }
          : undefined,
      };
    },
  })
);

app.post('/api/ai-resync', upload.single('audio'), async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      noGeminiKey(res);
      return;
    }
    const file = req.file;
    if (!file || !file.buffer) {
      res.status(400).json({ error: 'Attach the track audio for AI Resync.' });
      return;
    }
    const durationSec = Math.max(1, Math.min(7200, Number(req.body.durationSec) || 180));
    const fileName = String(req.body.fileName || file.originalname || 'track').slice(0, 200);
    const mimeType = normalizeMimeType(req.body.mimeType || file.mimetype, fileName);
    const titleHint = String(req.body.titleHint || '').trim().slice(0, 160);
    const artistHint = String(req.body.artistHint || '').trim().slice(0, 160);
    let lines: Array<{ text: string; start?: number; end?: number; locked?: boolean; focus?: boolean }> = [];
    try {
      const lj = JSON.parse(String(req.body.linesJson || '[]')) as Array<{ text?: unknown; start?: unknown; end?: unknown; locked?: unknown; focus?: unknown }>;
      if (Array.isArray(lj)) {
        lines = lj
          .filter((l) => l && typeof l.text === 'string' && String(l.text).trim())
          .slice(0, 400)
          .map((l) => ({
            text: String(l.text).trim().slice(0, 300),
            start: Number(l.start),
            end: Number(l.end),
            locked: l.locked === true,
            focus: l.focus === true,
          }));
      }
    } catch {
      /* malformed linesJson: treated as no lyrics */
    }

    const lrclibIdNum = Number(req.body.lrclibId);
    const lrclib =
      Number.isInteger(lrclibIdNum) && lrclibIdNum > 0
        ? await runTimed(fetchLrclibById(lrclibIdNum), 3500, null)
        : titleHint
          ? await runTimed(fetchLrclib(titleHint, artistHint), 3500, null)
          : null;

    // 1. Expert editor pass.
    // only the part of the song these lines sing (never the whole song's lyrics for a clip)
    const prompt = buildAiResyncPrompt({ durationSec, lines, officialLyrics: sungPartOfLyrics(lrclib?.plainLyrics, lines.map((l) => l.text).join('\n')) || undefined, titleHint, artistHint });
    const base64Audio = file.buffer.toString('base64');
    const interaction = await retryWithFallback(HELIUM_MODELS, 'AI Resync', (model) =>
      withSamplingFallback('high', (generation_config) =>
        ai.interactions.create({
          model,
          system_instruction:
            'You are an expert human lyric editor and karaoke timer. You listen to the vocals, fix the lyric sheet so every sung word is present and correctly spelled, and time every line and word exactly where it is sung in THIS audio. You output only JSON matching the schema.',
          input: [
            { type: 'audio', data: base64Audio, mime_type: mimeType },
            { type: 'text', text: prompt },
          ],
          generation_config: generationConfigFor(model, generation_config),
          response_format: { type: 'text', mime_type: 'application/json', schema: LYRICS_ALIGNMENT_SCHEMA },
          store: false,
        })
      )
    );
    const rawOutput = interaction.output_text;
    if (!rawOutput) {
      res.status(502).json({ error: 'The AI returned nothing for this song. Try again in a moment.' });
      return;
    }
    const edited = parseModelJson(rawOutput) as { lines?: Array<{ text: string; section?: string; start: number; end: number }>; playbackSpeed?: number };
    let result: unknown = postProcessAlignedResult(edited, durationSec);
    const editedLines = (result as { lines?: Array<{ text: string; section?: string; start: number; end: number }> }).lines || [];

    // 2. Word pass on the corrected sheet.
    if (editedLines.length > 0) {
      try {
        const synced = await geminiWordSync({ audio: file.buffer, mimeType, lines: editedLines, durationSec, quality: 'precise' });
        if (synced) result = { ...(result as object), lines: synced.lines, syncMeta: { wordSync: synced.syncMeta } };
      } catch (err) {
        if (!isBillingAiError(err)) {
          console.warn('AI Resync word pass skipped:', err instanceof Error ? err.message : String(err));
        }
      }
    }
    const speed = Number(edited.playbackSpeed);
    res.json({
      result: { ...(result as object), ...(Number.isFinite(speed) && speed > 0.5 && speed < 2 ? { playbackSpeed: speed } : {}) },
      lrclib,
    });
  } catch (err) {
    sendAiError(res, err, 'AI Resync API error');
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
            contentKey: publicMediaContentKeyOfBuffer(file.buffer),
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
    const meta = JSON.parse(metaRaw) as { mimeType?: string; contentKey?: string };
    const normalized = normalizePublicMediaMime(meta.mimeType, undefined) || 'audio/mpeg';
    let contentKey =
      typeof meta.contentKey === 'string' && MEDIA_CONTENT_KEY_RE.test(meta.contentKey) ? meta.contentKey : null;
    if (!contentKey) {
      // Files stored before content keys existed: work it out from the bytes once and remember it.
      contentKey = await publicMediaContentKeyFromFile(binPath, stat.size);
      if (contentKey) {
        const tmpMetaPath = path.resolve(PUBLIC_MEDIA_DIR, `${rawId}.json.tmp`);
        fs.promises
          .writeFile(tmpMetaPath, JSON.stringify({ ...meta, contentKey }))
          .then(() => fs.promises.rename(tmpMetaPath, metaPath))
          .catch(() => undefined);
      }
    }
    res.setHeader('Content-Type', normalized);
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'no-store');
    if (contentKey) res.setHeader('X-Media-Key', contentKey);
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

// Front-end bundle state (is dist/ built from the current code, last build error): diagnoses a
// preview that shows "Rate exceeded." or an old version.
app.get('/api/build-status', (_req, res) => {
  const st = distBuilderFor(__dirname, path.resolve(__dirname, 'dist')).status();
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ...st, devModules: process.env.CADENCE_DEV_MODULES === '1', fresh: isDistFresh(__dirname, path.resolve(__dirname, 'dist')) });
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
  // body-parser errors carry their own status (413 too large, 400 bad JSON)
  const bodyStatus = Number((err as { status?: unknown; statusCode?: unknown })?.status ?? (err as { statusCode?: unknown })?.statusCode);
  if ((err as { type?: unknown })?.type === 'entity.too.large' || bodyStatus === 413) {
    res.status(413).json({ error: 'That upload is too large for the server. Try a shorter clip or a compressed MP3 / M4A.' });
    return;
  }
  if (bodyStatus >= 400 && bodyStatus < 500) {
    res.status(bodyStatus).json({ error: 'The request could not be read. Please try again.' });
    return;
  }
  const message = err instanceof Error ? err.message : 'Unexpected server error.';
  console.error('Server error:', message);
  res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
});

async function start() {
  const distPath = path.resolve(__dirname, 'dist');

  // Opt-in only: Vite's dev server sends the app as ~380 separate modules, which trips the AI
  // Studio preview proxy ("Rate exceeded."). It is never used as a fallback any more.
  if (process.env.CADENCE_DEV_MODULES === '1') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({ server: { middlewareMode: true, allowedHosts: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    const builder = distBuilderFor(__dirname, distPath);
    const startedWithBundle = hasDist(distPath);
    const needsBuild = isProd ? !startedWithBundle : !isDistFresh(__dirname, distPath);
    let prep: Promise<unknown> = Promise.resolve();
    if (needsBuild) {
      // one build at start-up (single flight + lock file); a failure keeps the last good bundle
      prep = builder
        .ensure()
        .then((r) => {
          if (r.built) clearGzipCache();
        })
        .catch((err) => console.error('Failed to prepare frontend bundle:', err));
    }
    let prepDone = !needsBuild;
    void prep.finally(() => {
      prepDone = true;
    });
    // Page requests wait for the start-up build (briefly when an older bundle exists, so a quick
    // build still serves the new code), and never hold the proxy's connections for minutes.
    app.use((req, res, next) => {
      const gate = async () => {
        if (!prepDone) {
          const waitMs = startedWithBundle ? 45_000 : 90_000;
          await Promise.race([prep, new Promise((r) => setTimeout(r, waitMs))]);
        }
        if (hasDist(distPath)) {
          next();
          return;
        }
        const st = builder.status();
        res
          .status(503)
          .setHeader('Cache-Control', 'no-store')
          .setHeader('Retry-After', '30')
          .type('text/html; charset=utf-8')
          .send(
            `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="30"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Building studio…</title></head><body style="background:#0A0E15;color:#F2F7FC;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box"><div style="max-width:520px"><p>${
              st.phase === 'failed' ? 'The app bundle could not be built yet. Retrying automatically every 30 s.' : 'Building the app bundle… this page refreshes by itself in 30 s.'
            }</p>${st.error ? `<pre style="white-space:pre-wrap;font-size:12px;opacity:.7">${String(st.error).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c] as string).slice(0, 1200)}</pre>` : ''}</div></body></html>`
          );
        // no bundle at all: try again in the background (the builder spaces failed tries 2 min apart)
        if (prepDone && st.phase !== 'building') {
          prep = builder.ensure().then((r) => {
            if (r.built) clearGzipCache();
          });
        }
      };
      void gate().catch(next);
    });
    mountGzipStaticDist(app, distPath);
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`ourstarplaylist server listening on http://localhost:${PORT}`);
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
