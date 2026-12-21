import express from 'express';
import multer from 'multer';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { applicationDefault, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore, FieldValue } from 'firebase-admin/firestore';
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
import { mergeWindowTimes, planLineWindows, validateWindowAnswer, type WindowLine } from './src/utils/lineWindowRefine.ts';
import {
  buildLyricsSyncSnippet,
  extractStreamedLyricLines,
  parseSongHintFromFileName,
  type StreamedLyricLine,
} from './src/utils/songSearch.ts';
import { buildModelChain, generationConfigFor, isLastResortModel, usualModels, withModelFallback } from './src/utils/modelFallback.ts';
import {
  applyGroundedCorrections,
  describeVerification,
  groundingSourceUrls,
  parseCorrections,
  parseGroundedIdentify,
  verifyRealSong,
  type FetchFn,
  type GroundedIdentifyResult,
  type SongIdCandidate,
} from './src/utils/songVerify.ts';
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
let firestoreDatabaseId = '';
try {
  const cfgRaw = fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8');
  const cfg = JSON.parse(cfgRaw) as { projectId?: string; firestoreDatabaseId?: string };
  if (cfg.firestoreDatabaseId) firestoreDatabaseId = cfg.firestoreDatabaseId;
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
// 404/429/500/503/timeout, then Gemini 3.8 Flash as the last resort. Stage 1 transcribe only tries gemini-3.5-transcribe so any timeout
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
function postProcessAlignedResult(raw: unknown, durationSec: number) {
  if (!raw || typeof raw !== 'object') return raw;
  const data = raw as { lines?: unknown; [k: string]: unknown };
  if (!Array.isArray(data.lines)) return data;
  const { lines, report } = repairAlignedLines(data.lines, durationSec);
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
  const plans = wav && quality === 'precise' ? planAudioChunks(durationSec, 60, 6) : [{ index: 0, startSec: 0, endSec: durationSec }];
  const chunked = plans.length > 1;

  const runChunk = async (plan: ChunkPlan): Promise<IndexedWordTime[]> => {
    const data = chunked
      ? Buffer.from(sliceWav(new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength), plan.startSec, plan.endSec)).toString('base64')
      : audio.toString('base64');
    const interaction = await retryWithFallback(HELIUM_MODELS, 'Word sync', (model) =>
      withSamplingFallback(quality === 'precise' ? 'high' : 'low', (generation_config) =>
        ai.interactions.create({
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
        })
      )
    );
    const text = interaction.output_text;
    if (!text) return [];
    try {
      const parsed = JSON.parse(sanitizeJsonString(text)) as { words?: IndexedWordTime[] };
      return Array.isArray(parsed.words) ? parsed.words : [];
    } catch {
      return [];
    }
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
      retry.push(
        ...(await Promise.all(
          batch.map(async (plan) => {
            try {
              return { plan, words: await runTimed(runChunk(plan), 22000, [] as IndexedWordTime[]) };
            } catch {
              return { plan, words: [] as IndexedWordTime[] };
            }
          })
        ))
      );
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
  if (wav && quality === 'precise') {
    try {
      const r = await geminiLineWindowPass({ audio, lines: outLines, durationSec });
      outLines = r.lines;
      refinedLines = r.refinedLines;
    } catch (err) {
      console.warn('Close-up line pass skipped:', err instanceof Error ? err.message : String(err));
    }
  }
  return {
    lines: outLines.map((l, i) => ({ text: l.text, ...(repaired[i]?.section ? { section: repaired[i].section } : {}), start: l.start, end: l.end, words: l.words })),
    syncMeta: { repair: report, evenlySpaced: repaired.map((l) => l.evenlySpaced), wordsTimedByModel: found, totalWords: tokens.length, chunks: plans.length, closeUpLines: refinedLines, engine: 'v3' },
  };
}

const LINE_WINDOW_SCHEMA = WORD_SYNC_SCHEMA;

/**
 * v3 close-up pass: each line re-timed on a short window of audio around it (validated; a line
 * whose answer fails keeps its first-pass times). Bounded: 4 calls in flight, 18 s per call, 45 s
 * in total (so a unary request stays under proxy timeouts), at most 80 lines; whatever is not done in time keeps the first pass.
 */
async function geminiLineWindowPass(params: { audio: Buffer; lines: WindowLine[]; durationSec: number }): Promise<{ lines: WindowLine[]; refinedLines: number }> {
  const { audio, lines, durationSec } = params;
  const bytes = new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength);
  const windows = planLineWindows(lines, durationSec).slice(0, 80);
  const answers = new Map<number, Array<{ start: number; end: number } | null>>();
  const deadline = Date.now() + 45_000;
  const runOne = async (win: (typeof windows)[number]) => {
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
    const interaction = await retryWithFallback(HELIUM_MODELS, 'Close-up word sync', (model) =>
      withSamplingFallback('high', (generation_config) =>
        ai.interactions.create({
          model,
          system_instruction: 'You are a forced-alignment engine for sung vocals. You output only JSON matching the schema.',
          input: [
            { type: 'audio', data, mime_type: 'audio/wav' },
            { type: 'text', text: prompt },
          ],
          generation_config: generationConfigFor(model, generation_config),
          response_format: { type: 'text', mime_type: 'application/json', schema: LINE_WINDOW_SCHEMA },
          store: false,
        })
      )
    );
    const text = interaction.output_text;
    if (!text) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(sanitizeJsonString(text));
    } catch {
      return;
    }
    const ok = validateWindowAnswer(parsed, line.words.length, win, line);
    if (ok) answers.set(win.line, ok);
  };
  for (let k = 0; k < windows.length; k += 4) {
    if (Date.now() > deadline) break;
    await Promise.all(
      windows.slice(k, k + 4).map((w) =>
        runTimed(runOne(w).catch(() => undefined), 18_000, undefined)
      )
    );
  }
  return mergeWindowTimes(lines, answers);
}

/**
 * Try each model in the chain; fail fast to the next model on error, retrying only the last usual
 * model once. Gemini 3.8 Flash (the last resort) runs once, only after those retries are used up.
 */
async function retryWithFallback<T>(chain: string[], label: string, make: (model: string) => Promise<T>): Promise<T> {
  const usual = usualModels(chain);
  return withModelFallback(
    chain,
    (model) => {
      if (isLastResortModel(model)) return make(model);
      const isLast = model === usual[usual.length - 1];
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
    `Original file name: "${fileName}".`,
    titleHint ? `User title hint: "${titleHint}".` : '',
    artistHint ? `User artist hint: "${artistHint}".` : '',
    languageHint ? `Language hint: "${languageHint}".` : '',
    energySummaryText,
    webVerifiedNotes
      ? `\nWeb-verified song identity & official lyric reference:\n"""\n${webVerifiedNotes.slice(0, 6500)}\n"""\nUse this reference to confirm exact spelling, slang, song title, artist, album, and BPM — ONLY include lines actually sung in THIS audio clip in the exact order heard.`
      : '',
    officialLyrics
      ? `\nOfficial lyrics from LRCLIB (human-made; spellings to prefer, but only lines actually sung in THIS clip, in the order heard; a line sung twice in the clip is written twice; its timestamps, if any, are for the ORIGINAL recording and must not be copied):\n"""\n${officialLyrics.slice(0, 6000)}\n"""`
      : '',
    verbatimTranscript
      ? videoReferenceUsed
        ? `\nOn-screen lyrics automatically read from the imported video (high-accuracy wording reference):\n"""\n${verbatimTranscript}\n"""\nUse these on-screen video lyrics as your primary wording and spelling reference, while listening closely to the vocals to fix any minor OCR typos, restore any repeated/skipped/ad-lib lines actually sung in the audio, and lock EVERY word precisely to the sung audio timestamps.`
        : `\nVerbatim vocal transcript from this exact audio:\n"""\n${verbatimTranscript}\n"""\nReconcile minor mishearings against the web-verified lyrics if provided, while strictly honoring every sung word, ad-lib, repeated hook, or skipped verse in the audio.`
      : '\nListen closely to transcribe every sung lyric line accurately, including repeated choruses, ad-libs, contractions, and vocal hooks.',
    '\nTiming rules (karaoke grade — every number is checked against the waveform):',
    `1. All times are SECONDS measured from the first sample of THIS audio file (not the original full song), with millisecond precision (3 decimals, e.g. 12.345), strictly between 0.000 and ${durationSec.toFixed(3)}.`,
    '2. Detect real instrumental intros, drops and outros — never start lyrics at 0.000 unless singing literally begins at 0.000.',
    '3. Line `start` = the moment the first consonant/vowel of the line is heard (use the vocal-band phrase windows and onset markers as hints). Line `end` = when its last syllable stops sounding.',
    '4. Lines never overlap: line[i].start >= line[i-1].end. Times always increase.',
    '5. Break long sung lines into natural rhythmic phrases (2–7 words).',
    '6. `words` must list every whitespace-separated token of `text`, same order and spelling, one entry each. Time each word where it is actually sung: fast rap syllables, breaths, pauses, syncopation and held notes must show. NEVER space words evenly or derive them from the tempo.',
    '7. Held / sustained notes ("OOOHHH", "MEEE"): the word ends when the note stops, not when the next word starts.',
    '8. Backing vocals / ad-libs go in [brackets] inside the line where they are heard; repeated hooks are written out each time they are sung.',
    '9. Re-anchor on every phrase: no drift later or earlier across verses and choruses.',
    '10. Identify the actual song title and artist if confidently recognized (`isIdentified: true` only when certain).',
    '11. COMPLETENESS: every sung word appears exactly once in order, including short words (a, I, to, the, so, and), contractions, repeated lines and repeated choruses (write each repeat out again, never merge or skip a repeat because it was already written above), and lines that start or end at the clip edges. Before answering, listen through once more and add anything you left out.',
    '12. TEMPO: this upload may be sped up, slowed, pitched or edited and may start mid-song. NEVER use timings you remember from the original recording or from any lyrics site; measure every time from THIS audio. Report the speed you hear in `playbackSpeed`.',
  ].filter(Boolean);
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
      console.warn('Word-sync pass skipped:', err instanceof Error ? err.message : String(err));
    }
  }
  const lrclib = await lrclibPromise;
  return { result, lrclib };
}

// a background failure in a client library must never take the whole server down
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection (kept running):', reason instanceof Error ? reason.message : reason);
});

const app = express();
app.use(express.json({ limit: '2mb' }));

// ---- StarDB community presets (server path) ---------------------------------------------------
// The server writes with the Admin SDK, so uploads don't depend on which Firestore rules are live.
// Anyone can list; only the signed-in uploader can add, change or remove their own entries.
const COMMUNITY_SERVER_COLLECTION = 'starCommunityPresets';
const COMMUNITY_ID_RE = /^[a-zA-Z0-9_-]{4,128}$/;
const COMMUNITY_STYLE_RE = /^[a-z0-9-]{2,40}$/;
const COMMUNITY_RATIOS = ['16:9', '4:3', '9:16', '1:1'];
const COMMUNITY_PRESET_MIME_SERVER = 'application/vnd.starplaylist.preset+json';

let adminDbState: { ok: boolean; at: number } | null = null;

/** The Admin Firestore, only once the server has working Google credentials (checked, then cached). */
async function adminDb() {
  if (!adminApp) return null;
  if (!adminDbState || (!adminDbState.ok && Date.now() - adminDbState.at > 60_000)) {
    try {
      await applicationDefault().getAccessToken();
      adminDbState = { ok: true, at: Date.now() };
    } catch {
      adminDbState = { ok: false, at: Date.now() };
    }
  }
  if (!adminDbState.ok) return null;
  try {
    return firestoreDatabaseId ? getAdminFirestore(adminApp, firestoreDatabaseId) : getAdminFirestore(adminApp);
  } catch {
    return null;
  }
}

function tsMillis(v: unknown): number {
  if (v && typeof v === 'object' && 'toMillis' in v && typeof (v as { toMillis: () => number }).toMillis === 'function') {
    return (v as { toMillis: () => number }).toMillis();
  }
  return typeof v === 'number' ? v : 0;
}

let communityCache: { at: number; list: unknown[] } | null = null;

app.get('/api/community-presets', async (_req, res) => {
  const db = await adminDb();
  if (!db) return res.status(503).json({ error: 'Community library is not configured on the server.' });
  try {
    if (communityCache && Date.now() - communityCache.at < 5000) return res.json({ presets: communityCache.list });
    const out = new Map<string, Record<string, unknown>>();
    const snap = await db.collection(COMMUNITY_SERVER_COLLECTION).limit(1000).get();
    for (const d of snap.docs) {
      const x = d.data();
      out.set(d.id, { ...x, id: d.id, createdAt: tsMillis(x.createdAt), updatedAt: tsMillis(x.updatedAt) });
    }
    // presets uploaded straight from browsers into the public media store
    try {
      const media = await db
        .collection('mediaFiles')
        .where('mimeType', '==', COMMUNITY_PRESET_MIME_SERVER)
        .limit(1000)
        .get();
      await Promise.all(
        media.docs.map(async (d) => {
          const m = d.data();
          if (m.ready !== true || m.visibility !== 'public') return;
          const updatedAt = tsMillis(m.updatedAt);
          const cur = out.get(d.id);
          if (cur && Number(cur.updatedAt) >= updatedAt) return;
          const count = Math.max(1, Math.min(80, Number(m.chunkCount) || 1));
          const parts: Buffer[] = [];
          for (let i = 0; i < count; i++) {
            const c = await d.ref.collection('chunks').doc(String(i)).get();
            const payload = c.exists ? (c.data()?.payload as Uint8Array | Buffer | undefined) : undefined;
            if (!payload) return;
            parts.push(Buffer.from(payload));
          }
          const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
          if (!body || typeof body.name !== 'string' || typeof body.styleId !== 'string' || typeof body.style !== 'object') return;
          out.set(d.id, { ...body, id: d.id, ownerId: m.ownerId, createdAt: tsMillis(m.createdAt), updatedAt });
        })
      );
    } catch {
      /* media store not readable from here: the browser lists those itself */
    }
    const list = Array.from(out.values()).sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt));
    communityCache = { at: Date.now(), list };
    res.json({ presets: list });
  } catch (e) {
    res.status(503).json({ error: e instanceof Error ? e.message : 'Could not read the community library.' });
  }
});

app.post('/api/community-presets', express.json({ limit: '1mb' }), async (req, res) => {
  try {
    const user = await verifyBearerUser(req, false);
    const db = await adminDb();
    if (!db) return res.status(503).json({ error: 'Community library is not configured on the server.' });
    const b = (req.body || {}) as Record<string, unknown>;
    const id = String(b.id || '');
    const name = String(b.name || '').trim().slice(0, 80);
    const styleId = String(b.styleId || '');
    const aspectRatio = COMMUNITY_RATIOS.includes(String(b.aspectRatio)) ? String(b.aspectRatio) : '16:9';
    const style = b.style;
    if (!COMMUNITY_ID_RE.test(id) || !name || !COMMUNITY_STYLE_RE.test(styleId) || !style || typeof style !== 'object' || Array.isArray(style)) {
      return res.status(400).json({ error: 'That preset could not be read.' });
    }
    if (JSON.stringify(style).length > 900_000) return res.status(413).json({ error: 'This preset is too large to share.' });
    const ref = db.collection(COMMUNITY_SERVER_COLLECTION).doc(id);
    const cur = await ref.get();
    if (cur.exists && cur.data()?.ownerId !== user.uid) return res.status(403).json({ error: 'Only the account that uploaded this preset can change it.' });
    const doc: Record<string, unknown> = {
      ownerId: user.uid,
      name,
      styleId,
      aspectRatio,
      style,
      ownerName: String(b.ownerName || user.name || '').trim().slice(0, 80),
      description: String(b.description || '').replace(/\s+/g, ' ').trim().slice(0, 140),
      sourcePresetId: String(b.sourcePresetId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128),
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (!cur.exists) doc.createdAt = FieldValue.serverTimestamp();
    await ref.set(doc, { merge: true });
    communityCache = null;
    const now = Date.now();
    res.json({ preset: { ...doc, id, createdAt: cur.exists ? tsMillis(cur.data()?.createdAt) : now, updatedAt: now } });
  } catch (e) {
    const status = (e as { status?: number })?.status || 500;
    res.status(status).json({ error: e instanceof Error ? e.message : 'Upload failed.' });
  }
});

app.delete('/api/community-presets/:id', async (req, res) => {
  try {
    const user = await verifyBearerUser(req, false);
    const db = await adminDb();
    if (!db) return res.status(503).json({ error: 'Community library is not configured on the server.' });
    const id = String(req.params.id || '');
    if (!COMMUNITY_ID_RE.test(id)) return res.status(400).json({ error: 'Bad id.' });
    const ref = db.collection(COMMUNITY_SERVER_COLLECTION).doc(id);
    const cur = await ref.get();
    if (cur.exists) {
      if (cur.data()?.ownerId !== user.uid) return res.status(403).json({ error: 'Only the account that uploaded this preset can remove it.' });
      await ref.delete();
    }
    communityCache = null;
    res.json({ ok: true });
  } catch (e) {
    const status = (e as { status?: number })?.status || 500;
    res.status(status).json({ error: e instanceof Error ? e.message : 'Remove failed.' });
  }
});

// ---- Private style presets (server path) -----------------------------------------------------
// A preset the user saves for themselves goes to users/{uid}/stylePresets/{id} from the browser.
// When the deployed Firestore rules refuse that write (rules deployed before the preset's style
// existed, or before that path existed), the browser sends it here and the Admin SDK writes the
// same owner-only doc. The caller is identified by their Firebase ID token; a user can only read,
// write or remove documents under their own uid.
const PRESET_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const PRESET_STYLE_RE = /^[a-z0-9-]{2,40}$/;

function presetCollection(db: NonNullable<Awaited<ReturnType<typeof adminDb>>>, uid: string) {
  return db.collection('users').doc(uid).collection('stylePresets');
}

app.get('/api/presets', async (req, res) => {
  try {
    const user = await verifyBearerUser(req, false);
    const db = await adminDb();
    if (!db) return res.status(503).json({ error: 'Preset storage is not configured on the server.' });
    const snap = await presetCollection(db, user.uid).limit(300).get();
    const presets = snap.docs
      .map((d) => {
        const x = d.data();
        return { ...x, id: d.id, createdAt: tsMillis(x.createdAt), updatedAt: tsMillis(x.updatedAt) };
      })
      .filter((p) => (p as { ownerId?: unknown }).ownerId === user.uid);
    res.json({ presets });
  } catch (e) {
    const status = (e as { status?: number })?.status || 500;
    res.status(status).json({ error: e instanceof Error ? e.message : 'Could not read presets.' });
  }
});

app.post('/api/presets', express.json({ limit: '1mb' }), async (req, res) => {
  try {
    const user = await verifyBearerUser(req, false);
    const db = await adminDb();
    if (!db) return res.status(503).json({ error: 'Preset storage is not configured on the server.' });
    const b = (req.body || {}) as Record<string, unknown>;
    const id = String(b.id || '');
    const name = String(b.name || '').trim().slice(0, 80);
    const styleId = String(b.styleId || '');
    const aspectRatio = COMMUNITY_RATIOS.includes(String(b.aspectRatio)) ? String(b.aspectRatio) : '16:9';
    const style = b.style;
    if (!PRESET_ID_RE.test(id) || !name || !PRESET_STYLE_RE.test(styleId) || !style || typeof style !== 'object' || Array.isArray(style)) {
      return res.status(400).json({ error: 'That preset could not be read.' });
    }
    if (JSON.stringify(style).length > 900_000) return res.status(413).json({ error: 'This preset is too large to save.' });
    const ref = presetCollection(db, user.uid).doc(id);
    const cur = await ref.get();
    if (cur.exists && cur.data()?.ownerId !== user.uid) {
      return res.status(403).json({ error: 'Only the account that saved this preset can change it.' });
    }
    const doc: Record<string, unknown> = {
      id,
      ownerId: user.uid,
      name,
      styleId,
      aspectRatio,
      style,
      updatedAt: FieldValue.serverTimestamp(),
    };
    doc.createdAt = (cur.exists && cur.data()?.createdAt) || FieldValue.serverTimestamp();
    await ref.set(doc);
    res.json({ ok: true, id });
  } catch (e) {
    const status = (e as { status?: number })?.status || 500;
    res.status(status).json({ error: e instanceof Error ? e.message : 'Save failed.' });
  }
});

app.delete('/api/presets/:id', async (req, res) => {
  try {
    const user = await verifyBearerUser(req, false);
    const db = await adminDb();
    if (!db) return res.status(503).json({ error: 'Preset storage is not configured on the server.' });
    const id = String(req.params.id || '');
    if (!PRESET_ID_RE.test(id)) return res.status(400).json({ error: 'Bad id.' });
    const ref = presetCollection(db, user.uid).doc(id);
    const cur = await ref.get();
    if (cur.exists) {
      if (cur.data()?.ownerId !== user.uid) return res.status(403).json({ error: 'Only the account that saved this preset can remove it.' });
      await ref.delete();
    }
    res.json({ ok: true });
  } catch (e) {
    const status = (e as { status?: number })?.status || 500;
    res.status(status).json({ error: e instanceof Error ? e.message : 'Remove failed.' });
  }
});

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

// Vision: Flash Lite first, then helium, then Gemini 3.8 Flash as the last resort.
const VISION_MODELS = buildModelChain('gemini-3.5-flash-lite', 'gemini-helium');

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
                text:
                  'Transcribe all sung lyrics from this song verbatim with clean line breaks matching sung phrases. ' +
                  'Ignore purely instrumental sections unless vocals are present. Preserve repeated choruses accurately.' +
                  (languageHint ? ` Primary language hint: ${languageHint}.` : ''),
              },
            ],
            store: false,
          }), 'Transcribe'),
          14000,
          null
        );
        const text = transcribeInteraction?.output_text?.trim();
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
      withSamplingFallback('high', (generation_config) =>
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
      res.status(502).json({ error: 'The AI returned an empty transcription. Please try again with a clearer vocal track.' });
      return;
    }

    let parsed: unknown;
    try {
      parsed = postProcessAlignedResult(JSON.parse(sanitizeJsonString(rawOutput)), durationSec);
    } catch {
      res.status(502).json({ error: 'Could not parse AI timing output. Please try transcribing again.' });
      return;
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
              text:
                'Transcribe all sung lyrics from this song verbatim with clean line breaks matching sung phrases. ' +
                'Ignore purely instrumental sections unless vocals are present. Preserve repeated choruses accurately.' +
                (languageHint ? ` Primary language hint: ${languageHint}.` : ''),
            },
          ],
          store: false,
          }), 'Stream transcribe'),
          12000,
          null
        );
        const text = transcribeInteraction?.output_text?.trim();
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
      withSamplingFallback('high', (generation_config) =>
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
    if (!rawOutput) {
      sendEvent('error', {
        error: 'The AI returned an empty transcription. Please try again with a clearer vocal track.',
      });
      res.end();
      return;
    }

    let parsed: unknown;
    try {
      parsed = postProcessAlignedResult(JSON.parse(sanitizeJsonString(rawOutput)), durationSec);
    } catch {
      sendEvent('error', {
        error: 'Could not parse AI timing output. Please try transcribing again.',
      });
      res.end();
      return;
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
          generation_config: generationConfigFor(model, { thinking_level: 'low' }),
          response_format: { type: 'text', mime_type: 'application/json', schema: SONG_ID_SCHEMA },
          store: false,
        } as never),
        12_000,
        `Song identify (${model})`
      ), 'Song identify');
    const raw = (interaction as { output_text?: string }).output_text;
    if (!raw) return null;
    const j = JSON.parse(sanitizeJsonString(raw)) as Record<string, unknown>;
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
            text:
              'Transcribe the sung lyrics in this audio VERBATIM, word for word, exactly as they are sung, one sung phrase per line. ' +
              'Write only words you actually hear: do not fill in, complete or "fix" lines from memory of a song you think this is, ' +
              'and do not add titles, section labels or commentary. Write repeated lines every time they are sung. ' +
              'Ignore purely instrumental sections.' +
              (languageHint ? ` Primary language hint: ${languageHint}.` : ''),
          },
        ],
        store: false,
      } as never), 'Agent transcribe'),
      10_000,
      null
    );
    return String((out as { output_text?: string } | null)?.output_text || '').trim();
  } catch (err) {
    console.warn('Agent transcription failed:', err instanceof Error ? err.message : String(err));
    return '';
  }
}

/* ---------------- Grounded Gemini (Google Search) — suggestions only, verified below --------------- */

type GroundedPart = { text: string } | { inlineData: { mimeType: string; data: string } };

/**
 * One Gemini call with Google Search grounding (`tools: [{ googleSearch: {} }]`, free tier).
 * Same model chain / fallback as every other lyrics call. Returns the reply text and the grounding
 * metadata (cited web pages + which parts of the reply they support).
 */
async function groundedGenerate(label: string, parts: GroundedPart[], timeoutMs: number) {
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
    label
  );
  const meta = (resp.candidates?.[0]?.groundingMetadata || null) as Parameters<typeof groundingSourceUrls>[0];
  return { text: String(resp.text || ''), meta };
}

const GROUNDED_ID_REPLY_FORMAT = [
  'Reply with ONLY this JSON (no prose):',
  '{"candidates":[{"title":"<exact released title>","artist":"<original artist>","confidence":<0..1>}],"heardLyrics":"<the first sung lines you hear, verbatim, one per line>"}',
  'List at most 3 candidates, best first. Only list songs you confirmed exist with Google Search; never invent a title or artist.',
  'If you cannot find the song, return "candidates":[].',
].join('\n');

/** Gemini listens to the audio and searches the web for which released song it is. */
async function geminiGroundedIdentifyAudio(params: {
  base64Audio: string;
  mimeType: string;
  titleHint: string;
  artistHint: string;
  fileName: string;
}): Promise<GroundedIdentifyResult | null> {
  const prompt = [
    'Which released song is this? It may be a short clip, or a sped-up / slowed edit. Listen to the vocals,',
    'then use Google Search on the exact sung words (and the hints below) to find the real song.',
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
      [{ inlineData: { mimeType: params.mimeType, data: params.base64Audio } }, { text: prompt }],
      20_000
    );
    const parsed = parseGroundedIdentify(text, 'grounded-audio');
    return { candidates: parsed.candidates, heardLyrics: parsed.heardLyrics, sourceUrls: groundingSourceUrls(meta) };
  } catch (err) {
    console.warn('Grounded identify (audio) failed:', err instanceof Error ? err.message : String(err));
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
    console.warn('Grounded identify (lyrics) failed:', err instanceof Error ? err.message : String(err));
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
    console.warn('Grounded lyric check failed:', err instanceof Error ? err.message : String(err));
    return { text: transcript, applied: 0, sourceUrls: [] };
  }
}

/**
 * Step 1 + 2 of "AI: find song + sync": find the REAL song and its real lyrics.
 *   1. Gemini with Google Search grounding listens to the audio and suggests songs (+ a verbatim
 *      transcript runs in parallel).
 *   2. A suggestion counts only when LRCLIB confirms it: duration within ±4 s of the upload AND the
 *      transcribed words found in order in its lyrics (≥ 50 %). Top few suggestions are tried, then
 *      a grounded web search on the transcribed words, then lyrics.ovh (text overlap only).
 *   3. Nothing verified -> "song not identified": no title/lyrics are presented as the song, and the
 *      transcript gets a grounded word-accuracy pass instead.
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
    // The clip sent may be only the first seconds; the duration check needs the whole upload's length.
    const fullDurationRaw = Number(req.body.fullDurationSec);
    const audioDurationSec = Number.isFinite(fullDurationRaw) && fullDurationRaw > 0 ? Math.min(7200, fullDurationRaw) : durationSec;
    const titleHint = String(req.body.titleHint || '').trim().slice(0, 160);
    const artistHint = String(req.body.artistHint || '').trim().slice(0, 160);
    const languageHint = String(req.body.languageHint || '').trim().slice(0, 64);
    const fileHints = parseSongHintFromFileName(fileName);
    const mimeType = normalizeMimeType(req.body.mimeType || file.mimetype, fileName);
    const base64Audio = file.buffer.toString('base64');

    // 1. Grounded listen + verbatim transcription in parallel.
    const [grounded, transcriptRaw] = await Promise.all([
      runTimed(geminiGroundedIdentifyAudio({ base64Audio, mimeType, titleHint, artistHint, fileName }), 22_000, null),
      runTimed(geminiTranscribeVocals(base64Audio, mimeType, languageHint), 12_000, ''),
    ]);
    // If the grounded call failed (e.g. search tool unavailable), the plain listening pass still
    // suggests a song, which must pass exactly the same verification.
    const heard = grounded
      ? null
      : await runTimed(geminiIdentifySong({ base64Audio, mimeType, titleHint, artistHint, fileName }), 15_000, null);
    const transcript = transcriptRaw || grounded?.heardLyrics || heard?.heardLyrics || '';

    const suggestions: SongIdCandidate[] = [
      titleHint ? { title: titleHint, artist: artistHint, confidence: 1, origin: 'user' } : null,
      ...(grounded?.candidates || []),
      heard && heard.title ? { title: heard.title, artist: heard.artist, confidence: heard.confidence, origin: 'audio' } : null,
      fileHints.title ? { title: fileHints.title, artist: fileHints.artist, confidence: 0.3, origin: 'filename' } : null,
    ].filter(Boolean) as SongIdCandidate[];

    // 2. Verify against the free sources.
    const verification = await verifyRealSong({
      fetchFn: fetch as unknown as FetchFn,
      audioDurationSec,
      transcript,
      suggestions,
      sourceUrls: grounded?.sourceUrls || [],
      identifyFromLyrics: (snippet) => geminiGroundedIdentifyFromLyrics(snippet, { fileName }),
    });

    // 3. Not identified: improve the transcript's words where a found web page agrees.
    let outTranscript = transcript;
    let correctionsApplied = 0;
    let correctionSources: string[] = [];
    if (verification.status !== 'verified' && transcript) {
      const fixed = await runTimed(geminiGroundedCorrectTranscript(transcript), 16_000, { text: transcript, applied: 0, sourceUrls: [] });
      outTranscript = fixed.text;
      correctionsApplied = fixed.applied;
      correctionSources = fixed.sourceUrls;
    }

    const verified = verification.status === 'verified' ? verification : null;
    const statusLine = describeVerification(verification);
    console.log(`Identify song: ${statusLine}`);
    const lrclib = verified?.lrclib || null;

    res.json({
      // Only a verified song is ever returned as "the song".
      song: verified ? { title: verified.title, artist: verified.artist, album: verified.album, source: verified.source } : null,
      confirmed: Boolean(verified),
      lyricScore: verified ? Number(verified.overlap.toFixed(3)) : null,
      tempoHint: heard?.tempo || 'normal',
      usedWebSearch: Boolean(grounded) || verification.sourceUrls.length > 0,
      lrclib,
      verification: verified
        ? {
            status: 'verified',
            source: verified.source,
            title: verified.title,
            artist: verified.artist,
            overlap: verified.overlap,
            durationDelta: verified.durationDelta,
            message: statusLine,
          }
        : { status: 'not_identified', message: statusLine, rejected: verification.status === 'not_identified' ? verification.rejected.slice(0, 8) : [] },
      // Authoritative lyric text for the verified song (LRCLIB, or lyrics.ovh when it passed the overlap check).
      verifiedLyrics: verified ? { source: verified.source, plainLyrics: verified.plainLyrics, syncedLyrics: verified.syncedLyrics } : null,
      sources: [...verification.sourceUrls, ...correctionSources].filter((u, i, all) => all.indexOf(u) === i).slice(0, 12),
      correctionsApplied,
      // Only the verified LRCLIB track is offered; unverified guesses are never listed as matches.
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
      result = postProcessAlignedResult(JSON.parse(sanitizeJsonString(rawOutput)), durationSec);
    }
    res.json({ result, lrclib: await lrclibPromise, quality });
  } catch (err) {
    const { status, message } = getReadableApiError(err);
    console.error('Refine timing API error:', message);
    res.status(status).json({ error: message });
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

app.post('/api/ai-resync', upload.single('audio'), async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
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
    const prompt = buildAiResyncPrompt({ durationSec, lines, officialLyrics: lrclib?.plainLyrics || undefined, titleHint, artistHint });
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
    const edited = JSON.parse(sanitizeJsonString(rawOutput)) as { lines?: Array<{ text: string; section?: string; start: number; end: number }>; playbackSpeed?: number };
    let result: unknown = postProcessAlignedResult(edited, durationSec);
    const editedLines = (result as { lines?: Array<{ text: string; section?: string; start: number; end: number }> }).lines || [];

    // 2. Word pass on the corrected sheet.
    if (editedLines.length > 0) {
      try {
        const synced = await geminiWordSync({ audio: file.buffer, mimeType, lines: editedLines, durationSec, quality: 'precise' });
        if (synced) result = { ...(result as object), lines: synced.lines, syncMeta: { wordSync: synced.syncMeta } };
      } catch (err) {
        console.warn('AI Resync word pass skipped:', err instanceof Error ? err.message : String(err));
      }
    }
    const speed = Number(edited.playbackSpeed);
    res.json({
      result: { ...(result as object), ...(Number.isFinite(speed) && speed > 0.5 && speed < 2 ? { playbackSpeed: speed } : {}) },
      lrclib,
    });
  } catch (err) {
    const { status, message } = getReadableApiError(err);
    console.error('AI Resync API error:', message);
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
