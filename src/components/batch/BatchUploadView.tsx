import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronsUp,
  Copy,
  Download,
  FileAudio,
  Film,
  Loader2,
  Palette,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ProviderBadge, QualityBadge, SttTriedList } from '../QualityBadge';
import type { LyricAnimationStyle, LyricProject } from '../../types/studio';
import { ANIMATION_STYLES } from '../../data/presets';
import { isHiddenStyle } from '../../data/styleLibrary';
import { styleThumbUrl } from '../../data/styleThumbs';
import { batchQueue, addFilesToBatch, describeSkippedFiles } from '../../utils/batchImport/browserBatch';
import {
  isRunning,
  MAX_CONCURRENCY,
  MIN_CONCURRENCY,
  STATUS_LABELS,
  summarize,
  type BatchItem,
  type BatchStatus,
} from '../../utils/batchImport/queueModel';
import { DEFAULT_COPY_GROUPS, SETTINGS_GROUPS, spreadStyles, type SettingsGroupId } from '../../utils/settingsCopy';
import { GALLERY_AUDIO_VIDEO_ACCEPT, MEDIA_FILE_ACCEPT } from '../../utils/uploadMedia';
import { SYNC_EFFORT_LABELS, type SyncEffort } from '../../utils/syncSettings';
import { formatTimecode } from '../../utils/lyrics';
import { formatSection } from '../../utils/sectionPlacement';
import { TRANSLATE_LANGUAGES, loadTranslateDefault, saveTranslateDefault } from '../../utils/lyricTranslate';
import type { LyricsTranslateSettings } from '../../types/studio';
import { useBatchState } from './useBatchQueue';
import { ProgressRing } from '../ui/ProgressRing';
import { Crystal } from '../ui';

export interface BatchUploadViewProps {
  projects: LyricProject[];
  defaultSyncEffort: SyncEffort;
  onSyncEffortChange?: (v: SyncEffort) => void;
  onOpenProject: (id: string) => void;
  /** Sets the style of finished videos (project id -> style). */
  onApplyStyles: (choice: Map<string, LyricAnimationStyle>) => void;
  /** Copies the ticked setting groups from one video to others. */
  onCopySettings: (fromProjectId: string, toProjectIds: string[], groups: SettingsGroupId[]) => void;
  /** Adds the finished videos to the export queue. */
  onExportProjects: (projectIds: string[]) => void | Promise<void>;
  /** "Publish audio + timing" for one video. */
  onPublishBundle: (projectId: string) => void | Promise<void>;
  onGoToProjects?: () => void;
  /** Puts back the lyrics a finished song had before the automatic pin + review. */
  onUndoReview?: (projectId: string, itemId: string) => void | Promise<void>;
  /** "Wrong song?": pins the named song's official lyrics onto the finished song. */
  onCorrectSong?: (projectId: string, itemId: string, title: string, artist: string) => Promise<void>;
  /** "Translate lyrics" for finished videos (the original lyrics are kept). Resolves to a short note. */
  onTranslateProjects?: (projectIds: string[], cfg: LyricsTranslateSettings) => Promise<string>;
  /** "Wrong section?": the lyrics of another place in the same song. */
  onPickSection?: (projectId: string, itemId: string, choice: { songSecAtClipStart: number; speed: number }) => Promise<void>;
  /** Forgets the remembered audio so skipped duplicates can be uploaded again. */
  onClearAudioHistory?: () => void;
}

const ALL_STYLE_OPTIONS = ANIMATION_STYLES.map((s) => ({ id: s.id, label: s.label, bg: s.swatchBg, fg: s.swatchFg }));
/** The styles offered for a batch (hidden styles left out; a batch saved with one still shows its name). */
const STYLE_OPTIONS = ALL_STYLE_OPTIONS.filter((o) => !isHiddenStyle(o.id));
const styleLabel = (id: string | null | undefined) => ALL_STYLE_OPTIONS.find((s) => s.id === id)?.label ?? 'Default style';

const STATUS_TONE: Record<BatchStatus, string> = {
  queued: 'text-[var(--text-secondary)] bg-[var(--bg-input)]',
  extracting: 'text-[var(--accent)] bg-[var(--accent-soft)]',
  transcribing: 'text-[var(--accent)] bg-[var(--accent-soft)]',
  syncing: 'text-[var(--accent)] bg-[var(--accent-soft)]',
  saving: 'text-[var(--accent)] bg-[var(--accent-soft)]',
  done: 'text-[var(--success)] bg-[color-mix(in_srgb,var(--success)_14%,transparent)]',
  failed: 'text-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_14%,transparent)]',
  retrying: 'text-[var(--warning,#f5a524)] bg-[color-mix(in_srgb,var(--warning,#f5a524)_14%,transparent)]',
  paused: 'text-[var(--text-secondary)] bg-[var(--bg-input)]',
  cancelled: 'text-[var(--text-muted)] bg-[var(--bg-input)]',
};

function formatSize(bytes: number): string {
  if (!bytes) return '';
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

const IconBtn: React.FC<{ label: string; onClick: () => void; disabled?: boolean; tone?: 'danger' | 'accent'; children: React.ReactNode }> = ({ label, onClick, disabled, tone, children }) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    disabled={disabled}
    onClick={onClick}
    className={`w-9 h-9 sm:w-8 sm:h-8 inline-flex items-center justify-center rounded-lg disabled:opacity-30 hover:bg-[var(--bg-surface-hover)] ${
      tone === 'danger' ? 'text-[var(--text-muted)] hover:text-[var(--danger)]' : tone === 'accent' ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
    }`}
  >
    {children}
  </button>
);

/** A style chip with its thumbnail (falls back to the style's swatch colours). */
const StyleChip: React.FC<{ id: LyricAnimationStyle; selected: boolean; onClick: () => void; badge?: React.ReactNode }> = ({ id, selected, onClick, badge }) => {
  const s = ALL_STYLE_OPTIONS.find((x) => x.id === id)!;
  const [broken, setBroken] = useState(false);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      aria-label={s.label}
      onClick={onClick}
      data-style-chip={id}
      className={`relative rounded-xl overflow-hidden border text-left transition-colors ${selected ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]' : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'}`}
    >
      <div className="aspect-video w-full flex items-center justify-center text-[11px] font-semibold" style={{ background: s.bg, color: s.fg }}>
        {!broken ? <img src={styleThumbUrl(id)} alt="" loading="lazy" className="w-full h-full object-cover" onError={() => setBroken(true)} /> : s.label}
      </div>
      <div className="px-2 py-1.5 text-[11px] font-medium truncate bg-[var(--bg-surface)]">{s.label}</div>
      {selected && (
        <span className="absolute top-1 right-1 w-5 h-5 rounded-full bg-[var(--accent)] text-[var(--accent-ink)] flex items-center justify-center">
          <CheckCircle2 className="w-3.5 h-3.5" />
        </span>
      )}
      {badge}
    </button>
  );
};

/** Bottom sheet on phones, centred dialog on larger screens. */
const Sheet: React.FC<{ title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; testId?: string }> = ({ title, onClose, children, footer, testId }) => (
  <div role="dialog" aria-modal="true" aria-label={title} data-testid={testId} className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center pt-2 sm:p-4">
    <div aria-hidden="true" className="absolute inset-0 ui-scrim" />
    <div className="ui-dialog ui-dialog-sheet ui-sheet-fit relative w-full sm:max-w-xl max-sm:!rounded-b-none text-[var(--text-primary)]">
      <div className="ui-grabber sm:hidden" aria-hidden="true" />
      <div className="ui-sheet-head px-4 py-3 flex items-center justify-between border-b border-[var(--border-subtle)]">
        <h2 className="font-display text-[22px] leading-tight">{title}</h2>
        <IconBtn label="Close" onClick={onClose}>
          <X className="w-4 h-4" />
        </IconBtn>
      </div>
      <div className="ui-sheet-body studio-scroll p-4 space-y-4">{children}</div>
      {footer ? <div className="ui-sheet-foot flex items-center justify-end gap-2">{footer}</div> : <div className="shrink-0 pb-[env(safe-area-inset-bottom)]" />}
    </div>
  </div>
);

const primaryBtn = 'h-10 sm:h-9 px-4 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold hover:opacity-90 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap';
const ghostBtn = 'h-10 sm:h-9 px-3 rounded-lg border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap';

export const BatchUploadView: React.FC<BatchUploadViewProps> = ({
  projects,
  defaultSyncEffort,
  onSyncEffortChange,
  onOpenProject,
  onApplyStyles,
  onCopySettings,
  onExportProjects,
  onPublishBundle,
  onGoToProjects,
  onUndoReview,
  onCorrectSong,
  onTranslateProjects,
  onPickSection,
  onClearAudioHistory,
}) => {
  const state = useBatchState();
  const [trDefault, setTrDefault] = useState<LyricsTranslateSettings>(() => loadTranslateDefault());
  const q = batchQueue();
  const items = state.items;
  const s = useMemo(() => summarize(items), [items]);
  const inputRef = useRef<HTMLInputElement>(null);
  const allFilesInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [newEffort, setNewEffort] = useState<SyncEffort>(defaultSyncEffort);
  const [newStyle, setNewStyle] = useState<LyricAnimationStyle | ''>('');
  const [newLanguage, setNewLanguage] = useState('');
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [sheet, setSheet] = useState<null | 'style' | 'copy'>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeHasDuplicates, setNoticeHasDuplicates] = useState(false);
  const now = useNow(items.some((i) => i.status === 'retrying') || state.holdUntil > Date.now());
  const holdSec = state.holdUntil > now ? Math.ceil((state.holdUntil - now) / 1000) : 0;
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  // selection only ever holds items still in the list
  useEffect(() => {
    setSelected((prev) => {
      const ids = new Set(items.map((i) => i.id));
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [items]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => {
      setNotice(null);
      setNoticeHasDuplicates(false);
    }, noticeHasDuplicates ? 15000 : 4000);
    return () => window.clearTimeout(t);
  }, [notice, noticeHasDuplicates]);

  const addFiles = async (list: FileList | File[] | null | undefined) => {
    const files = Array.from(list || []);
    if (!files.length) return;
    const r = await addFilesToBatch(files, { syncEffort: newEffort, styleId: newStyle || null, languageHint: newLanguage.trim() });
    const n = r.added.length;
    const skippedNote = describeSkippedFiles(r);
    // Clearing the history only helps files blocked by it; a same-pick repeat is simply dropped.
    setNoticeHasDuplicates(r.duplicates.some((d) => d.reason === 'history'));
    setNotice(
      n
        ? `${n} ${n === 1 ? 'file' : 'files'} added. The AI works on ${state.settings.concurrency} at a time; the rest start by themselves.${skippedNote ? ` ${skippedNote}` : ''}`
        : skippedNote || 'No audio or video files were found in that pick.'
    );
  };

  const selItems = items.filter((i) => selected.has(i.id));
  const allSelected = items.length > 0 && selItems.length === items.length;
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /** Style for items: finished ones change their project, the others get it when they finish. */
  const applyStyleChoice = (choice: Map<string, LyricAnimationStyle>) => {
    const projectChoice = new Map<string, LyricAnimationStyle>();
    for (const [itemId, styleId] of choice) {
      const it = q.get(itemId);
      if (!it) continue;
      if (it.status === 'done' && it.projectId) projectChoice.set(it.projectId, styleId);
      else q.updateOptions(itemId, { styleId });
    }
    if (projectChoice.size) onApplyStyles(projectChoice);
    setNotice(`Style set on ${choice.size} ${choice.size === 1 ? 'video' : 'videos'}.`);
  };

  const applyCopy = (fromProjectId: string, targetItemIds: string[], groups: SettingsGroupId[]) => {
    const from = projectById.get(fromProjectId);
    if (!from) return;
    const doneTargets: string[] = [];
    let pending = 0;
    for (const id of targetItemIds) {
      const it = q.get(id);
      if (!it) continue;
      if (it.status === 'done' && it.projectId) {
        if (it.projectId !== fromProjectId) doneTargets.push(it.projectId);
      } else {
        q.updateOptions(id, { settingsCopy: { fromProjectId, fromTitle: from.title, groups } });
        pending++;
      }
    }
    if (doneTargets.length) onCopySettings(fromProjectId, doneTargets, groups);
    setNotice(`Settings from "${from.title}" applied to ${doneTargets.length + pending} ${doneTargets.length + pending === 1 ? 'video' : 'videos'}${pending ? ` (${pending} when they finish)` : ''}.`);
  };

  const doneSelected = selItems.filter((i) => i.status === 'done' && i.projectId);

  return (
    <main className="flex-1 overflow-y-auto studio-scroll" data-testid="batch-view">
      <div className="max-w-4xl mx-auto px-3 sm:px-6 py-4 sm:py-8 space-y-4 pb-36">
        {/* Header */}
        <div className="relative flex items-start justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
          <div className="relative flex items-start gap-2 min-w-0 max-sm:pr-24">
            <div className="min-w-0 space-y-2">
              <span className="ui-eyebrow">Many at once</span>
              <h1 className="ui-page-title">Batch <em>uploads</em></h1>
              <p className="ui-page-lead !text-[13px]">
                Add many songs or videos at once. The AI syncs several side by side; each becomes its own project in Recent.
              </p>
            </div>
            <Crystal variant="badge" className="page-crystal" />
          </div>
          {onGoToProjects && (
            <button type="button" onClick={onGoToProjects} className={ghostBtn}>
              Projects
            </button>
          )}
        </div>

        {/* Drop zone + options for new files */}
        <section className="ui-card !rounded-2xl p-3 sm:p-4 space-y-3">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void addFiles(e.dataTransfer.files);
            }}
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click();
            }}
            className={`rounded-xl border border-dashed p-5 text-center cursor-pointer transition-colors ${dragging ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border-strong)] bg-[var(--bg-input)] hover:border-[var(--text-muted)]'}`}
          >
            <input
              ref={inputRef}
              type="file"
              multiple
              accept={GALLERY_AUDIO_VIDEO_ACCEPT}
              aria-label="Choose audio or video files"
              data-testid="batch-file-input"
              className="hidden"
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => {
                const files = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = '';
                void addFiles(files);
              }}
            />
            {/* Files fallback: extension list, so odd downloads (AMR, MKA…) can still be picked. */}
            <input
              ref={allFilesInputRef}
              type="file"
              multiple
              accept={MEDIA_FILE_ACCEPT}
              aria-label="Choose audio or video files from Files (all formats)"
              data-testid="batch-all-files-input"
              className="hidden"
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => {
                const files = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = '';
                void addFiles(files);
              }}
            />
            <Upload className="w-6 h-6 mx-auto text-[var(--accent)]" />
            <div className="text-sm font-semibold mt-1.5">Choose songs or videos</div>
            <div className="text-[11px] text-[var(--text-muted)] mt-0.5">Up to 50 at once · {state.settings.concurrency} {state.settings.concurrency === 1 ? 'is' : 'are'} synced at a time, the rest wait their turn · MP3, WAV, M4A, OGG, FLAC, MP4, MOV, WEBM</div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                allFilesInputRef.current?.click();
              }}
              onKeyDown={(e) => e.stopPropagation()}
              className="text-[11px] font-medium text-[var(--accent)] underline underline-offset-2 mt-1.5"
            >
              File not in the gallery? Browse all file types
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <label className="text-[11px] text-[var(--text-muted)]">
              Sync effort for new files
              <select
                value={newEffort}
                onChange={(e) => {
                  const v = e.target.value as SyncEffort;
                  setNewEffort(v);
                  onSyncEffortChange?.(v);
                }}
                className="mt-1 w-full h-10 sm:h-9 px-2 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
              >
                {(['fastest', 'powerful', 'max'] as SyncEffort[]).map((e) => (
                  <option key={e} value={e}>
                    {SYNC_EFFORT_LABELS[e].title} ({SYNC_EFFORT_LABELS[e].sub})
                  </option>
                ))}
              </select>
            </label>
            <label className="text-[11px] text-[var(--text-muted)]">
              Style for new files
              <select
                value={newStyle}
                onChange={(e) => setNewStyle(e.target.value as LyricAnimationStyle | '')}
                className="mt-1 w-full h-10 sm:h-9 px-2 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
              >
                <option value="">My default style</option>
                {STYLE_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-[11px] text-[var(--text-muted)]">
              Language (optional)
              <input
                value={newLanguage}
                onChange={(e) => setNewLanguage(e.target.value)}
                placeholder="Auto-detect"
                className="mt-1 w-full h-10 sm:h-9 px-2.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </label>
            <label className="text-[11px] text-[var(--text-muted)]">
              Translate lyrics (new files)
              <select
                value={trDefault.on ? trDefault.to : ''}
                onChange={(e) => {
                  const v = e.target.value;
                  const next: LyricsTranslateSettings = v ? { on: true, to: v, show: trDefault.show || 'translated' } : { ...trDefault, on: false };
                  setTrDefault(next);
                  saveTranslateDefault(next);
                }}
                className="mt-1 w-full h-10 sm:h-9 px-2 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                data-testid="batch-translate-default"
              >
                <option value="">Off (original lyrics)</option>
                {TRANSLATE_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    To {l.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>

        {notice && (
          <div
            role="status"
            data-testid="batch-notice"
            className="text-xs rounded-lg px-3 py-2 bg-[var(--accent-soft)] text-[var(--text-primary)] flex flex-wrap items-center justify-between gap-2"
          >
            <span className="min-w-0">{notice}</span>
            {noticeHasDuplicates && onClearAudioHistory && (
              <button
                type="button"
                data-testid="batch-clear-audio-history"
                onClick={() => {
                  onClearAudioHistory();
                  setNoticeHasDuplicates(false);
                  setNotice('Audio history cleared — you can upload those files again.');
                }}
                className="px-2.5 py-1 rounded-md border border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] whitespace-nowrap"
              >
                Clear audio history
              </button>
            )}
          </div>
        )}

        {items.length > 0 && (
          <>
            {/* Overall progress + global controls */}
            <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 sm:p-4 space-y-3" data-testid="batch-summary">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="font-semibold text-[var(--text-primary)]">
                  {s.done} of {s.total} done
                </span>
                <span className="text-[var(--text-muted)] tabular-nums text-right">
                  {s.running} working · {s.waiting} waiting{s.paused ? ` · ${s.paused} paused` : ''}
                  {s.failed ? ` · ${s.failed} failed` : ''}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-[var(--bg-input)] overflow-hidden" role="progressbar" aria-valuenow={s.pct} aria-valuemin={0} aria-valuemax={100} aria-label="Batch progress">
                <div className="h-full bg-[var(--accent)] transition-[width] duration-500" style={{ width: `${s.pct}%` }} />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={ghostBtn} onClick={() => q.pauseAll()} disabled={s.running + s.waiting === 0}>
                  <Pause className="w-3.5 h-3.5" /> Pause all
                </button>
                <button type="button" className={ghostBtn} onClick={() => q.resumeAll()} disabled={s.paused === 0 && !(holdSec > 0 && s.waiting > 0)}>
                  <Play className="w-3.5 h-3.5" /> Resume all
                </button>
                <button type="button" className={ghostBtn} onClick={() => q.retryAllFailed()} disabled={s.failed === 0}>
                  <RotateCcw className="w-3.5 h-3.5" /> Retry failed
                </button>
                <button type="button" className={ghostBtn} onClick={() => q.cancelAll()} disabled={s.running + s.waiting + s.paused === 0}>
                  <Square className="w-3.5 h-3.5" /> Cancel all
                </button>
                <button type="button" className={ghostBtn} onClick={() => q.clearFinished()} disabled={s.done === 0}>
                  Clear finished
                </button>
                <div className="ml-auto flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                  <span id="batch-at-once">At once</span>
                  <div role="radiogroup" aria-labelledby="batch-at-once" className="inline-flex p-0.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                    {Array.from({ length: MAX_CONCURRENCY - MIN_CONCURRENCY + 1 }, (_, k) => k + MIN_CONCURRENCY).map((n) => (
                      <button
                        key={n}
                        type="button"
                        role="radio"
                        aria-checked={state.settings.concurrency === n}
                        onClick={() => q.setSettings({ concurrency: n })}
                        className={`w-8 h-8 sm:w-7 sm:h-7 rounded-md text-xs font-semibold ${state.settings.concurrency === n ? 'bg-[var(--bg-surface-raised)] text-[var(--text-primary)] ring-1 ring-[var(--border-strong)]' : 'text-[var(--text-secondary)]'}`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              {!state.ready && <p className="text-[11px] text-[var(--text-muted)]">Waiting for the app to finish signing in before the AI starts…</p>}
              {holdSec > 0 && s.waiting > 0 && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2" role="status" data-testid="batch-hold">
                  <p className="text-[11px] text-[var(--text-secondary)] min-w-0">
                    <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                      Paused for {holdSec} s ({state.holdReason === 'rate' ? 'rate limit' : 'AI provider busy'})
                    </span>
                    <span className="block text-[var(--text-muted)]">
                      {state.holdReason === 'rate' ? 'The preview server asked the app to slow down. Waiting songs start by themselves when the timer ends.' : 'The AI provider asked us to slow down. Waiting songs start by themselves when the timer ends.'}
                    </span>
                  </p>
                  <button type="button" className={primaryBtn} onClick={() => q.startNow()} data-testid="batch-start-now">
                    <Play className="w-3.5 h-3.5" /> Start now
                  </button>
                </div>
              )}
            </section>

            {/* Select all */}
            <div className="flex items-center justify-between gap-2 px-1">
              <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer min-h-[40px]">
                <input
                  type="checkbox"
                  checked={allSelected}
                  ref={(el) => {
                    if (el) el.indeterminate = selItems.length > 0 && !allSelected;
                  }}
                  onChange={() => setSelected(allSelected ? new Set() : new Set(items.map((i) => i.id)))}
                  className="ui-check"
                  aria-label="Select all"
                />
                Select all ({items.length})
              </label>
              <span className="text-[11px] text-[var(--text-muted)]">Tick videos to set a style or copy settings to many at once</span>
            </div>

            {/* The queue */}
            <ul className="space-y-2" data-testid="batch-list">
              {items.map((it, idx) => (
                <BatchItemCardMemo
                  key={it.id}
                  item={it}
                  index={idx}
                  count={items.length}
                  now={it.status === 'retrying' ? now : 0}
                  maxAttempts={state.settings.maxAttempts}
                  selected={selected.has(it.id)}
                  onToggle={() => toggle(it.id)}
                  expanded={expanded === it.id}
                  onExpand={() => setExpanded((e) => (e === it.id ? null : it.id))}
                  project={it.projectId ? projectById.get(it.projectId) : undefined}
                  onOpenProject={onOpenProject}
                  onStyle={(styleId) => applyStyleChoice(new Map([[it.id, styleId]]))}
                  onPublishBundle={onPublishBundle}
                  onUndoReview={onUndoReview}
                  onCorrectSong={onCorrectSong}
                  onPickSection={onPickSection}
                />
              ))}
            </ul>
          </>
        )}

        {items.length === 0 && (
          <p className="text-center text-xs text-[var(--text-muted)] py-6">
            Nothing in the queue. Finished songs are in{' '}
            <button type="button" className="underline" onClick={onGoToProjects}>
              Projects → Recent
            </button>
            .
          </p>
        )}
      </div>

      {/* Selection bar */}
      {selItems.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-40 px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2 pointer-events-none" data-testid="batch-selection-bar">
          <div className="max-w-4xl mx-auto pointer-events-auto rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface-raised)] shadow-2xl p-2 flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold px-2 whitespace-nowrap">{selItems.length} selected</span>
            <button type="button" className={primaryBtn} onClick={() => setSheet('style')}>
              <Palette className="w-3.5 h-3.5" /> Style
            </button>
            <button type="button" className={ghostBtn} onClick={() => setSheet('copy')}>
              <Copy className="w-3.5 h-3.5" /> Copy settings
            </button>
            <button
              type="button"
              className={ghostBtn}
              disabled={doneSelected.length === 0}
              onClick={() => {
                void onExportProjects(doneSelected.map((i) => i.projectId!));
                setNotice(`${doneSelected.length} ${doneSelected.length === 1 ? 'video' : 'videos'} added to the export queue.`);
              }}
            >
              <Download className="w-3.5 h-3.5" /> Export {doneSelected.length ? `(${doneSelected.length})` : ''}
            </button>
            <select
              aria-label="Sync effort for the selected songs"
              value=""
              onChange={(e) => {
                const v = e.target.value as SyncEffort;
                if (!v) return;
                q.updateOptionsMany(selItems.filter((i) => i.status !== 'done').map((i) => i.id), { syncEffort: v });
                setNotice(`Sync effort set to ${SYNC_EFFORT_LABELS[v].title} for the selected songs that have not finished.`);
              }}
              className="h-10 sm:h-9 px-2 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]"
            >
              <option value="">Effort…</option>
              <option value="fastest">Normal</option>
              <option value="powerful">Powerful</option>
              <option value="max">Ultra Max</option>
            </select>
            {onTranslateProjects && (
              <select
                aria-label="Translate the selected videos"
                value=""
                disabled={doneSelected.length === 0}
                onChange={(e) => {
                  const v = e.target.value;
                  if (!v) return;
                  const cfg: LyricsTranslateSettings = v === 'off' ? { ...trDefault, on: false } : { on: true, to: v, show: 'translated' };
                  setNotice('Translating…');
                  void onTranslateProjects(doneSelected.map((i) => i.projectId!), cfg).then(setNotice, (x) => setNotice(x instanceof Error ? x.message : String(x)));
                }}
                className="h-10 sm:h-9 px-2 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]"
                data-testid="batch-translate"
              >
                <option value="">Translate…</option>
                <option value="off">Original lyrics</option>
                {TRANSLATE_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name}
                  </option>
                ))}
              </select>
            )}
            <IconBtn label="Clear selection" onClick={() => setSelected(new Set())}>
              <X className="w-4 h-4" />
            </IconBtn>
          </div>
        </div>
      )}

      {sheet === 'style' && (
        <StyleSheet
          items={selItems}
          projectById={projectById}
          onClose={() => setSheet(null)}
          onApply={(choice) => {
            applyStyleChoice(choice);
            setSheet(null);
          }}
        />
      )}
      {sheet === 'copy' && (
        <CopySettingsSheet
          targets={selItems}
          projects={projects}
          batchProjectIds={items.filter((i) => i.status === 'done' && i.projectId).map((i) => i.projectId!)}
          onClose={() => setSheet(null)}
          onApply={(from, groups) => {
            applyCopy(from, selItems.map((i) => i.id), groups);
            setSheet(null);
          }}
        />
      )}
    </main>
  );
};

// ---------------------------------------------------------------------------------------------
// One queue item
// ---------------------------------------------------------------------------------------------

const BatchItemCard: React.FC<{
  item: BatchItem;
  index: number;
  count: number;
  now: number;
  maxAttempts: number;
  selected: boolean;
  onToggle: () => void;
  expanded: boolean;
  onExpand: () => void;
  project?: LyricProject;
  onOpenProject: (id: string) => void;
  onStyle: (id: LyricAnimationStyle) => void;
  onPublishBundle: (projectId: string) => void | Promise<void>;
  onUndoReview?: BatchUploadViewProps['onUndoReview'];
  onCorrectSong?: BatchUploadViewProps['onCorrectSong'];
  onPickSection?: BatchUploadViewProps['onPickSection'];
}> = ({ item: it, index, count, now, maxAttempts, selected, onToggle, expanded, onExpand, project, onOpenProject, onStyle, onPublishBundle, onUndoReview, onCorrectSong, onPickSection }) => {
  const q = batchQueue();
  const running = isRunning(it.status);
  const done = it.status === 'done';
  const pendingWork = it.status === 'queued' || it.status === 'retrying' || running;
  const currentStyle = done ? project?.style.animationStyle : it.options.styleId;
  const retryIn = it.status === 'retrying' && it.nextRetryAt ? Math.max(0, Math.ceil((it.nextRetryAt - now) / 1000)) : null;
  return (
    <li
      data-batch-item={it.id}
      data-status={it.status}
      // long queues: cards off screen skip layout / paint until scrolled to
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 96px' }}
      className={`rounded-2xl border bg-[var(--bg-surface)] transition-colors ${selected ? 'border-[var(--accent)]' : 'border-[var(--border-subtle)]'}`}
    >
      <div className="p-2.5 sm:p-3 flex gap-2.5 items-start">
        <input type="checkbox" checked={selected} onChange={onToggle} aria-label={`Select ${it.fileName}`} className="ui-check mt-3" />
        <div className="batch-thumb w-14 h-14 sm:w-16 sm:h-16 rounded-lg overflow-hidden shrink-0 bg-[var(--bg-input)] flex items-center justify-center border border-[var(--border-subtle)]">
          {it.thumb ? <img src={it.thumb} alt="" className="w-full h-full object-cover" /> : it.kind === 'video' ? <Film className="w-5 h-5 text-[var(--text-muted)]" /> : <FileAudio className="w-5 h-5 text-[var(--text-muted)]" />}
          {(pendingWork || done || it.status === 'failed') && <ProgressRing value={running && it.progress > 0 ? it.progress : running ? undefined : done ? 100 : it.progress} done={done} failed={it.status === 'failed'} />}
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-[13px] font-semibold truncate" title={it.fileName}>
            {done && it.title ? it.title : it.fileName}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 min-w-0">
            <span className={`shrink-0 inline-flex items-center gap-1 h-5 px-1.5 rounded-full text-[10px] font-semibold uppercase tracking-wide ${STATUS_TONE[it.status]}`} data-testid="batch-status">
              {running && <Loader2 className="w-3 h-3 animate-spin" />}
              {it.status === 'failed' && <AlertTriangle className="w-3 h-3" />}
              {done && <CheckCircle2 className="w-3 h-3" />}
              {STATUS_LABELS[it.status]}
              {it.attempts > 1 && !done ? ` ${it.attempts}/${maxAttempts}` : ''}
            </span>
            {done && it.quality && <QualityBadge level={it.quality.level} note={it.quality.note} />}
            {done && !it.quality && it.provider && <ProviderBadge provider={it.provider} className="hidden min-[400px]:inline-flex" />}
            <span className="text-[11px] text-[var(--text-muted)] truncate">
              {done && it.artist ? `${it.artist} · ` : ''}
              {it.kind === 'video' ? 'Video → audio' : 'Audio'} · {formatSize(it.fileSize)}
              {it.durationSec ? ` · ${formatTimecode(it.durationSec)}` : ''}
              {done && it.lineCount !== undefined ? ` · ${it.lineCount} lines` : ''}
            </span>
          </div>
          {(running || it.status === 'retrying' || (it.status === 'queued' && it.progress > 0)) && (
            <div className="mt-2 h-1 rounded-full bg-[var(--bg-input)] overflow-hidden">
              <div className="h-full bg-[var(--accent)] transition-[width] duration-500" style={{ width: `${Math.max(3, it.progress)}%` }} />
            </div>
          )}
          <div className="mt-1.5 text-[11px] text-[var(--text-secondary)] truncate">
            {retryIn !== null ? `Trying again in ${retryIn} s` : done && it.quality ? it.quality.note : it.stage || (it.status === 'queued' ? `Waiting · #${index + 1} in line` : '')}
            {running && it.progress > 0 ? ` · ${it.progress}%` : ''}
          </div>
          {done && it.quality?.tried?.length ? <SttTriedList tried={it.quality.tried} className="mt-0.5" /> : null}
          {done && it.projectId && <SongAndReview item={it} onUndoReview={onUndoReview} onCorrectSong={onCorrectSong} onPickSection={onPickSection} />}
          {it.error && it.status !== 'done' && (
            <div className="mt-1 text-[11px] text-[var(--danger)] line-clamp-2" role="alert">
              {it.error}
            </div>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <label className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
              <Palette className="w-3 h-3" />
              <select
                aria-label={`Style for ${it.fileName}`}
                value={currentStyle || ''}
                onChange={(e) => e.target.value && onStyle(e.target.value as LyricAnimationStyle)}
                className="h-8 max-w-[150px] px-1.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)]"
              >
                {!currentStyle && <option value="">Default style</option>}
                {STYLE_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            {!done && <span className="text-[11px] text-[var(--text-muted)]">{SYNC_EFFORT_LABELS[it.options.syncEffort].title}</span>}
            {it.options.settingsCopy && !done && <span className="text-[11px] text-[var(--accent)] truncate max-w-[160px]">Settings from “{it.options.settingsCopy.fromTitle}”</span>}
          </div>
        </div>
      </div>
      {/* Actions */}
      <div className="px-2 pb-2 flex items-center gap-0.5 flex-wrap border-t border-[var(--border-subtle)] pt-1.5">
        {done && it.projectId && (
          <>
            <button type="button" className={primaryBtn} onClick={() => onOpenProject(it.projectId!)}>
              Open &amp; edit
            </button>
            <button type="button" className={ghostBtn + ' ml-1'} onClick={() => void onPublishBundle(it.projectId!)}>
              <Upload className="w-3.5 h-3.5" /> Publish audio + timing
            </button>
          </>
        )}
        {pendingWork && (
          <IconBtn label={`Pause ${it.fileName}`} onClick={() => q.pause(it.id)}>
            <Pause className="w-4 h-4" />
          </IconBtn>
        )}
        {it.status === 'paused' && (
          <IconBtn label={`Resume ${it.fileName}`} onClick={() => q.resume(it.id)} tone="accent">
            <Play className="w-4 h-4" />
          </IconBtn>
        )}
        {(it.status === 'failed' || it.status === 'cancelled' || it.status === 'retrying') && (
          <IconBtn label={`Retry ${it.fileName} now`} onClick={() => q.retryNow(it.id)} tone="accent">
            <RotateCcw className="w-4 h-4" />
          </IconBtn>
        )}
        {!done && it.status !== 'cancelled' && (
          <IconBtn label={`Cancel ${it.fileName}`} onClick={() => q.cancel(it.id)}>
            <Square className="w-3.5 h-3.5" />
          </IconBtn>
        )}
        {!done && !running && (
          <>
            <IconBtn label={`Move ${it.fileName} to the top`} onClick={() => q.move(it.id, 'top')} disabled={index === 0}>
              <ChevronsUp className="w-4 h-4" />
            </IconBtn>
            <IconBtn label={`Move ${it.fileName} up`} onClick={() => q.move(it.id, 'up')} disabled={index === 0}>
              <ArrowUp className="w-4 h-4" />
            </IconBtn>
            <IconBtn label={`Move ${it.fileName} down`} onClick={() => q.move(it.id, 'down')} disabled={index === count - 1}>
              <ArrowDown className="w-4 h-4" />
            </IconBtn>
          </>
        )}
        <span className="flex-1" />
        {!done && (
          <button type="button" onClick={onExpand} aria-expanded={expanded} className="h-9 px-2 rounded-lg text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1">
            Edit <ChevronDown className={`w-3.5 h-3.5 transition-transform ${expanded ? 'rotate-180' : ''}`} />
          </button>
        )}
        <IconBtn label={`Remove ${it.fileName} from the queue`} onClick={() => q.remove(it.id)} tone="danger">
          <Trash2 className="w-4 h-4" />
        </IconBtn>
      </div>
      {expanded && !done && <ItemOptions item={it} />}
    </li>
  );
};

/**
 * The identified song (title, artist, how sure, where the lyrics came from) with "Wrong song?" to
 * name the right one, and the automatic review's note with Undo (2026-12-27).
 */
const SongAndReview: React.FC<{
  item: BatchItem;
  onUndoReview?: BatchUploadViewProps['onUndoReview'];
  onCorrectSong?: BatchUploadViewProps['onCorrectSong'];
  onPickSection?: BatchUploadViewProps['onPickSection'];
}> = ({ item: it, onUndoReview, onCorrectSong, onPickSection }) => {
  const [fixing, setFixing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [secBusy, setSecBusy] = useState(false);
  const [secErr, setSecErr] = useState('');
  const [title, setTitle] = useState(it.song?.title || '');
  const [artist, setArtist] = useState(it.song?.artist || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const song = it.song;
  const pct = song ? Math.round(song.confidence * 100) : 0;
  const tone = pct >= 80 ? 'text-[var(--success,#3fb950)]' : pct >= 50 ? 'text-[var(--text-secondary)]' : 'text-[var(--warning,#d29922)]';
  return (
    <div className="mt-1 space-y-0.5" data-testid="batch-song">
      <div className="flex items-center gap-1.5 min-w-0 text-[11px]">
        {song ? (
          <span className="truncate" title={`Found by ${song.signals.join(', ')}${song.lyricsSource ? ` · lyrics from ${song.lyricsSource}` : ''}`}>
            <span className="text-[var(--text-muted)]">Song: </span>
            <span className="text-[var(--text-primary)] font-medium">{song.title}</span>
            {song.artist ? <span className="text-[var(--text-secondary)]"> · {song.artist}</span> : null}
            <span className={`ml-1 ${tone}`}>{pct}%</span>
            {song.lyricsSource ? <span className="text-[var(--text-muted)]"> · lyrics: {song.lyricsSource}</span> : null}
          </span>
        ) : (
          <span className="text-[var(--text-muted)] truncate">Song not identified — lyrics are from the audio</span>
        )}
        {onCorrectSong && (
          <button type="button" className="shrink-0 h-7 px-1.5 rounded text-[11px] text-[var(--accent)] hover:underline" onClick={() => setFixing((v) => !v)} aria-expanded={fixing} data-testid="batch-song-fix">
            {song ? 'Wrong song?' : 'Name the song'}
          </button>
        )}
      </div>
      {fixing && onCorrectSong && (
        <form
          className="flex flex-wrap items-center gap-1"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!title.trim()) return;
            setBusy(true);
            setErr('');
            try {
              await onCorrectSong(it.projectId!, it.id, title.trim(), artist.trim());
              setFixing(false);
            } catch (x) {
              setErr(x instanceof Error ? x.message : String(x));
            } finally {
              setBusy(false);
            }
          }}
        >
          {song?.alternatives?.length ? (
            <select
              aria-label="Other matches"
              className="h-8 max-w-full px-1 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[11px]"
              value=""
              onChange={(e) => {
                const a = song.alternatives?.[Number(e.target.value)];
                if (a) {
                  setTitle(a.title);
                  setArtist(a.artist);
                }
              }}
            >
              <option value="">Other matches…</option>
              {song.alternatives.map((a, k) => (
                <option key={k} value={k}>
                  {a.title} · {a.artist} ({Math.round(a.confidence * 100)}%)
                </option>
              ))}
            </select>
          ) : null}
          <input aria-label="Song title" placeholder="Song title" value={title} onChange={(e) => setTitle(e.target.value)} className="h-8 w-[120px] flex-1 min-w-[96px] px-1.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[11px]" />
          <input aria-label="Artist" placeholder="Artist" value={artist} onChange={(e) => setArtist(e.target.value)} className="h-8 w-[96px] flex-1 min-w-[80px] px-1.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[11px]" />
          <button type="submit" disabled={busy || !title.trim()} className="h-8 px-2 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] text-[11px] font-semibold disabled:opacity-40 inline-flex items-center gap-1">
            {busy && <Loader2 className="w-3 h-3 animate-spin" />} Pin lyrics
          </button>
          {err && <span className="w-full text-[11px] text-[var(--danger)]">{err}</span>}
        </form>
      )}
      {song && (
        <div className={`text-[11px] truncate ${song.pinned ? 'text-[var(--success,#3fb950)]' : 'text-[var(--warning,#d29922)]'}`} data-testid="batch-pin-status" title={song.note || ''}>
          {song.pinned ? `Lyrics: ${song.lyricsSource || '?'}${song.lyricsSynced ? ' synced' : ''} · Pinned ✓` : `Not pinned: ${song.note || 'the official lyrics could not be pinned'}`}
        </div>
      )}
      {song?.pinned && song.section && (
        <div className="flex items-center gap-1.5 text-[11px] min-w-0" data-testid="batch-section">
          <span className="truncate text-[var(--text-secondary)]" title={`Placed by ${song.section.how === 'shazam' ? "Shazam's fingerprint" : song.section.how === 'user' ? 'you' : 'the heard words'}${Math.abs(song.section.speed - 1) > 0.02 ? ` · clip at ${song.section.speed}x speed` : ''}`}>
            Section {formatSection(song.section.fromSec, song.section.toSec)} of song{Math.abs(song.section.speed - 1) > 0.02 ? ` · ${song.section.speed > 1 ? 'sped up' : 'slowed'} ${song.section.speed}x` : ''}
          </span>
          {onPickSection && (
            <button type="button" className="shrink-0 h-7 px-1.5 rounded text-[11px] text-[var(--accent)] hover:underline" onClick={() => setPicking((v) => !v)} aria-expanded={picking} data-testid="batch-section-fix">
              Wrong section?
            </button>
          )}
        </div>
      )}
      {picking && onPickSection && song?.section && (
        <div className="flex flex-wrap gap-1" data-testid="batch-section-picker">
          {[
            ...(song.sectionChoices || []),
            // nudges: the next / previous stretch of the song (another chorus is usually 20-60 s away)
            { songSecAtClipStart: Math.max(0, song.section.fromSec - (song.section.toSec - song.section.fromSec)), speed: song.section.speed, label: 'Earlier', preview: '' },
            { songSecAtClipStart: song.section.toSec, speed: song.section.speed, label: 'Later', preview: '' },
          ].map((c, k) => (
            <button
              key={k}
              type="button"
              disabled={secBusy}
              className="h-8 max-w-full px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[11px] text-left truncate disabled:opacity-40"
              title={c.preview}
              onClick={async () => {
                setSecBusy(true);
                setSecErr('');
                try {
                  await onPickSection(it.projectId!, it.id, { songSecAtClipStart: c.songSecAtClipStart, speed: c.speed });
                  setPicking(false);
                } catch (x) {
                  setSecErr(x instanceof Error ? x.message : String(x));
                } finally {
                  setSecBusy(false);
                }
              }}
            >
              {c.label}
              {c.preview ? <span className="text-[var(--text-muted)]"> · {c.preview.slice(0, 32)}</span> : null}
            </button>
          ))}
          {secBusy && <Loader2 className="w-3 h-3 animate-spin self-center" />}
          {secErr && <span className="w-full text-[11px] text-[var(--danger)]">{secErr}</span>}
        </div>
      )}
      {it.review && (
        <div className="flex items-center gap-1.5 text-[11px] min-w-0" data-testid="batch-review">
          <span className={`truncate ${it.review.undone ? 'text-[var(--text-muted)] line-through' : 'text-[var(--text-secondary)]'}`} title={it.review.note}>
            {it.review.note}
          </span>
          {onUndoReview && it.review.count > 0 && !it.review.undone && (
            <button type="button" className="shrink-0 h-7 px-1.5 rounded text-[11px] text-[var(--accent)] hover:underline" onClick={() => void onUndoReview(it.projectId!, it.id)} data-testid="batch-review-undo">
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
};

/** Hints, pasted lyrics and effort for one song (before it finishes; changes apply on its next start). */
const ItemOptions: React.FC<{ item: BatchItem }> = ({ item: it }) => {
  const q = batchQueue();
  const o = it.options;
  const field = 'mt-1 w-full h-10 sm:h-9 px-2.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]';
  return (
    <div className="px-3 pb-3 space-y-2.5 border-t border-[var(--border-subtle)] pt-2.5">
      {isRunning(it.status) && <p className="text-[11px] text-[var(--text-muted)]">The AI already started on this song. Changes apply if it runs again (pause and resume to restart it now).</p>}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <label className="text-[11px] text-[var(--text-muted)]">
          Song hint
          <input className={field} value={o.titleHint} placeholder="Auto-detect" onChange={(e) => q.updateOptions(it.id, { titleHint: e.target.value })} />
        </label>
        <label className="text-[11px] text-[var(--text-muted)]">
          Artist hint
          <input className={field} value={o.artistHint} placeholder="Auto-detect" onChange={(e) => q.updateOptions(it.id, { artistHint: e.target.value })} />
        </label>
        <label className="text-[11px] text-[var(--text-muted)]">
          Language
          <input className={field} value={o.languageHint} placeholder="Auto-detect" onChange={(e) => q.updateOptions(it.id, { languageHint: e.target.value })} />
        </label>
      </div>
      <label className="block text-[11px] text-[var(--text-muted)]">
        Lyrics for this song (optional: paste them and the AI times these exact words)
        <textarea
          rows={3}
          value={o.existingLyrics}
          onChange={(e) => q.updateOptions(it.id, { existingLyrics: e.target.value })}
          placeholder="Leave blank for full AI transcription"
          className="mt-1 w-full p-2.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] resize-y"
        />
      </label>
      <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
        Effort
        <div role="radiogroup" aria-label="Sync effort" className="inline-flex p-0.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)]">
          {(['fastest', 'powerful', 'max'] as SyncEffort[]).map((e) => (
            <button
              key={e}
              type="button"
              role="radio"
              aria-checked={o.syncEffort === e}
              onClick={() => q.updateOptions(it.id, { syncEffort: e })}
              className={`h-8 px-3 rounded-md text-[11px] font-semibold ${o.syncEffort === e ? 'bg-[var(--bg-surface-raised)] text-[var(--text-primary)] ring-1 ring-[var(--border-strong)]' : 'text-[var(--text-secondary)]'}`}
            >
              {SYNC_EFFORT_LABELS[e].title}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------
// Style for the selected videos: all the same, or each different
// ---------------------------------------------------------------------------------------------

const StyleSheet: React.FC<{
  items: BatchItem[];
  projectById: Map<string, LyricProject>;
  onClose: () => void;
  onApply: (choice: Map<string, LyricAnimationStyle>) => void;
}> = ({ items, projectById, onClose, onApply }) => {
  const [mode, setMode] = useState<'same' | 'different'>('same');
  const [same, setSame] = useState<LyricAnimationStyle | null>(null);
  const [spread, setSpread] = useState<LyricAnimationStyle[]>([]);
  const current = (it: BatchItem): LyricAnimationStyle | null => (it.status === 'done' ? projectById.get(it.projectId || '')?.style.animationStyle ?? null : it.options.styleId);
  const [each, setEach] = useState<Map<string, LyricAnimationStyle | null>>(() => new Map(items.map((i) => [i.id, current(i)])));

  const choice = useMemo(() => {
    const m = new Map<string, LyricAnimationStyle>();
    if (mode === 'same') {
      if (same) for (const it of items) m.set(it.id, same);
    } else {
      for (const it of items) {
        const v = each.get(it.id);
        if (v && v !== current(it)) m.set(it.id, v);
      }
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, same, each, items]);

  return (
    <Sheet
      title={`Style for ${items.length} ${items.length === 1 ? 'video' : 'videos'}`}
      onClose={onClose}
      testId="batch-style-sheet"
      footer={
        <>
          <button type="button" className={ghostBtn} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={primaryBtn} disabled={choice.size === 0} onClick={() => onApply(choice)}>
            {choice.size === 0 ? 'Pick a style' : `Apply to ${choice.size} ${choice.size === 1 ? 'video' : 'videos'}`}
          </button>
        </>
      }
    >
      <div role="radiogroup" aria-label="How to set the style" className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--bg-input)] border border-[var(--border-subtle)]">
        {[
          { id: 'same' as const, label: 'All the same style' },
          { id: 'different' as const, label: 'Each one different' },
        ].map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={mode === o.id}
            onClick={() => setMode(o.id)}
            className={`h-10 rounded-lg text-xs font-semibold ${mode === o.id ? 'bg-[var(--bg-surface-raised)] text-[var(--text-primary)] ring-1 ring-[var(--border-strong)]' : 'text-[var(--text-secondary)]'}`}
          >
            {o.label}
          </button>
        ))}
      </div>

      {mode === 'same' ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2" data-testid="batch-style-grid">
          {STYLE_OPTIONS.map((o) => (
            <StyleChip key={o.id} id={o.id} selected={same === o.id} onClick={() => setSame(o.id)} />
          ))}
        </div>
      ) : (
        <>
          <div className="space-y-2">
            <p className="text-[11px] text-[var(--text-muted)]">Quick mix: tick several styles and they are spread over the videos in order.</p>
            <div className="flex flex-wrap gap-1.5">
              {STYLE_OPTIONS.map((o) => {
                const on = spread.includes(o.id);
                return (
                  <button
                    key={o.id}
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    onClick={() => setSpread((prev) => (on ? prev.filter((x) => x !== o.id) : [...prev, o.id]))}
                    className={`h-8 px-2.5 rounded-full border text-[11px] font-medium ${on ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]' : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'}`}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className={ghostBtn}
              disabled={spread.length === 0}
              onClick={() => {
                const m = spreadStyles(items.map((i) => i.id), spread);
                setEach(new Map(items.map((i) => [i.id, m.get(i.id) ?? current(i)])));
              }}
            >
              Spread {spread.length || ''} styles over {items.length} videos
            </button>
          </div>
          <ul className="space-y-1.5" data-testid="batch-style-each">
            {items.map((it) => (
              <li key={it.id} className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] p-2">
                <span className="flex-1 min-w-0 text-xs truncate">{it.title || it.fileName}</span>
                <select
                  aria-label={`Style for ${it.title || it.fileName}`}
                  value={each.get(it.id) || ''}
                  onChange={(e) => setEach((prev) => new Map(prev).set(it.id, (e.target.value || null) as LyricAnimationStyle | null))}
                  className="h-9 max-w-[52%] px-2 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs"
                >
                  <option value="">{it.status === 'done' ? styleLabel(current(it)) : 'Default style'}</option>
                  {STYLE_OPTIONS.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="text-[11px] text-[var(--text-muted)]">
        Each video keeps its own settings for every style, so switching back later brings its earlier look back. Songs still syncing get the style when they finish.
      </p>
    </Sheet>
  );
};

// ---------------------------------------------------------------------------------------------
// Apply these settings to…
// ---------------------------------------------------------------------------------------------

const CopySettingsSheet: React.FC<{
  targets: BatchItem[];
  projects: LyricProject[];
  batchProjectIds: string[];
  onClose: () => void;
  onApply: (fromProjectId: string, groups: SettingsGroupId[]) => void;
}> = ({ targets, projects, batchProjectIds, onClose, onApply }) => {
  const sources = useMemo(() => {
    const inBatch = new Set(batchProjectIds);
    const list = projects.filter((p) => p.sourceType !== 'demo' || p.lyrics.length > 0);
    return [...list.filter((p) => inBatch.has(p.id)), ...list.filter((p) => !inBatch.has(p.id))];
  }, [projects, batchProjectIds]);
  const firstDoneTarget = targets.find((t) => t.status === 'done' && t.projectId)?.projectId;
  const [from, setFrom] = useState<string>(firstDoneTarget || sources[0]?.id || '');
  const [groups, setGroups] = useState<Set<SettingsGroupId>>(() => new Set(DEFAULT_COPY_GROUPS));
  const src = sources.find((p) => p.id === from);
  const targetCount = targets.filter((t) => t.projectId !== from).length;
  return (
    <Sheet
      title="Apply these settings to…"
      onClose={onClose}
      testId="batch-copy-sheet"
      footer={
        <>
          <button type="button" className={ghostBtn} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={primaryBtn} disabled={!src || groups.size === 0 || targetCount === 0} onClick={() => onApply(from, [...groups])}>
            Apply to {targetCount} {targetCount === 1 ? 'video' : 'videos'}
          </button>
        </>
      }
    >
      <label className="block text-[11px] text-[var(--text-muted)]">
        Copy from
        <select value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 w-full h-10 px-2 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]">
          {sources.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title} · {styleLabel(p.style.animationStyle)}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="space-y-1.5">
        <legend className="text-[11px] text-[var(--text-muted)] mb-1 flex items-center justify-between w-full">
          <span>Which settings</span>
        </legend>
        <div className="flex gap-2 mb-1">
          <button type="button" className="text-[11px] underline text-[var(--text-secondary)]" onClick={() => setGroups(new Set(SETTINGS_GROUPS.map((g) => g.id)))}>
            All
          </button>
          <button type="button" className="text-[11px] underline text-[var(--text-secondary)]" onClick={() => setGroups(new Set())}>
            None
          </button>
        </div>
        {SETTINGS_GROUPS.map((g) => {
          const on = groups.has(g.id);
          return (
            <label key={g.id} className={`flex items-start gap-2.5 rounded-xl border p-2.5 cursor-pointer ${on ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border-subtle)]'}`}>
              <input
                type="checkbox"
                checked={on}
                onChange={() =>
                  setGroups((prev) => {
                    const next = new Set(prev);
                    if (next.has(g.id)) next.delete(g.id);
                    else next.add(g.id);
                    return next;
                  })
                }
                className="ui-check mt-0.5"
              />
              <span className="min-w-0">
                <span className="block text-xs font-semibold">{g.label}</span>
                <span className="block text-[11px] text-[var(--text-muted)]">{g.hint}</span>
              </span>
            </label>
          );
        })}
      </fieldset>
      <p className="text-[11px] text-[var(--text-muted)]">Lyrics, word timing, audio and titles are never copied. Songs still syncing get these settings when they finish.</p>
    </Sheet>
  );
};

/**
 * A long queue (up to 50 per pick, Dec 2026) stays smooth on phones: a card draws again only when
 * its own item, place, selection or project changes, not on every other item's progress tick.
 * (Its handlers only use the item id and state setters, so skipping them is safe.)
 */
const BatchItemCardMemo = React.memo(
  BatchItemCard,
  (a, b) =>
    a.item === b.item &&
    a.index === b.index &&
    a.count === b.count &&
    a.now === b.now &&
    a.maxAttempts === b.maxAttempts &&
    a.selected === b.selected &&
    a.expanded === b.expanded &&
    a.project === b.project
);
