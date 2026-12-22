import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  FileAudio,
  Film,
  Globe,
  Loader2,
  MinusCircle,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { encodeAudioSliceToWav, extractAudioAndWaveform } from '../utils/audioExtract';
import { createSafeId, formatTimecode, MAX_LYRIC_LINES, normalizeLyricLines, snapLinesToAudioOnsets } from '../utils/lyrics';
import {
  consumeTranscriptionStreamResponse,
  NonSseFallbackError,
  type StreamResultEnvelope,
} from '../utils/transcribeStream';
import {
  buildAudioChunks,
  formatFetchErrorMessage,
  isNetworkFetchError,
  isRetryableHttpStatus,
  MAX_TRANSCRIBE_CHUNK_BYTES,
  mergeChunkTranscriptionLines,
  shouldUseOriginalFileForUpload,
  sliceEnergyHintsForChunk,
  type AudioChunkSpec,
  type RawAlignedLine,
} from '../utils/transcriptionPlan';
import type { LyricProject, LyricStyleConfig } from '../types/studio';
import type { StreamedLyricLine } from '../utils/songSearch';
import { classifyMediaFile, geminiAudioMime, MEDIA_FILE_ACCEPT } from '../utils/uploadMedia';
import { identifySong, providerMatchFields, saveSongMatch, type IdentifiedSong, type SongMatchInfo } from '../utils/songAgentClient';
import { type LrclibPayload } from '../utils/syncPipeline';
import { finalizeWithOfficialLyrics } from '../utils/syncEngineV3';
import { runDeepSync } from '../utils/deepSyncClient';
import { analyzeVocalOnsets, applyRevealLead, mixToMono } from '../utils/audioRefine';
import { loadSyncSettings, saveSyncEffort, setAppliedRevealLead, SYNC_SETTINGS_EVENT, type SyncEffort, type SyncSettings } from '../utils/syncSettings';
import { SyncEffortPicker } from './SyncEffortPicker';
import { describeVerification } from '../utils/songVerify';
import { describeIdentity, mergeOfficialIntoTimedLines } from '../utils/songIdentify';
import { effectiveTranscriptionModel, identifyOrder, lyricsOrder, type ApiKeyProvider, type SongProviderPrefs } from '../utils/songProviders';
import { loadLocalProviderPrefs, providerAuthHeaders, shazamSamplesFromAudioBuffer } from '../utils/providerClient';
import { SongProviderPicker } from './SongProviderPicker';
import { extractVideoContactSheets } from '../utils/videoFrameExtract';
import {
  resolveReferenceLyrics,
  type VideoLyricsDetectionResult,
} from '../utils/videoLyricsDetect';

interface ImportModalProps {
  open: boolean;
  onClose: () => void;
  defaultStyle: LyricStyleConfig;
  defaultAspectRatio: LyricProject['aspectRatio'];
  defaultTimingOffsetMs: number;
  ownerId: string;
  onProjectCreated: (project: LyricProject, mediaBlob: Blob, rawVideoFile?: File) => Promise<void>;
  /** Song / lyrics providers + transcription model (shared with the Studio's picker). */
  songProviderPrefs?: SongProviderPrefs;
  onSongProviderPrefsChange?: (next: SongProviderPrefs) => void;
  apiKeyStatus?: Partial<Record<ApiKeyProvider, boolean>> | null;
}

type AgentStepId = 'extract' | 'transcribe' | 'search' | 'align';
type AgentStepStatus = 'pending' | 'active' | 'done' | 'skipped';

interface AgentStepState {
  id: AgentStepId;
  title: string;
  detail: string;
  status: AgentStepStatus;
}

interface SearchSource {
  url: string;
  title?: string;
}

interface PendingCompletedProject {
  project: LyricProject;
  mediaBlob: Blob;
  lineCount: number;
  wordCount: number;
}

interface WordProgressState {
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

const INITIAL_WORD_PROGRESS: WordProgressState = {
  phase: 'idle',
  linesDone: 0,
  wordsDone: 0,
  estimatedTotalLines: 0,
  progressPct: 0,
  recentLines: [],
};

const SUPPORTED_HINT = 'MP3, WAV, M4A, OGG, FLAC, MP4, MOV, or WEBM';

const INITIAL_STEPS: AgentStepState[] = [
  { id: 'extract', title: 'Audio & vocal extraction', detail: '25ms vocal-band analysis', status: 'pending' },
  { id: 'transcribe', title: 'Transcribe vocals', detail: 'Verbatim sung lyric draft', status: 'pending' },
  { id: 'search', title: 'Find the song & real lyrics', detail: 'Identify the song, confirm its lyrics against the audio', status: 'pending' },
  { id: 'align', title: 'Precision word timing', detail: 'Anchor syllables to vocal onsets', status: 'pending' },
];

function formatDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export const ImportModal: React.FC<ImportModalProps> = ({
  open,
  onClose,
  defaultStyle,
  defaultAspectRatio,
  defaultTimingOffsetMs,
  ownerId,
  onProjectCreated,
  songProviderPrefs,
  onSongProviderPrefsChange,
  apiKeyStatus = null,
}) => {
  const providerPrefs = songProviderPrefs || loadLocalProviderPrefs();
  const [showProviders, setShowProviders] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const thoughtsEndRef = useRef<HTMLDivElement>(null);
  const wordSyncEndRef = useRef<HTMLDivElement>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  /** Length of the picked file (read from its metadata) for the sync time estimate; null until known. */
  const [fileDurationSec, setFileDurationSec] = useState<number | null>(null);
  /** Sync effort for this import (remembered on this device). */
  const [syncEffort, setSyncEffort] = useState<SyncEffort>(() => loadSyncSettings().syncEffort);
  const [isDragging, setIsDragging] = useState(false);
  const [titleHint, setTitleHint] = useState('');
  const [artistHint, setArtistHint] = useState('');
  const [languageHint, setLanguageHint] = useState('');
  const [existingLyrics, setExistingLyrics] = useState('');

  const [isProcessing, setIsProcessing] = useState(false);
  const [isOpening, setIsOpening] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stageLabel, setStageLabel] = useState('');
  const [steps, setSteps] = useState<AgentStepState[]>(INITIAL_STEPS);
  const [thoughtText, setThoughtText] = useState('');
  const [searchQueries, setSearchQueries] = useState<string[]>([]);
  const [searchSources, setSearchSources] = useState<SearchSource[]>([]);
  const [draftSnippet, setDraftSnippet] = useState('');
  const [draftLineCount, setDraftLineCount] = useState(0);
  const [wordProgress, setWordProgress] = useState<WordProgressState>(INITIAL_WORD_PROGRESS);
  const [pendingResult, setPendingResult] = useState<PendingCompletedProject | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [songFoundLabel, setSongFoundLabel] = useState('');
  const [videoLyricsLabel, setVideoLyricsLabel] = useState('');

  useEffect(() => {
    if (thoughtText && thoughtsEndRef.current) {
      thoughtsEndRef.current.scrollIntoView({ block: 'end' });
    }
  }, [thoughtText]);

  useEffect(() => {
    if (wordProgress.recentLines.length > 0 && wordSyncEndRef.current) {
      wordSyncEndRef.current.scrollIntoView({ block: 'end' });
    }
  }, [wordProgress.recentLines.length, wordProgress.wordsDone]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onChange = (e: Event) => {
      const d = (e as CustomEvent<SyncSettings>).detail;
      if (d?.syncEffort) setSyncEffort(d.syncEffort);
    };
    window.addEventListener(SYNC_SETTINGS_EVENT, onChange);
    return () => window.removeEventListener(SYNC_SETTINGS_EVENT, onChange);
  }, []);

  if (!open) return null;

  const chooseSyncEffort = (v: SyncEffort) => {
    setSyncEffort(v);
    saveSyncEffort(v);
  };

  const isVideoFile = selectedFile ? classifyMediaFile(selectedFile).kind === 'video' : false;

  const showAgentView = isProcessing || pendingResult !== null;

  const updateStep = (id: AgentStepId, status: AgentStepStatus, detail?: string) => {
    setSteps((prev) =>
      prev.map((s) =>
        s.id === id ? { ...s, status, ...(detail !== undefined ? { detail } : {}) } : s
      )
    );
  };

  const resetAllState = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSelectedFile(null);
    setFileDurationSec(null);
    setTitleHint('');
    setArtistHint('');
    setLanguageHint('');
    setExistingLyrics('');
    setIsProcessing(false);
    setIsOpening(false);
    setProgress(0);
    setStageLabel('');
    setSteps(INITIAL_STEPS);
    setThoughtText('');
    setSearchQueries([]);
    setSearchSources([]);
    setDraftSnippet('');
    setDraftLineCount(0);
    setWordProgress(INITIAL_WORD_PROGRESS);
    setPendingResult(null);
    setError(null);
    setSongFoundLabel('');
    setVideoLyricsLabel('');
  };

  const handleClose = () => {
    if (isOpening) return;
    if (isProcessing) {
      abortRef.current?.abort();
      abortRef.current = null;
      setIsProcessing(false);
      setStageLabel('Cancelled');
      setError('Transcription cancelled.');
      return;
    }
    resetAllState();
    onClose();
  };

  const handleCancelProcessing = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsProcessing(false);
    setProgress(0);
    setStageLabel('');
    setSteps(INITIAL_STEPS);
    setError('Transcription cancelled. You can adjust hints or start again.');
  };

  const handleOpenInStudio = async () => {
    if (!pendingResult || isOpening) return;
    setIsOpening(true);
    setError(null);
    try {
      await onProjectCreated(pendingResult.project, pendingResult.mediaBlob, undefined);
      resetAllState();
      onClose();
    } catch (err) {
      setIsOpening(false);
      setError(err instanceof Error ? err.message : 'Unable to save project.');
    }
  };

  const handleFilePick = (file: File | undefined) => {
    if (!file) return;
    const check = classifyMediaFile(file);
    if (!check.ok) {
      setSelectedFile(null);
      setError(check.error || 'That file cannot be used.');
      return;
    }
    setError(null);
    setSelectedFile(file);
    setFileDurationSec(null);
    void probeMediaDuration(file).then((d) => setFileDurationSec(d));
  };

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setError('Choose an audio or video file first.');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    setIsProcessing(true);
    setPendingResult(null);
    setError(null);
    setProgress(6);
    setStageLabel('Extracting audio & vocal-band onsets');
    setSteps(INITIAL_STEPS.map((s) => (s.id === 'extract' ? { ...s, status: 'active' } : s)));
    setThoughtText('');
    setSearchQueries([]);
    setSearchSources([]);
    setDraftSnippet('');
    setDraftLineCount(0);
    setWordProgress(INITIAL_WORD_PROGRESS);
    setSongFoundLabel('');
    setVideoLyricsLabel('');

    try {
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
              const ocrTimer = window.setTimeout(() => ocrCtrl.abort(), 22_000);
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

      if (controller.signal.aborted) return;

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
        if (controller.signal.aborted) return;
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
        if (controller.signal.aborted) return;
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
        if (controller.signal.aborted) return;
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
            linesDone: Math.max(phase === 'refining' ? 0 : prev.linesDone, linesDone),
            wordsDone: Math.max(phase === 'refining' ? 0 : prev.wordsDone, wordsDone),
            estimatedTotalLines: Math.max(prev.estimatedTotalLines, estTotal, linesDone),
            chunkDone,
            chunkTotal,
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
                headers: { Accept: 'application/json' },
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
            if (isNetworkFetchError(streamErr)) {
              if (streamAttempt === 0) {
                setStageLabel(`${partPrefix}Reconnecting to transcription service…`);
                await sleepAbortable(700);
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
        if (controller.signal.aborted) return;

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

        if (controller.signal.aborted) return;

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

      if (controller.signal.aborted) return;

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

      setWordProgress((prev) => ({
        phase: 'done',
        linesDone: cleanedLines.length,
        wordsDone: wordCount,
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
      updateStep('align', 'done', `${cleanedLines.length} lines · ${wordCount} words synced`);
      setProgress(100);
      setStageLabel('Opening in Studio…');
      setIsProcessing(false);
      abortRef.current = null;

      const mediaForStudio = isVideo ? extracted.playbackWavBlob : selectedFile;
      const completed: PendingCompletedProject = {
        project: newProject,
        mediaBlob: mediaForStudio,
        lineCount: cleanedLines.length,
        wordCount,
      };
      setPendingResult(completed);

      // Automatically open straight into the Studio so video + lyrics appear immediately
      setIsOpening(true);
      try {
        await onProjectCreated(newProject, mediaForStudio, undefined);
        resetAllState();
        onClose();
      } catch (openErr) {
        setIsOpening(false);
        setStageLabel('Ready to open in Studio');
        setError(openErr instanceof Error ? openErr.message : 'Unable to open project automatically.');
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setIsProcessing(false);
      abortRef.current = null;
      setProgress(0);
      setStageLabel('');
      setError(formatFetchErrorMessage(err, 'transcription service'));
    }
  };

  const renderStepIcon = (status: AgentStepStatus) => {
    switch (status) {
      case 'done':
        return <CheckCircle2 className="w-4 h-4 text-[var(--success)] shrink-0" />;
      case 'active':
        return <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)] shrink-0" />;
      case 'skipped':
        return <MinusCircle className="w-4 h-4 text-[var(--text-muted)] shrink-0" />;
      default:
        return <span className="w-4 h-4 rounded-full border border-[var(--border-strong)] shrink-0" />;
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-modal-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
    >
      <div className="absolute inset-0 ui-scrim" aria-hidden="true" />
      <div className="ui-dialog ui-dialog-sheet relative w-full max-w-2xl max-h-[92dvh] sm:max-h-full overflow-y-auto overscroll-contain studio-scroll max-sm:!rounded-b-none max-sm:!rounded-t-[1.75rem] text-[var(--text-primary)] pb-[env(safe-area-inset-bottom)]">
        <div className="px-4 sm:px-6 py-3.5 sm:py-5 border-b border-[var(--border-subtle)] flex items-start justify-between gap-4 sticky top-0 z-10 bg-[color-mix(in_srgb,var(--bg-surface)_92%,transparent)] backdrop-blur-xl">
          <div className="flex items-start gap-3 min-w-0">
            <span className="hidden sm:flex w-10 h-10 rounded-xl bg-[var(--accent-soft)] ring-1 ring-[color-mix(in_srgb,var(--accent)_30%,transparent)] text-[var(--accent)] items-center justify-center shrink-0" aria-hidden="true">
              {showAgentView ? <Sparkles className="w-[18px] h-[18px]" /> : <Upload className="w-[18px] h-[18px]" />}
            </span>
            <div className="min-w-0">
            <h2 id="import-modal-title" className="text-lg font-semibold tracking-[-0.015em]">
              {showAgentView ? 'AI Lyrics Sync Agent' : 'Import Audio or Video'}
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              {showAgentView
                ? pendingResult
                  ? 'Review what the agent found before opening your project.'
                  : 'Transcribing vocals, verifying lyrics on the web, and aligning word timings.'
                : 'Video files are automatically converted to audio for AI song detection and synced lyrics.'}
            </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close import dialog"
            disabled={isOpening}
            onClick={handleClose}
            className="ui-icon-btn -mr-1.5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {showAgentView ? (
          <div className="p-4 sm:p-6 space-y-5">
            {/* Overall Progress Bar */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs gap-3">
                <span className="inline-flex items-center gap-2 text-[var(--text-secondary)] truncate">
                  {pendingResult ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)] shrink-0" />
                  ) : (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)] shrink-0" />
                  )}
                  <span className="truncate">{stageLabel || 'Working…'}</span>
                </span>
                <span className="font-mono-time text-[var(--text-primary)] shrink-0">{progress}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[color-mix(in_srgb,var(--text-primary)_9%,transparent)] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[linear-gradient(90deg,color-mix(in_srgb,var(--accent)_55%,transparent),var(--accent))] shadow-[0_0_12px_color-mix(in_srgb,var(--accent)_60%,transparent)] transition-[width] duration-500 ease-out"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>

            {/* 4-Step Live Checklist */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {steps.map((step) => (
                <div
                  key={step.id}
                  className={`flex items-start gap-2.5 p-3 rounded-xl border transition-[background-color,border-color] duration-300 ${
                    step.status === 'active'
                      ? 'border-[color-mix(in_srgb,var(--accent)_45%,transparent)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-subtle)] bg-[color-mix(in_srgb,var(--text-primary)_2.5%,var(--bg-input))]'
                  }`}
                >
                  <div className="mt-0.5">{renderStepIcon(step.status)}</div>
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[var(--text-primary)] leading-tight">
                      {step.title}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5 truncate">
                      {step.detail}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Completion Summary Banner */}
            {pendingResult && (
              <div className="ui-pop p-4 rounded-xl border border-[color-mix(in_srgb,var(--success)_40%,transparent)] bg-[color-mix(in_srgb,var(--success)_8%,var(--bg-surface-raised))] flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">
                    {pendingResult.project.title}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] truncate mt-0.5">
                    {pendingResult.project.artist}
                    {(pendingResult.project.bpm ?? 0) > 0 ? ` · ${pendingResult.project.bpm} BPM` : ''}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-xs font-medium text-[var(--text-primary)] tabular-nums">
                    {pendingResult.lineCount} lines synced
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                    {pendingResult.wordCount} words timed
                  </div>
                </div>
              </div>
            )}

            {/* Live Precision Word-by-Word Timing Progress & Preview */}
            {(wordProgress.phase !== 'idle' || steps.some((s) => s.id === 'align' && s.status === 'active')) && (
              <div className="space-y-2 rounded-lg border border-[var(--accent)]/35 bg-[var(--bg-input)] p-3">
                <div className="flex items-center justify-between gap-3 text-[11px]">
                  <span className="font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5">
                    {wordProgress.phase === 'done' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)] shrink-0" />
                    ) : (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)] shrink-0" />
                    )}
                    {wordProgress.phase === 'done'
                      ? 'Precision word timing complete'
                      : wordProgress.phase === 'refining' && wordProgress.chunkTotal
                        ? `Fine-timing chunk ${wordProgress.chunkDone ?? 0}/${wordProgress.chunkTotal}`
                        : 'Live word-by-word lyric sync'}
                  </span>
                  <span className="font-mono-time text-[var(--text-secondary)] tabular-nums shrink-0">
                    {wordProgress.linesDone}
                    {wordProgress.estimatedTotalLines > 0 ? `/${wordProgress.estimatedTotalLines}` : ''} lines ·{' '}
                    {wordProgress.wordsDone} words · {wordProgress.progressPct}%
                  </span>
                </div>

                <div className="h-2 w-full rounded-full bg-[color-mix(in_srgb,var(--text-primary)_9%,transparent)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300 ease-out"
                    style={{ width: `${Math.max(wordProgress.progressPct, 3)}%` }}
                  />
                </div>

                <div
                  aria-live="polite"
                  className="max-h-36 overflow-y-auto studio-scroll space-y-1.5 pt-1"
                >
                  {wordProgress.recentLines.length > 0 ? (
                    <>
                      {wordProgress.recentLines.map((ln, idx) => (
                        <div
                          key={`${ln.start}-${idx}-${ln.text.slice(0, 12)}`}
                          className="rounded-md bg-[var(--bg-surface)] px-2.5 py-1.5 border border-[var(--border-subtle)]"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] font-mono-time mb-1">
                            <span className="truncate">{ln.section || `Line ${Math.max(1, wordProgress.linesDone - wordProgress.recentLines.length + idx + 1)}`}</span>
                            <span>
                              {formatTimecode(ln.start)} → {formatTimecode(ln.end)}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {ln.words.map((w, wi) => (
                              <span
                                key={`${wi}-${w.text}`}
                                className="inline-flex items-baseline gap-1 px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[11px] text-[var(--text-primary)]"
                              >
                                <span>{w.text}</span>
                                <span className="text-[11px] font-mono-time text-[var(--text-muted)]">
                                  {w.start.toFixed(2)}s
                                </span>
                              </span>
                            ))}
                          </div>
                        </div>
                      ))}
                      <div ref={wordSyncEndRef} />
                    </>
                  ) : (
                    <div className="text-[11px] text-[var(--text-muted)] py-1">
                      Aligning first words to the vocal track…
                    </div>
                  )}
                </div>
              </div>
            )}

            {videoLyricsLabel && (
              <div
                data-testid="import-video-lyrics-status"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-[11.5px] text-[var(--text-primary)]"
              >
                <span className="text-[var(--text-muted)]">Video scan: </span>
                {videoLyricsLabel}
              </div>
            )}

            {songFoundLabel && (
              <div
                data-testid="import-song-found"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-[11.5px] text-[var(--text-primary)]"
              >
                {songFoundLabel}
                <div className="text-xs text-[var(--text-muted)] mt-0.5">
                  {songFoundLabel.startsWith('Verified')
                    ? 'Wrong song? Fix it in the Studio with “AI: find song + sync”.'
                    : 'Know the song? Enter it in the Studio with “AI: find song + sync”.'}
                </div>
              </div>
            )}

            {/* Live Agent Thinking Stream */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                Agent thinking
              </div>
              <div
                aria-live="polite"
                className="h-24 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 text-[11px] leading-relaxed text-[var(--text-secondary)] whitespace-pre-wrap font-mono-time"
              >
                {thoughtText ? (
                  <>
                    {thoughtText}
                    <div ref={thoughtsEndRef} />
                  </>
                ) : (
                  <span className="text-[var(--text-muted)]">
                    {draftSnippet
                      ? `Heard draft (${draftLineCount} lines):\n${draftSnippet}`
                      : 'Preparing reasoning pass…'}
                  </span>
                )}
              </div>
            </div>

            {/* Live Web Search Queries & Clickable Citations */}
            {(searchQueries.length > 0 || searchSources.length > 0) && (
              <div className="space-y-2.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                  <Globe className="w-3.5 h-3.5 text-[var(--accent)]" />
                  Web verification
                </div>

                {searchQueries.length > 0 && (
                  <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                    {searchQueries.map((q) => (
                      <div
                        key={q}
                        className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]"
                      >
                        <Search className="w-3 h-3 shrink-0" />
                        <span className="truncate max-w-[180px] sm:max-w-[260px]">&ldquo;{q}&rdquo;</span>
                      </div>
                    ))}
                  </div>
                )}

                {searchSources.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-28 overflow-y-auto pr-1">
                    {searchSources.map((src) => (
                      <a
                        key={src.url}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] text-[11px] text-[var(--text-secondary)] transition-colors"
                      >
                        <span className="truncate">
                          {src.title || formatDomain(src.url)}
                        </span>
                        <ExternalLink className="w-3 h-3 shrink-0 text-[var(--text-muted)]" />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="p-3 rounded-md border border-[var(--danger)]/40 bg-[var(--danger)]/10 text-xs text-[var(--danger)]"
              >
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
              {pendingResult ? (
                <>
                  <button
                    type="button"
                    disabled={isOpening}
                    onClick={handleClose}
                    className="ui-btn ui-btn-ghost ui-btn-lg ui-btn-pill"
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    disabled={isOpening}
                    onClick={handleOpenInStudio}
                    className="ui-btn ui-btn-primary ui-btn-lg ui-btn-pill"
                  >
                    {isOpening ? 'Opening…' : 'Open in Studio'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={handleCancelProcessing}
                  className="ui-btn ui-btn-secondary ui-btn-lg ui-btn-pill"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        ) : (
          <form onSubmit={handleStart} className="p-4 sm:p-6 space-y-4">
            {/* Dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handleFilePick(e.dataTransfer.files?.[0]);
              }}
              onClick={() => inputRef.current?.click()}
              className={`group rounded-2xl border-[1.5px] border-dashed p-6 sm:p-8 text-center transition-[background-color,border-color,transform] duration-200 cursor-pointer ${
                isDragging
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] scale-[1.01]'
                  : selectedFile
                    ? 'border-[color-mix(in_srgb,var(--accent)_45%,transparent)] border-solid bg-[color-mix(in_srgb,var(--accent)_6%,var(--bg-input))]'
                    : 'border-[var(--border-strong)] bg-[color-mix(in_srgb,var(--text-primary)_2.5%,var(--bg-input))] hover:border-[color-mix(in_srgb,var(--accent)_55%,transparent)] hover:bg-[color-mix(in_srgb,var(--accent)_5%,var(--bg-input))]'
              }`}
            >
              <input
                ref={inputRef}
                type="file"
                accept={MEDIA_FILE_ACCEPT}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  const picked = e.target.files?.[0];
                  // reset so picking the same file again (e.g. after an error) fires onChange
                  e.target.value = '';
                  handleFilePick(picked);
                }}
                className="hidden"
              />
              {selectedFile ? (
                <div className="ui-pop flex items-center justify-center gap-3.5">
                  <span className="w-12 h-12 rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                    {isVideoFile ? <Film className="w-6 h-6" /> : <FileAudio className="w-6 h-6" />}
                  </span>
                  <div className="text-left min-w-0">
                    <div className="text-sm font-medium truncate max-w-[200px] sm:max-w-[340px]">{selectedFile.name}</div>
                    <div className="text-xs text-[var(--text-muted)] tabular-nums">
                      {isVideoFile ? 'Video → Audio extraction' : 'Audio file'} ·{' '}
                      {(selectedFile.size / (1024 * 1024)).toFixed(1)} MB
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2">
                  <span className="ui-empty-icon transition-transform duration-300 group-hover:-translate-y-0.5" aria-hidden="true"><Upload className="w-5 h-5" /></span>
                  <div className="text-[15px] font-semibold">Drop your song or music video here</div>
                  <div className="text-xs text-[var(--text-muted)]">{SUPPORTED_HINT}</div>
                </div>
              )}
            </div>

            {/* Song / lyrics providers + transcription model */}
            {onSongProviderPrefsChange && (
              <div className="rounded-xl border border-[var(--border-subtle)] p-2.5">
                <button
                  type="button"
                  className="text-xs font-medium text-[var(--text-secondary)] w-full text-left"
                  onClick={() => setShowProviders((v) => !v)}
                  aria-expanded={showProviders}
                >
                  {showProviders ? '▾' : '▸'} Song & lyrics providers ·{' '}
                  {providerPrefs.identify === 'auto' ? 'Auto' : providerPrefs.identify} / {providerPrefs.lyrics === 'auto' ? 'Auto' : providerPrefs.lyrics}
                </button>
                {showProviders && (
                  <div className="mt-2">
                    <SongProviderPicker prefs={providerPrefs} onChange={onSongProviderPrefsChange} keys={apiKeyStatus} disabled={isProcessing} />
                  </div>
                )}
              </div>
            )}

            {/* Optional AI guidance */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="hint-title" className="text-xs font-medium text-[var(--text-secondary)] block mb-1.5">
                  Song hint (optional)
                </label>
                <input
                  id="hint-title"
                  type="text"
                  value={titleHint}
                  onChange={(e) => setTitleHint(e.target.value)}
                  placeholder="Auto-detect"
                  className="ui-field !h-10 text-[13px]"
                />
              </div>
              <div>
                <label htmlFor="hint-artist" className="text-xs font-medium text-[var(--text-secondary)] block mb-1.5">
                  Artist hint (optional)
                </label>
                <input
                  id="hint-artist"
                  type="text"
                  value={artistHint}
                  onChange={(e) => setArtistHint(e.target.value)}
                  placeholder="Auto-detect"
                  className="ui-field !h-10 text-[13px]"
                />
              </div>
              <div>
                <label htmlFor="hint-lang" className="text-xs font-medium text-[var(--text-secondary)] block mb-1.5">
                  Language (optional)
                </label>
                <input
                  id="hint-lang"
                  type="text"
                  value={languageHint}
                  onChange={(e) => setLanguageHint(e.target.value)}
                  placeholder="Auto-detect"
                  className="ui-field !h-10 text-[13px]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="hint-lyrics" className="text-xs font-medium text-[var(--text-secondary)] block mb-1.5">
                Paste known lyrics to align (optional — leave blank for full AI transcription)
              </label>
              <textarea
                id="hint-lyrics"
                rows={3}
                value={existingLyrics}
                onChange={(e) => setExistingLyrics(e.target.value)}
                placeholder="Optional: paste exact lyrics and the AI will snap every line and word to the vocal track."
                className="ui-field !p-3 text-[13px] leading-relaxed resize-none"
              />
            </div>

            <SyncEffortPicker value={syncEffort} onChange={chooseSyncEffort} durationSec={fileDurationSec} disabled={isProcessing} />

            {error && (
              <div
                role="alert"
                className="p-3 rounded-md border border-[var(--danger)]/40 bg-[var(--danger)]/10 text-xs text-[var(--danger)]"
              >
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={handleClose}
                className="ui-btn ui-btn-ghost ui-btn-lg ui-btn-pill"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!selectedFile}
                className="ui-btn ui-btn-primary ui-btn-lg ui-btn-pill disabled:!opacity-40"
              >
                Transcribe &amp; sync lyrics
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

/** Length of an audio / video file from its metadata (no decode); null when the browser can't tell quickly. */
function probeMediaDuration(file: File): Promise<number | null> {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) return Promise.resolve(null);
  return new Promise((resolve) => {
    const el = document.createElement(file.type.startsWith('video/') ? 'video' : 'audio');
    const url = URL.createObjectURL(file);
    let done = false;
    const finish = (v: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      el.removeAttribute('src');
      URL.revokeObjectURL(url);
      resolve(v);
    };
    const timer = setTimeout(() => finish(null), 8000);
    el.preload = 'metadata';
    el.onloadedmetadata = () => finish(Number.isFinite(el.duration) && el.duration > 0 ? el.duration : null);
    el.onerror = () => finish(null);
    el.src = url;
  });
}
