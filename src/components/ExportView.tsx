import React, { useEffect, useMemo, useRef, useState } from 'react';
import { isIlhamFxStyle, ilhamFxSettings } from '../utils/ilhamFx';
import { loadAsset } from '../utils/assetStore';
import { ensureGifFrames } from '../utils/movingBackdrop';
import { Check, Copy, Download, Film, FileText, Loader2, RotateCcw, Share2 } from 'lucide-react';
import type { ExportFormat, LyricProject, UserPreferences } from '../types/studio';
import {
  exportToEnhancedLRC,
  exportToJSON,
  exportToLRC,
  exportToSRT,
  exportToTXT,
  exportToVTT,
  formatTimecode,
} from '../utils/lyrics';
import { getExportDimensions } from '../utils/canvasRenderer';
import { styleUsesVideoBackdrop } from '../utils/ilhamStyle';
import { riri3Settings } from '../utils/riri3Style';
import type { PreparedPhoto } from '../utils/photoBackdrop';
import {
  clampExportQualityPct,
  clampVideoBitrate,
  DEFAULT_EXPORT_QUALITY_PCT,
  estimateExportSizeMb,
  exportQualityLabel,
  MAX_EXPORT_QUALITY_PCT,
  MAX_VIDEO_BITRATE_BPS,
  MIN_EXPORT_QUALITY_PCT,
  qualityPctFromBitrate,
  videoBitrate,
} from '../utils/exportPlan';
import type { ExportProgressInfo, VideoExportResult } from '../utils/videoExport';
import { loadLocalMediaBlob, saveLocalMediaBlob } from '../utils/audioStore';
import { fetchPublicMediaBlob } from '../firebase';

const EXPORT_BITRATE_STORAGE_KEY = 'cadence_export_bitrate_v1';

interface SavedBitratePrefs {
  qualityPct: number;
  customBitrateBps: number | null;
}

function loadSavedBitratePrefs(): SavedBitratePrefs {
  try {
    const raw = window.localStorage.getItem(EXPORT_BITRATE_STORAGE_KEY);
    if (!raw) return { qualityPct: DEFAULT_EXPORT_QUALITY_PCT, customBitrateBps: null };
    const parsed = JSON.parse(raw) as Partial<SavedBitratePrefs>;
    const qualityPct = clampExportQualityPct(parsed.qualityPct);
    const customBitrateBps =
      typeof parsed.customBitrateBps === 'number' && Number.isFinite(parsed.customBitrateBps) && parsed.customBitrateBps > 0
        ? clampVideoBitrate(parsed.customBitrateBps)
        : null;
    return { qualityPct, customBitrateBps };
  } catch {
    return { qualityPct: DEFAULT_EXPORT_QUALITY_PCT, customBitrateBps: null };
  }
}

function saveBitratePrefs(prefs: SavedBitratePrefs): void {
  try {
    window.localStorage.setItem(EXPORT_BITRATE_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota / private mode issues
  }
}

interface ExportViewProps {
  project: LyricProject;
  preferences: UserPreferences;
  audioElementRef: React.MutableRefObject<HTMLAudioElement | null>;
  backdropVideoRef: React.MutableRefObject<HTMLVideoElement | null>;
  backdropPhotosRef?: React.MutableRefObject<PreparedPhoto[]>;
  onPauseMainPlayback: () => void;
}

const FORMAT_OPTIONS: Array<{ id: ExportFormat; label: string; desc: string }> = [
  { id: 'webm', label: 'Video (MP4)', desc: 'Full-length lyric video with audio, rendered faster than realtime' },
  { id: 'srt', label: 'SRT Subtitles', desc: 'YouTube, Premiere, DaVinci, CapCut' },
  { id: 'lrc', label: 'LRC Lyrics', desc: 'Standard line-synced lyric format' },
  { id: 'elrc', label: 'Enhanced LRC', desc: 'Word-level karaoke timestamps' },
  { id: 'vtt', label: 'WebVTT', desc: 'Web HTML5 caption tracks' },
  { id: 'txt', label: 'Plain Text', desc: 'Clean lyric sheet with sections' },
  { id: 'json', label: 'Project JSON', desc: 'Full structured word & line timing' },
];

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function safeFileSlug(title: string): string {
  return (title || 'cadence-track')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'cadence-track';
}

function formatDuration(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '…';
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}

interface FinishedVideo {
  url: string;
  blob: Blob;
  filename: string;
  result: Omit<VideoExportResult, 'blob'>;
}

/** Keeps the phone screen on while rendering (a sleeping screen pauses the tab). */
function useScreenWakeLock() {
  const lockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const wantedRef = useRef(false);

  const acquire = async () => {
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
    if (!nav.wakeLock || lockRef.current) return;
    try {
      lockRef.current = await nav.wakeLock.request('screen');
      (lockRef.current as unknown as EventTarget).addEventListener?.('release', () => {
        lockRef.current = null;
      });
    } catch {
      // not allowed (battery saver / no user gesture) — export still works
    }
  };

  useEffect(() => {
    const onVis = () => {
      if (wantedRef.current && document.visibilityState === 'visible') void acquire();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      void lockRef.current?.release().catch(() => undefined);
    };
  }, []);

  return {
    hold: () => {
      wantedRef.current = true;
      void acquire();
    },
    release: () => {
      wantedRef.current = false;
      void lockRef.current?.release().catch(() => undefined);
      lockRef.current = null;
    },
  };
}

export const ExportView: React.FC<ExportViewProps> = ({
  project,
  preferences,
  audioElementRef,
  backdropVideoRef,
  backdropPhotosRef,
  onPauseMainPlayback,
}) => {
  const [format, setFormat] = useState<ExportFormat>('webm');
  const [resolution, setResolution] = useState<'720p' | '1080p'>(preferences.defaultExportResolution);
  const [fps, setFps] = useState<24 | 30 | 60>(preferences.defaultExportFps);
  const [bitratePrefs, setBitratePrefs] = useState<SavedBitratePrefs>(() => loadSavedBitratePrefs());
  const [isRendering, setIsRendering] = useState(false);
  const [progress, setProgress] = useState<ExportProgressInfo | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [finished, setFinished] = useState<FinishedVideo | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const finishedUrlRef = useRef<string | null>(null);
  const wakeLock = useScreenWakeLock();

  const updateBitratePrefs = (next: SavedBitratePrefs) => {
    setBitratePrefs(next);
    saveBitratePrefs(next);
  };

  const effectiveBitrateBps =
    bitratePrefs.customBitrateBps !== null
      ? clampVideoBitrate(bitratePrefs.customBitrateBps)
      : videoBitrate(resolution, fps, bitratePrefs.qualityPct);
  const displayQualityPct =
    bitratePrefs.customBitrateBps !== null
      ? qualityPctFromBitrate(resolution, fps, effectiveBitrateBps)
      : bitratePrefs.qualityPct;

  // The finished video's blob URL stays alive (for Download again / Share) until the next export
  // or until this view goes away.
  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (finishedUrlRef.current) URL.revokeObjectURL(finishedUrlRef.current);
    },
    []
  );

  const textOutput = useMemo(() => {
    switch (format) {
      case 'srt':
        return exportToSRT(project.lyrics, project.timingOffsetMs);
      case 'vtt':
        return exportToVTT(project.lyrics, project.timingOffsetMs);
      case 'lrc':
        return exportToLRC(project);
      case 'elrc':
        return exportToEnhancedLRC(project);
      case 'txt':
        return exportToTXT(project);
      case 'json':
        return exportToJSON(project);
      default:
        return '';
    }
  }, [format, project]);

  const handleTextDownload = () => {
    const mimeMap: Record<Exclude<ExportFormat, 'webm'>, string> = {
      srt: 'text/plain;charset=utf-8',
      lrc: 'text/plain;charset=utf-8',
      elrc: 'text/plain;charset=utf-8',
      vtt: 'text/vtt;charset=utf-8',
      txt: 'text/plain;charset=utf-8',
      json: 'application/json;charset=utf-8',
    };
    if (format === 'webm') return;
    const ext = format === 'elrc' ? 'lrc' : format;
    triggerDownload(new Blob([textOutput], { type: mimeMap[format] }), `${safeFileSlug(project.title)}.${ext}`);
  };

  const handleCopy = async () => {
    if (!textOutput) return;
    await navigator.clipboard.writeText(textOutput).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const blobFromUrl = async (url: string | null | undefined): Promise<Blob | null> => {
    if (!url) return null;
    try {
      const resp = await fetch(url);
      return resp.ok ? await resp.blob() : null;
    } catch {
      return null;
    }
  };

  const saveFinished = (video: FinishedVideo) => {
    const a = document.createElement('a');
    a.href = video.url;
    a.download = video.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleShare = async () => {
    if (!finished) return;
    setShareError(null);
    const file = new File([finished.blob], finished.filename, { type: finished.blob.type });
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (!nav.share || !nav.canShare?.({ files: [file] })) {
      setShareError('Sharing files is not supported here — use Download, then share from your gallery.');
      return;
    }
    try {
      await nav.share({ files: [file], title: project.title || 'Lyric video' });
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') setShareError('Could not open the share sheet.');
    }
  };

  const handleVideoExport = async () => {
    setExportError(null);
    setShareError(null);
    onPauseMainPlayback();

    if (finishedUrlRef.current) {
      URL.revokeObjectURL(finishedUrlRef.current);
      finishedUrlRef.current = null;
    }
    setFinished(null);

    const { width, height } = getExportDimensions(project.aspectRatio, resolution);
    const controller = new AbortController();
    abortRef.current = controller;
    setIsRendering(true);
    setProgress(null);
    wakeLock.hold();

    try {
      const { exportLyricVideo } = await import('../utils/videoExport');
      const mediaUrl = audioElementRef.current?.getAttribute('src') || audioElementRef.current?.src || null;
      let mediaBlob = await blobFromUrl(mediaUrl);
      if (!mediaBlob) {
        const cached = await loadLocalMediaBlob(project.id, project.mediaId);
        if (cached?.blob) mediaBlob = cached.blob;
      }
      if (!mediaBlob && project.mediaId) {
        const fetched = await fetchPublicMediaBlob(project.mediaId).catch(() => null);
        if (fetched?.blob) {
          mediaBlob = fetched.blob;
          void saveLocalMediaBlob(project.id, fetched.blob, fetched.mimeType, project.mediaId);
        }
      }
      const videoUrl = backdropVideoRef.current?.getAttribute('src') || null;
      // A moving background picked for the ilham v1 glow / ilham v2 / riri v2 styles wins over the source video.
      const fxBg = isIlhamFxStyle(project.style.animationStyle) ? ilhamFxSettings(project.style) : null;
      let movingBgBlob: Blob | null = null;
      if (fxBg?.bgMediaId && fxBg.bgMediaKind === 'video') movingBgBlob = (await loadAsset(fxBg.bgMediaId))?.blob ?? null;
      if (fxBg?.bgMediaId && fxBg.bgMediaKind === 'gif') await ensureGifFrames(fxBg.bgMediaId);
      // riri v3: its own background video / GIF (picked in its panel)
      const r3Bg = project.style.animationStyle === 'riri-v3' ? riri3Settings(project.style) : null;
      if (r3Bg?.bgMediaId && r3Bg.bgMediaKind === 'video') movingBgBlob = (await loadAsset(r3Bg.bgMediaId))?.blob ?? null;
      if (r3Bg?.bgMediaId && r3Bg.bgMediaKind === 'gif') await ensureGifFrames(r3Bg.bgMediaId);
      const backdropVideoBlob = movingBgBlob
        ? movingBgBlob
        : styleUsesVideoBackdrop(project.style)
          ? videoUrl && videoUrl === mediaUrl
            ? mediaBlob
            : await blobFromUrl(videoUrl)
          : null;

      const result = await exportLyricVideo({
        project,
        width,
        height,
        resolution,
        fps,
        qualityPct: displayQualityPct,
        videoBitrate: effectiveBitrateBps,
        mediaBlob,
        backdropVideoBlob,
        backdropPhotos: backdropPhotosRef?.current ?? null,
        signal: controller.signal,
        onProgress: setProgress,
      });

      const { blob, ...meta } = result;
      const url = URL.createObjectURL(blob);
      finishedUrlRef.current = url;
      const video: FinishedVideo = {
        url,
        blob,
        filename: `${safeFileSlug(project.title)}-${resolution}-${fps}fps.${result.ext}`,
        result: meta,
      };
      setFinished(video);
      saveFinished(video);
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        console.error('[export] failed', err);
        setExportError(err instanceof Error ? err.message : 'Export failed.');
      }
    } finally {
      wakeLock.release();
      abortRef.current = null;
      setIsRendering(false);
    }
  };

  const dims = getExportDimensions(project.aspectRatio, resolution);
  const bitrateMbps = effectiveBitrateBps / 1_000_000;
  const mbps = bitrateMbps.toFixed(1);
  const qualityLabel = exportQualityLabel(displayQualityPct);
  const estSizeMb = estimateExportSizeMb(project.durationSec, effectiveBitrateBps);
  const isDefaultQuality =
    bitratePrefs.customBitrateBps === null && bitratePrefs.qualityPct === DEFAULT_EXPORT_QUALITY_PCT;
  const pct = progress?.pct ?? 0;

  return (
    <main className="flex-1 overflow-y-auto studio-scroll">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-8">
        <div className="pb-6 border-b border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Export</h1>
            <p className="text-sm text-[var(--text-muted)] mt-1">
              {project.title} · {project.artist} · {formatTimecode(project.durationSec)} · {project.aspectRatio}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-6 items-start">
          {/* Format list */}
          <div className="space-y-1.5" role="listbox" aria-label="Export formats">
            {FORMAT_OPTIONS.map((opt) => {
              const active = format === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => setFormat(opt.id)}
                  className={`w-full text-left px-3.5 py-3 rounded-lg border transition-colors ${
                    active
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text-primary)]'
                      : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="text-xs font-semibold flex items-center gap-2">
                    {opt.id === 'webm' ? <Film className="w-3.5 h-3.5" /> : <FileText className="w-3.5 h-3.5" />}
                    {opt.label}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5">{opt.desc}</div>
                </button>
              );
            })}
          </div>

          {/* Format detail / action panel */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 space-y-5">
            {format === 'webm' ? (
              <>
                <div>
                  <h2 className="text-base font-semibold">High-Bitrate Studio Video Render</h2>
                  <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed">
                    Renders every frame of the full song (not in realtime, so it is usually faster than playing it) into an MP4 with the complete audio. Keep this tab open; the screen stays on while it renders.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="export-res" className="text-xs text-[var(--text-secondary)] block">
                      Resolution
                    </label>
                    <select
                      id="export-res"
                      disabled={isRendering}
                      value={resolution}
                      onChange={(e) => setResolution(e.target.value as '720p' | '1080p')}
                      className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                    >
                      <option value="1080p">1080p Full HD</option>
                      <option value="720p">720p HD (faster, smaller)</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="export-fps" className="text-xs text-[var(--text-secondary)] block">
                      Frame rate
                    </label>
                    <select
                      id="export-fps"
                      disabled={isRendering}
                      value={fps}
                      onChange={(e) => setFps(Number(e.target.value) as 24 | 30 | 60)}
                      className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                    >
                      <option value={24}>24 fps</option>
                      <option value={30}>30 fps</option>
                      <option value={60}>60 fps</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-4">
                  <div className="flex items-center justify-between gap-3 min-h-[20px]">
                    <span className="text-xs font-medium text-[var(--text-primary)]">Quality &amp; Bitrate</span>
                    {!isDefaultQuality && (
                      <button
                        type="button"
                        disabled={isRendering}
                        onClick={() =>
                          updateBitratePrefs({ qualityPct: DEFAULT_EXPORT_QUALITY_PCT, customBitrateBps: null })
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Reset
                      </button>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <label htmlFor="export-quality" className="text-[var(--text-secondary)]">
                        Export quality
                      </label>
                      <span className="font-mono-time text-[var(--text-primary)]">
                        {displayQualityPct}% · {qualityLabel}
                      </span>
                    </div>
                    <input
                      id="export-quality"
                      type="range"
                      min={MIN_EXPORT_QUALITY_PCT}
                      max={MAX_EXPORT_QUALITY_PCT}
                      step={1}
                      disabled={isRendering}
                      value={displayQualityPct}
                      onChange={(e) => {
                        const q = clampExportQualityPct(Number(e.target.value));
                        updateBitratePrefs({ qualityPct: q, customBitrateBps: null });
                      }}
                      className="w-full studio-slider disabled:opacity-50"
                    />
                    <div className="flex justify-between text-[10px] text-[var(--text-muted)]">
                      <span>Smaller file (10%)</span>
                      <span>Balanced (55%)</span>
                      <span>Master (100%)</span>
                    </div>
                  </div>

                  <div className="space-y-1.5 pt-2 border-t border-[var(--border-subtle)]">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <label htmlFor="export-bitrate" className="text-[var(--text-secondary)]">
                        Video bitrate
                      </label>
                      <span className="font-mono-time text-[var(--text-primary)]">
                        {mbps} Mbps{bitratePrefs.customBitrateBps !== null ? ' (custom)' : ''}
                      </span>
                    </div>
                    <input
                      id="export-bitrate"
                      type="range"
                      min={1}
                      max={MAX_VIDEO_BITRATE_BPS / 1_000_000}
                      step={0.5}
                      disabled={isRendering}
                      value={Number(bitrateMbps.toFixed(1))}
                      onChange={(e) => {
                        const bps = clampVideoBitrate(Number(e.target.value) * 1_000_000);
                        updateBitratePrefs({
                          qualityPct: qualityPctFromBitrate(resolution, fps, bps),
                          customBitrateBps: bps,
                        });
                      }}
                      className="w-full studio-slider disabled:opacity-50"
                    />
                    <div className="flex justify-between text-[10px] text-[var(--text-muted)] tabular-nums">
                      <span>1.0 Mbps</span>
                      <span>25.0 Mbps</span>
                      <span>50.0 Mbps</span>
                    </div>
                  </div>
                </div>

                <div className="p-3.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-muted)] space-y-1 tabular-nums">
                  <div>Output: {dims.width} × {dims.height} · {fps} fps · MP4 (H.264, hardware when available)</div>
                  <div>
                    Video {mbps} Mbps ({qualityLabel}) · Audio AAC 160 kbps · Est. ~{estSizeMb.toFixed(1)} MB
                  </div>
                </div>

                {exportError && (
                  <div role="alert" className="p-3 rounded-md border border-[var(--danger)]/40 bg-[var(--danger)]/10 text-xs text-[var(--danger)]">
                    {exportError}
                  </div>
                )}

                {isRendering ? (
                  <div className="space-y-3" aria-live="polite">
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
                        {!progress || progress.phase === 'preparing'
                          ? 'Preparing audio and encoder…'
                          : progress.phase === 'finishing'
                            ? 'Finishing file…'
                            : `Rendering ${formatTimecode(progress.mediaSec, true)} / ${formatTimecode(progress.durationSec, true)}`}
                      </span>
                      <span className="font-mono-time text-[var(--text-primary)]">{pct}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-[var(--bg-surface-raised)] overflow-hidden">
                      <div className="h-full bg-[var(--accent)] transition-all duration-150" style={{ width: `${pct}%` }} />
                    </div>
                    {progress?.phase === 'rendering' && (
                      <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                        About {formatDuration(progress.etaSec)} left · {progress.speed > 0 ? `${progress.speed.toFixed(1)}× realtime` : 'measuring speed…'}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => abortRef.current?.abort()}
                      className="px-3.5 py-1.5 rounded-md border border-[var(--border-strong)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      Cancel render
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {finished && (
                      <div className="p-3.5 rounded-lg border border-[var(--success)]/40 bg-[var(--success)]/10 text-xs space-y-2.5">
                        <div className="text-[var(--text-primary)] font-medium">
                          Video ready · {formatTimecode(finished.result.durationSec, true)} · {(finished.blob.size / 1_048_576).toFixed(1)} MB
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          Rendered in {formatDuration(finished.result.elapsedSec)} ({finished.result.speed.toFixed(1)}× realtime) · {finished.result.videoEncoder}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => saveFinished(finished)}
                            className="px-3 py-2 rounded-md border border-[var(--border-strong)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Download again
                          </button>
                          <button
                            type="button"
                            onClick={handleShare}
                            className="px-3 py-2 rounded-md border border-[var(--border-strong)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                            Share
                          </button>
                        </div>
                        {shareError && <div className="text-[11px] text-[var(--danger)]">{shareError}</div>}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={handleVideoExport}
                      className="px-5 py-2.5 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold hover:opacity-90 inline-flex items-center gap-2"
                    >
                      <Download className="w-4 h-4" />
                      {finished ? 'Render again' : <>Render &amp; download video</>}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold">
                      {FORMAT_OPTIONS.find((f) => f.id === format)?.label}
                    </h2>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">
                      {project.lyrics.length} timed lines ready to copy or download.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="px-3 py-2 rounded-md border border-[var(--border-strong)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-[var(--success)]" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={handleTextDownload}
                      className="px-4 py-2 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-medium hover:opacity-90 inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download
                    </button>
                  </div>
                </div>

                <pre className="p-4 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs font-mono-time text-[var(--text-secondary)] overflow-auto max-h-[380px] whitespace-pre-wrap studio-scroll">
                  {textOutput || 'No lyrics in this project yet.'}
                </pre>
              </>
            )}
          </div>
        </div>
      </div>
    </main>
  );
};
