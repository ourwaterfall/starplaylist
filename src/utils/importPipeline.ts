/**
 * The import pipeline (audio / video file -> synced lyric project), shared by the single-file
 * Import window and the batch upload queue (Dec 2026). Moved here unchanged from ImportModal's
 * "Transcribe & sync lyrics": extract audio (video -> audio), scan a video for on-screen lyrics,
 * identify the song + real lyrics, transcribe in chunks (stream, then direct fallback, 3 tries),
 * v3 engine, deep sync on "Most powerful", build the project. Everything the window showed while it
 * ran is reported through `hooks`; nothing here touches React state.
 *
 * Returns null when `signal` was aborted; throws on a failure.
 */
import { encodeAudioSliceToWav, extractAudioAndWaveform } from './audioExtract';
import { createSafeId, formatTimecode, MAX_LYRIC_LINES, normalizeLyricLines, snapLinesToAudioOnsets } from './lyrics';
import { consumeTranscriptionStreamResponse, NonSseFallbackError, type StreamResultEnvelope } from './transcribeStream';
import {
  buildAudioChunks,
  isNetworkFetchError,
  isRetryableHttpStatus,
  MAX_TRANSCRIBE_CHUNK_BYTES,
  mergeChunkTranscriptionLines,
  shouldUseOriginalFileForUpload,
  sliceEnergyHintsForChunk,
  type AudioChunkSpec,
  type RawAlignedLine,
} from './transcriptionPlan';
import type { LyricLine, LyricProject, LyricStyleConfig } from '../types/studio';
import type { StreamedLyricLine } from './songSearch';
import { classifyMediaFile, geminiAudioMime } from './uploadMedia';
import { identifySong, providerMatchFields, saveSongMatch, type IdentifiedSong, type SongMatchInfo } from './songAgentClient';
import { type LrclibPayload } from './syncPipeline';
import { finalizeWithOfficialLyrics } from './syncEngineV3';
import { runDeepSync } from './deepSyncClient';
import { analyzeVocalOnsets, applyRevealLead, mixToMono } from './audioRefine';
import { loadSyncSettings, setAppliedRevealLead, type SyncEffort } from './syncSettings';
import { describeVerification } from './songVerify';
import { describeIdentity, mergeOfficialIntoTimedLines } from './songIdentify';
import { effectiveTranscriptionModel, identifyOrder, lyricsOrder, type ApiKeyProvider, type SongProviderPrefs } from './songProviders';
import { providerAuthHeaders, shazamSamplesFromAudioBuffer } from './providerClient';
import { extractVideoContactSheets } from './videoFrameExtract';
import { resolveReferenceLyrics, type VideoLyricsDetectionResult } from './videoLyricsDetect';

export type AgentStepId = 'extract' | 'transcribe' | 'search' | 'align';
export type AgentStepStatus = 'pending' | 'active' | 'done' | 'skipped';

export interface SearchSource {
  url: string;
  title?: string;
}

export interface WordProgressState {
  phase: 'idle' | 'aligning' | 'refining' | 'done';
  linesDone: number;
  wordsDone: number;
  estimatedTotalLines: number;
  chunkDone?: number;
  chunkTotal?: number;
  progressPct: number;
  recentLines: StreamedLyricLine[];
  title?: string;
  artist?: string;
}

export const INITIAL_WORD_PROGRESS: WordProgressState = {
  phase: 'idle',
  linesDone: 0,
  wordsDone: 0,
  estimatedTotalLines: 0,
  progressPct: 0,
  recentLines: [],
};

export interface ImportPipelineInput {
  file: File;
  ownerId: string;
  titleHint?: string;
  artistHint?: string;
  languageHint?: string;
  /** Lyrics the user pasted (aligned instead of a full transcription). */
  existingLyrics?: string;
  syncEffort: SyncEffort;
  providerPrefs: SongProviderPrefs;
  apiKeyStatus?: Partial<Record<ApiKeyProvider, boolean>> | null;
  defaultStyle: LyricStyleConfig;
  defaultAspectRatio: LyricProject['aspectRatio'];
  defaultTimingOffsetMs: number;
  signal: AbortSignal;
}

export interface ImportPipelineHooks {
  onProgress?: (pct: number) => void;
  onStage?: (label: string) => void;
  onStep?: (id: AgentStepId, status: AgentStepStatus, detail?: string) => void;
  onSongFound?: (label: string) => void;
  onVideoLyrics?: (label: string) => void;
  onSources?: (sources: SearchSource[]) => void;
  onDraft?: (snippet: string, lineCount: number) => void;
  onThought?: (text: string) => void;
  onSearchQueries?: (queries: string[]) => void;
  onWordProgress?: (wp: WordProgressState) => void;
}

export interface ImportPipelineResult {
  project: LyricProject;
  /** What the Studio plays: the original audio file, or the extracted audio of a video. */
  mediaBlob: Blob;
  lines: LyricLine[];
  lineCount: number;
  wordCount: number;
}

export async function runImportPipeline(input: ImportPipelineInput, hooks: ImportPipelineHooks = {}): Promise<ImportPipelineResult | null> {
  const selectedFile = input.file;
  const controller = { signal: input.signal };
  const isVideoFile = classifyMediaFile(selectedFile).kind === 'video';
  const titleHint = input.titleHint ?? '';
  const artistHint = input.artistHint ?? '';
  const languageHint = input.languageHint ?? '';
  const existingLyrics = input.existingLyrics ?? '';
  const { syncEffort, providerPrefs, ownerId, defaultStyle, defaultAspectRatio, defaultTimingOffsetMs } = input;
  const apiKeyStatus = input.apiKeyStatus ?? null;

  // what the Import window drew while this ran (reported through hooks)
  let progressValue = 0;
  const setProgress = (v: number | ((prev: number) => number)) => {
    progressValue = typeof v === 'function' ? v(progressValue) : v;
    hooks.onProgress?.(progressValue);
  };
  const setStageLabel = (label: string) => hooks.onStage?.(label);
  const updateStep = (id: AgentStepId, status: AgentStepStatus, detail?: string) => hooks.onStep?.(id, status, detail);
  const setSongFoundLabel = (label: string) => hooks.onSongFound?.(label);
  const setVideoLyricsLabel = (label: string) => hooks.onVideoLyrics?.(label);
  let sources: SearchSource[] = [];
  const setSearchSources = (fn: (prev: SearchSource[]) => SearchSource[]) => {
    sources = fn(sources);
    hooks.onSources?.(sources);
  };
  let draftSnippet = '';
  let draftLineCount = 0;
  const setDraftSnippet = (s: string) => {
    draftSnippet = s;
    hooks.onDraft?.(draftSnippet, draftLineCount);
  };
  const setDraftLineCount = (fn: (prev: number) => number) => {
    draftLineCount = fn(draftLineCount);
    hooks.onDraft?.(draftSnippet, draftLineCount);
  };
  let thought = '';
  const setThoughtText = (fn: (prev: string) => string) => {
    thought = fn(thought);
    hooks.onThought?.(thought);
  };
  let queries: string[] = [];
  const setSearchQueries = (fn: (prev: string[]) => string[]) => {
    queries = fn(queries);
    hooks.onSearchQueries?.(queries);
  };
  let wordProgress: WordProgressState = INITIAL_WORD_PROGRESS;
  const setWordProgress = (fn: (prev: WordProgressState) => WordProgressState) => {
    wordProgress = fn(wordProgress);
    hooks.onWordProgress?.(wordProgress);
  };

  // For video imports with no manually pasted lyrics, sample compact 2x2 contact sheets
  // in parallel with audio extraction so on-screen lyric detection adds almost zero wait.
  const shouldScanVideoLyrics = isVideoFile && !existingLyrics.trim();
  const videoScanPromise: Promise<VideoLyricsDetectionResult | null> = shouldScanVideoLyrics
    ? (async () => {
        try {
          const sheets = await extractVideoContactSheets(selectedFile, {
            maxFrames: 24,
            signal: controller.signal,
          });
          if (controller.signal.aborted || sheets.length === 0) return null;
          const ocrCtrl = new AbortController();
          const ocrTimer = window.setTimeout(() => ocrCtrl.abort(), 14_000);
          const onAbort = () => ocrCtrl.abort();
          controller.signal.addEventListener('abort', onAbort, { once: true });
          try {
            const resp = await fetch('/api/detect-video-lyrics', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({
                frames: sheets.map((s) => ({ times: s.times, dataUrl: s.dataUrl })),
                durationSec: sheets[sheets.length - 1]?.endSec || 60,
                languageHint: languageHint.trim() || undefined,
              }),
              signal: ocrCtrl.signal,
            });
            if (!resp.ok) return null;
            const data = (await resp.json().catch(() => null)) as VideoLyricsDetectionResult | null;
            return data && typeof data === 'object' ? data : null;
          } finally {
            window.clearTimeout(ocrTimer);
            controller.signal.removeEventListener('abort', onAbort);
          }
        } catch {
          return null;
        }
      })()
    : Promise.resolve(null);

  const extracted = await extractAudioAndWaveform(selectedFile, (pct, label) => {
    setProgress(Math.round(pct * 0.22));
    setStageLabel(label);
    updateStep('extract', 'active', label);
  });

  if (controller.signal.aborted) return null;

  const phraseCount = extracted.energyHints?.vocalPhrases?.length ?? 0;
  const onsetCount = extracted.energyHints?.energyOnsets?.length ?? 0;
  updateStep(
    'extract',
    'done',
    `${formatTimecode(extracted.durationSec)} · ${phraseCount} vocal phrases · ${onsetCount} onsets`
  );
  setProgress(24);

  let videoDetection: VideoLyricsDetectionResult | null = null;
  if (shouldScanVideoLyrics) {
    setStageLabel('Checking video frames for on-screen lyrics…');
    updateStep('transcribe', 'active', 'Scanning video frames for on-screen lyrics…');
    videoDetection = await videoScanPromise;
    if (controller.signal.aborted) return null;
  }

  const resolvedRef = resolveReferenceLyrics({
    userExistingLyrics: existingLyrics,
    videoDetection,
  });
  const usingVideoLyrics = resolvedRef.source === 'video';
  const effectiveTitleHint = titleHint.trim() || videoDetection?.detectedTitle || '';
  const effectiveArtistHint = artistHint.trim() || videoDetection?.detectedArtist || '';

  if (shouldScanVideoLyrics) {
    if (usingVideoLyrics && videoDetection) {
      const lineCount = videoDetection.lines.length;
      setVideoLyricsLabel(
        `Found ${lineCount} on-screen lyric ${lineCount === 1 ? 'line' : 'lines'} in the video — using as reference and verifying against the audio.`
      );
      updateStep('transcribe', 'done', `Using ${lineCount} on-screen video lyric lines as reference`);
    } else {
      setVideoLyricsLabel('No on-screen lyrics found in the video — generating lyrics from the audio.');
      updateStep('transcribe', 'pending', 'No on-screen lyrics — transcribing from audio');
    }
  }

  // AI agent, step 1+2: identify the song (typed hints, Gemini listening, file name, web) and
  // find its real lyrics on LRCLIB, confirmed against a transcript of the audio.
  let agentFound: IdentifiedSong | null = null;
  try {
    updateStep('search', 'active', 'Listening to identify the song…');
    setStageLabel('Listening to the song, searching the web and verifying its lyrics…');
    // up to 90 s: more sung lines to search and verify with (12 kHz mono WAV ≈ 2 MB)
    const idClipEnd = Math.min(extracted.durationSec, 90);
    const idBlob = await encodeAudioSliceToWav(extracted.audioBuffer, 0, idClipEnd, 12000);
    // Stage 1 starts with Shazam: fingerprints of the whole decoded song (the audio is not sent to Shazam)
    const shazamSamples = identifyOrder(providerPrefs).includes('shazam') || lyricsOrder(providerPrefs).includes('shazam') ? await shazamSamplesFromAudioBuffer(extracted.audioBuffer) : [];
    agentFound = await identifySong({
      shazamSamples,
      providerPrefs,
      audio: idBlob,
      durationSec: idClipEnd,
      fullDurationSec: extracted.durationSec,
      fileName: selectedFile.name,
      titleHint: effectiveTitleHint || undefined,
      artistHint: effectiveArtistHint || undefined,
      languageHint: languageHint.trim() || undefined,
      // lyrics the user pasted / the video shows are searched with too
      existingLyrics: resolvedRef.lyrics || undefined,
      signal: controller.signal,
      onStage: (_stage, label) => {
        if (!label) return;
        setStageLabel(label);
        updateStep('search', 'active', label);
      },
    });
    if (controller.signal.aborted) return null;
    // "Verified: Artist – Title", "Likely: …" or "Best guess (low confidence): …" — never blank.
    const label = agentFound.identity ? describeIdentity(agentFound.identity) : describeVerification(agentFound.confirmed ? agentFound.verification : null);
    const why = agentFound.identity?.note ? ` — ${agentFound.identity.note}` : '';
    setSongFoundLabel(`${label}${why}`);
    const agentSources = agentFound.sources;
    if (agentSources.length) {
      setSearchSources((prev) => [...prev, ...agentSources.filter((u) => !prev.some((p) => p.url === u)).map((url) => ({ url }))]);
    }
    updateStep('search', agentFound.identity?.confidence === 'low' || (!agentFound.identity && !agentFound.confirmed) ? 'skipped' : 'done', label);
  } catch (idErr) {
    if (controller.signal.aborted) return null;
    console.warn('Song agent identify step skipped:', idErr);
    updateStep('search', 'skipped', `Song search failed (${idErr instanceof Error ? idErr.message.slice(0, 80) : 'error'}) — continuing from the audio`);
  }
  const agentConfirmed = Boolean(agentFound?.confirmed);
  const agentConfidence = agentFound?.identity?.confidence || (agentConfirmed ? 'verified' : 'low');
  const agentLrclib: (LrclibPayload & { id?: number; albumName?: string }) | null = agentConfirmed ? agentFound?.lrclib || null : null;
  const agentTitle = agentConfidence !== 'low' ? agentFound?.identity?.title || agentLrclib?.trackName || agentFound?.song?.title || '' : '';
  const agentArtist = agentConfidence !== 'low' ? (agentFound?.identity ? agentFound.identity.artist : agentLrclib?.artistName || agentFound?.song?.artist || '') : '';
  // Low confidence: the best guess still names the project rather than leaving it blank / a file id.
  const agentGuessTitle = agentConfidence === 'low' ? agentFound?.identity?.title || '' : '';
  const agentGuessArtist = agentConfidence === 'low' ? agentFound?.identity?.artist || '' : '';
  let streamLrclib: LrclibPayload | null = null;

  const useOriginalCompressed = shouldUseOriginalFileForUpload({
    fileName: selectedFile.name,
    fileType: selectedFile.type,
    fileSizeBytes: selectedFile.size,
    extractedWavBytes: extracted.extractedWavBlob.size,
    durationSec: extracted.durationSec,
  });

  const chunks: AudioChunkSpec[] = useOriginalCompressed
    ? [
        {
          index: 0,
          startSec: 0,
          endSec: extracted.durationSec,
          coreStartSec: 0,
          coreEndSec: extracted.durationSec,
          durationSec: extracted.durationSec,
        },
      ]
    : buildAudioChunks({
        durationSec: extracted.durationSec,
        estimatedWavBytes: extracted.extractedWavBlob.size,
        maxChunkBytes: MAX_TRANSCRIBE_CHUNK_BYTES,
      });

  const buildChunkFormPayload = (
    blob: Blob,
    mimeType: string,
    chunk: AudioChunkSpec,
    includeExistingLyrics: boolean
  ) => {
    const form = new FormData();
    const baseName = selectedFile.name.replace(/\.[^.]+$/, '');
    const ext = mimeType.includes('mp3') || mimeType.includes('mpeg')
      ? 'mp3'
      : mimeType.includes('mp4') || mimeType.includes('m4a')
        ? 'm4a'
        : mimeType.includes('ogg')
          ? 'ogg'
          : mimeType.includes('webm')
            ? 'webm'
            : 'wav';
    form.append('audio', blob, `${baseName}${chunks.length > 1 ? `_part${chunk.index + 1}` : ''}.${ext}`);
    form.append('mimeType', mimeType);
    form.append('durationSec', String(chunk.durationSec));
    form.append('fileName', selectedFile.name);
    const formTitle = effectiveTitleHint || agentTitle;
    const formArtist = effectiveArtistHint || agentArtist;
    if (formTitle) form.append('titleHint', formTitle);
    if (formArtist) form.append('artistHint', formArtist);
    if (agentLrclib?.id) form.append('lrclibId', String(agentLrclib.id));
    // Never let the sync step adopt a song name nobody verified.
    form.append('verifiedOnly', 'true');
    form.append('quality', loadSyncSettings().quality);
    // Stage 3 (last): the transcription model the user picked (falls back to Gemini without its key)
    form.append('transcriptionModel', effectiveTranscriptionModel(providerPrefs, apiKeyStatus || {}));
    if (languageHint.trim()) form.append('languageHint', languageHint.trim());
    if (includeExistingLyrics && resolvedRef.lyrics) {
      form.append('existingLyrics', resolvedRef.lyrics);
      form.append('lyricsSource', usingVideoLyrics ? 'video' : 'user');
      if (usingVideoLyrics) form.append('videoReferenceUsed', 'true');
    }
    const chunkHints =
      chunks.length > 1
        ? sliceEnergyHintsForChunk(extracted.energyHints, chunk.startSec, chunk.endSec)
        : extracted.energyHints;
    if (chunkHints) {
      form.append('energyHints', JSON.stringify(chunkHints));
    }
    return form;
  };

  const sleepAbortable = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, ms);
      controller.signal.addEventListener(
        'abort',
        () => {
          window.clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
    });

  const mapChunkProgress = (chunkIdx: number, localPct: number) => {
    const span = 72 / Math.max(1, chunks.length);
    const mapped = Math.round(24 + chunkIdx * span + (Math.max(0, Math.min(100, localPct)) / 100) * span);
    setProgress((p) => Math.max(p, Math.min(97, mapped)));
  };

  const makeSseHandler = (chunkIdx: number) => (eventName: string, data: Record<string, unknown>) => {
    const partPrefix = chunks.length > 1 ? `Part ${chunkIdx + 1}/${chunks.length}: ` : '';
    if (eventName === 'stage') {
      const step = data.step as AgentStepId | undefined;
      const status = data.status as AgentStepStatus | undefined;
      const label = typeof data.label === 'string' ? data.label : '';
      const nextProg = typeof data.progress === 'number' ? data.progress : undefined;
      if (step && status) {
        updateStep(step, status, label ? `${partPrefix}${label}` : undefined);
      }
      if (label) setStageLabel(`${partPrefix}${label}`);
      if (nextProg !== undefined) mapChunkProgress(chunkIdx, nextProg);
    } else if (eventName === 'progress') {
      const nextProg = typeof data.progress === 'number' ? data.progress : undefined;
      if (nextProg !== undefined) mapChunkProgress(chunkIdx, nextProg);
    } else if (eventName === 'draft_text') {
      if (typeof data.snippet === 'string') setDraftSnippet(data.snippet);
      if (typeof data.lineCount === 'number') setDraftLineCount((prev) => (chunkIdx === 0 ? data.lineCount as number : prev + (data.lineCount as number)));
    } else if (eventName === 'thought') {
      if (typeof data.text === 'string' && data.text.length > 0) {
        setThoughtText((prev) => `${prev}${data.text}`);
      }
    } else if (eventName === 'search_query') {
      if (typeof data.query === 'string' && data.query.trim()) {
        const q = data.query.trim();
        setSearchQueries((prev) => (prev.includes(q) ? prev : [...prev, q]));
      }
    } else if (eventName === 'search_source') {
      const src = data.source as SearchSource | undefined;
      if (src && typeof src.url === 'string' && /^https?:\/\//i.test(src.url)) {
        setSearchSources((prev) => (prev.some((p) => p.url === src.url) ? prev : [...prev, src]));
      }
    } else if (eventName === 'word_progress') {
      const phase = (data.phase as WordProgressState['phase']) || 'aligning';
      const linesDone = Number(data.linesDone) || 0;
      const wordsDone = Number(data.wordsDone) || 0;
      const estTotal = Number(data.estimatedTotalLines) || 0;
      const pct = Math.max(0, Math.min(100, Number(data.progressPct) || 0));
      const recent = Array.isArray(data.recentLines) ? (data.recentLines as StreamedLyricLine[]) : [];
      const chunkDone = typeof data.chunkDone === 'number' ? data.chunkDone : undefined;
      const chunkTotal = typeof data.chunkTotal === 'number' ? data.chunkTotal : undefined;
      setWordProgress((prev) => ({
        phase,
        linesDone: Math.max(prev.linesDone, linesDone),
        wordsDone: Math.max(prev.wordsDone, wordsDone),
        estimatedTotalLines: Math.max(prev.estimatedTotalLines, estTotal, linesDone),
        chunkDone: chunkDone ?? prev.chunkDone,
        chunkTotal: chunkTotal ?? prev.chunkTotal,
        progressPct: Math.max(prev.progressPct, pct),
        recentLines: recent.length > 0 ? recent : prev.recentLines,
        title: typeof data.title === 'string' ? data.title : prev.title,
        artist: typeof data.artist === 'string' ? data.artist : prev.artist,
      }));
      if (linesDone > 0) {
        updateStep(
          'align',
          phase === 'done' ? 'done' : 'active',
          chunkTotal && chunkDone !== undefined
            ? `${partPrefix}Refining chunk ${chunkDone}/${chunkTotal} · ${wordsDone} words`
            : `${partPrefix}${linesDone}${estTotal ? `/${estTotal}` : ''} lines · ${wordsDone} words timed`
        );
      }
    } else if (eventName === 'result') {
      if (Array.isArray(data.sources)) {
        const finalSources = (data.sources as SearchSource[]).filter(
          (s) => s && typeof s.url === 'string' && /^https?:\/\//i.test(s.url)
        );
        if (finalSources.length > 0) {
          setSearchSources((prev) => {
            const map = new Map(prev.map((s) => [s.url, s]));
            for (const s of finalSources) map.set(s.url, s);
            return Array.from(map.values());
          });
        }
      }
    }
  };

  const transcribeChunkWithFallback = async (
    blob: Blob,
    mimeType: string,
    chunk: AudioChunkSpec
  ): Promise<StreamResultEnvelope> => {
    const partPrefix = chunks.length > 1 ? `Part ${chunk.index + 1}/${chunks.length}: ` : '';
    const includeExistingLyrics = chunks.length === 1;

    const runUnaryAttempt = async (): Promise<StreamResultEnvelope> => {
      updateStep('transcribe', 'active', `${partPrefix}Transcribing & syncing via direct pass`);
      updateStep('align', 'active', `${partPrefix}Timing lyrics to vocal onsets`);
      setStageLabel(`${partPrefix}Transcribing and timing lyrics…`);
      mapChunkProgress(chunk.index, 56);

      let lastErr: unknown;
      for (let attempt = 0; attempt < 3; attempt++) {
        if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        try {
          const fallbackResp = await fetch('/api/transcribe', {
            method: 'POST',
            // the same sign-in as the stream, so the fallback uses the user's own saved AI keys too
            headers: { Accept: 'application/json', ...(await providerAuthHeaders().catch(() => ({}))) },
            body: buildChunkFormPayload(blob, mimeType, chunk, includeExistingLyrics),
            signal: controller.signal,
          });

          const fbCt = (fallbackResp.headers.get('content-type') || '').toLowerCase();
          if (fbCt.includes('text/html')) {
            throw new Error(
              'Your session returned a web page instead of the transcription API. Please refresh the page and try again.'
            );
          }

          const payload = (await fallbackResp.json().catch(() => null)) as
            | (StreamResultEnvelope & { error?: string })
            | null;

          if (!fallbackResp.ok) {
            const err = new Error(
              payload?.error || `AI transcription failed (HTTP ${fallbackResp.status}). Please try again.`
            );
            if (isRetryableHttpStatus(fallbackResp.status) && attempt < 2) {
              lastErr = err;
              setStageLabel(`${partPrefix}Retrying connection (${attempt + 2}/3)…`);
              await sleepAbortable(900 * (attempt + 1));
              continue;
            }
            throw err;
          }

          if (!payload?.result) {
            throw new Error('The transcription service returned an empty result. Please try again.');
          }

          updateStep('transcribe', 'done', `${partPrefix}Vocal transcript complete`);
          updateStep('align', 'done', `${partPrefix}Precision word-level timing complete`);
          return payload;
        } catch (err) {
          if (controller.signal.aborted) throw err;
          lastErr = err;
          if (isNetworkFetchError(err) && attempt < 2) {
            setStageLabel(`${partPrefix}Connection interrupted — retrying (${attempt + 2}/3)…`);
            await sleepAbortable(900 * (attempt + 1));
            continue;
          }
          throw err;
        }
      }
      throw lastErr;
    };

    // Attempt streaming endpoint first, falling back to unary /api/transcribe on SSE, proxy, or network fetch drops
    for (let streamAttempt = 0; streamAttempt < 2; streamAttempt++) {
      if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      try {
        const resp = await fetch('/api/transcribe-stream', {
          method: 'POST',
          headers: { Accept: 'text/event-stream, application/json', ...(await providerAuthHeaders()) },
          body: buildChunkFormPayload(blob, mimeType, chunk, includeExistingLyrics),
          signal: controller.signal,
        });

        if (!resp.ok) {
          const errCt = (resp.headers.get('content-type') || '').toLowerCase();
          if (
            resp.status === 404 ||
            resp.status === 405 ||
            resp.status === 501 ||
            isRetryableHttpStatus(resp.status) ||
            errCt.includes('text/html')
          ) {
            return await runUnaryAttempt();
          }
          const errPayload = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(errPayload.error || `AI transcription failed (HTTP ${resp.status}). Please try again.`);
        }

        return await consumeTranscriptionStreamResponse(resp, makeSseHandler(chunk.index));
      } catch (streamErr) {
        if (controller.signal.aborted) throw streamErr;
        if (streamErr instanceof NonSseFallbackError) {
          return await runUnaryAttempt();
        }
        const errMsg = streamErr instanceof Error ? streamErr.message : String(streamErr || '');
        const retryableStreamErr =
          isNetworkFetchError(streamErr) ||
          /timed? ?out|timeout|aborted|overloaded|high demand|temporar|unavailable|\b(408|429|500|502|503|504)\b/i.test(errMsg);
        if (retryableStreamErr) {
          if (streamAttempt === 0 && isNetworkFetchError(streamErr)) {
            setStageLabel(`${partPrefix}Reconnecting to transcription service…`);
            await sleepAbortable(600);
            continue;
          }
          return await runUnaryAttempt();
        }
        throw streamErr;
      }
    }

    return await runUnaryAttempt();
  };

  const chunkOutputs: Array<{ chunk: AudioChunkSpec; lines: RawAlignedLine[] }> = [];
  let bestMeta: StreamResultEnvelope['result'] | undefined;

  for (const chunk of chunks) {
    if (controller.signal.aborted) return null;

    let uploadBlob: Blob;
    let uploadMime: string;
    if (useOriginalCompressed) {
      uploadBlob = selectedFile;
      // never guess "MP3" for an empty type: an .m4a / .aac from an Android picker is not MP3
      uploadMime = geminiAudioMime(selectedFile.type, selectedFile.name) || 'audio/mpeg';
    } else if (chunks.length === 1 && extracted.extractedWavBlob.size <= MAX_TRANSCRIBE_CHUNK_BYTES) {
      uploadBlob = extracted.extractedWavBlob;
      uploadMime = 'audio/wav';
    } else {
      setStageLabel(
        chunks.length > 1
          ? `Preparing part ${chunk.index + 1} of ${chunks.length}…`
          : 'Optimizing audio for reliable upload…'
      );
      const safeRate = Math.max(
        8000,
        Math.min(16000, Math.floor((MAX_TRANSCRIBE_CHUNK_BYTES * 0.88) / Math.max(1, chunk.durationSec * 2)))
      );
      uploadBlob = await encodeAudioSliceToWav(extracted.audioBuffer, chunk.startSec, chunk.endSec, safeRate);
      uploadMime = 'audio/wav';
    }

    if (controller.signal.aborted) return null;

    const env = await transcribeChunkWithFallback(uploadBlob, uploadMime, chunk);
    if (!env?.result) {
      throw new Error('The AI stream ended without returning synced lyrics. Please try again.');
    }

    if (!bestMeta || (env.result.isIdentified && !bestMeta.isIdentified)) {
      bestMeta = env.result;
    }
    if (!streamLrclib && env.lrclib) streamLrclib = env.lrclib;
    chunkOutputs.push({
      chunk,
      lines: (env.result.lines || []) as RawAlignedLine[],
    });
  }

  if (controller.signal.aborted) return null;

  const alignedLines =
    chunkOutputs.length === 1
      ? (chunkOutputs[0].lines || []).slice(0, MAX_LYRIC_LINES)
      : mergeChunkTranscriptionLines(chunkOutputs, extracted.durationSec, MAX_LYRIC_LINES);
  // Verified song: its real words replace misheard ones (same word count only, so every word
  // keeps exactly the time the sync gave it).
  // Official lyrics (verified or likely song) correct misheard words line by line; every word
  // keeps the time the audio gave it, and no line that is not sung is added.
  const verifiedText =
    agentConfidence !== 'low' ? agentFound?.verifiedLyrics?.plainLyrics || agentFound?.officialLyrics?.text || '' : '';
  // (Dec 2026) the whole transcript is reconciled with the official lyrics in order inside the
  // v3 engine (finalizeWithOfficialLyrics); the line-by-line merge is only its fallback.

  const res = bestMeta || {};
  // AI agent, step 3+4: repair, then anchor lines on LRCLIB's human timestamps; the tempo of a
  // sped-up / nightcore / slowed upload is detected from the line times and scaled.
  // the effort picked in this window decides deep sync (Most powerful) or not (Fastest)
  const syncPrefs = { ...loadSyncSettings(), syncEffort, deepSyncOnImport: syncEffort === 'powerful' };
  // v3 engine on every import: audio-checked timing candidates, real-lyrics reconcile, polish.
  // The old onset snap below is only the fallback when v3 has nothing usable.
  let importAnalysis: ReturnType<typeof analyzeVocalOnsets> | null = null;
  try {
    importAnalysis = analyzeVocalOnsets(mixToMono(extracted.audioBuffer), extracted.audioBuffer.sampleRate);
  } catch {
    importAnalysis = null;
  }
  const withOfficial = finalizeWithOfficialLyrics(
    {
      rawLines: alignedLines,
      durationSec: extracted.durationSec,
      lrclib: agentLrclib || streamLrclib,
      referenceText: null,
      officialText: verifiedText || null,
      speedHint: (bestMeta as { playbackSpeed?: number } | undefined)?.playbackSpeed ?? null,
      analysis: importAnalysis,
      // the reveal lead is applied once, after deep sync
      revealLeadMs: syncPrefs.deepSyncOnImport ? 0 : syncPrefs.revealLeadMs,
    },
    (ls, text) => mergeOfficialIntoTimedLines(ls as Parameters<typeof mergeOfficialIntoTimedLines>[0], text)
  );
  const finalized = withOfficial.result;
  const mergedLines = withOfficial.path === 'line-merge' && verifiedText ? mergeOfficialIntoTimedLines(alignedLines, verifiedText).lines : alignedLines;
  let v3Ok = finalized.lines.length > 0;
  // Deep sync on import (Dec 2026): the same strongest pipeline as the Improve sync button -
  // every model the server / the user's keys can run, on the mix and the vocal-focus copy, the
  // official lyrics as a lyric check, per-word vote, weak-word onset snap. No key, no source or
  // a failure: the import keeps the v3 result above.
  if (v3Ok && syncPrefs.deepSyncOnImport && !controller.signal.aborted) {
    try {
      setStageLabel('Deep sync: listening with every model…');
      const deep = await runDeepSync({
        audio: extracted.extractedWavBlob.size <= MAX_TRANSCRIBE_CHUNK_BYTES ? extracted.extractedWavBlob : await encodeAudioSliceToWav(extracted.audioBuffer, 0, extracted.durationSec, Math.max(8000, Math.min(16000, Math.floor((MAX_TRANSCRIBE_CHUNK_BYTES * 0.88) / Math.max(1, extracted.durationSec * 2))))),
        audioBuffer: extracted.audioBuffer,
        durationSec: extracted.durationSec,
        fileName: selectedFile.name,
        title: effectiveTitleHint || agentTitle || '',
        artist: effectiveArtistHint || agentArtist || '',
        lrclibId: agentLrclib?.id,
        lrclib: agentLrclib || streamLrclib || null,
        referenceText: verifiedText || null,
        lines: finalized.lines,
        skipCloseUp: true,
        signal: controller.signal,
        onStage: (label) => setStageLabel(`Deep sync: ${label.charAt(0).toLowerCase()}${label.slice(1)}`),
      });
      if (deep.changed && deep.lines.length) {
        const dl = normalizeLyricLines(deep.lines, extracted.durationSec);
        finalized.lines = syncPrefs.revealLeadMs ? applyRevealLead(dl, syncPrefs.revealLeadMs, extracted.durationSec) : dl;
      } else if (syncPrefs.revealLeadMs) finalized.lines = applyRevealLead(finalized.lines, syncPrefs.revealLeadMs, extracted.durationSec);
    } catch (err) {
      if (controller.signal.aborted) throw err;
      console.warn('Deep sync on import skipped:', err instanceof Error ? err.message : String(err));
      if (syncPrefs.revealLeadMs) finalized.lines = applyRevealLead(finalized.lines, syncPrefs.revealLeadMs, extracted.durationSec);
    }
    v3Ok = finalized.lines.length > 0;
  }
  const normalizedLines = normalizeLyricLines(mergedLines, extracted.durationSec);
  const cleanedLines = v3Ok
    ? finalized.lines
    : extracted.energyHints?.energyOnsets?.length || extracted.energyHints?.vocalPhrases?.length
      ? snapLinesToAudioOnsets(
          normalizedLines,
          extracted.energyHints.energyOnsets || [],
          extracted.durationSec,
          0.12,
          extracted.energyHints.vocalPhrases
        )
      : normalizedLines;

  const wordCount = cleanedLines.reduce(
    (sum, ln) => sum + (ln.words?.length || ln.text.trim().split(/\s+/).filter(Boolean).length),
    0
  );

  const fallbackTitle = selectedFile.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  const now = Date.now();
  const isVideo = isVideoFile;

  const newProject: LyricProject = {
    id: createSafeId('proj'),
    ownerId,
    title: (effectiveTitleHint || agentTitle || res.title || agentGuessTitle || fallbackTitle || 'Untitled Track').slice(0, 160),
    artist: (effectiveArtistHint || agentArtist || res.artist || agentGuessArtist || 'Unknown Artist').slice(0, 160),
    album: (res.album || agentLrclib?.albumName || '').slice(0, 160),
    genre: (res.genre || '').slice(0, 80),
    language: (res.language || languageHint || 'English').slice(0, 64),
    mood: (res.mood || '').slice(0, 80),
    bpm: Number(res.bpm) || 0,
    durationSec: extracted.durationSec,
    sourceFileName: selectedFile.name.slice(0, 240),
    sourceType: isVideo ? 'video' : 'audio',
    hasLocalAudio: true,
    // A style with its own ratio (ilham v1 is 4:3) opens in it; otherwise the user's default.
    aspectRatio: defaultStyle.aspectRatio || defaultAspectRatio,
    timingOffsetMs: defaultTimingOffsetMs,
    lyrics: cleanedLines,
    waveformPeaks: extracted.waveformPeaks,
    style: {
      ...defaultStyle,
      animationStyle: defaultStyle.animationStyle || 'kinetic-flip',
      backdropMode: defaultStyle.backdropMode || 'solid',
    },
    createdAt: now,
    updatedAt: now,
  };

  if (v3Ok) setAppliedRevealLead(newProject.id, syncPrefs.revealLeadMs);
  if (agentFound) {
    const info: SongMatchInfo = {
      title: newProject.title,
      artist: newProject.artist,
      source: agentFound.song?.source || 'audio',
      confirmed: agentConfirmed,
      lyricScore: agentFound.lyricScore,
      lrclibId: agentLrclib?.id,
      hasSynced: Boolean(agentLrclib?.syncedLyrics),
      verifiedSource: agentConfirmed ? agentFound.verification.source : undefined,
      confidence: agentConfidence,
      note: agentFound.identity?.note,
      matchedLines: agentFound.identity?.matchedLines?.slice(0, 6),
      sources: agentFound.sources.slice(0, 8),
      officialSource: verifiedText ? agentFound.officialLyrics?.source || agentFound.verifiedLyrics?.source : undefined,
      speed: finalized.report.speed ?? null,
      anchoredLines: finalized.report.lrcAnchoredLines,
      candidates: agentFound.candidates,
      ...providerMatchFields(agentFound),
      updatedAt: Date.now(),
    };
    saveSongMatch(newProject.id, info);
  }

  const wordCountTotal = cleanedLines.reduce(
    (sum, ln) => sum + (ln.words?.length || ln.text.trim().split(/\s+/).filter(Boolean).length),
    0
  );
  setWordProgress(() => ({
    phase: 'done',
    linesDone: cleanedLines.length,
    wordsDone: wordCountTotal,
    estimatedTotalLines: cleanedLines.length,
    progressPct: 100,
    recentLines: cleanedLines.slice(-6).map((l) => ({
      text: l.text,
      section: l.section,
      start: l.start,
      end: l.end,
      words: l.words,
    })),
    title: newProject.title,
    artist: newProject.artist,
  }));
  updateStep('align', 'done', `${cleanedLines.length} lines · ${wordCountTotal} words synced`);
  setProgress(100);
  return {
    project: newProject,
    mediaBlob: isVideo ? extracted.playbackWavBlob : selectedFile,
    lines: cleanedLines,
    lineCount: cleanedLines.length,
    wordCount: wordCountTotal,
  };
}
