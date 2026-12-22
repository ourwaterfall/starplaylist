import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, Film, FileText, Layers, ListPlus, ListVideo, Loader2, RotateCcw, Zap } from 'lucide-react';
import type { AspectRatio, ExportFormat, LyricAnimationStyle, LyricProject, UserPreferences } from '../types/studio';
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
  type ExportFps,
  type ExportResolution,
} from '../utils/exportPlan';
import { exportQueue, makeThumbnail } from '../utils/exportQueue/browserQueue';
import { EMBEDDED_SAVE_HELP, isEmbeddedFrame } from '../utils/exportQueue/saveSupport';
import { blobsForSnapshot, captureMedia, styleLabelOf, variantSnapshot } from '../utils/exportQueue/jobInputs';
import { countVariants, expandVariants, MAX_VARIANTS_PER_ADD, sortJobs, type Variant } from '../utils/exportQueue/queueModel';
import type { EnqueueItem } from '../utils/exportQueue/queueManager';
import { ExportJobCard } from './exportQueue/ExportJobCard';
import { useQueueState } from './exportQueue/useExportQueue';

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
  /** Kept for compatibility: queued exports render in the background, so playback is no longer paused. */
  onPauseMainPlayback?: () => void;
}

const ASPECTS: AspectRatio[] = ['16:9', '9:16', '1:1', '4:3'];
const RESOLUTIONS: ExportResolution[] = ['1080p', '720p'];
const FPS_OPTIONS: ExportFps[] = [24, 30, 60];

function toggle<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

const Chip: React.FC<{ on: boolean; onClick: () => void; children: React.ReactNode }> = ({ on, onClick, children }) => (
  <button
    type="button"
    aria-pressed={on}
    onClick={onClick}
    className="ui-chip !text-xs"
  >
    {on && <Check className="w-3 h-3 text-[var(--accent)] ui-pop" />}
    {children}
  </button>
);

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

export const ExportView: React.FC<ExportViewProps> = ({
  project,
  preferences,
  audioElementRef,
  backdropVideoRef,
  backdropPhotosRef,
}) => {
  const [format, setFormat] = useState<ExportFormat>('webm');
  const [resolution, setResolution] = useState<ExportResolution>(preferences.defaultExportResolution);
  const [fps, setFps] = useState<ExportFps>(preferences.defaultExportFps);
  const [bitratePrefs, setBitratePrefs] = useState<SavedBitratePrefs>(() => loadSavedBitratePrefs());
  const [exportError, setExportError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState<null | 'now' | 'queue' | 'variants'>(null);
  const [copied, setCopied] = useState(false);
  const [variantsOpen, setVariantsOpen] = useState(false);
  const [vAspects, setVAspects] = useState<AspectRatio[]>(() => [project.aspectRatio]);
  const [vResolutions, setVResolutions] = useState<ExportResolution[]>(() => [preferences.defaultExportResolution]);
  const [vFps, setVFps] = useState<ExportFps[]>(() => [preferences.defaultExportFps]);
  const [vStyles, setVStyles] = useState<LyricAnimationStyle[]>(() => [project.style.animationStyle]);
  const queueState = useQueueState();
  const embedded = useMemo(() => isEmbeddedFrame(), []);

  const updateBitratePrefs = (next: SavedBitratePrefs) => {
    setBitratePrefs(next);
    saveBitratePrefs(next);
  };

  const bitrateFor = (res: ExportResolution, f: ExportFps) =>
    bitratePrefs.customBitrateBps !== null ? clampVideoBitrate(bitratePrefs.customBitrateBps) : videoBitrate(res, f, bitratePrefs.qualityPct);
  const qualityFor = (res: ExportResolution, f: ExportFps) =>
    bitratePrefs.customBitrateBps !== null ? qualityPctFromBitrate(res, f, bitrateFor(res, f)) : bitratePrefs.qualityPct;

  const effectiveBitrateBps = bitrateFor(resolution, fps);
  const displayQualityPct = qualityFor(resolution, fps);

  /** The project's styles that have their own saved settings (offered as style variants). */
  const styleChoices = useMemo(() => {
    const ids = new Set<LyricAnimationStyle>([project.style.animationStyle]);
    for (const k of Object.keys(project.styleSettings ?? {})) ids.add(k as LyricAnimationStyle);
    return Array.from(ids).map((id) => ({ id, label: styleLabelOf(id) }));
  }, [project.style.animationStyle, project.styleSettings]);

  // Variant picks follow the project when you switch to another one.
  const [variantProjectId, setVariantProjectId] = useState(project.id);
  if (variantProjectId !== project.id) {
    setVariantProjectId(project.id);
    setVAspects([project.aspectRatio]);
    setVStyles([project.style.animationStyle]);
  }

  const projectJobs = useMemo(
    () => sortJobs(queueState.jobs.filter((j) => j.projectId === project.id)).sort((a, b) => {
      const rank = (s: string) => (s === 'done' || s === 'failed' || s === 'cancelled' ? 1 : 0);
      return rank(a.status) - rank(b.status) || (rank(a.status) ? (b.finishedAt ?? 0) - (a.finishedAt ?? 0) : 0);
    }),
    [queueState, project.id]
  );
  const otherPending = queueState.jobs.filter((j) => j.projectId !== project.id && (j.status === 'queued' || j.status === 'preparing' || j.status === 'rendering' || j.status === 'saving')).length;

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

  /**
   * Freezes the project as it is right now (one job per variant) and hands it to the background
   * queue. Song, background video and photos are copied into the queue's own storage, so editing,
   * switching projects or deleting a photo afterwards changes nothing about these exports.
   */
  const enqueue = async (variants: Variant[], mode: 'now' | 'queue' | 'variants') => {
    if (!variants.length || adding) return;
    const q = exportQueue();
    q.primeNotifications(); // must run inside the tap
    setAdding(mode);
    setExportError(null);
    setNotice(null);
    try {
      const snaps = variants.map((v) => ({ v, snap: variantSnapshot(project, { style: v.style, aspectRatio: v.aspectRatio }) }));
      const needVideo = snaps.some(({ snap }) => styleUsesVideoBackdrop(snap.style));
      const media = await captureMedia(project, audioElementRef.current, backdropVideoRef.current, needVideo);
      const assetCache = new Map<string, Promise<Blob | null>>();
      const multiStyle = new Set(snaps.map(({ snap }) => snap.style.animationStyle)).size > 1;
      const items: EnqueueItem[] = [];
      for (const { v, snap } of snaps) {
        const sameStyle = snap.style.animationStyle === project.style.animationStyle;
        items.push({
          snapshot: snap,
          settings: {
            aspectRatio: v.aspectRatio,
            resolution: v.resolution,
            fps: v.fps,
            qualityPct: qualityFor(v.resolution, v.fps),
            videoBitrateBps: bitrateFor(v.resolution, v.fps),
          },
          styleLabel: styleLabelOf(snap.style.animationStyle),
          nameWithStyle: multiStyle,
          thumbnail: makeThumbnail(snap, sameStyle ? backdropPhotosRef?.current ?? null : null),
          blobs: await blobsForSnapshot(snap, media, assetCache),
        });
      }
      const added = await q.add(items, { front: mode === 'now' });
      const n = added.length;
      setNotice(
        mode === 'now'
          ? otherPending || projectJobs.some((j) => j.status === 'preparing' || j.status === 'rendering' || j.status === 'saving')
            ? 'Added as the next export. It starts as soon as the current one finishes.'
            : 'Exporting in the background. Keep editing or leave this screen; you will get a message when it is ready.'
          : `${n} ${n === 1 ? 'video' : 'videos'} added to the queue.${media.song ? '' : ' (No song file was found, so they will be silent.)'}`
      );
    } catch (err) {
      console.error('[export] could not queue', err);
      const quota = (err as Error)?.name === 'QuotaExceededError';
      setExportError(
        quota
          ? 'Your device is out of storage for the export queue. Download and clear finished videos, then try again.'
          : err instanceof Error && err.message
            ? `Could not add to the queue: ${err.message}`
            : 'Could not add to the queue.'
      );
    } finally {
      setAdding(null);
    }
  };

  const single: Variant = { aspectRatio: project.aspectRatio, resolution, fps, style: null };
  const variantChoice = { aspectRatios: vAspects, resolutions: vResolutions, fps: vFps, styles: vStyles };
  const variantCount = countVariants(variantChoice);
  const variantSizeMb = useMemo(() => {
    let mb = 0;
    for (const v of expandVariants(variantChoice).variants) mb += estimateExportSizeMb(project.durationSec, bitrateFor(v.resolution, v.fps));
    return mb;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vAspects, vResolutions, vFps, vStyles, bitratePrefs, project.durationSec]);

  const dims = getExportDimensions(project.aspectRatio, resolution);
  const bitrateMbps = effectiveBitrateBps / 1_000_000;
  const mbps = bitrateMbps.toFixed(1);
  const qualityLabel = exportQualityLabel(displayQualityPct);
  const estSizeMb = estimateExportSizeMb(project.durationSec, effectiveBitrateBps);
  const isDefaultQuality =
    bitratePrefs.customBitrateBps === null && bitratePrefs.qualityPct === DEFAULT_EXPORT_QUALITY_PCT;

  return (
    <main className="flex-1 overflow-y-auto studio-scroll">
      <div className="ui-page !max-w-6xl space-y-6 sm:space-y-8 ui-fade">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <span className="ui-eyebrow">Render &amp; download</span>
            <h1 className="ui-page-title">Export</h1>
            <p className="ui-page-lead truncate">
              {project.title} · {project.artist} · {formatTimecode(project.durationSec)} · {project.aspectRatio}
            </p>
          </div>
          <button
            type="button"
            onClick={() => exportQueue().openPanel()}
            className="ui-btn ui-btn-secondary ui-btn-pill !h-10 self-start sm:self-auto"
          >
            <ListVideo className="w-4 h-4 text-[var(--accent)]" />
            Export queue{queueState.jobs.length ? ` (${queueState.jobs.length})` : ''}
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-4 lg:gap-6 items-start min-w-0">
          {/* Format list: a swipeable row on phones, a list beside the panel on desktop */}
          <div
            className="flex lg:flex-col gap-2 overflow-x-auto lg:overflow-visible no-scrollbar snap-x snap-mandatory -mx-4 px-4 sm:-mx-8 sm:px-8 lg:mx-0 lg:px-0 pb-1 lg:pb-0 min-w-0 lg:sticky lg:top-0"
            role="listbox"
            aria-label="Export formats"
          >
            {FORMAT_OPTIONS.map((opt) => {
              const active = format === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => setFormat(opt.id)}
                  className={`snap-start shrink-0 w-[min(15rem,72vw)] lg:w-full text-left px-3.5 py-3 rounded-2xl border transition-[background-color,border-color,box-shadow] duration-200 flex items-start gap-3 ${
                    active
                      ? 'bg-[var(--accent-soft)] border-[color-mix(in_srgb,var(--accent)_55%,transparent)] text-[var(--text-primary)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--accent)_10%,transparent)]'
                      : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                      active ? 'bg-[var(--accent)] text-[var(--accent-ink)] shadow-[var(--accent-glow)]' : 'bg-[color-mix(in_srgb,var(--text-primary)_6%,transparent)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {opt.id === 'webm' ? <Film className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold">{opt.label}</span>
                    <span className="block text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">{opt.desc}</span>
                  </span>
                </button>
              );
            })}
          </div>

          {/* Format detail / action panel */}
          <div key={format} className="ui-card ui-fade !rounded-2xl p-4 sm:p-6 space-y-5 min-w-0">
            {format === 'webm' ? (
              <>
                <div>
                  <h2 className="text-lg font-semibold tracking-[-0.015em]">High-Bitrate Studio Video Render</h2>
                  <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed">
                    Renders every frame of the full song into an MP4 with the complete audio, in the background. Queue as many versions as you like; they render one after another while you keep editing, switch projects or leave this screen.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="export-res" className="text-xs text-[var(--text-secondary)] block">
                      Resolution
                    </label>
                    <select
                      id="export-res"
                      value={resolution}
                      onChange={(e) => setResolution(e.target.value as ExportResolution)}
                      className="ui-field !h-10 text-[13px]"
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
                      value={fps}
                      onChange={(e) => setFps(Number(e.target.value) as ExportFps)}
                      className="ui-field !h-10 text-[13px]"
                    >
                      <option value={24}>24 fps</option>
                      <option value={30}>30 fps</option>
                      <option value={60}>60 fps</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-4 rounded-xl bg-[color-mix(in_srgb,var(--text-primary)_3%,var(--bg-input))] ring-1 ring-[var(--border-subtle)] p-4">
                  <div className="flex items-center justify-between gap-3 min-h-[20px]">
                    <span className="ui-eyebrow">Quality &amp; Bitrate</span>
                    {!isDefaultQuality && (
                      <button
                        type="button"
                        onClick={() => updateBitratePrefs({ qualityPct: DEFAULT_EXPORT_QUALITY_PCT, customBitrateBps: null })}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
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
                      value={displayQualityPct}
                      onChange={(e) => {
                        const q = clampExportQualityPct(Number(e.target.value));
                        updateBitratePrefs({ qualityPct: q, customBitrateBps: null });
                      }}
                      className="w-full studio-slider"
                    />
                    <div className="flex justify-between text-[11px] text-[var(--text-muted)]">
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
                      value={Number(bitrateMbps.toFixed(1))}
                      onChange={(e) => {
                        const bps = clampVideoBitrate(Number(e.target.value) * 1_000_000);
                        updateBitratePrefs({
                          qualityPct: qualityPctFromBitrate(resolution, fps, bps),
                          customBitrateBps: bps,
                        });
                      }}
                      className="w-full studio-slider"
                    />
                    <div className="flex justify-between text-[11px] text-[var(--text-muted)] tabular-nums">
                      <span>1.0 Mbps</span>
                      <span>25.0 Mbps</span>
                      <span>50.0 Mbps</span>
                    </div>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-[color-mix(in_srgb,var(--text-primary)_3%,var(--bg-input))] ring-1 ring-[var(--border-subtle)] text-xs text-[var(--text-muted)] space-y-1 tabular-nums leading-relaxed">
                  <div>Output: {dims.width} × {dims.height} · {fps} fps · MP4 (H.264, hardware when available)</div>
                  <div>
                    Video {mbps} Mbps ({qualityLabel}) · Audio AAC 160 kbps · Est. ~{estSizeMb.toFixed(1)} MB
                  </div>
                </div>

                {embedded && (
                  <div role="note" className="p-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] text-xs text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 flex-1">{EMBEDDED_SAVE_HELP}</span>
                    <button type="button" className="text-[11px] font-semibold text-[var(--accent)] shrink-0" onClick={() => exportQueue().openAppInNewTab()}>
                      Open Cadence in new tab
                    </button>
                  </div>
                )}
                {exportError && (
                  <div role="alert" className="ui-fade p-3 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger)]/10 text-xs text-[var(--danger)]">
                    {exportError}
                  </div>
                )}
                {notice && (
                  <div role="status" className="ui-fade p-3 rounded-xl border border-[var(--success)]/40 bg-[var(--success)]/10 text-xs text-[var(--text-primary)] flex items-center justify-between gap-3">
                    <span>{notice}</span>
                    <button type="button" className="shrink-0 text-[11px] font-semibold text-[var(--accent)]" onClick={() => exportQueue().openPanel()}>
                      View queue
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={adding !== null}
                    onClick={() => void enqueue([single], 'now')}
                    className="ui-btn ui-btn-primary ui-btn-lg ui-btn-pill max-sm:flex-1"
                  >
                    {adding === 'now' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
                    Export now
                  </button>
                  <button
                    type="button"
                    disabled={adding !== null}
                    onClick={() => void enqueue([single], 'queue')}
                    className="ui-btn ui-btn-secondary ui-btn-lg ui-btn-pill max-sm:flex-1"
                  >
                    {adding === 'queue' ? <Loader2 className="w-4 h-4 animate-spin" /> : <ListPlus className="w-4 h-4" />}
                    Add to queue
                  </button>
                  <button
                    type="button"
                    aria-expanded={variantsOpen}
                    onClick={() => setVariantsOpen((o) => !o)}
                    className={`ui-btn ui-btn-ghost ui-btn-lg ui-btn-pill border !border-dashed !border-[var(--border-strong)] max-sm:w-full ${variantsOpen ? '!border-solid !border-[color-mix(in_srgb,var(--accent)_60%,transparent)] !text-[var(--text-primary)] !bg-[var(--accent-soft)]' : ''}`}
                  >
                    <Layers className="w-4 h-4" />
                    Add variants…
                  </button>
                </div>
                <p className="text-[11px] text-[var(--text-muted)] leading-relaxed -mt-2">
                  <b className="text-[var(--text-secondary)]">Export now</b> renders next; <b className="text-[var(--text-secondary)]">Add to queue</b> lines it up behind the others. Each job keeps the lyrics, timing, style and audio exactly as they are when you tap, so you can keep editing. Keep Cadence open for fastest exports; unfinished exports resume when you come back.
                </p>

                {variantsOpen && (
                  <div className="ui-sheet rounded-xl bg-[color-mix(in_srgb,var(--text-primary)_3%,var(--bg-input))] ring-1 ring-[var(--border-subtle)] p-4 space-y-3.5">
                    <div>
                      <div className="text-xs font-medium text-[var(--text-primary)]">Export several versions at once</div>
                      <p className="text-[11px] text-[var(--text-muted)] mt-0.5">Tick what you want; one video is queued for every combination. Quality and bitrate come from the settings above.</p>
                    </div>
                    <div className="space-y-1.5">
                      <div className="text-[11px] text-[var(--text-secondary)]">Aspect ratio</div>
                      <div className="flex flex-wrap gap-1.5">
                        {ASPECTS.map((a) => (
                          <Chip key={a} on={vAspects.includes(a)} onClick={() => setVAspects((l) => toggle(l, a))}>
                            {a}
                            {a === project.aspectRatio ? ' (current)' : ''}
                          </Chip>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <div className="text-[11px] text-[var(--text-secondary)]">Resolution</div>
                        <div className="flex flex-wrap gap-1.5">
                          {RESOLUTIONS.map((r) => (
                            <Chip key={r} on={vResolutions.includes(r)} onClick={() => setVResolutions((l) => toggle(l, r))}>
                              {r}
                            </Chip>
                          ))}
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <div className="text-[11px] text-[var(--text-secondary)]">Frame rate</div>
                        <div className="flex flex-wrap gap-1.5">
                          {FPS_OPTIONS.map((f) => (
                            <Chip key={f} on={vFps.includes(f)} onClick={() => setVFps((l) => toggle(l, f))}>
                              {f} fps
                            </Chip>
                          ))}
                        </div>
                      </div>
                    </div>
                    {styleChoices.length > 1 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] text-[var(--text-secondary)]">Style (each with this project's own settings for it)</div>
                        <div className="flex flex-wrap gap-1.5">
                          {styleChoices.map((s) => (
                            <Chip key={s.id} on={vStyles.includes(s.id)} onClick={() => setVStyles((l) => toggle(l, s.id))}>
                              {s.label}
                              {s.id === project.style.animationStyle ? ' (current)' : ''}
                            </Chip>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <button
                        type="button"
                        disabled={adding !== null || variantCount === 0}
                        onClick={() => void enqueue(expandVariants(variantChoice).variants, 'variants')}
                        className="ui-btn ui-btn-primary ui-btn-pill !h-10"
                      >
                        {adding === 'variants' ? <Loader2 className="w-4 h-4 animate-spin" /> : <ListPlus className="w-4 h-4" />}
                        Add {Math.min(variantCount, MAX_VARIANTS_PER_ADD)} {Math.min(variantCount, MAX_VARIANTS_PER_ADD) === 1 ? 'video' : 'videos'} to queue
                      </button>
                      <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                        {variantCount === 0
                          ? 'Pick at least one of each.'
                          : `~${variantSizeMb >= 1024 ? `${(variantSizeMb / 1024).toFixed(1)} GB` : `${Math.round(variantSizeMb)} MB`} in total`}
                        {variantCount > MAX_VARIANTS_PER_ADD ? ` · only the first ${MAX_VARIANTS_PER_ADD} are added at once` : ''}
                      </span>
                    </div>
                  </div>
                )}

                {projectJobs.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-[var(--text-primary)]">This project's exports</h3>
                      {otherPending > 0 && (
                        <button type="button" className="text-[11px] text-[var(--accent)] font-medium" onClick={() => exportQueue().openPanel()}>
                          +{otherPending} from other projects in the queue
                        </button>
                      )}
                    </div>
                    <ul className="space-y-2">
                      {projectJobs.slice(0, 8).map((j) => (
                        <ExportJobCard key={j.id} job={j} compact />
                      ))}
                    </ul>
                    {projectJobs.length > 8 && (
                      <button type="button" className="text-[11px] text-[var(--accent)] font-medium" onClick={() => exportQueue().openPanel()}>
                        Show all {projectJobs.length} in the queue
                      </button>
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-lg font-semibold tracking-[-0.015em]">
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
                      className="ui-btn ui-btn-secondary ui-btn-pill"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-[var(--success)]" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={handleTextDownload}
                      className="ui-btn ui-btn-primary ui-btn-pill"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download
                    </button>
                  </div>
                </div>

                <pre className="p-4 rounded-xl bg-[var(--bg-input)] ring-1 ring-[var(--border-subtle)] shadow-[inset_0_1px_3px_rgba(0,0,0,0.2)] text-xs leading-relaxed font-mono-time text-[var(--text-secondary)] overflow-auto max-h-[420px] whitespace-pre-wrap studio-scroll">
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
