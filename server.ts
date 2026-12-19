import express from 'express';
import multer from 'multer';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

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
            description: 'Exact start timestamp in seconds when the first syllable of this line is sung.',
          },
          end: {
            type: 'number',
            description: 'Exact end timestamp in seconds when the final syllable of this line finishes.',
          },
          words: {
            type: 'array',
            description: 'Word-level karaoke timestamps tightly aligned inside [start, end].',
            items: {
              type: 'object',
              properties: {
                text: { type: 'string' },
                start: { type: 'number' },
                end: { type: 'number' },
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

function approxSyllables(word: string): number {
  const c = word.toLowerCase().replace(/[^a-z]/g, '');
  if (c.length <= 3) return 1;
  const g = c.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').match(/[aeiouy]{1,2}/g);
  return Math.max(1, g ? g.length : 1);
}

function postProcessAlignedResult(raw: unknown, durationSec: number) {
  if (!raw || typeof raw !== 'object') return raw;
  const data = raw as {
    lines?: Array<{
      text?: string;
      section?: string;
      start?: number;
      end?: number;
      words?: Array<{ text?: string; start?: number; end?: number }>;
    }>;
    [k: string]: unknown;
  };
  if (!Array.isArray(data.lines)) return data;

  const sorted = data.lines
    .map((l) => ({
      text: String(l.text || '').replace(/\s+/g, ' ').trim(),
      section: l.section ? String(l.section).trim() : '',
      start: Number(l.start),
      end: Number(l.end),
      words: Array.isArray(l.words) ? l.words : [],
    }))
    .filter((l) => l.text.length > 0 && Number.isFinite(l.start) && Number.isFinite(l.end))
    .sort((a, b) => a.start - b.start);

  let prevEnd = 0;
  const cleanedLines = sorted.map((line, i) => {
    const start = Number(Math.max(prevEnd, Math.min(durationSec - 0.15, Math.max(0, line.start))).toFixed(3));
    const nextStart = i < sorted.length - 1 ? Math.max(start + 0.18, sorted[i + 1].start) : durationSec;
    const rawEnd = Math.max(start + 0.18, line.end);
    const end = Number(Math.min(durationSec, nextStart, rawEnd).toFixed(3));
    prevEnd = end;

    const tokens = line.text.split(/\s+/).filter(Boolean);
    const hasAlignedWords = line.words.length === tokens.length && line.words.every((w) => Number.isFinite(Number(w.start)) && Number.isFinite(Number(w.end)));

    let words: Array<{ text: string; start: number; end: number }>;
    if (hasAlignedWords) {
      let wCursor = start;
      words = line.words.map((w, wIdx) => {
        const ws = Number(Math.max(wCursor, Math.min(end - 0.03, Number(w.start))).toFixed(3));
        const rawWe = Number(w.end);
        const we = Number(
          (wIdx === tokens.length - 1 ? end : Math.max(ws + 0.03, Math.min(end - 0.02, rawWe))).toFixed(3)
        );
        wCursor = we;
        return { text: tokens[wIdx], start: ws, end: we };
      });
    } else {
      const weights = tokens.map((tok) => approxSyllables(tok) * 1.15 + tok.replace(/[^a-zA-Z0-9]/g, '').length * 0.16);
      const totalW = weights.reduce((s, x) => s + x, 0) || 1;
      let wCursor = start;
      const span = Math.max(0.18, end - start);
      words = tokens.map((tok, wIdx) => {
        const ws = Number(wCursor.toFixed(3));
        const share = (weights[wIdx] / totalW) * span;
        const we = wIdx === tokens.length - 1 ? end : Number(Math.max(ws + 0.03, wCursor + share).toFixed(3));
        wCursor = we;
        return { text: tok, start: ws, end: we };
      });
    }

    return {
      text: line.text,
      section: line.section || undefined,
      start,
      end,
      words,
    };
  });

  return { ...data, lines: cleanedLines };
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
    verbatimTranscript
      ? `\nVerbatim vocal transcript from this exact audio:\n"""\n${verbatimTranscript}\n"""\nReconcile minor mishearings against the web-verified lyrics if provided, while strictly honoring every sung word, ad-lib, repeated hook, or skipped verse in the audio.`
      : '\nListen closely to transcribe every sung lyric line accurately, including repeated choruses, ad-libs, contractions, and vocal hooks.',
    '\nTiming precision rules (CRITICAL — broadcast karaoke grade):',
    `1. Every timestamp MUST be a decimal number in seconds strictly between 0.00 and ${durationSec.toFixed(2)}.`,
    '2. Detect real instrumental intros, interludes, drops, beats, and outros — NEVER start lyrics at 0.00 unless singing literally begins at 0.00.',
    '3. Anchor each line `start` to the EXACT millisecond the first consonant/vowel of that phrase is sung (cross-check against the 25ms vocal-band phrase windows and onset markers!).',
    '4. Anchor each line `end` to when the final sung syllable finishes decaying.',
    '5. Never overlap lines: line[i].start MUST be >= line[i-1].end.',
    '6. Break long sung lines into punchy natural rhythmic phrases (2–7 words) so lyric video timing feels tight and musical.',
    '7. Provide EXACT word-by-word `words` timestamps strictly matching the words in `line.text` — account for held notes, breaths, pauses, syncopation, and fast rap/pop syllables rather than uniform spacing!',
    '8. Do NOT drift later or earlier across verses/choruses — continuously re-anchor to the actual vocals and phrase boundaries in the audio.',
    '9. Identify the actual song title and artist if confidently recognized (`isIdentified: true` only when certain).',
  ].filter(Boolean);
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
        generation_config: {
          thinking_level: 'high',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: LYRICS_ALIGNMENT_SCHEMA,
        },
        store: false,
      })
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

    res.json({
      result: parsed,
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

    const alignPromptLines = buildAlignmentPromptLines({
      durationSec,
      fileName,
      titleHint,
      artistHint,
      languageHint,
      energySummaryText,
      verbatimTranscript,
      webVerifiedNotes,
    });

    const alignStream = await runWithRetry(() =>
      ai.interactions.create({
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
        generation_config: {
          thinking_level: 'high',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: LYRICS_ALIGNMENT_SCHEMA,
        },
        stream: true,
        store: false,
      })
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

    sendEvent('stage', {
      step: 'align',
      status: 'done',
      label: 'Precision word-level timing complete',
      progress: 98,
    });

    sendEvent('result', {
      result: parsed,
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

// Refine timing for user-edited lyrics against uploaded audio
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

    if (!file || !file.buffer) {
      res.status(400).json({ error: 'Attach the track audio to re-sync lyric timing.' });
      return;
    }
    if (!lyricsText) {
      res.status(400).json({ error: 'Provide lyrics text to align.' });
      return;
    }

    const mimeType = normalizeMimeType(req.body.mimeType || file.mimetype, fileName);
    const base64Audio = file.buffer.toString('base64');

    const interaction = await runWithRetry(() =>
      ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are a precision lyric alignment specialist. Keep the user-provided lyric lines verbatim in the exact order given, and snap every line and word start/end timestamp precisely to when each syllable is sung in the audio.',
        input: [
          {
            type: 'audio',
            data: base64Audio,
            mime_type: mimeType,
          },
          {
            type: 'text',
            text:
              `Audio duration: ${durationSec.toFixed(2)} seconds.\n` +
              `Preserve these exact lines and compute ultra-accurate [start, end] line and word timestamps inside [0, ${durationSec.toFixed(2)}]:\n\n` +
              lyricsText,
          },
        ],
        generation_config: {
          thinking_level: 'high',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: LYRICS_ALIGNMENT_SCHEMA,
        },
        store: false,
      })
    );

    const rawOutput = interaction.output_text;
    if (!rawOutput) {
      res.status(502).json({ error: 'Empty response while refining timing.' });
      return;
    }
    const parsed = postProcessAlignedResult(JSON.parse(sanitizeJsonString(rawOutput)), durationSec);
    res.json({ result: parsed });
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
