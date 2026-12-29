/**
 * The import pipeline (audio / video file -> synced lyric project), shared by the single-file
 * Import window and the batch upload queue (Dec 2026). Moved here unchanged from ImportModal's
 * "Transcribe & sync lyrics": extract audio (video -> audio), scan a video for on-screen lyrics,
 * identify the song + real lyrics, transcribe in chunks (stream, then direct fallback, 3 tries),
 * v3 engine, deep sync on "Powerful" / "Ultra Max", build the project. Everything the window showed while it
 * ran is reported through `hooks`; nothing here touches React state.
 *
 * Returns null when `signal` was aborted; throws on a failure.
 */
import { dropTranslationLines, songLanguage } from './lyricLanguage';
import { describePrecision, runPrecisionOnBuffer } from './precisionSync';
import { encodeAudioSliceToWav, extractAudioAndWaveform } from './audioExtract';
import { createSafeId, formatTimecode, MAX_LYRIC_LINES, normalizeLyricLines, snapLinesToAudioOnsets } from './lyrics';
import { consumeTranscriptionStreamResponse, type StreamResultEnvelope } from './transcribeStream';
import { transcribeResilient } from './transcribeRequest';
import { PART_STAGGER_MS, runPool, transcribeConcurrency, withAiSlot } from './runPool';
import { STEP_LIMITS } from './importLimits';
import { localWhisperSupported, transcribeLocally } from './localWhisper';
import { browserWorkerUrl, buildBrowserProviders, buildEnsembleAdapters, buildIsolator, transcribeStretchWithWhisper, type OfficialCandidate } from './sttClient';
import { loadSttStatus, noteSourceLimit, type SttStatusSnapshot } from './sttStatus';
import { guardedFetch } from './rateGuard';
import { STT_PROVIDER_LABEL, type SttProvider } from './sttLadder';
import { sttWindowWav } from './sttAudio';
import { diagnosticsFromError, mergeDiagnostics } from './sttDiagnostics';
import { childController, withTimeout } from './stepTimeout';
import { instantResultOk } from './instantSync';
import { droppedHeardLines, findUncoveredVocalSpans, linesFromRepair } from './lyricCoverage';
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
import { placeLrcOnClip } from './excerptAlign';
import { gatherFreeAcousticCandidates, runDeepSync, runDeepSyncUltra } from './deepSyncClient';
import type { SyncCandidate } from './improveSync';
import { finishLyricsToEnd, runAddMissingWords } from './missingWordsClient';
import { countWords, grewPastHeard, sungPartOfLyrics } from './sungSection';
import { cleanLyricLinesBrackets } from './lyricClean';
import { assessTimedLyrics, chooseVerifiedLines, cleanTimedLines, enforceOfficialWords, officialLines, readsAsOfficial } from './lyricQuality';
import { humanizeAiError, isPermanentAiError } from './aiErrors';
import { parseSyncedLrc, type LrcEntry } from './syncCore';
import { analyzeVocalOnsets, applyRevealLead, mixToMono } from './audioRefine';
import { loadSyncSettings, setAppliedRevealLead, type SyncEffort } from './syncSettings';
import { describeVerification } from './songVerify';
import { describeIdentity, mergeOfficialIntoTimedLines } from './songIdentify';
import { effectiveTranscriptionModel, geminiTranscriptionAllowed, identifyOrder, lyricsOrder, type ApiKeyProvider, type SongProviderPrefs } from './songProviders';
import { providerAuthHeaders, shazamSamplesFromAudioBuffer } from './providerClient';
import { extractVideoContactSheets } from './videoFrameExtract';
import { parseSongHintFromFileName } from './songSearch';
import {
  alignOfficialToHeard,
  hasRealWords,
  lrcToClipLines,
  makeQuality,
  officialLinesFromLrclib,
  parseLrcText,
  placeholderLines,
  plainLyricsToClipLines,
  readQualityValue,
  usableLines,
  worseQuality,
  type TranscriptQuality,
} from './transcribeRescue';
import { resolveReferenceLyrics, type VideoLyricsDetectionResult } from './videoLyricsDetect';
import { classifyFailure, failureFromAttempts, isSilent, NO_AUDIO_MESSAGE, TranscriptionFailure } from './transcribeFailure';
import { geminiGate, noteProviderFailure } from './transcribeChain';
import { runPinStage, saveAutoReview, type ReviewInfo, type SongInfo } from './pinStage';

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
  /** Id for the new project (the batch queue passes a stable one); a fresh id when not given. */
  projectId?: string;
  /** Parts transcribed at once (a retry after a rate limit asks for 1); the device default when not given. */
  partsAtOnce?: number;
  /**
   * The batch queue sets this while it has tries left: a failure that a later try can fix (rate
   * limit, busy, network) is thrown so the queue retries it, instead of being rescued with
   * lower-quality lyrics at once. The last try (and the Import window) always rescues.
   */
  deferRescueForRetry?: boolean;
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
  /** The server sent something (keepalives too): the song is alive, even with no new lines yet. */
  onAlive?: () => void;
}

export interface ImportPipelineResult {
  project: LyricProject;
  /** What the Studio plays: the original audio file, or the extracted audio of a video. */
  mediaBlob: Blob;
  lines: LyricLine[];
  lineCount: number;
  wordCount: number;
  /** Set when a fallback made the lyrics (see transcribeRescue.ts); null for a normal result. */
  quality: TranscriptQuality | null;
  /** The song as found and pinned by the last stage (pinStage.ts), when found. */
  song?: SongInfo | null;
  /** The automatic review's summary ("Auto-review: 3 fixes (…)"). */
  review?: ReviewInfo | null;
}

/** True for a title worth searching LRCLIB with (not a download-site file id like "SnapTik-dot-Tech-9c63c6…"). */
/**
 * A new project's style from the user's default style, minus "Translate lyrics" (2026-12-28): the
 * default style is a snapshot of the last edited project's style, so one song's Translate setting used
 * to switch translation on for every new upload. Translation is per song and only when the user turns
 * it on (the batch "Translate new songs" default is applied separately, browserBatch.ts).
 */
export function styleWithoutTranslate<S extends { lyricsTranslate?: unknown }>(style: S): S {
  if (!style || !('lyricsTranslate' in style)) return style;
  const { lyricsTranslate: _drop, ...rest } = style;
  void _drop;
  return rest as S;
}

export function searchableTitle(title: string | null | undefined): string {
  const t = String(title ?? '').replace(/snap ?tik|dot tech|ssstik|tiktok|download(ed)?|\b[0-9a-f]{12,}\b/gi, ' ').replace(/\s+/g, ' ').trim();
  const letters = t.replace(/[^\p{L}]/gu, '');
  return letters.length >= 3 ? t.slice(0, 120) : '';
}

/** Official synced lyrics as timed lines (only when the AI could not time any part of the song). */
export function lrcEntriesToRawLines(entries: LrcEntry[], durationSec: number): RawAlignedLine[] {
  const out: RawAlignedLine[] = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e.text || e.time >= durationSec) continue;
    const next = entries.slice(i + 1).find((x) => x.time > e.time);
    const end = Math.min(durationSec, next ? next.time : e.time + 4, e.time + 8);
    out.push({ text: e.text, start: e.time, end: Math.max(e.time + 0.3, end) });
  }
  return out;
}

export { retryWaitMs } from './transcribeRequest';

/**
 * What a song whose parts were transcribed side by side becomes (Dec 2026): parts that failed after
 * their own retries no longer fail the song while any part (or the official synced lyrics) is left.
 * Only when nothing is left is it an error, in plain words, marked permanent for a missing /
 * refused key so the batch queue does not retry it. Pure.
 */
export function settleTranscribedParts(p: { total: number; ok: number; failed: number; firstError?: unknown; syncedLrc?: string }):
  | { kind: 'parts'; note: string | null }
  | { kind: 'lrc'; note: string }
  | { kind: 'error'; error: Error & { status?: number; permanent?: boolean }; note: null } {
  if (p.ok > 0) {
    return { kind: 'parts', note: p.failed ? `${p.failed} of ${p.total} parts could not be timed by the AI; the gap repair fills their stretch` : null };
  }
  if (p.syncedLrc && p.syncedLrc.trim()) return { kind: 'lrc', note: 'The AI could not time this song right now; using the official synced lyrics' };
  const first = p.firstError;
  // (2026-12-25) never the generic "could not transcribe ... try again": no error means every
  // listener answered with no words
  const error = Object.assign(new Error(first ? humanizeAiError(first, 'The AI').message : failureFromAttempts({ errors: [] }).message), {
    status: (first as { status?: number } | undefined)?.status,
    permanent: first ? isPermanentAiError(first) || Boolean((first as { permanent?: boolean }).permanent) : false,
  });
  return { kind: 'error', error, note: null };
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
            const resp = await guardedFetch('/api/detect-video-lyrics', {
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

  // a decoder that never answers (seen on phones) fails the try so the queue retries it
  let extracted: Awaited<ReturnType<typeof extractAudioAndWaveform>>;
  try {
    extracted = await withTimeout(
      extractAudioAndWaveform(selectedFile, (pct, label) => {
        setProgress(Math.round(pct * 0.22));
        setStageLabel(label);
        updateStep('extract', 'active', label);
      }),
      STEP_LIMITS.extractMs,
      'Reading the audio'
    );
  } catch (err) {
    if (controller.signal.aborted) return null;
    // (2026-12-25) said as what it is: the audio could not be read (not "the AI could not transcribe")
    const info = classifyFailure(err, 'extract');
    if (info.reason === 'timeout') throw new TranscriptionFailure({ ...info, message: 'Reading the audio from this file took too long (the device may be busy). It will try again.' });
    throw new TranscriptionFailure(info.reason === 'unknown' ? { reason: 'extract', message: `Could not read the audio from this file: ${info.message}`, transient: false, source: 'extract' } : info);
  }

  if (controller.signal.aborted) return null;
  // a video with an empty / silent sound track has nothing to transcribe: say exactly that
  if (extracted.durationSec < 0.3 || isSilent(Array.from({ length: extracted.audioBuffer.numberOfChannels }, (_, c) => extracted.audioBuffer.getChannelData(c)))) {
    throw new TranscriptionFailure({ reason: 'no_audio', message: NO_AUDIO_MESSAGE, transient: false, source: 'extract' });
  }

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
    videoDetection = await withTimeout(videoScanPromise, STEP_LIMITS.videoScanMs, 'Video frame scan').catch(() => null);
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
  // kept for the last stage (pinStage): the song finder asks Shazam with the same fingerprints
  // (the server caches each answer, so this costs no second Shazam request)
  let pinShazamSamples: unknown[] = [];
  try {
    updateStep('search', 'active', 'Listening to identify the song…');
    setStageLabel('Listening to the song, searching the web and verifying its lyrics…');
    // up to 90 s: more sung lines to search and verify with (12 kHz mono WAV ≈ 2 MB)
    // Ultra Max listens to up to 150 s (more sung lines to identify and verify with)
    const ultra = syncEffort === 'max';
    const idClipEnd = Math.min(extracted.durationSec, ultra ? 150 : 90);
    const idBlob = await encodeAudioSliceToWav(extracted.audioBuffer, 0, idClipEnd, 12000);
    // Stage 1 starts with Shazam: fingerprints of the whole decoded song (the audio is not sent to Shazam)
    const shazamSamples =
      identifyOrder(providerPrefs).includes('shazam') || lyricsOrder(providerPrefs).includes('shazam')
        ? await withTimeout(shazamSamplesFromAudioBuffer(extracted.audioBuffer), STEP_LIMITS.shazamMs, 'Fingerprinting').catch(() => [])
        : [];
    pinShazamSamples = shazamSamples;
    // capped: a slow song search is skipped and the lyrics come from the audio instead
    const idRun = childController(controller.signal);
    agentFound = await withTimeout(identifySong({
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
      signal: idRun.ctrl.signal,
      onStage: (_stage, label) => {
        if (!label) return;
        setStageLabel(label);
        updateStep('search', 'active', label);
      },
    }), STEP_LIMITS.identifyMs * (ultra ? 2 : 1), 'Song search', () => idRun.ctrl.abort()).finally(idRun.done);
    if (controller.signal.aborted) return null;
    // Ultra Max: an unsure answer gets a second, independent identification on another part of the
    // song (the middle, where the chorus usually is); the more confident answer wins.
    const rank = (f: IdentifiedSong | null) => {
      const c = f?.identity?.confidence || (f?.confirmed ? 'verified' : 'low');
      return c === 'verified' ? 3 : c === 'likely' ? 2 : f?.identity ? 1 : 0;
    };
    if (ultra && rank(agentFound) < 3 && extracted.durationSec > 40 && !controller.signal.aborted) {
      try {
        setStageLabel('Ultra Max: double-checking the song on another part…');
        const from = Math.max(0, Math.min(extracted.durationSec - 90, extracted.durationSec * 0.35));
        const to = Math.min(extracted.durationSec, from + 120);
        const second = await withTimeout(identifySong({
          shazamSamples,
          providerPrefs,
          audio: await encodeAudioSliceToWav(extracted.audioBuffer, from, to, 12000),
          durationSec: to - from,
          fullDurationSec: extracted.durationSec,
          fileName: selectedFile.name,
          titleHint: effectiveTitleHint || agentFound?.identity?.title || undefined,
          artistHint: effectiveArtistHint || agentFound?.identity?.artist || undefined,
          languageHint: languageHint.trim() || undefined,
          existingLyrics: resolvedRef.lyrics || undefined,
          signal: controller.signal,
          onStage: (_s, label) => label && setStageLabel(`Ultra Max: ${label.charAt(0).toLowerCase()}${label.slice(1)}`),
        }), STEP_LIMITS.identifyMs, 'Second song check');
        // the second answer is from a later part: its transcript does not start at 0 s
        if (rank(second) > rank(agentFound)) agentFound = { ...second, transcript: agentFound?.transcript && rank(agentFound) > 0 ? agentFound.transcript : '' } as IdentifiedSong;
      } catch (e2) {
        console.warn('Ultra Max second song check skipped:', e2 instanceof Error ? e2.message : String(e2));
      }
    }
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
    // not a failure of the import: the lyrics still come from the audio
    updateStep('search', 'skipped', 'Could not name the song this time; the lyrics come from the audio');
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

  // No-Gemini transcription (2026-12-26): the Whisper ladder is the default ("Free models first");
  // Gemini only when the user picked it or turned its fallback on.
  // (2026-12-25) not while Gemini is known to be out of credits / without a key (transcribeChain.ts gate)
  let geminiAllowed = geminiTranscriptionAllowed(providerPrefs) && !geminiGate();
  const useWhisperLadder = providerPrefs.transcription === 'free-auto';
  const agentLr = agentFound?.lrclib || null;
  // lyrics known to be this song: the user's own, or the verified song search's
  let whisperVerified: OfficialCandidate | null = resolvedRef.lyrics
    ? { title: effectiveTitleHint, artist: effectiveArtistHint, plainLyrics: resolvedRef.lyrics }
    : agentConfidence !== 'low' && (agentFound?.verifiedLyrics?.plainLyrics || agentFound?.officialLyrics?.text || agentLrclib?.plainLyrics || agentLrclib?.syncedLyrics)
      ? {
          title: agentTitle,
          artist: agentArtist,
          plainLyrics: agentFound?.verifiedLyrics?.plainLyrics || agentFound?.officialLyrics?.text || agentLrclib?.plainLyrics || null,
          syncedLyrics: agentLrclib?.syncedLyrics || null,
          songDurationSec: Number((agentLrclib as { duration?: number } | null)?.duration) || null,
        }
      : null;
  // a guessed song's lyrics: a Whisper guide only once the heard words match them (>= 60 %)
  const whisperCandidate: OfficialCandidate | null =
    !whisperVerified && agentLr && (agentLr.plainLyrics || agentLr.syncedLyrics)
      ? { title: agentLr.trackName || agentGuessTitle, artist: agentLr.artistName || agentGuessArtist, plainLyrics: agentLr.plainLyrics || null, syncedLyrics: agentLr.syncedLyrics || null, songDurationSec: Number((agentLr as { duration?: number }).duration) || null }
      : null;
  // Song candidates for the Whisper guide (each one is used only after the >= 60 % word check):
  // the cleaned file name / typed title / the agent's guess on LRCLIB, then an LRCLIB full-text
  // search with the first heard words (LRCLIB's q= matches names, so this mostly helps when a
  // title is sung).
  type LrTrack = { trackName?: string; artistName?: string; plainLyrics?: string | null; syncedLyrics?: string | null; duration?: number };
  const toCandidate = (t: LrTrack): OfficialCandidate => ({ title: t.trackName, artist: t.artistName, plainLyrics: t.plainLyrics, syncedLyrics: t.syncedLyrics, songDurationSec: t.duration ?? null });
  const lrclibGet = async (query: string): Promise<{ track?: LrTrack | null; tracks?: LrTrack[] } | null> => {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 6000);
    try {
      const resp = await guardedFetch(`/api/lrclib?${query}`, { headers: { Accept: 'application/json' }, signal: ctrl.signal });
      return resp.ok ? ((await resp.json().catch(() => null)) as { track?: LrTrack | null; tracks?: LrTrack[] } | null) : null;
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  };
  const searchLrclibByLyrics = async (text: string): Promise<OfficialCandidate[]> => {
    const out: OfficialCandidate[] = [];
    const fileHint = parseSongHintFromFileName(selectedFile.name);
    const guessTitle = searchableTitle(effectiveTitleHint || agentTitle || agentGuessTitle || fileHint.title);
    if (guessTitle) {
      const byName = await lrclibGet(`title=${encodeURIComponent(guessTitle)}&artist=${encodeURIComponent(effectiveArtistHint || agentArtist || agentGuessArtist || fileHint.artist || '')}`);
      if (byName?.track) out.push(toCandidate(byName.track));
    }
    const byWords = await lrclibGet(`lyrics=${encodeURIComponent(text)}`);
    for (const t of byWords?.tracks || []) out.push(toCandidate(t));
    // 2026-12-26: NetEase lyric-text search + QQ / Kugou / lyrics.ovh (server, cached), ranked by
    // how much of the heard text each song's lyrics contain; the ≥ 60 % match guard still decides
    try {
      const q = new URLSearchParams({ heard: text, title: guessTitle || '', artist: effectiveArtistHint || agentArtist || agentGuessArtist || fileHint.artist || '' });
      const r = await guardedFetch(`/api/free-lyrics/search?${q.toString()}`, { headers: { Accept: 'application/json' } });
      if (r.ok) {
        const j = (await r.json()) as { lyrics?: Array<{ title: string; artist: string; durationSec?: number; synced: string | null; plain: string | null }> };
        for (const l of j.lyrics || []) out.push({ title: l.title, artist: l.artist, syncedLyrics: l.synced, plainLyrics: l.plain, songDurationSec: l.durationSec ?? null });
      }
    } catch {
      /* the LRCLIB candidates above still count */
    }
    return out;
  };
  /** Models-list status (keys, Worker models, Gemini), read once per import. */
  let sttStatusSnap: SttStatusSnapshot | null = null;
  const sttStatusOnce = async (): Promise<SttStatusSnapshot | null> => {
    if (sttStatusSnap) return sttStatusSnap;
    sttStatusSnap = await Promise.race([loadSttStatus(), new Promise<null>((r) => window.setTimeout(() => r(null), 5000))]).catch(() => null);
    return sttStatusSnap;
  };
  /** Which Whisper service made the words (label -> words), for the project's badge. */
  const sttProviderCounts = new Map<string, number>();
  // what each transcription service answered when it failed (shown on the card: sttDiagnostics.ts)
  const sttDiag: string[][] = [];
  /** Official lyrics discovered & ≥60%-verified during STT (LRCLIB / NetEase / QQ / Kugou / lyrics.ovh). */
  // set inside the part closures below; the cast stops TS narrowing it to null (it did: tsc failed)
  let whisperDiscoveredOfficial = null as OfficialCandidate | null;
  /** Timed acoustic per-model word transcripts collected during STT for downstream Deep Sync consensus. */
  const sttEnsembleWordsBySource = new Map<string, Array<{ text: string; start: number; end: number }>>();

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
    // Stage 3 (last): the transcription model the user picked ("Free models first" without its key)
    form.append('transcriptionModel', effectiveTranscriptionModel(providerPrefs, apiKeyStatus || {}));
    // Gemini transcribes only when the user turned it on (2026-12-26)
    form.append('allowGemini', geminiAllowed ? '1' : '0');
    if (languageHint.trim()) form.append('languageHint', languageHint.trim());
    if (includeExistingLyrics && resolvedRef.lyrics) {
      form.append('existingLyrics', resolvedRef.lyrics);
      form.append('lyricsSource', usingVideoLyrics ? 'video' : 'user');
      if (usingVideoLyrics) form.append('videoReferenceUsed', 'true');
    }
    const chunkHints =
      chunks.length > 1 || chunk.startSec > 0 || chunk.endSec < extracted.durationSec - 0.05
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

  // parts transcribed again to fill a gap (see the coverage repair below) are numbered from here
  const REPAIR_PART = 1000;
  const partLabel = (idx: number) => (idx >= REPAIR_PART ? 'Filling in missed lyrics: ' : chunks.length > 1 ? `Part ${idx + 1}/${chunks.length}: ` : '');
  const mapChunkProgress = (chunkIdx: number, localPct: number) => {
    const span = 72 / Math.max(1, chunks.length);
    const mapped = Math.round(24 + chunkIdx * span + (Math.max(0, Math.min(100, localPct)) / 100) * span);
    setProgress((p) => Math.max(p, Math.min(97, mapped)));
  };

  const makeSseHandler = (chunkIdx: number) => (eventName: string, data: Record<string, unknown>) => {
    const partPrefix = partLabel(chunkIdx);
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
      // the live preview shows clean lyrics too (no brackets / tags)
      const recent = Array.isArray(data.recentLines) ? cleanLyricLinesBrackets(data.recentLines as StreamedLyricLine[]) : [];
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
    const partPrefix = partLabel(chunk.index);
    const includeExistingLyrics = chunks.length === 1 && chunk.index < REPAIR_PART;
    // On-device Whisper (2026-12-23): picked in settings, or the backup when the server can't make
    // this part's lyrics (no key, quota, outage) - free, no limits, nothing leaves the device.
    const onDevice = async (): Promise<StreamResultEnvelope> => {
      setStageLabel(`${partPrefix}Making the lyrics on this device…`);
      const parsed = await transcribeLocally({
        audioBuffer: extracted.audioBuffer,
        startSec: chunk.startSec,
        endSec: chunk.endSec,
        language: languageHint,
        officialLyrics: includeExistingLyrics ? resolvedRef.lyrics || '' : '',
        title: agentTitle,
        artist: agentArtist,
        signal: controller.signal,
        size: providerPrefs.localModel,
        onProgress: (l) => {
          setStageLabel(`${partPrefix}${l}`);
        },
      });
      return { result: parsed as unknown as StreamResultEnvelope['result'] } as StreamResultEnvelope;
    };
    if (providerPrefs.transcription === 'local-whisper' && localWhisperSupported()) return await onDevice();

    // Default (2026-12-26): the free models ensemble (Gemini + Whisper on Cloudflare + the next
    // free model per window, merged by vote), ~30 s windows, the official lyrics as each window's
    // prompt; the old Whisper ladder when no ensemble model is available.
    let ladderTriedLocal = false;
    if (useWhisperLadder) {
      try {
        const local: SttProvider | null = localWhisperSupported()
          ? {
              id: 'local',
              label: STT_PROVIDER_LABEL.local,
              transcribe: async (req) => {
                ladderTriedLocal = true;
                const abs = chunk.startSec + req.windowStart;
                const parsed = await transcribeLocally({ audioBuffer: extracted.audioBuffer, startSec: abs, endSec: abs + req.durationSec, language: languageHint, signal: controller.signal, size: providerPrefs.localModel });
                const words = parsed.lines.flatMap((l) => l.words || []);
                return { model: 'local-whisper', text: words.map((w) => w.text).join(' '), words, segments: parsed.lines.map((l) => ({ text: l.text, start: l.start, end: l.end })) };
              },
            }
          : null;
        const providers = buildBrowserProviders({ fetchFn: (u, i) => guardedFetch(u, i), workerUrl: browserWorkerUrl(), groqAvailable: Boolean(apiKeyStatus?.groq), authHeaders: () => providerAuthHeaders(), local });
        // Ensemble (2026-12-26): Gemini's free models + Whisper turbo (+ the next free model) hear
        // each window side by side and vote; the Models list decides who and in which order
        const snap = await sttStatusOnce();
        const adapters = buildEnsembleAdapters({
          prefs: providerPrefs.freeSources,
          ctx: snap?.ctx || { workerModels: ['whisper-large-v3-turbo', 'whisper'] },
          fetchFn: (u, i) => guardedFetch(u, i),
          workerUrl: browserWorkerUrl(),
          geminiAllowed,
          authHeaders: () => providerAuthHeaders(),
          local,
        });
        if (!adapters.length && !providers.length) sttDiag.push(['Free models: none is on or usable here (Settings → Transcription → Models)']);
        const out = await transcribeStretchWithWhisper({
          ensemble: adapters.length ? { adapters, parallel: providerPrefs.freeSources.parallel, isolate: buildIsolator(providerPrefs.freeSources, (u, i) => guardedFetch(u, i)), onCool: noteSourceLimit } : null,
          startSec: chunk.startSec,
          endSec: chunk.endSec,
          providers,
          prepareAudio: (a, b) => sttWindowWav(extracted.audioBuffer, a, b),
          language: languageHint,
          title: effectiveTitleHint || agentTitle,
          artist: effectiveArtistHint || agentArtist,
          songSecAtClipStart: agentFound?.providers?.shazam?.songSecAtClipStart ?? null,
          speedHint: agentFound?.providers?.shazam?.speed ?? null,
          verified: includeExistingLyrics || chunk.index < REPAIR_PART ? whisperVerified : null,
          candidate: whisperCandidate,
          searchByLyrics: whisperVerified ? undefined : searchLrclibByLyrics,
          signal: controller.signal,
          onLabel: (l) => setStageLabel(`${partPrefix}${l}`),
        });
        if (out.providerLabel) sttProviderCounts.set(out.providerLabel, (sttProviderCounts.get(out.providerLabel) || 0) + out.ladder.transcript.words.length);
        if (!whisperVerified && out.official) {
          whisperVerified = out.official;
          whisperDiscoveredOfficial = out.official;
        }
        if ('memberTranscripts' in out.ladder && Array.isArray(out.ladder.memberTranscripts)) {
          const isLastChunk = chunk.index === chunks.length - 1;
          for (const mt of out.ladder.memberTranscripts) {
            if (!mt.timed || mt.source === 'gemini' || !mt.words.length) continue;
            const list = sttEnsembleWordsBySource.get(mt.source) || [];
            for (const w of mt.words) {
              const s = Math.round((w.start + chunk.startSec) * 1000) / 1000;
              const e = Math.round((w.end + chunk.startSec) * 1000) / 1000;
              const mid = (s + e) / 2;
              if (chunks.length > 1 && chunk.index < REPAIR_PART && (mid < chunk.coreStartSec || mid >= chunk.coreEndSec + (isLastChunk ? 0.5 : 0))) continue;
              if (chunk.index >= REPAIR_PART && list.some((x) => Math.abs(x.start - s) < 0.15)) continue;
              list.push({ text: w.text, start: s, end: Math.max(e, s + 0.04) });
            }
            sttEnsembleWordsBySource.set(mt.source, list);
          }
        }
        updateStep('transcribe', 'done', `${partPrefix}${out.providerLabel}: ${out.ladder.transcript.words.length} words with timestamps`);
        return { result: out.parsed as unknown as StreamResultEnvelope['result'] } as StreamResultEnvelope;
      } catch (err) {
        if (controller.signal.aborted) throw err;
        console.warn('Whisper ladder could not transcribe this part:', err instanceof Error ? err.message : String(err));
        sttDiag.push(diagnosticsFromError(err, 'Free models'));
      }
    }

    try {
    return await withAiSlot(() => transcribeResilient({
      fetch: (url, init) => guardedFetch(url, init),
      body: () => buildChunkFormPayload(blob, mimeType, chunk, includeExistingLyrics),
      authHeaders: () => providerAuthHeaders(),
      consumeStream: (resp) => consumeTranscriptionStreamResponse(resp, makeSseHandler(chunk.index)),
      signal: controller.signal,
      sleep: sleepAbortable,
      onAlive: () => hooks.onAlive?.(),
      onLabel: (l) => setStageLabel(`${partPrefix}${l}`),
      onUnaryStart: () => {
        updateStep('transcribe', 'active', `${partPrefix}Transcribing & syncing via direct pass`);
        updateStep('align', 'active', `${partPrefix}Timing lyrics to vocal onsets`);
        setStageLabel(`${partPrefix}Transcribing and timing lyrics…`);
        mapChunkProgress(chunk.index, 56);
      },
      onUnaryDone: () => {
        updateStep('transcribe', 'done', `${partPrefix}Vocal transcript complete`);
        updateStep('align', 'done', `${partPrefix}Precision word-level timing complete`);
      },
    }), { signal: controller.signal, onWait: () => hooks.onAlive?.() });
    } catch (err) {
      if (!controller.signal.aborted) sttDiag.push(diagnosticsFromError(err, 'Gemini (app server)'));
      // depleted credits / a missing or refused key: the Gemini-only steps are skipped for the next
      // songs of the batch instead of failing the same way for each (a manual Retry clears it)
      if (!controller.signal.aborted) noteProviderFailure(classifyFailure(err, 'gemini'));
      if (controller.signal.aborted || !localWhisperSupported() || ladderTriedLocal) throw err;
      console.warn('Server transcription failed; using on-device Whisper:', err instanceof Error ? err.message : String(err));
      try {
        return await onDevice();
      } catch (localErr) {
        if (!controller.signal.aborted) sttDiag.push(diagnosticsFromError(localErr, 'Whisper on this device'));
        throw localErr;
      }
    }
  };

  const chunkOutputs: Array<{ chunk: AudioChunkSpec; lines: RawAlignedLine[] }> = [];
  // how the lyrics were made when a fallback had to step in (null: the normal, full-quality path)
  let quality: TranscriptQuality | null = null;
  let bestMeta: StreamResultEnvelope['result'] | undefined;
  let lrcFallbackLines: RawAlignedLine[] | null = null;

  // Parts run side by side (2026-12-22, was one after another): about 2-3x faster on a full song.
  // A part that still fails after all its retries no longer fails the song - its stretch is left
  // uncovered and the gap repair below transcribes it again; only all parts failing is an error.
  const prepPart = async (chunk: AudioChunkSpec): Promise<{ blob: Blob; mime: string }> => {
    if (useOriginalCompressed) {
      // never guess "MP3" for an empty type: an .m4a / .aac from an Android picker is not MP3
      return { blob: selectedFile, mime: geminiAudioMime(selectedFile.type, selectedFile.name) || 'audio/mpeg' };
    }
    if (chunks.length === 1 && extracted.extractedWavBlob.size <= MAX_TRANSCRIBE_CHUNK_BYTES) return { blob: extracted.extractedWavBlob, mime: 'audio/wav' };
    const safeRate = Math.max(8000, Math.min(16000, Math.floor((MAX_TRANSCRIBE_CHUNK_BYTES * 0.88) / Math.max(1, chunk.durationSec * 2))));
    return { blob: await encodeAudioSliceToWav(extracted.audioBuffer, chunk.startSec, chunk.endSec, safeRate), mime: 'audio/wav' };
  };
  // Instant sync (2026-12-22): only when the song is VERIFIED (`agentConfirmed`), so unconfirmed
  // 'likely' guesses always listen with the multi-model ensemble first and cross-check word by word.
  let instantLines: RawAlignedLine[] | null = null;
  const instantText = agentConfirmed ? agentFound?.verifiedLyrics?.plainLyrics || agentFound?.officialLyrics?.text || '' : '';
  // Verified lyrics first, at every effort (2026-12-24, the user: "when found verified lyrics it uses
  // that instead of generating its own lyrics and guessing"; Ultra Max used to skip this and
  // re-transcribe). A placeholder listen ("[Music]") no longer hides the part that is sung: the
  // whole lyrics are used when the audio is the whole song (sped-up / slowed edits included).
  // (2026-12-26) instant sync is a Gemini word pass: with Gemini off the verified lyrics guide the
  // Whisper ladder instead (official words, Whisper timing)
  if (instantText && !resolvedRef.lyrics && geminiAllowed && !controller.signal.aborted) {
    const heardAll = extracted.durationSec <= 92; // the agent listened to the first 90 s
    const lrcDur = Number(agentFound?.lrclib?.duration) || 0;
    const choice = chooseVerifiedLines({
      official: instantText,
      heard: heardAll ? agentFound?.transcript || '' : '',
      durationSec: extracted.durationSec,
      officialDurationSec: lrcDur || null,
      syncedLyrics: agentLrclib?.syncedLyrics || null,
      songSecAtClipStart: agentFound?.providers?.shazam?.songSecAtClipStart ?? null,
      speedHint: agentFound?.providers?.shazam?.speed ?? null,
    });
    const sectionLines = choice ? choice.lines : [];
    if (sectionLines.length >= 2) {
      try {
        setStageLabel(`Song found: syncing its ${sectionLines.length} lines to your audio…`);
        updateStep('transcribe', 'active', `Using the real lyrics (${sectionLines.length} lines)`);
        updateStep('align', 'active', 'Timing every word to the vocals');
        const rate = Math.max(8000, Math.min(16000, Math.floor((MAX_TRANSCRIBE_CHUNK_BYTES * 0.88) / Math.max(1, extracted.durationSec * 2))));
        const audio = extracted.extractedWavBlob.size <= MAX_TRANSCRIBE_CHUNK_BYTES ? extracted.extractedWavBlob : await encodeAudioSliceToWav(extracted.audioBuffer, 0, extracted.durationSec, rate);
        const form = new FormData();
        form.append('audio', audio, `${selectedFile.name.replace(/\.[^.]+$/, '')}.wav`);
        form.append('mimeType', 'audio/wav');
        form.append('lyricsText', sectionLines.join('\n'));
        form.append('durationSec', String(extracted.durationSec));
        form.append('fileName', selectedFile.name);
        form.append('quality', syncEffort !== 'fastest' ? 'precise' : 'fast');
        if (agentTitle) form.append('titleHint', agentTitle);
        if (agentArtist) form.append('artistHint', agentArtist);
        if (agentLrclib?.id) form.append('lrclibId', String(agentLrclib.id));
        const watchdog = new AbortController();
        const timer = window.setTimeout(() => watchdog.abort(), 200_000);
        const onAbort = () => watchdog.abort();
        controller.signal.addEventListener('abort', onAbort, { once: true });
        try {
          const resp = await guardedFetch('/api/refine-timing', { method: 'POST', headers: { Accept: 'application/json', ...(await providerAuthHeaders().catch(() => ({}))) }, body: form, signal: watchdog.signal });
          const data = (await resp.json().catch(() => null)) as { code?: string; result?: { lines?: RawAlignedLine[] }; lrclib?: LrclibPayload | null } | null;
          if (resp.status === 402 || data?.code === 'billing') {
            geminiAllowed = false;
            // remembered for the next songs of the batch too (a manual Retry clears it)
            noteProviderFailure(classifyFailure(Object.assign(new Error('billing'), { status: 402, code: 'billing' }), 'instant-sync'));
            console.info('Instant Gemini sync unavailable (credits depleted); continuing with free transcription.');
          } else {
            const gotRaw = (data?.result?.lines || []) as RawAlignedLine[];
            // the official words exactly, on the timing the audio gave (never the model's spelling)
            const enforcedGot = gotRaw.length ? enforceOfficialWords(gotRaw as Parameters<typeof enforceOfficialWords>[0], sectionLines, extracted.durationSec) : null;
            const got = (enforcedGot ? enforcedGot.lines : gotRaw) as RawAlignedLine[];
            if (resp.ok && instantResultOk(got, sectionLines.length, extracted.durationSec) && assessTimedLyrics(got as Parameters<typeof assessTimedLyrics>[0], { durationSec: extracted.durationSec }).ok) {
              instantLines = got;
              bestMeta = { title: agentTitle || undefined, artist: agentArtist || undefined, isIdentified: true, lines: got } as StreamResultEnvelope['result'];
              if (data?.lrclib) streamLrclib = data.lrclib;
              updateStep('transcribe', 'done', `Real lyrics: ${sectionLines.length} lines`);
              updateStep('align', 'done', 'Every word timed to the vocals');
            } else console.warn('Instant sync did not check out; transcribing instead.');
          }
        } finally {
          window.clearTimeout(timer);
          controller.signal.removeEventListener('abort', onAbort);
        }
      } catch (err) {
        if (controller.signal.aborted) return null;
        console.warn('Instant sync skipped:', err instanceof Error ? err.message : String(err));
      }
    }
  }
  // the project around a set of lines (shared by the normal end and the empty-timeline rescue)
  const buildProject = (lines: LyricLine[]): LyricProject => {
    const meta = bestMeta || {};
    const fallbackTitle = selectedFile.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    const now = Date.now();
    return {
      id: input.projectId || createSafeId('proj'),
      ownerId,
      title: (effectiveTitleHint || agentTitle || meta.title || agentGuessTitle || fallbackTitle || 'Untitled Track').slice(0, 160),
      artist: (effectiveArtistHint || agentArtist || meta.artist || agentGuessArtist || 'Unknown Artist').slice(0, 160),
      album: (meta.album || agentLrclib?.albumName || '').slice(0, 160),
      genre: (meta.genre || '').slice(0, 80),
      language: (meta.language || languageHint || 'English').slice(0, 64),
      mood: (meta.mood || '').slice(0, 80),
      bpm: Number(meta.bpm) || 0,
      durationSec: extracted.durationSec,
      sourceFileName: selectedFile.name.slice(0, 240),
      sourceType: isVideoFile ? 'video' : 'audio',
      hasLocalAudio: true,
      // A style with its own ratio (ilham v1 is 4:3) opens in it; otherwise the user's default.
      aspectRatio: defaultStyle.aspectRatio || defaultAspectRatio,
      timingOffsetMs: defaultTimingOffsetMs,
      lyrics: lines,
      waveformPeaks: extracted.waveformPeaks,
      style: {
        ...styleWithoutTranslate(defaultStyle),
        animationStyle: defaultStyle.animationStyle || 'kinetic-flip',
        backdropMode: defaultStyle.backdropMode || 'solid',
      },
      createdAt: now,
      updatedAt: now,
    };
  };
  if (!instantLines) {
    if (chunks.length > 1) setStageLabel(`Transcribing ${chunks.length} parts at once…`);
    const partResults = await runPool(
      chunks.map((chunk) => async () => {
        if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const { blob, mime } = await prepPart(chunk);
        const env = await transcribeChunkWithFallback(blob, mime, chunk);
        if (!env?.result) throw new Error('The AI stream ended without returning synced lyrics.');
        return { chunk, env };
      }),
      input.partsAtOnce ?? transcribeConcurrency(),
      { staggerMs: PART_STAGGER_MS }
    );
    if (controller.signal.aborted) return null;
    for (const r of partResults) {
      if (r.status !== 'fulfilled') continue;
      const { chunk, env } = r.value;
      if (!env.result) continue;
      if (!bestMeta || (env.result.isIdentified && !bestMeta.isIdentified)) bestMeta = env.result;
      if (!streamLrclib && env.lrclib) streamLrclib = env.lrclib;
      const partQuality = readQualityValue((env.result as { syncMeta?: { rescue?: unknown } }).syncMeta?.rescue ?? (env as { rescue?: unknown }).rescue);
      if (partQuality) {
        console.warn(`Part ${chunk.index + 1}: lyrics from the fallback "${partQuality.source}" (${partQuality.reason || 'no reason given'})`);
        quality = worseQuality(quality, partQuality);
      }
      chunkOutputs.push({ chunk, lines: cleanTimedLines((env.result.lines || []) as Array<RawAlignedLine & { text?: string }>) as RawAlignedLine[] });
    }
    // Lyric quality gate (2026-12-24): parts that came back as "[Music]" / one line of junk / far too
    // few words for the audio are not lyrics. They no longer count as a transcript, so the free
    // models (and then the official synced lyrics) take over instead of a one-line "[music]" result.
    let junkOutputs: typeof chunkOutputs = [];
    if (chunkOutputs.length && !assessTimedLyrics(chunkOutputs.flatMap((c) => c.lines) as Parameters<typeof assessTimedLyrics>[0], { durationSec: extracted.durationSec }).ok) {
      console.warn('The transcript was not real lyrics (only tags / too few words); asking the free models.');
      // a copy (2026-12-25): this used to alias the list, so emptying chunkOutputs emptied it too and
      // the "[Music]" answer was lost, ending in "The AI could not transcribe this song"
      junkOutputs = chunkOutputs.slice();
      chunkOutputs.length = 0;
    }
    if (!chunkOutputs.length && !controller.signal.aborted) {
      // Last resort (2026-12-23): the Gemini sync gave nothing back, so the free listeners
      // (Groq / ElevenLabs / Deepgram / AssemblyAI / OVH Whisper, the lyric agent, on-device
      // Whisper) hear the whole song and their words become the lyrics.
      try {
        setStageLabel('Gemini did not answer: the free models are listening to the whole song…');
        const free = await withTimeout(
          runAddMissingWords({
            lines: [],
            audioBuffer: extracted.audioBuffer,
            durationSec: extracted.durationSec,
            vocalPhrases: extracted.energyHints?.vocalPhrases,
            fileName: selectedFile.name,
            title: agentTitle,
            artist: agentArtist,
            language: languageHint.trim() || undefined,
            mode: 'full',
            retries: 1,
            signal: controller.signal,
            onStage: (label) => {
              setStageLabel(`Free models: ${label.charAt(0).toLowerCase()}${label.slice(1)}`);
              hooks.onAlive?.();
            },
          }),
          STEP_LIMITS.fillMissingMs,
          'Free models'
        );
        const freeLines = cleanTimedLines(free.lines.map((l) => ({ text: l.text, start: l.start, end: l.end, words: l.words })));
        if (free.wordsAdded && assessTimedLyrics(freeLines, { durationSec: extracted.durationSec }).ok) chunkOutputs.push({ chunk: chunks[0], lines: freeLines as RawAlignedLine[] });
        else if (free.wordsAdded && freeLines.length) junkOutputs.push({ chunk: chunks[0], lines: freeLines as RawAlignedLine[] });
      } catch (err) {
        if (controller.signal.aborted) return null;
        console.warn('Free models backup failed:', err instanceof Error ? err.message : String(err));
      }
    }
    const failedParts = partResults.filter((r) => r.status === 'rejected').length;
    const firstPartError = (partResults.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined)?.reason;
    if (firstPartError) console.warn('Transcription part failed:', firstPartError instanceof Error ? firstPartError.message : String(firstPartError));
    const junkError = new Error('The AI could not hear real lyrics in this audio (it only returned tags like [Music]). Try Find song + sync with the song name, or paste the lyrics.');
    const outcome = settleTranscribedParts({
      total: chunks.length,
      ok: chunkOutputs.length,
      failed: failedParts,
      firstError: firstPartError,
      syncedLrc: (agentLrclib || streamLrclib)?.syncedLyrics || '',
    });
    // Rescue ladder on this device (2026-12-26): instead of failing the song, use what was heard,
    // then the song's LRCLIB lyrics fitted to the clip, then an editable timeline to fill in.
    const rescueOnClient = async (why: unknown): Promise<{ lines: RawAlignedLine[]; quality: TranscriptQuality } | null> => {
      const h = why ? humanizeAiError(why) : null;
      const reason = h ? `${h.code}: ${why instanceof Error ? why.message : String(why)}`.slice(0, 200) : 'no usable lyrics in the answer';
      console.warn(`Transcription rescue on the device (reason: ${reason})`);
      if (h && input.deferRescueForRetry && h.retryable) return null; // the batch queue tries again first
      const setupProblem = h && (h.code === 'no_key' || h.code === 'bad_key' || h.code === 'billing');
      const phrases = extracted.energyHints?.vocalPhrases;
      const dur = extracted.durationSec;
      // a. whatever real words the AI did give (tags-only lines dropped)
      const heard = usableLines(junkOutputs.flatMap((c) => c.lines).map((l) => ({ text: String(l.text || ''), start: Number(l.start), end: Number(l.end), words: (l as { words?: Array<{ text: string; start: number; end: number }> }).words })), dur);
      if (heard.length) return { lines: heard as RawAlignedLine[], quality: makeQuality('partial', reason) };
      // b. synced lyrics of the song (found by the song search or the server)
      const lrcTrack = agentLrclib || streamLrclib || (agentConfidence !== 'low' ? agentFound?.lrclib || null : null);
      if (lrcTrack?.syncedLyrics) {
        const fit = lrcToClipLines(parseLrcText(lrcTrack.syncedLyrics), dur, (lrcTrack as { duration?: number }).duration ?? null, phrases);
        if (fit) return { lines: fit.lines as RawAlignedLine[], quality: makeQuality(fit.how === 'scaled' ? 'lrclib-synced' : 'lrclib-plain', reason) };
      }
      // c. official plain lyrics of a likely / verified song
      const plain = agentConfidence !== 'low' ? agentFound?.verifiedLyrics?.plainLyrics || agentFound?.officialLyrics?.text || lrcTrack?.plainLyrics || '' : '';
      if (plain) {
        const ls = plainLyricsToClipLines(plain, dur, phrases);
        if (ls.length) return { lines: ls as RawAlignedLine[], quality: makeQuality('lrclib-plain', reason) };
      }
      // d. one LRCLIB search by the best name we have (typed hint, the agent's guess, the file name)
      const guessTitle = searchableTitle(effectiveTitleHint || agentTitle || agentGuessTitle || parseSongHintFromFileName(selectedFile.name).title);
      if (guessTitle && !controller.signal.aborted) {
        try {
          const guessArtist = effectiveArtistHint || agentArtist || agentGuessArtist || parseSongHintFromFileName(selectedFile.name).artist || '';
          const ctrl = new AbortController();
          const timer = window.setTimeout(() => ctrl.abort(), 5000);
          const resp = await guardedFetch(`/api/lrclib?title=${encodeURIComponent(guessTitle)}&artist=${encodeURIComponent(guessArtist)}`, { headers: { Accept: 'application/json' }, signal: ctrl.signal }).finally(() => window.clearTimeout(timer));
          const track = resp.ok ? ((await resp.json().catch(() => null)) as { track?: { syncedLyrics?: string | null; plainLyrics?: string | null; duration?: number; trackName?: string } | null } | null)?.track : null;
          if (track?.syncedLyrics) {
            const fit = lrcToClipLines(parseLrcText(track.syncedLyrics), dur, track.duration ?? null, phrases);
            if (fit) return { lines: fit.lines as RawAlignedLine[], quality: makeQuality(fit.how === 'scaled' ? 'lrclib-synced' : 'lrclib-plain', reason, `The AI could not transcribe this audio; lyrics of "${track.trackName || guessTitle}" from LRCLIB were fitted to it. Check they are the right song.`) };
          }
          if (track?.plainLyrics) {
            const ls = plainLyricsToClipLines(track.plainLyrics, dur, phrases);
            if (ls.length) return { lines: ls as RawAlignedLine[], quality: makeQuality('lrclib-plain', reason) };
          }
        } catch {
          /* no lookup: the placeholder below */
        }
      }
      // e. an editable timeline (never for a setup problem: that needs fixing, not hiding)
      if (setupProblem) return null;
      return { lines: placeholderLines(dur, phrases) as RawAlignedLine[], quality: makeQuality('placeholder', reason) };
    };
    let rescued: { lines: RawAlignedLine[]; quality: TranscriptQuality } | null = null;
    const tried = mergeDiagnostics(sttDiag);
    const withTried = (e: Error): Error => {
      if (tried.length && !/ Tried: /.test(e.message)) e.message = `${e.message} Tried: ${tried.join('; ')}`.slice(0, 900);
      return e;
    };
    if (outcome.kind === 'error' || (!chunkOutputs.length && junkOutputs.length && !(agentLrclib || streamLrclib)?.syncedLyrics)) {
      rescued = await rescueOnClient(firstPartError);
      if (controller.signal.aborted) return null;
      if (!rescued) throw withTried(outcome.kind === 'error' ? outcome.error : junkError);
    } else if (outcome.kind === 'lrc') {
      // (Dec 2026) placed where the clip IS in the song (Shazam's position, or the words heard while
      // finding the song), not from the song's start: a mid-song clip used to get the intro's lines
      let fbAnalysis: ReturnType<typeof analyzeVocalOnsets> | null = null;
      try {
        fbAnalysis = analyzeVocalOnsets(mixToMono(extracted.audioBuffer), extracted.audioBuffer.sampleRate);
      } catch {
        fbAnalysis = null;
      }
      const placed = placeLrcOnClip({
        entries: parseSyncedLrc((agentLrclib || streamLrclib)?.syncedLyrics || ''),
        durationSec: extracted.durationSec,
        songSecAtClipStart: agentFound?.providers?.shazam?.songSecAtClipStart ?? null,
        speed: agentFound?.providers?.shazam?.speed ?? null,
        heardText: agentFound?.transcript || '',
        analysis: fbAnalysis,
      });
      if (!placed) {
        rescued = await rescueOnClient(firstPartError);
        if (controller.signal.aborted) return null;
        if (!rescued) {
          const err = settleTranscribedParts({ total: chunks.length, ok: 0, failed: chunks.length, firstError: firstPartError });
          if (err.kind === 'error') throw withTried(err.error);
        }
      } else {
        lrcFallbackLines = placed.lines as RawAlignedLine[];
        quality = worseQuality(quality, { ...makeQuality('lrclib-synced', firstPartError ? String((firstPartError as Error)?.message || firstPartError).slice(0, 200) : 'transcript was not lyrics'), ...(tried.length ? { tried } : {}) });
        console.info(`Official synced lyrics placed on the clip (${placed.how}).`);
      }
    }
    if (rescued) {
      if (tried.length) rescued.quality = { ...rescued.quality, tried };
      quality = worseQuality(quality, rescued.quality);
      console.warn(`Lyrics made by the fallback "${rescued.quality.source}": ${rescued.quality.note}`);
      updateStep('align', 'active', rescued.quality.note);
      if (rescued.quality.level === 'placeholder') {
        // Nothing heard (2026-12-27): before giving an empty timeline, find the song for sure
        // (Shazam, file name, lyric search) and place its synced official lyrics on the clip by
        // Shazam's position - "if the AI can't transcribe it, time the lyrics from the song".
        try {
          setStageLabel('No words heard: looking the song up to time its official lyrics…');
          const pin = await withTimeout(
            runPinStage({
              fetchFn: (url, init) => guardedFetch(url, init),
              lines: [],
              heardLines: [],
              heardText: agentFound?.transcript || '',
              durationSec: extracted.durationSec,
              fileName: selectedFile.name,
              titleHint: effectiveTitleHint || undefined,
              artistHint: effectiveArtistHint || undefined,
              shazamSamples: pinShazamSamples,
              pipelineSong: agentTitle ? { title: agentTitle, artist: agentArtist, confidence: agentConfidence === 'verified' ? 0.9 : 0.65 } : null,
              analysis: (() => {
                try {
                  return analyzeVocalOnsets(mixToMono(extracted.audioBuffer), extracted.audioBuffer.sampleRate);
                } catch {
                  return null;
                }
              })(),
              parseFileName: parseSongHintFromFileName,
              newId: () => createSafeId('line'),
              signal: controller.signal,
              onStage: (label) => {
                setStageLabel(label);
                hooks.onAlive?.();
              },
            }),
            STEP_LIMITS.identifyMs,
            'Song check'
          );
          if (pin.song?.pinned && pin.lines.length) {
            const q2: TranscriptQuality = { ...rescued.quality, level: 'lrclib', source: 'lrclib-synced', note: `Official lyrics from ${pin.song.lyricsSource}, timed from the song's synced lyrics (no words were heard)` };
            const built = buildProject(pin.lines);
            const project: LyricProject = { ...built, title: pin.song.title.slice(0, 160), artist: (pin.song.artist || built.artist).slice(0, 160), transcriptQuality: q2 };
            saveAutoReview(project.id, { note: pin.review.note, count: pin.review.count, song: pin.song, before: [], savedAt: Date.now(), status: pin.status });
            const wc = pin.lines.reduce((n, l) => n + l.words.length, 0);
            console.info(`Song pin (nothing heard): ${pin.song.artist} – ${pin.song.title}, ${pin.lines.length} lines from ${pin.song.lyricsSource} (${pin.song.pinned}); ${pin.review.note}`);
            updateStep('align', 'done', `${pin.lines.length} lines · ${wc} words from the official lyrics`);
            setProgress(100);
            return { project, mediaBlob: isVideoFile ? extracted.playbackWavBlob : selectedFile, lines: pin.lines, lineCount: pin.lines.length, wordCount: wc, quality: q2, song: pin.song, review: pin.review };
          }
        } catch (err) {
          if (controller.signal.aborted) throw err;
          console.warn('Song pin (nothing heard) skipped:', err instanceof Error ? err.message : String(err));
        }
        // nothing to sync: an editable timeline, saved as a project with an "Add lyrics" badge
        const ph = normalizeLyricLines(rescued.lines as Parameters<typeof normalizeLyricLines>[0], extracted.durationSec);
        const project = { ...buildProject(ph), transcriptQuality: rescued.quality };
        updateStep('align', 'done', 'No lyrics found: an empty timeline is ready to fill in');
        setProgress(100);
        return { project, mediaBlob: isVideoFile ? extracted.playbackWavBlob : selectedFile, lines: ph, lineCount: ph.length, wordCount: 0, quality: rescued.quality };
      }
      lrcFallbackLines = rescued.lines;
    }
    if (outcome.note) {
      console.warn(outcome.note);
      updateStep('align', 'active', outcome.note);
    }
  }

  if (controller.signal.aborted) return null;

  let alignedLines = instantLines
    ? instantLines.slice(0, MAX_LYRIC_LINES)
    : lrcFallbackLines
      ? lrcFallbackLines.slice(0, MAX_LYRIC_LINES)
      : chunkOutputs.length === 1
      ? (chunkOutputs[0].lines || []).slice(0, MAX_LYRIC_LINES)
      : mergeChunkTranscriptionLines(chunkOutputs, extracted.durationSec, MAX_LYRIC_LINES);

  // Coverage repair (2026-12-22, the user: "near the end it stops the lyrics ... a lot of missing
  // lyrics"): where the audio clearly has singing but no line was returned - most often the end of
  // the song or a line lost at a split - that stretch alone is transcribed again and what it hears
  // is added. A failed repair never fails the import.
  const gapSpans = findUncoveredVocalSpans(alignedLines, extracted.energyHints?.vocalPhrases, extracted.durationSec, {
    maxSpans: syncEffort === 'max' ? 16 : syncEffort === 'powerful' ? 10 : 6,
  });
  if (gapSpans.length) setStageLabel(`Filling in missed lyrics (${gapSpans.length} ${gapSpans.length === 1 ? 'stretch' : 'stretches'})…`);
  const repairs = await runPool(
    gapSpans.map((span, k) => async () => {
      const spec: AudioChunkSpec = {
        index: REPAIR_PART + k,
        startSec: Number(span.start.toFixed(3)),
        endSec: Number(span.end.toFixed(3)),
        coreStartSec: Number(span.start.toFixed(3)),
        coreEndSec: Number(span.end.toFixed(3)),
        durationSec: Number((span.end - span.start).toFixed(3)),
      };
      const rate = Math.max(8000, Math.min(16000, Math.floor((MAX_TRANSCRIBE_CHUNK_BYTES * 0.88) / Math.max(1, spec.durationSec * 2))));
      const blob = await encodeAudioSliceToWav(extracted.audioBuffer, spec.startSec, spec.endSec, rate);
      const env = await transcribeChunkWithFallback(blob, 'audio/wav', spec);
      return { span, lines: (env?.result?.lines || []) as RawAlignedLine[] };
    }),
    transcribeConcurrency(),
    { staggerMs: PART_STAGGER_MS }
  );
  if (controller.signal.aborted) return null;
  for (const r of repairs) {
    if (r.status !== 'fulfilled') {
      console.warn('Gap repair skipped:', r.reason instanceof Error ? r.reason.message : String(r.reason));
      continue;
    }
    const found = linesFromRepair(r.value.lines, r.value.span, alignedLines.map((l) => ({ text: String(l.text || ''), start: Number(l.start), end: Number(l.end) })), extracted.durationSec);
    if (found.length) alignedLines = [...alignedLines, ...found].sort((a, b) => Number(a.start) - Number(b.start)).slice(0, MAX_LYRIC_LINES);
  }
  // Low-confidence song, but LRCLIB lyrics came back for it (2026-12-26): cross-check them with what
  // was heard. When most heard words match, the official words go onto the heard timing (audio-based
  // times kept); a weak match means another song, and the heard words stay.
  if (agentConfidence === 'low' && !instantLines && !lrcFallbackLines && alignedLines.length) {
    const crossTrack = streamLrclib || agentFound?.lrclib || null;
    const official = officialLinesFromLrclib(crossTrack);
    if (official.length >= 2) {
      const heardForCheck = alignedLines.map((l) => ({ text: String(l.text || ''), start: Number(l.start), end: Number(l.end), words: (l as { words?: Array<{ text: string; start: number; end: number }> }).words }));
      const cross = alignOfficialToHeard(heardForCheck, official, extracted.durationSec, { minMatch: 0.6, phrases: extracted.energyHints?.vocalPhrases });
      if (cross && cross.lines.some((l) => hasRealWords(l.text))) {
        console.info(`LRCLIB cross-check: ${Math.round(cross.matchRatio * 100)}% of heard words match; official words applied to the heard timing.`);
        alignedLines = cross.lines as RawAlignedLine[];
      }
    }
  }
  // Official lyrics (verified/likely song from Stage 1, or ≥60%-verified during STT from LRCLIB /
  // NetEase / QQ / Kugou / lyrics.ovh) correct misheard words while keeping audio timing.
  const whisperDiscoveredLrclib: (LrclibPayload & { duration?: number }) | null =
    whisperDiscoveredOfficial && (whisperDiscoveredOfficial.syncedLyrics || whisperDiscoveredOfficial.plainLyrics)
      ? {
          syncedLyrics: whisperDiscoveredOfficial.syncedLyrics || null,
          plainLyrics: whisperDiscoveredOfficial.plainLyrics || null,
          trackName: whisperDiscoveredOfficial.title || undefined,
          artistName: whisperDiscoveredOfficial.artist || undefined,
          duration: whisperDiscoveredOfficial.songDurationSec ?? undefined,
        }
      : null;
  if (whisperDiscoveredOfficial && !bestMeta?.isIdentified && whisperDiscoveredOfficial.title) {
    bestMeta = { ...(bestMeta || {}), title: whisperDiscoveredOfficial.title, artist: whisperDiscoveredOfficial.artist || bestMeta?.artist, isIdentified: true } as StreamResultEnvelope['result'];
  }
  const effectiveLrclib = agentLrclib || streamLrclib || whisperDiscoveredLrclib;
  const verifiedFull =
    (agentConfidence !== 'low' ? agentFound?.verifiedLyrics?.plainLyrics || agentFound?.officialLyrics?.text || '' : '') ||
    whisperDiscoveredOfficial?.plainLyrics ||
    '';
  // Only what is sung (2026-12-23): a clip uses just the part of the official lyrics it sings
  // (judged from what was heard), never the whole song's lines.
  const verifiedText = verifiedFull ? sungPartOfLyrics(verifiedFull, alignedLines.map((l) => String(l.text || '')).join('\n')) || '' : '';
  // (Dec 2026) the whole transcript is reconciled with the official lyrics in order inside the
  // v3 engine (finalizeWithOfficialLyrics); the line-by-line merge is only its fallback.

  const res = bestMeta || {};
  // AI agent, step 3+4: repair, then anchor lines on LRCLIB's human timestamps; the tempo of a
  // sped-up / nightcore / slowed upload is detected from the line times and scaled.
  // the effort picked in this window decides deep sync (Powerful / Ultra Max) or not (Fastest)
  // 5x effort (2026-12-24): deep sync + precision now run at every effort (Normal too)
  const syncPrefs = { ...loadSyncSettings(), syncEffort, deepSyncOnImport: true };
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
      lrclib: effectiveLrclib,
      referenceText: null,
      officialText: verifiedText || null,
      fullLyrics: verifiedFull || null,
      songSecAtClipStart: agentFound?.providers?.shazam?.songSecAtClipStart ?? null,
      speedHint: (bestMeta as { playbackSpeed?: number } | undefined)?.playbackSpeed ?? agentFound?.providers?.shazam?.speed ?? null,
      analysis: importAnalysis,
      // the reveal lead is applied once, after deep sync
      revealLeadMs: syncPrefs.deepSyncOnImport ? 0 : syncPrefs.revealLeadMs,
    },
    (ls, text) => mergeOfficialIntoTimedLines(ls as Parameters<typeof mergeOfficialIntoTimedLines>[0], text)
  );
  const finalized = withOfficial.result;
  // Verified song (2026-12-24): the words are exactly the official lyrics of the sung part, whatever
  // the listen heard; the steps below only re-time them (keepWords) and never add heard words.
  // Excerpt alignment (Dec 2026 overhaul): the lines ARE the official words of the part located in
  // the song (word-level alignment, every chorus repeat weighed), so they are the words to keep -
  // a separately guessed "sung part" must not overwrite them (it could be another verse).
  const excerptAligned = /excerpt/.test(finalized.report.v3?.candidate || '');
  const officialSung = excerptAligned
    ? finalized.lines.map((l) => String(l.text || ''))
    : agentConfidence === 'verified' && verifiedText ? officialLines(verifiedText) : instantLines ? officialLines(instantLines.map((l) => String(l.text || '')).join('\n')) : [];
  let wordsAreOfficial = Boolean(instantLines) || excerptAligned;
  if (officialSung.length >= 2 && finalized.lines.length) {
    if (readsAsOfficial(finalized.lines, officialSung)) wordsAreOfficial = true;
    else {
      const e = enforceOfficialWords(finalized.lines, officialSung, extracted.durationSec);
      if (e) {
        finalized.lines = normalizeLyricLines(e.lines, extracted.durationSec);
        wordsAreOfficial = true;
      }
    }
  }
  const keepOfficial = <L extends LyricLine>(ls: L[]): L[] => {
    if (!wordsAreOfficial || officialSung.length < 2 || readsAsOfficial(ls, officialSung)) return ls;
    const e = enforceOfficialWords(ls, officialSung, extracted.durationSec);
    return e ? (normalizeLyricLines(e.lines, extracted.durationSec) as L[]) : ls;
  };
  const mergedLines = withOfficial.path === 'line-merge' && verifiedText ? mergeOfficialIntoTimedLines(alignedLines, verifiedText).lines : alignedLines;
  let v3Ok = finalized.lines.length > 0;
  // Acoustic word-timestamp candidates already heard by the free STT ensemble vote in Deep Sync at
  // zero extra cost; when STT was bypassed (e.g. Instant Sync), gather free Cloudflare Whisper on
  // the vocal-focus copy in parallel so acoustic timestamps always anchor Gemini.
  const ensembleCandidates: SyncCandidate[] = Array.from(sttEnsembleWordsBySource.entries())
    .map(([source, ws]) => ({ source, words: ws.slice().sort((a, b) => a.start - b.start) }))
    .filter((c) => c.words.length > 0);
  // Deep sync on import (Dec 2026): the same strongest pipeline as the Improve sync button -
  // every model the server / the user's keys can run, on the mix and the vocal-focus copy, the
  // official lyrics as a lyric check, per-word vote, weak-word onset snap. No key, no source or
  // a failure: the import keeps the v3 result above.
  if (v3Ok && syncPrefs.deepSyncOnImport && !controller.signal.aborted) {
    try {
      setStageLabel('Deep sync: listening with every model…');
      const deepRun = childController(controller.signal);
      const ultraDeep = syncEffort === 'max';
      const deepAudio = extracted.extractedWavBlob.size <= MAX_TRANSCRIBE_CHUNK_BYTES ? extracted.extractedWavBlob : await encodeAudioSliceToWav(extracted.audioBuffer, 0, extracted.durationSec, Math.max(8000, Math.min(16000, Math.floor((MAX_TRANSCRIBE_CHUNK_BYTES * 0.88) / Math.max(1, extracted.durationSec * 2)))));
      const deepTitle = effectiveTitleHint || agentTitle || whisperDiscoveredOfficial?.title || '';
      const deepArtist = effectiveArtistHint || agentArtist || whisperDiscoveredOfficial?.artist || '';
      const deepArgs = {
        audio: deepAudio,
        audioBuffer: extracted.audioBuffer,
        durationSec: extracted.durationSec,
        fileName: selectedFile.name,
        title: deepTitle,
        artist: deepArtist,
        lrclibId: agentLrclib?.id,
        lrclib: effectiveLrclib || null,
        referenceText: wordsAreOfficial ? null : verifiedText || null,
        lines: finalized.lines,
        extraCandidates: ensembleCandidates,
        gatherExtra:
          ensembleCandidates.length === 0
            ? (focus: Parameters<typeof gatherFreeAcousticCandidates>[0]['focus']) =>
                gatherFreeAcousticCandidates({
                  focus,
                  durationSec: extracted.durationSec,
                  title: deepTitle,
                  artist: deepArtist,
                  lines: finalized.lines,
                  signal: deepRun.ctrl.signal,
                })
            : undefined,
        signal: deepRun.ctrl.signal,
        // 5x effort: Normal 6 Gemini passes, Powerful 12, Ultra Max 24 (server geminiWordPasses)
        effort: (ultraDeep ? 'ultra' : syncEffort === 'powerful' ? 'power' : undefined) as 'ultra' | 'power' | undefined,
        keepWords: wordsAreOfficial,
      };
      // Normal: one deep sync without close-up. Powerful (5x effort): one deep sync WITH the close-up
      // pass on every line. Ultra Max: close-up on every line, then a second round on its own result
      // (runDeepSyncUltra), with twice the time per round.
      const deep = await withTimeout(
        ultraDeep
          ? runDeepSyncUltra({ ...deepArgs, onStage: (label) => setStageLabel(`Ultra Max: ${label}`) }, { roundMs: STEP_LIMITS.deepSyncMs * 2 })
          : runDeepSync({ ...deepArgs, skipCloseUp: syncEffort === 'fastest', onStage: (label) => setStageLabel(`Deep sync: ${label.charAt(0).toLowerCase()}${label.slice(1)}`) }),
        STEP_LIMITS.deepSyncMs * (ultraDeep ? 5 : 1),
        'Deep sync',
        () => deepRun.ctrl.abort()
      ).finally(deepRun.done);
      if (deep.changed && deep.lines.length) finalized.lines = keepOfficial(normalizeLyricLines(deep.lines, extracted.durationSec));
    } catch (err) {
      if (controller.signal.aborted) throw err;
      console.warn('Deep sync on import skipped:', err instanceof Error ? err.message : String(err));
    }
    // Precision sync (2026-12-24): every word re-timed against the vocals in the audio itself
    // (Powerful 3 onset detectors, Ultra Max 10+ and the isolated vocals). Runs after the AI vote,
    // before the reveal lead; a failure keeps the AI timing.
    try {
      const prec = await runPrecisionOnBuffer(extracted.audioBuffer, finalized.lines, syncEffort === 'max' ? 'ultra' : 'power', {
        signal: controller.signal,
        onProgress: (label) => setStageLabel(label),
      });
      if (prec && prec.lines.length) {
        finalized.lines = keepOfficial(normalizeLyricLines(prec.lines, extracted.durationSec));
        console.info(`Precision sync on import: ${describePrecision(prec.report)} (${prec.report.runtimeMs} ms)`);
      }
    } catch (err) {
      if (controller.signal.aborted) throw err;
      console.warn('Precision sync on import skipped:', err instanceof Error ? err.message : String(err));
    }
    if (syncPrefs.revealLeadMs) finalized.lines = applyRevealLead(finalized.lines, syncPrefs.revealLeadMs, extracted.durationSec);
    v3Ok = finalized.lines.length > 0;
  }
  const normalizedLines = normalizeLyricLines(mergedLines, extracted.durationSec);
  let cleanedLines = v3Ok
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

  // Only what is sung (2026-12-23): when the steps after listening (official lyrics, LRCLIB anchors,
  // deep sync) left far more words than the audio was heard singing, the song's other lyrics were
  // crammed in: go back to what was heard (spellings from the sung part of the official lyrics).
  if (!wordsAreOfficial && alignedLines.length && grewPastHeard(alignedLines, cleanedLines)) {
    console.warn(`Kept only the sung lyrics: ${countWords(cleanedLines)} words after sync vs ${countWords(alignedLines)} heard.`);
    const heardOnly = verifiedText ? mergeOfficialIntoTimedLines(alignedLines, verifiedText).lines : alignedLines;
    cleanedLines = snapLinesToAudioOnsets(
      normalizeLyricLines(heardOnly, extracted.durationSec),
      extracted.energyHints?.energyOnsets || [],
      extracted.durationSec,
      0.12,
      extracted.energyHints?.vocalPhrases
    );
  }

  // Never lose a heard line (2026-12-22): a line the AI heard that the steps after it (official
  // lyrics reconcile, deep sync) dropped - its time not covered and its words nowhere near - is put
  // back with its own timing, when the audio has singing there.
  {
    const heard = normalizeLyricLines(alignedLines, extracted.durationSec);
    const phrases = extracted.energyHints?.vocalPhrases || [];
    const sung = (l: { start: number; end: number }) => {
      if (!phrases.length) return true;
      let v = 0;
      for (const p of phrases) v += Math.max(0, Math.min(p.end, l.end) - Math.max(p.start, l.start));
      return v >= 0.35 * Math.max(0.3, l.end - l.start);
    };
    // (verified official words: a heard line that is not in the official lyrics is not put back)
    const lost = wordsAreOfficial ? [] : droppedHeardLines(cleanedLines, heard).filter(sung);
    if (lost.length) {
      console.info(`Restored ${lost.length} heard line(s) a later step dropped.`);
      cleanedLines = [...cleanedLines, ...lost].sort((a, b) => a.start - b.start);
    }
  }

  // Add missing words, automatically (2026-12-23, the user: "sometimes it does half"): singing
  // that still has no words - whole lines or the missing half of one - is heard by every model
  // with a key at once and the agreed words are added. Existing words never move; a failure keeps
  // the lyrics as they are.
  // Fastest: only the stretches with no words; Powerful / Ultra Max: the whole song is heard again
  // (never for verified official words: they are the song's lyrics already, nothing heard is added)
  const fullListen = syncEffort !== 'fastest';
  if (!wordsAreOfficial && cleanedLines.length && !controller.signal.aborted && (fullListen || extracted.energyHints?.vocalPhrases?.length)) {
    try {
      const fill = await withTimeout(
        runAddMissingWords({
          lines: cleanedLines,
          audioBuffer: extracted.audioBuffer,
          durationSec: extracted.durationSec,
          vocalPhrases: extracted.energyHints?.vocalPhrases,
          mode: fullListen ? 'full' : 'gaps',
          fileName: selectedFile.name,
          title: agentTitle,
          artist: agentArtist,
          officialLyrics: verifiedText || undefined,
          language: languageHint.trim() || undefined,
          maxSpans: syncEffort === 'max' ? 24 : syncEffort === 'powerful' ? 16 : 8,
          signal: controller.signal,
          onStage: (label) => {
            setStageLabel(`Adding missing words: ${label.charAt(0).toLowerCase()}${label.slice(1)}`);
            hooks.onAlive?.();
          },
        }),
        STEP_LIMITS.fillMissingMs * (syncEffort === 'max' ? 2 : 1),
        'Add missing words'
      );
      if (fill.wordsAdded) {
        console.info(`Added ${fill.wordsAdded} missing word(s) with ${fill.models.join(', ')}.`);
        cleanedLines = normalizeLyricLines(fill.lines as typeof cleanedLines, extracted.durationSec);
      }
    } catch (err) {
      if (controller.signal.aborted) throw err;
      console.warn('Add missing words skipped:', err instanceof Error ? err.message : String(err));
    }
  }

  // Finish to the end (2026-12-23, every effort): lyrics that stop part-way while the audio goes
  // on get the rest heard again by every model and the lyric agent (each part asked twice), with
  // the song's WHOLE official lyrics as the vocabulary (the sung-part cut can end too early).
  if (!wordsAreOfficial && cleanedLines.length && !controller.signal.aborted) {
    try {
      const fin = await withTimeout(
        finishLyricsToEnd({
          lines: cleanedLines,
          audioBuffer: extracted.audioBuffer,
          durationSec: extracted.durationSec,
          vocalPhrases: extracted.energyHints?.vocalPhrases,
          fileName: selectedFile.name,
          title: agentTitle,
          artist: agentArtist,
          officialLyrics: verifiedFull || undefined,
          language: languageHint.trim() || undefined,
          signal: controller.signal,
          onStage: (label) => {
            setStageLabel(`Finishing the lyrics: ${label.charAt(0).toLowerCase()}${label.slice(1)}`);
            hooks.onAlive?.();
          },
        }),
        STEP_LIMITS.fillMissingMs,
        'Finish the lyrics'
      );
      if (fin?.wordsAdded) {
        console.info(`Finished the lyrics: ${fin.wordsAdded} word(s) added after they stopped.`);
        cleanedLines = normalizeLyricLines(fin.lines as typeof cleanedLines, extracted.durationSec);
      }
    } catch (err) {
      if (controller.signal.aborted) throw err;
      console.warn('Finish the lyrics skipped:', err instanceof Error ? err.message : String(err));
    }
  }

  // clean lyrics: no [ ] ( ) { } or tags in the new project (lyricClean.ts), pasted lyrics included
  cleanedLines = cleanLyricLinesBrackets(cleanedLines);

  // Find the song for sure + pin its official lyrics + automatic review (2026-12-27, the user: "make
  // it actually look up the songs and pin the exact lyrics ... automatically reviews ... and fixes
  // them"). Free signals only when Gemini is missing / busy; never fails the import.
  let pinSong: SongInfo | null = null;
  let pinReview: ReviewInfo | null = null;
  let pinBefore: LyricLine[] = [];
  let pinStatus = '';
  if (!controller.signal.aborted) {
    try {
      updateStep('align', 'active', 'Checking the song and the lyrics…');
      const confNum = agentConfidence === 'verified' ? 0.9 : agentConfidence === 'likely' ? 0.65 : 0.3;
      const pipelineName = agentTitle || agentGuessTitle || (bestMeta as { title?: string } | null)?.title || whisperDiscoveredOfficial?.title || '';
      const pipelineArtist = agentArtist || agentGuessArtist || (bestMeta as { artist?: string } | null)?.artist || whisperDiscoveredOfficial?.artist || '';
      const pin = await withTimeout(
        runPinStage({
          fetchFn: (url, init) => guardedFetch(url, init),
          lines: cleanedLines,
          // the pipeline's own lines carry the best timing (deep + precision sync); the raw heard lines are the second try
          // (instant-sync lines are the official words timed on the audio by the AI: good heard timing too)
          heardLines: lrcFallbackLines ? [] : cleanedLines,
          rawHeardLines: lrcFallbackLines || instantLines ? [] : alignedLines,
          heardText: agentFound?.transcript || '',
          durationSec: extracted.durationSec,
          fileName: selectedFile.name,
          titleHint: effectiveTitleHint || undefined,
          artistHint: effectiveArtistHint || undefined,
          shazamSamples: pinShazamSamples,
          pipelineSong: pipelineName ? { title: pipelineName, artist: pipelineArtist, confidence: whisperDiscoveredOfficial && !agentTitle ? 0.6 : confNum } : null,
          wordsAreOfficial,
          officialText: verifiedText || null,
          languageHint: languageHint.trim() || undefined,
          analysis: importAnalysis,
          parseFileName: parseSongHintFromFileName,
          newId: () => createSafeId('line'),
          signal: controller.signal,
          onStage: (label) => {
            setStageLabel(label);
            hooks.onAlive?.();
          },
        }),
        STEP_LIMITS.identifyMs,
        'Song check'
      );
      cleanedLines = pin.lines;
      pinSong = pin.song;
      pinReview = pin.review;
      pinBefore = pin.before;
      pinStatus = pin.status;
      if (pinSong?.pinned && quality && (quality.level === 'placeholder' || quality.level === 'low')) {
        quality = { ...quality, level: 'lrclib', note: `Official lyrics from ${pinSong.lyricsSource}, timed ${pinSong.pinned === 'aligned' ? 'on the heard words' : 'from the song\'s synced lyrics'}` };
      }
      console.info(`Song pin: ${pinSong ? `${pinSong.artist} – ${pinSong.title} (${Math.round(pinSong.confidence * 100)}%, ${pinSong.signals.join('+')}${pinSong.pinned ? `, pinned ${pinSong.pinned} from ${pinSong.lyricsSource}` : ''})` : 'no song'}; ${pinReview.note}`);
    } catch (err) {
      if (controller.signal.aborted) throw err;
      pinStatus = `Song check did not run: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200);
      console.warn('Song pin / auto-review skipped:', err instanceof Error ? err.message : String(err));
    }
  }

  // Only the song's own language (2026-12-28, the user: "it should be english if english lyrics is
  // Spanish then Spanish lyrics if Chinese then Chinese lyrics"): a line that is a translation of
  // another line (a speech model that mis-detected a window and translated it, kept as heard words) is
  // removed, also when the song check above could not run or pin. Single and batch imports both end here.
  {
    const heardForLang = cleanedLines.map((l) => l.text).join('\n');
    const lang = songLanguage({ hint: languageHint, heard: verifiedText || heardForLang, title: agentTitle || effectiveTitleHint, artist: agentArtist || effectiveArtistHint });
    const kept = dropTranslationLines(cleanedLines, { expected: lang, official: wordsAreOfficial && verifiedText ? verifiedText : null });
    if (kept.dropped && kept.lines.length) {
      console.info(`Removed ${kept.dropped} line(s) in another language than the song (translations).`);
      cleanedLines = kept.lines;
    }
  }

  const wordCount = cleanedLines.reduce(
    (sum, ln) => sum + (ln.words?.length || ln.text.trim().split(/\s+/).filter(Boolean).length),
    0
  );

  const isVideo = isVideoFile;
  const transcribedBy = [...sttProviderCounts.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
  const builtProject = buildProject(cleanedLines);
  // the found song names the project when the pipeline had no name (or only the file id)
  const namedByPin = pinSong && pinSong.confidence >= 0.5 && (!agentTitle || pinSong.signals.includes('user') || pinSong.confidence > (agentConfidence === 'verified' ? 0.95 : 0.7));
  const newProject: LyricProject = {
    ...builtProject,
    ...(namedByPin && pinSong ? { title: pinSong.title.slice(0, 160), artist: (pinSong.artist || builtProject.artist).slice(0, 160) } : {}),
    ...(quality ? { transcriptQuality: quality } : {}),
    ...(transcribedBy && !lrcFallbackLines && !instantLines ? { transcribedBy } : {}),
  };
  if (pinReview) saveAutoReview(newProject.id, { note: pinReview.note, count: pinReview.count, song: pinSong, before: pinBefore, savedAt: Date.now(), status: pinStatus });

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
    quality,
    song: pinSong,
    review: pinReview,
  };
}
