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
import { formatFetchErrorMessage } from '../utils/transcriptionPlan';
import { formatTimecode } from '../utils/lyrics';
import type { LyricProject, LyricStyleConfig } from '../types/studio';
import { classifyMediaFile, GALLERY_AUDIO_VIDEO_ACCEPT, MEDIA_FILE_ACCEPT } from '../utils/uploadMedia';
import { loadSyncSettings, saveSyncEffort, SYNC_SETTINGS_EVENT, type SyncEffort, type SyncSettings } from '../utils/syncSettings';
import { SyncEffortPicker } from './SyncEffortPicker';
import type { ApiKeyProvider, SongProviderPrefs } from '../utils/songProviders';
import { loadLocalProviderPrefs } from '../utils/providerClient';
import { SongProviderPicker } from './SongProviderPicker';
import { useVisualViewportBox } from '../hooks/useVisualViewportBox';
import { ProviderBadge, QualityBadge } from './QualityBadge';
import { describeDuplicateAudio, screenAudioUpload } from '../utils/audioHistory';
import {
  INITIAL_WORD_PROGRESS,
  runImportPipeline,
  type AgentStepId,
  type AgentStepStatus,
  type SearchSource,
  type WordProgressState,
} from '../utils/importPipeline';

interface ImportModalProps {
  open: boolean;
  onClose: () => void;
  defaultStyle: LyricStyleConfig;
  defaultAspectRatio: LyricProject['aspectRatio'];
  defaultTimingOffsetMs: number;
  ownerId: string;
  onProjectCreated: (project: LyricProject, mediaBlob: Blob, rawVideoFile?: File) => Promise<void>;
  /** Several files picked / dropped at once: they go to the batch upload queue. */
  onBatchFiles?: (files: File[], opts: { syncEffort: SyncEffort; languageHint: string }) => void | Promise<void>;
  /** Song / lyrics providers + transcription model (shared with the Studio's picker). */
  songProviderPrefs?: SongProviderPrefs;
  onSongProviderPrefsChange?: (next: SongProviderPrefs) => void;
  apiKeyStatus?: Partial<Record<ApiKeyProvider, boolean>> | null;
  /** Forgets the remembered audio so a duplicate file can be picked again. */
  onClearAudioHistory?: () => void;
}

interface AgentStepState {
  id: AgentStepId;
  title: string;
  detail: string;
  status: AgentStepStatus;
}


interface PendingCompletedProject {
  project: LyricProject;
  mediaBlob: Blob;
  lineCount: number;
  wordCount: number;
}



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
  onBatchFiles,
  songProviderPrefs,
  onSongProviderPrefsChange,
  apiKeyStatus = null,
  onClearAudioHistory,
}) => {
  const providerPrefs = songProviderPrefs || loadLocalProviderPrefs();
  const [showProviders, setShowProviders] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const allFilesInputRef = useRef<HTMLInputElement>(null);
  const pickSeqRef = useRef(0);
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
  const [errorIsDuplicate, setErrorIsDuplicate] = useState(false);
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

  const viewportBox = useVisualViewportBox(open);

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
    setErrorIsDuplicate(false);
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

  /** One file: this window. Several: the batch queue (each becomes its own project). */
  const handleFilesPicked = (list: FileList | File[] | null | undefined) => {
    const files = Array.from(list || []);
    if (files.length > 1 && onBatchFiles) {
      void onBatchFiles(files, { syncEffort, languageHint: languageHint.trim() });
      resetAllState();
      onClose();
      return;
    }
    void handleFilePick(files[0]);
  };

  const handleFilePick = async (file: File | undefined) => {
    if (!file) return;
    const check = classifyMediaFile(file);
    if (!check.ok) {
      setSelectedFile(null);
      setErrorIsDuplicate(false);
      setError(check.error || 'That file cannot be used.');
      return;
    }
    const seq = ++pickSeqRef.current;
    setError(null);
    setErrorIsDuplicate(false);
    setSelectedFile(null);
    setFileDurationSec(null);
    // Duplicate audio guard: the same audio cannot be imported again until the audio history is cleared.
    const screened = await screenAudioUpload(ownerId, [file]);
    if (seq !== pickSeqRef.current) return;
    if (screened.duplicates.length) {
      setError(describeDuplicateAudio(screened.duplicates) || 'That audio is already in your audio history.');
      setErrorIsDuplicate(true);
      return;
    }
    setSelectedFile(file);
    void probeMediaDuration(file).then((d) => {
      if (seq === pickSeqRef.current) setFileDurationSec(d);
    });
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
      const result = await runImportPipeline(
        {
          file: selectedFile,
          ownerId,
          titleHint,
          artistHint,
          languageHint,
          existingLyrics,
          syncEffort,
          providerPrefs,
          apiKeyStatus,
          defaultStyle,
          defaultAspectRatio,
          defaultTimingOffsetMs,
          signal: controller.signal,
        },
        {
          onProgress: setProgress,
          onStage: setStageLabel,
          onStep: updateStep,
          onSongFound: setSongFoundLabel,
          onVideoLyrics: setVideoLyricsLabel,
          onSources: (list) => setSearchSources([...list]),
          onDraft: (snippet, count) => {
            setDraftSnippet(snippet);
            setDraftLineCount(count);
          },
          onThought: setThoughtText,
          onSearchQueries: (list) => setSearchQueries([...list]),
          onWordProgress: setWordProgress,
        }
      );
      if (!result || controller.signal.aborted) return;
      const newProject = result.project;
      setStageLabel('Opening in Studio…');
      setIsProcessing(false);
      abortRef.current = null;

      const mediaForStudio = result.mediaBlob;
      const completed: PendingCompletedProject = {
        project: newProject,
        mediaBlob: mediaForStudio,
        lineCount: result.lineCount,
        wordCount: result.wordCount,
      };
      if (result.quality) console.warn(`Import: lyrics from a fallback (${result.quality.source}): ${result.quality.note}`);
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
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center pt-2 sm:p-4"
      style={viewportBox}
    >
      <div aria-hidden="true" className="absolute inset-0 ui-scrim" />
      <div className="ui-dialog ui-dialog-sheet ui-sheet-fit relative w-full max-w-2xl max-sm:!rounded-b-none text-[var(--text-primary)]" data-testid="import-modal-sheet">
        <div className="ui-sheet-head px-4 sm:px-6 py-3 sm:py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-4 bg-[color-mix(in_srgb,var(--bg-surface)_88%,transparent)] backdrop-blur-xl">
          <div>
            <div className="ui-grabber sm:hidden !mt-0 !mb-2" aria-hidden="true" />
            <h2 id="import-modal-title" className="font-display text-[26px] sm:text-[30px] leading-[1.05] tracking-[-0.015em]">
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
          <button
            type="button"
            aria-label="Close import dialog"
            disabled={isOpening}
            onClick={handleClose}
            className="ui-icon-btn !rounded-full shrink-0 disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="ui-sheet-body studio-scroll" data-testid="import-modal-body">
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
              <div className="h-1.5 w-full rounded-full bg-[var(--bg-surface-raised)] overflow-hidden">
                <div
                  className="h-full bg-[var(--accent)] transition-all duration-300"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>

            {/* 4-Step Live Checklist */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {steps.map((step) => (
                <div
                  key={step.id}
                  className={`flex items-start gap-2.5 p-3 rounded-lg border transition-colors ${
                    step.status === 'active'
                      ? 'border-[var(--accent)]/60 bg-[var(--accent-soft)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-input)]'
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
              <div className="p-3.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-raised)] flex items-center justify-between gap-4">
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
                  {!pendingResult.project.transcriptQuality && pendingResult.project.transcribedBy && (
                    <div className="mt-1 flex justify-end">
                      <ProviderBadge provider={pendingResult.project.transcribedBy} />
                    </div>
                  )}
                  {pendingResult.project.transcriptQuality && (
                    <div className="mt-1 flex justify-end">
                      <QualityBadge level={pendingResult.project.transcriptQuality.level} note={pendingResult.project.transcriptQuality.note} />
                    </div>
                  )}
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

                <div className="h-2 w-full rounded-full bg-[var(--bg-surface-raised)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--accent)] transition-all duration-200"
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
                          <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)] font-mono-time mb-1">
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
                                <span className="text-[9px] font-mono-time text-[var(--text-muted)]">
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
                <div className="text-[10.5px] text-[var(--text-muted)] mt-0.5">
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
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0">{error}</span>
                  {errorIsDuplicate && onClearAudioHistory && (
                    <button
                      type="button"
                      data-testid="import-clear-audio-history"
                      onClick={() => {
                        onClearAudioHistory();
                        setError(null);
                        setErrorIsDuplicate(false);
                      }}
                      className="px-2.5 py-1 rounded-md border border-[var(--danger)]/40 text-[var(--danger)] hover:bg-[var(--danger)]/10 font-medium whitespace-nowrap"
                    >
                      Clear audio history
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="ui-sheet-sticky-foot flex items-center justify-end gap-2">
              {pendingResult ? (
                <>
                  <button
                    type="button"
                    disabled={isOpening}
                    onClick={handleClose}
                    className="px-4 py-2 text-xs font-medium rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-40"
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    disabled={isOpening}
                    onClick={handleOpenInStudio}
                    className="px-4 py-2 text-xs font-medium rounded-md bg-[var(--accent)] text-[var(--accent-ink)] hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
                  >
                    {isOpening ? 'Opening…' : 'Open in Studio'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={handleCancelProcessing}
                  className="px-4 py-2 text-xs font-medium rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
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
                handleFilesPicked(e.dataTransfer.files);
              }}
              onClick={() => inputRef.current?.click()}
              className={`rounded-lg border border-dashed p-6 text-center transition-colors cursor-pointer ${
                isDragging
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                  : selectedFile
                    ? 'border-[var(--border-strong)] bg-[var(--bg-input)]'
                    : 'border-[var(--border-strong)] bg-[var(--bg-input)] hover:border-[var(--text-muted)]'
              }`}
            >
              <input
                ref={inputRef}
                type="file"
                accept={GALLERY_AUDIO_VIDEO_ACCEPT}
                multiple={Boolean(onBatchFiles)}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  const picked = e.target.files ? Array.from(e.target.files) : [];
                  // reset so picking the same file again (e.g. after an error) fires onChange
                  e.target.value = '';
                  handleFilesPicked(picked);
                }}
                className="hidden"
              />
              {/* Files fallback: extension list, so odd downloads (AMR, MKA…) can still be picked. */}
              <input
                ref={allFilesInputRef}
                type="file"
                accept={MEDIA_FILE_ACCEPT}
                multiple={Boolean(onBatchFiles)}
                aria-label="Choose audio or video files from Files (all formats)"
                data-testid="import-all-files-input"
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  const picked = e.target.files ? Array.from(e.target.files) : [];
                  e.target.value = '';
                  handleFilesPicked(picked);
                }}
                className="hidden"
              />
              {selectedFile ? (
                <div className="flex items-center justify-center gap-3">
                  {isVideoFile ? (
                    <Film className="w-7 h-7 text-[var(--accent)] shrink-0" />
                  ) : (
                    <FileAudio className="w-7 h-7 text-[var(--accent)] shrink-0" />
                  )}
                  <div className="text-left min-w-0">
                    <div className="text-sm font-medium truncate max-w-[200px] sm:max-w-[340px]">{selectedFile.name}</div>
                    <div className="text-xs text-[var(--text-muted)] tabular-nums">
                      {isVideoFile ? 'Video → Audio extraction' : 'Audio file'} ·{' '}
                      {(selectedFile.size / (1024 * 1024)).toFixed(1)} MB
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <Upload className="w-6 h-6 mx-auto text-[var(--text-secondary)]" />
                  <div className="text-sm font-medium">Drop your song or music video here</div>
                  <div className="text-xs text-[var(--text-muted)]">Tap to choose from your gallery or files · {SUPPORTED_HINT}</div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      allFilesInputRef.current?.click();
                    }}
                    className="text-[11px] font-medium text-[var(--accent)] underline underline-offset-2"
                  >
                    File not in the gallery? Browse all file types
                  </button>
                  {onBatchFiles && <div className="text-[11px] text-[var(--text-muted)]">Pick up to 50 at once: 2 are synced at a time and the rest follow.</div>}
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
                <label htmlFor="hint-title" className="text-[11px] text-[var(--text-muted)] block mb-1">
                  Song hint (optional)
                </label>
                <input
                  id="hint-title"
                  type="text"
                  value={titleHint}
                  onChange={(e) => setTitleHint(e.target.value)}
                  placeholder="Auto-detect"
                  className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
              </div>
              <div>
                <label htmlFor="hint-artist" className="text-[11px] text-[var(--text-muted)] block mb-1">
                  Artist hint (optional)
                </label>
                <input
                  id="hint-artist"
                  type="text"
                  value={artistHint}
                  onChange={(e) => setArtistHint(e.target.value)}
                  placeholder="Auto-detect"
                  className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
              </div>
              <div>
                <label htmlFor="hint-lang" className="text-[11px] text-[var(--text-muted)] block mb-1">
                  Language (optional)
                </label>
                <input
                  id="hint-lang"
                  type="text"
                  value={languageHint}
                  onChange={(e) => setLanguageHint(e.target.value)}
                  placeholder="Auto-detect"
                  className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="hint-lyrics" className="text-[11px] text-[var(--text-muted)] block mb-1">
                Paste known lyrics to align (optional — leave blank for full AI transcription)
              </label>
              <textarea
                id="hint-lyrics"
                rows={3}
                value={existingLyrics}
                onChange={(e) => setExistingLyrics(e.target.value)}
                placeholder="Optional: paste exact lyrics and the AI will snap every line and word to the vocal track."
                className="w-full p-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] resize-none"
              />
            </div>

            <SyncEffortPicker value={syncEffort} onChange={chooseSyncEffort} durationSec={fileDurationSec} disabled={isProcessing} />

            {error && (
              <div
                role="alert"
                className="p-3 rounded-md border border-[var(--danger)]/40 bg-[var(--danger)]/10 text-xs text-[var(--danger)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0">{error}</span>
                  {errorIsDuplicate && onClearAudioHistory && (
                    <button
                      type="button"
                      data-testid="import-clear-audio-history"
                      onClick={() => {
                        onClearAudioHistory();
                        setError(null);
                        setErrorIsDuplicate(false);
                      }}
                      className="px-2.5 py-1 rounded-md border border-[var(--danger)]/40 text-[var(--danger)] hover:bg-[var(--danger)]/10 font-medium whitespace-nowrap"
                    >
                      Clear audio history
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="ui-sheet-sticky-foot flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 text-xs font-medium rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!selectedFile}
                className="px-4 py-2 text-xs font-medium rounded-md bg-[var(--accent)] text-[var(--accent-ink)] hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
              >
                Transcribe &amp; sync lyrics
              </button>
            </div>
          </form>
        )}
        </div>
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
