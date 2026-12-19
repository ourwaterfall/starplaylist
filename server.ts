import express from 'express';
import multer from 'multer';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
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

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Shared Gemini client for structured alignment & song identification
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta client for gemini-3.5-transcribe
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 28 * 1024 * 1024, // 28 MB max extracted audio payload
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

// Deterministic timing: temperature 0 (+ fixed seed). Override with SYNC_TEMPERATURE; set it to
// "default" to send no temperature at all. If the API rejects the field we retry without it.
const SYNC_TEMPERATURE_RAW = process.env.SYNC_TEMPERATURE;
const SYNC_TEMPERATURE: number | null =
  SYNC_TEMPERATURE_RAW === undefined ? 0 : SYNC_TEMPERATURE_RAW === 'default' ? null : Number(SYNC_TEMPERATURE_RAW);

function syncGenerationConfig(thinking: 'low' | 'medium' | 'high') {
  return {
    thinking_level: thinking,
    seed: 7,
    ...(SYNC_TEMPERATURE !== null && Number.isFinite(SYNC_TEMPERATURE) ? { temperature: SYNC_TEMPERATURE } : {}),
  };
}

type SyncGenConfig = ReturnType<typeof syncGenerationConfig>;

/**
 * Run a Gemini call with deterministic sampling; if the model refuses temperature/seed
 * (temperature is deprecated on the interactions API), retry once without them.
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
    if (/temperature|seed|generation_config|INVALID_ARGUMENT|\b400\b/i.test(msg)) {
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

/**
 * Human-made synced lyrics from LRCLIB (free, no key). Returns the best match that has
 * syncedLyrics, or one with plain lyrics only, or null. Never throws.
 */
async function fetchLrclib(title: string, artist: string): Promise<LrclibTrack | null> {
  const t = title.trim();
  const a = artist.trim();
  if (!t) return null;
  const params = new URLSearchParams({ track_name: t });
  if (a && !/^unknown artist$/i.test(a)) params.set('artist_name', a);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const resp = await fetch(`https://lrclib.net/api/search?${params.toString()}`, {
      headers: { 'User-Agent': LRCLIB_UA, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const list = (await resp.json()) as LrclibTrack[];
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
    if (!best || best.score < 3) return null;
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
  } catch (err) {
    console.warn('LRCLIB lookup skipped:', err instanceof Error ? err.message : String(err));
    return null;
  } finally {
    clearTimeout(timer);
  }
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
  onProgress?: (done: number, total: number) => void;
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
    const interaction = await runWithRetry(() =>
      withSamplingFallback(quality === 'precise' ? 'high' : 'low', (generation_config) =>
        ai.interactions.create({
          model: 'gemini-helium',
          system_instruction:
            'You are a forced-alignment engine for sung vocals. You output only JSON matching the schema, with millisecond word timings measured from the start of the given audio.',
          input: [
            { type: 'audio', data, mime_type: chunked ? 'audio/wav' : mimeType },
            { type: 'text', text: buildWordSyncPrompt({ numbered, chunk: plan, totalSec: durationSec, isChunked: chunked }) },
          ],
          generation_config,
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

  // Two chunks at a time keeps latency down without tripping free-tier rate limits.
  const results: Array<{ plan: ChunkPlan; words: IndexedWordTime[] }> = [];
  let done = 0;
  for (let k = 0; k < plans.length; k += 2) {
    const batch = plans.slice(k, k + 2);
    const out = await Promise.all(
      batch.map(async (plan) => {
        try {
          return { plan, words: await runChunk(plan) };
        } catch (err) {
          console.warn(`Word sync chunk ${plan.index} failed:`, err instanceof Error ? err.message : String(err));
          return { plan, words: [] as IndexedWordTime[] };
        }
      })
    );
    results.push(...out);
    done += batch.length;
    params.onProgress?.(done, plans.length);
  }
  const times = stitchIndexedChunks(results, tokens.length, durationSec);
  const found = times.filter(Boolean).length;
  if (found < Math.max(1, Math.ceil(tokens.length * 0.3))) return null;
  const fallbackLines = lines.map((l) => ({ text: l.text, section: l.section, start: Number(l.start) || 0, end: Number(l.end) || 0 }));
  const { lines: repaired, report } = applyIndexedWordTimes(fallbackLines, times, durationSec);
  return {
    lines: repaired.map((l) => ({ text: l.text, ...(l.section ? { section: l.section } : {}), start: l.start, end: l.end, words: l.words })),
    syncMeta: { repair: report, evenlySpaced: repaired.map((l) => l.evenlySpaced), wordsTimedByModel: found, totalWords: tokens.length, chunks: plans.length },
  };
}

async function runWithRetry<T>(fn: () => Promise<T>, attempts = 2): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : '';
      const retryable = /503|500|429|timeout|temporar|overloaded/i.test(msg);
      if (!retryable || i === attempts - 1) throw err;
      await new Promise((resolve) => setTimeout(resolve, 900 * (i + 1)));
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
      ? `\nOfficial lyrics from LRCLIB (human-made; spellings to prefer, but only lines actually sung in THIS clip, in the order heard):\n"""\n${officialLyrics.slice(0, 6000)}\n"""`
      : '',
    verbatimTranscript
      ? `\nVerbatim vocal transcript from this exact audio:\n"""\n${verbatimTranscript}\n"""\nReconcile minor mishearings against the web-verified lyrics if provided, while strictly honoring every sung word, ad-lib, repeated hook, or skipped verse in the audio.`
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
  quality: 'fast' | 'precise';
  knownLrclib?: LrclibTrack | null;
  onStage?: (label: string, progress: number) => void;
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
      ? fetchLrclib(title, artist)
      : Promise.resolve(null);

  let result: unknown = data;
  if (params.quality === 'precise' && Array.isArray(data.lines) && data.lines.length > 0) {
    params.onStage?.('Fine-timing every word against the vocals', 90);
    try {
      const synced = await geminiWordSync({
        audio: params.audio,
        mimeType: params.mimeType,
        lines: data.lines,
        durationSec: params.durationSec,
        quality: 'precise',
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
    const languageHint = String(req.body.languageHint || '').trim().slice(0, 64);
    const titleHint = String(req.body.titleHint || '').trim().slice(0, 120);
    const artistHint = String(req.body.artistHint || '').trim().slice(0, 120);
    const existingLyrics = String(req.body.existingLyrics || '').trim().slice(0, 15000);
    const rawEnergyHints = String(req.body.energyHints || '').trim().slice(0, 4800);
    const energySummaryText = buildEnergySummaryText(rawEnergyHints, durationSec);
    const mimeType = normalizeMimeType(req.body.mimeType || file.mimetype, fileName);
    const base64Audio = file.buffer.toString('base64');

    // Stage 1: High-accuracy verbatim transcript pass with gemini-3.5-transcribe (v1beta)
    let verbatimTranscript = existingLyrics;
    let stageUsed = existingLyrics ? 'user_lyrics_plus_alignment' : 'gemini_helium_direct';

    if (!verbatimTranscript) {
      try {
        const transcribeInteraction = await audioAi.interactions.create({
          model: 'gemini-3.5-transcribe',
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
        });
        const text = transcribeInteraction.output_text?.trim();
        if (text && text.length > 0) {
          verbatimTranscript = text;
          stageUsed = 'two_stage_transcribe_plus_alignment';
        }
      } catch (transcribeErr) {
        // Gracefully fall back to direct multimodal audio understanding with gemini-helium
        console.warn('Stage 1 gemini-3.5-transcribe fallback to gemini-helium:', transcribeErr instanceof Error ? transcribeErr.message : String(transcribeErr));
      }
    }

    // Stage 2: Song recognition + precision musical timestamp alignment with gemini-helium (high thinking)
    const promptLines = buildAlignmentPromptLines({
      durationSec,
      fileName,
      titleHint,
      artistHint,
      languageHint,
      energySummaryText,
      verbatimTranscript,
    });

    const alignmentInteraction = await runWithRetry(() =>
      withSamplingFallback('high', (generation_config) =>
        ai.interactions.create({
          model: 'gemini-helium',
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

    const quality = readQuality(req.body.quality);
    const finished = await finishWithLrclibAndWordSync({
      parsed,
      titleHint,
      artistHint,
      audio: file.buffer,
      mimeType,
      durationSec,
      quality,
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
  const languageHint = String(req.body.languageHint || '').trim().slice(0, 64);
  const titleHint = String(req.body.titleHint || '').trim().slice(0, 120);
  const artistHint = String(req.body.artistHint || '').trim().slice(0, 120);
  const existingLyrics = String(req.body.existingLyrics || '').trim().slice(0, 15000);
  const rawEnergyHints = String(req.body.energyHints || '').trim().slice(0, 4800);
  const energySummaryText = buildEnergySummaryText(rawEnergyHints, durationSec);
  const mimeType = normalizeMimeType(req.body.mimeType || file.mimetype, fileName);
  const base64Audio = file.buffer.toString('base64');

  // Switch response to SSE stream
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let clientClosed = false;
  const heartbeatTimer = setInterval(() => {
    if (!clientClosed && !res.writableEnded) {
      res.write(': keepalive\n\n');
    }
  }, 8000);

  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
    }
    clearInterval(heartbeatTimer);
  });

  if (!clientClosed && !res.writableEnded) {
    res.write(': stream-open\n\n');
  }

  const sendEvent = (eventType: string, payload: Record<string, unknown>) => {
    if (clientClosed || res.writableEnded) return;
    res.write(`event: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`);
  };

  const seenUrls = new Map<string, SearchSource>();
  const seenQueries = new Set<string>();
  const allThoughts: string[] = [];

  try {
    // Stage 1: Verbatim vocal transcription with free-tier gemini-3.5-transcribe (v1beta)
    let verbatimTranscript = existingLyrics;
    let stageUsed = existingLyrics ? 'user_lyrics_agent_alignment' : 'helium_agent_direct';

    if (existingLyrics) {
      sendEvent('stage', {
        step: 'transcribe',
        status: 'done',
        label: 'Using your provided lyrics as reference',
        progress: 48,
      });
    } else {
      sendEvent('stage', {
        step: 'transcribe',
        status: 'active',
        label: 'Listening closely and transcribing vocals',
        progress: 26,
      });

      try {
        const transcribeInteraction = await audioAi.interactions.create({
          model: 'gemini-3.5-transcribe',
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
        });
        const text = transcribeInteraction.output_text?.trim();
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

    // Stage 2: Web search & official lyrics verification using free-tier gemini-helium + google_search grounding
    sendEvent('stage', {
      step: 'search',
      status: 'active',
      label: 'Searching the web to verify song name and official lyrics',
      progress: 54,
    });

    let webVerifiedNotes = '';
    try {
      const searchPromptLines = [
        'You are a music metadata and lyrics verification specialist.',
        'Search the web using Google Search to identify the exact song title, performing artist, album, and BPM, and verify accurate official lyrics (fixing slang, homophones, contractions, and hooks).',
        `File name hint: "${fileName}"`,
        titleHint ? `Title hint: "${titleHint}"` : '',
        artistHint ? `Artist hint: "${artistHint}"` : '',
        languageHint ? `Language hint: "${languageHint}"` : '',
        verbatimTranscript
          ? `Draft lyrics heard from audio:\n"""\n${verbatimTranscript.slice(0, 3200)}\n"""`
          : 'No draft text yet — listen to the attached audio snippet to find distinctive lyric lines and search the web.',
        'Reply concisely in plain text with:',
        '1. Identified Song Title / Artist / Album / Approximate BPM (state "Unconfirmed" if original or not found).',
        '2. Verified lyric lines matching the draft/audio (clean corrections only).',
      ].filter(Boolean);

      const searchInput: Array<Record<string, unknown>> = [];
      if (!verbatimTranscript) {
        searchInput.push({ type: 'audio', data: base64Audio, mime_type: mimeType });
      }
      searchInput.push({ type: 'text', text: searchPromptLines.join('\n') });

      const searchStream = await ai.interactions.create({
        model: 'gemini-helium',
        input: searchInput as never,
        tools: [{ type: 'google_search' }],
        generation_config: {
          thinking_level: 'medium',
        },
        stream: true,
        store: false,
      });

      const searchTextParts: string[] = [];
      for await (const event of searchStream) {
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

      webVerifiedNotes = searchTextParts.join('').trim();
      sendEvent('stage', {
        step: 'search',
        status: seenUrls.size > 0 || webVerifiedNotes.length > 0 ? 'done' : 'skipped',
        label:
          seenUrls.size > 0
            ? `Verified lyrics against ${seenUrls.size} web ${seenUrls.size === 1 ? 'source' : 'sources'}`
            : webVerifiedNotes
              ? 'Song metadata checked'
              : 'No external match needed — continuing with audio',
        progress: 70,
      });
    } catch (searchErr) {
      console.warn('Stream Stage 2 google_search fallback:', searchErr instanceof Error ? searchErr.message : String(searchErr));
      sendEvent('stage', {
        step: 'search',
        status: 'skipped',
        label: 'Web search unavailable — continuing with direct audio timing',
        progress: 70,
      });
    }

    if (clientClosed) return;

    // Stage 3: Precision syllable/word alignment with free-tier gemini-helium (high thinking, streamed)
    sendEvent('stage', {
      step: 'align',
      status: 'active',
      label: 'Timing every line and word to vocal onsets',
      progress: 74,
    });

    // Human-made lyrics from LRCLIB when the user told us the song (anchors are applied later).
    const quality = readQuality(req.body.quality);
    const earlyLrclib = titleHint ? await fetchLrclib(titleHint, artistHint) : null;

    const alignPromptLines = buildAlignmentPromptLines({
      durationSec,
      fileName,
      titleHint,
      artistHint,
      languageHint,
      energySummaryText,
      verbatimTranscript,
      webVerifiedNotes,
      officialLyrics: earlyLrclib?.plainLyrics || undefined,
    });

    const alignStream = await runWithRetry(() =>
      withSamplingFallback('high', (generation_config) => ai.interactions.create({
        model: 'gemini-helium',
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
        generation_config,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: LYRICS_ALIGNMENT_SCHEMA,
        },
        stream: true,
        store: false,
      }))
    );

    const outputParts: string[] = [];
    let streamedChars = 0;
    let lastProgressTick = 74;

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
            if (lastProgressTick < 86) {
              lastProgressTick += 1;
              sendEvent('progress', { progress: lastProgressTick });
            }
          }
        } else if (delta.type === 'text') {
          const chunk = extractTextFromBlocks(delta.text ?? delta.content);
          if (chunk) {
            outputParts.push(chunk);
            streamedChars += chunk.length;
            const est = Math.min(95, 86 + Math.floor(streamedChars / 450));
            if (est > lastProgressTick) {
              lastProgressTick = est;
              sendEvent('progress', { progress: est });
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

    const finished = await finishWithLrclibAndWordSync({
      parsed,
      titleHint,
      artistHint,
      audio: file.buffer,
      mimeType,
      durationSec,
      quality,
      knownLrclib: earlyLrclib,
      onStage: (label, progress) => sendEvent('stage', { step: 'align', status: 'active', label, progress }),
    });
    if (clientClosed) return;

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

// LRCLIB lookup for the client (Re-sync of an existing project).
app.get('/api/lrclib', async (req, res) => {
  const title = String(req.query.title || '').trim().slice(0, 160);
  const artist = String(req.query.artist || '').trim().slice(0, 160);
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

    const lrclibPromise = titleHint ? fetchLrclib(titleHint, artistHint) : Promise.resolve(null);

    let result: unknown = null;
    try {
      result = await geminiWordSync({ audio: file.buffer, mimeType, lines: knownLines, durationSec, quality });
    } catch (err) {
      console.warn('Indexed word sync failed, using line-level pass:', err instanceof Error ? err.message : String(err));
    }

    if (!result) {
      const base64Audio = file.buffer.toString('base64');
      const interaction = await runWithRetry(() =>
        withSamplingFallback('high', (generation_config) =>
          ai.interactions.create({
            model: 'gemini-helium',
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
      result = postProcessAlignedResult(JSON.parse(sanitizeJsonString(rawOutput)), durationSec);
    }
    res.json({ result, lrclib: await lrclibPromise, quality });
  } catch (err) {
    const { status, message } = getReadableApiError(err);
    console.error('Refine timing API error:', message);
    res.status(status).json({ error: message });
  }
});

// Prevent unmatched /api/* routes from falling through to SPA HTML
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Express error handler (handles multer & middleware errors cleanly as JSON)
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (res.headersSent) return;
  if (err && typeof err === 'object' && 'code' in err && (err as { code: string }).code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({
      error: 'Audio payload exceeds 28 MB. Please trim the track or upload a compressed MP3/M4A file.',
    });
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Cadence server listening on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
