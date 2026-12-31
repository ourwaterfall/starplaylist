import React, { useMemo, useRef, useState } from 'react';
import { Clock, Copy, Eraser, FileUp, History, Layers, Loader2, PackageOpen, Search, Share2, Trash2, Upload } from 'lucide-react';
import type { LyricProject } from '../types/studio';
import { formatTimecode } from '../utils/lyrics';
import { ANIMATION_STYLES } from '../data/presets';
import { CoverArt } from './ui/CoverArt';
import {
  describeTimeLeft,
  filterAndSort,
  groupByMonth,
  PROJECT_SORT_LABELS,
  RECENT_DAYS,
  splitRecentHistory,
  uploadedAt,
  type ProjectSort,
} from '../utils/projectHistory';
import { BUNDLE_EXTENSION } from '../utils/timingBundle';

export interface RecentHistorySectionProps {
  projects: LyricProject[];
  activeProjectId: string;
  storedMediaIds: Set<string>;
  publishingProjectId: string | null;
  nowMs: number;
  /** Batch queue line ("3 of 8 done"), shown while songs are in the queue. */
  batchLine?: string | null;
  onOpenProject: (id: string) => void;
  onDuplicateProject: (id: string) => void;
  onDeleteProject: (id: string) => void;
  onPublishProjectToPublic: (id: string) => void;
  onPublishBundle: (id: string) => void;
  onImportBundle: (file: File) => void;
  onNewImport: () => void;
  onOpenBatch: () => void;
  /** Forgets uploaded audio so the same files can be uploaded again. */
  onClearAudioHistory?: () => void;
}

const styleName = (id: string) => ANIMATION_STYLES.find((s) => s.id === id)?.label ?? id;

function formatDate(ts: number): string {
  if (!ts) return 'No date';
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatRelative(ts: number, now: number): string {
  if (!ts) return '';
  const s = Math.max(0, Math.floor((now - ts) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/**
 * The user's projects: Recent (uploaded in the last 7 days) and History (older; searchable,
 * sortable, grouped by month). Every project can be reopened, published as audio + timing,
 * duplicated or deleted.
 */
export const RecentHistorySection: React.FC<RecentHistorySectionProps> = ({
  projects,
  activeProjectId,
  storedMediaIds,
  publishingProjectId,
  nowMs,
  batchLine,
  onOpenProject,
  onDuplicateProject,
  onDeleteProject,
  onPublishProjectToPublic,
  onPublishBundle,
  onImportBundle,
  onNewImport,
  onOpenBatch,
  onClearAudioHistory,
}) => {
  const [tab, setTab] = useState<'recent' | 'history'>('recent');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<ProjectSort>('newest');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const bundleInput = useRef<HTMLInputElement>(null);

  // the empty starter project is not a file the user uploaded
  const real = useMemo(() => projects.filter((p) => !(p.sourceType === 'demo' && p.lyrics.length === 0)), [projects]);
  const split = useMemo(() => splitRecentHistory(real, nowMs), [real, nowMs]);
  const shown = useMemo(() => filterAndSort(tab === 'recent' ? split.recent : split.history, query, sort), [split, tab, query, sort]);
  const groups = useMemo(() => (tab === 'history' && (sort === 'newest' || sort === 'oldest') ? groupByMonth(shown) : [{ key: 'all', label: '', items: shown }]), [shown, tab, sort]);

  const actions = (proj: LyricProject) => {
    const canShare = proj.sourceType !== 'demo' && !proj.publicSongId && storedMediaIds.has(proj.id);
    const isPublishing = publishingProjectId === proj.id;
    if (confirmDelete === proj.id) {
      return (
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setConfirmDelete(null);
              onDeleteProject(proj.id);
            }}
            className="h-8 px-2.5 rounded-md bg-[var(--danger)]/15 border border-[var(--danger)]/50 text-[11px] font-medium text-[var(--danger)]"
          >
            Delete
          </button>
          <button type="button" onClick={() => setConfirmDelete(null)} className="h-8 px-2 rounded-md text-[11px] text-[var(--text-muted)]">
            Keep
          </button>
        </div>
      );
    }
    const btn = 'w-9 h-9 sm:w-8 sm:h-8 rounded-md inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-40';
    return (
      <div className="flex items-center gap-0.5 shrink-0">
        {proj.sourceType !== 'demo' && (
          <button type="button" aria-label={`Publish audio + timing of ${proj.title}`} title="Publish audio + timing (one file you can re-import anywhere)" onClick={() => onPublishBundle(proj.id)} className={btn}>
            <PackageOpen className="w-4 h-4" />
          </button>
        )}
        {canShare && (
          <button type="button" aria-label={`Save ${proj.title} audio for everyone`} title="Save audio + lyrics to shared uploads" disabled={isPublishing} onClick={() => onPublishProjectToPublic(proj.id)} className={`${btn} !text-[var(--accent)]`}>
            {isPublishing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Share2 className="w-4 h-4" />}
          </button>
        )}
        <button type="button" aria-label={`Duplicate ${proj.title}`} title="Duplicate project" onClick={() => onDuplicateProject(proj.id)} className={btn}>
          <Copy className="w-4 h-4" />
        </button>
        <button type="button" aria-label={`Delete ${proj.title}`} title="Delete project" onClick={() => setConfirmDelete(proj.id)} className={`${btn} hover:!text-[var(--danger)]`}>
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    );
  };

  return (
    <section className="space-y-3" data-testid="recent-history">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold tracking-tight">Your projects</h2>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onOpenBatch} className="h-9 px-3 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90">
            <Layers className="w-3.5 h-3.5" /> Upload many
          </button>
          <button type="button" onClick={onNewImport} className="h-9 px-3 rounded-md border border-[var(--border-subtle)] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[var(--bg-surface-hover)]">
            <Upload className="w-3.5 h-3.5" /> Upload one
          </button>
          <button type="button" onClick={() => bundleInput.current?.click()} className="h-9 px-3 rounded-md border border-[var(--border-subtle)] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[var(--bg-surface-hover)]" title="Import an audio + timing file">
            <FileUp className="w-3.5 h-3.5" /> Import audio + timing
          </button>
          {onClearAudioHistory && (
            <button
              type="button"
              data-testid="clear-audio-history"
              onClick={onClearAudioHistory}
              className="h-9 px-3 rounded-md border border-[var(--border-subtle)] text-xs font-medium inline-flex items-center gap-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
              title="Forget uploaded audio so you can upload the same files again"
              aria-label="Clear audio history"
            >
              <Eraser className="w-3.5 h-3.5" /> Clear audio history
            </button>
          )}
          <input
            ref={bundleInput}
            type="file"
            accept={`${BUNDLE_EXTENSION},.json,application/json`}
            className="hidden"
            aria-label="Import audio + timing file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) onImportBundle(f);
            }}
          />
        </div>
      </div>

      {batchLine && (
        <button type="button" onClick={onOpenBatch} className="w-full text-left rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-2.5 text-xs flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)] shrink-0" />
          <span className="flex-1 min-w-0 truncate">{batchLine}</span>
          <span className="font-semibold text-[var(--accent)] shrink-0">View queue</span>
        </button>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
        <div role="tablist" aria-label="Recent or history" className="inline-flex p-0.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] self-start">
          {[
            { id: 'recent' as const, label: `Recent · ${RECENT_DAYS} days (${split.recent.length})`, Icon: Clock },
            { id: 'history' as const, label: `History (${split.history.length})`, Icon: History },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`h-9 px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap ${tab === t.id ? 'bg-[var(--bg-surface-raised)] text-[var(--text-primary)]' : 'text-[var(--text-muted)]'}`}
            >
              <t.Icon className="w-3.5 h-3.5" /> {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 sm:ml-auto">
          <div className="relative flex-1 sm:flex-none">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tab === 'recent' ? 'Search recent' : 'Search history'}
              aria-label={tab === 'recent' ? 'Search recent projects' : 'Search history'}
              className="h-9 pl-8 pr-2 w-full sm:w-52 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs placeholder:text-[var(--text-muted)]"
            />
          </div>
          <select aria-label="Sort projects" value={sort} onChange={(e) => setSort(e.target.value as ProjectSort)} className="h-9 px-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
            {(Object.keys(PROJECT_SORT_LABELS) as ProjectSort[]).map((k) => (
              <option key={k} value={k}>
                {PROJECT_SORT_LABELS[k]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {tab === 'history' && <p className="text-[11px] text-[var(--text-muted)]">Songs move here {RECENT_DAYS} days after you upload them. Everything stays saved; open any to edit or export again.</p>}

      {shown.length === 0 ? (
        <div className="ui-empty ui-card !rounded-2xl ui-edge-lit">
          <span className="ui-empty-icon" aria-hidden="true">
            {query ? <Search className="w-5 h-5" /> : tab === 'recent' ? <Clock className="w-5 h-5" /> : <History className="w-5 h-5" />}
          </span>
          <p className="text-sm font-semibold">{query ? 'Nothing matches' : tab === 'recent' ? `Nothing uploaded in the last ${RECENT_DAYS} days` : 'No history yet'}</p>
          <p className="text-xs text-[var(--text-muted)]">{query ? 'Try another title, artist or file name.' : tab === 'recent' ? 'Upload songs or videos and they show here for a week.' : `Projects older than ${RECENT_DAYS} days show here.`}</p>
        </div>
      ) : tab === 'recent' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3" data-testid="recent-list">
          {shown.map((proj) => {
            const bg = proj.style.solidColor?.startsWith('#') ? proj.style.solidColor : '#330704';
            const fg = proj.style.activeColor?.startsWith('#') ? proj.style.activeColor : '#F8DB9B';
            const left = describeTimeLeft(proj, nowMs);
            const audioReady = proj.sourceType === 'demo' || storedMediaIds.has(proj.id) || Boolean(proj.mediaId);
            return (
              <article key={proj.id} data-project={proj.id} data-tilt className={`rounded-xl overflow-hidden border bg-[var(--bg-surface)] flex flex-col shadow-[var(--hl)] hover:shadow-[var(--shadow-md)] ${proj.id === activeProjectId ? 'border-[var(--accent)] shadow-[0_0_30px_-12px_var(--accent)]' : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'}`}>
                <button type="button" onClick={() => onOpenProject(proj.id)} className="aspect-[16/7] w-full relative overflow-hidden text-left" style={{ backgroundColor: bg }} aria-label={`Open ${proj.title}`}>
                  <CoverArt title={proj.title} bg={bg} fg={fg} peaks={proj.waveformPeaks} />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent" />
                  <span className="absolute top-2 left-2 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-black/45 text-white/90">{styleName(proj.style.animationStyle)}</span>
                  <div className="absolute inset-x-3 bottom-2.5 text-white">
                    <div className="text-sm font-semibold truncate">{proj.title}</div>
                    {proj.artist && <div className="text-xs text-white/75 truncate">{proj.artist}</div>}
                  </div>
                </button>
                <div className="p-2.5 flex items-center justify-between gap-2">
                  <div className="text-[11px] text-[var(--text-muted)] tabular-nums min-w-0">
                    <div className="truncate">
                      {formatTimecode(proj.durationSec)} · {proj.lyrics.length} lines · {audioReady ? (proj.publicSongId ? 'Shared audio' : 'Local audio') : 'No audio'}
                    </div>
                    <div className="truncate">
                      Uploaded {formatRelative(uploadedAt(proj), nowMs)}
                      {left ? ` · ${left}` : ''}
                    </div>
                  </div>
                  {actions(proj)}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="space-y-3" data-testid="history-list">
          {groups.map((g) => (
            <div key={g.key}>
              {g.label && <h3 className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)] mb-1.5 px-1">{g.label}</h3>}
              <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
                {g.items.map((proj) => (
                  <div key={proj.id} data-project={proj.id} className="p-2.5 flex items-center gap-2.5">
                    <button type="button" onClick={() => onOpenProject(proj.id)} className="flex-1 min-w-0 flex items-center gap-2.5 text-left" aria-label={`Open ${proj.title}`}>
                      <span className="relative w-10 h-10 rounded-lg shrink-0 overflow-hidden ring-1 ring-[var(--border-subtle)]">
                        <CoverArt size="thumb" title={proj.title} bg={proj.style.solidColor?.startsWith('#') ? proj.style.solidColor : '#330704'} fg={proj.style.activeColor?.startsWith('#') ? proj.style.activeColor : '#F8DB9B'} />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[13px] font-semibold truncate">{proj.title}</span>
                        <span className="block text-[11px] text-[var(--text-muted)] truncate">
                          {proj.artist || 'Unknown Artist'} · {formatDate(uploadedAt(proj))} · {styleName(proj.style.animationStyle)} · {proj.lyrics.length} lines
                        </span>
                      </span>
                    </button>
                    {actions(proj)}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
