import React, { useEffect, useMemo, useState } from 'react';
import {
  Clock,
  Copy,
  FileAudio,
  Film,
  Globe,
  Loader2,
  Music2,
  Plus,
  Radio,
  Search,
  Share2,
  Trash2,
  Upload,
  UserCheck,
} from 'lucide-react';
import type { LyricProject, PublicSong } from '../types/studio';
import { formatTimecode } from '../utils/lyrics';
import { RecentHistorySection } from './RecentHistorySection';
import { IceStarButton } from './ui/IceEffects';
import { Crystal } from './ui';

type UploadScope = 'all' | 'mine' | 'others';
type UploadSort = 'newest' | 'updated' | 'title';

function formatRelativeTime(ts: number, nowMs: number): string {
  if (!ts || !Number.isFinite(ts)) return 'Recently';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatFileSize(bytes?: number): string | null {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface ProjectsViewProps {
  projects: LyricProject[];
  publicSongs: PublicSong[];
  activeProjectId: string;
  storedMediaIds: Set<string>;
  currentUserId: string;
  loadingPublicSongId: string | null;
  publishingProjectId: string | null;
  onOpenProject: (id: string) => void;
  onDuplicateProject: (id: string) => void;
  onDeleteProject: (id: string) => void;
  onOpenPublicSong: (song: PublicSong) => void;
  onPublishProjectToPublic: (id: string) => void;
  onDeletePublicSong: (songId: string) => void;
  onNewImport: () => void;
  onOpenBatch: () => void;
  onPublishBundle: (id: string) => void;
  onImportBundle: (file: File) => void;
  /** Batch queue progress line, while songs are in the queue. */
  batchLine?: string | null;
  /** Forgets uploaded audio so the same files can be uploaded again. */
  onClearAudioHistory?: () => void;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  publicSongs,
  activeProjectId,
  storedMediaIds,
  currentUserId,
  loadingPublicSongId,
  publishingProjectId,
  onOpenProject,
  onDuplicateProject,
  onDeleteProject,
  onOpenPublicSong,
  onPublishProjectToPublic,
  onDeletePublicSong,
  onNewImport,
  onOpenBatch,
  onPublishBundle,
  onImportBundle,
  batchLine,
  onClearAudioHistory,
}) => {
  const [search, setSearch] = useState('');
  const [uploadScope, setUploadScope] = useState<UploadScope>('all');
  const [uploadSort, setUploadSort] = useState<UploadSort>('newest');
  const [confirmDeletePublicId, setConfirmDeletePublicId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Gentle local clock tick so relative timestamps ("2m ago") stay live with zero Firestore reads
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const myUploadsCount = useMemo(
    () => publicSongs.filter((s) => s.createdBy === currentUserId).length,
    [publicSongs, currentUserId]
  );

  const othersUploadsCount = publicSongs.length - myUploadsCount;

  const latestUpload = useMemo(() => {
    if (publicSongs.length === 0) return null;
    return [...publicSongs].sort((a, b) => (b.createdAt || b.updatedAt) - (a.createdAt || a.updatedAt))[0];
  }, [publicSongs]);

  const filteredPublicSongs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const scoped = publicSongs.filter((s) => {
      if (uploadScope === 'mine' && s.createdBy !== currentUserId) return false;
      if (uploadScope === 'others' && s.createdBy === currentUserId) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.artist.toLowerCase().includes(q) ||
        s.creatorName.toLowerCase().includes(q) ||
        (s.genre || '').toLowerCase().includes(q) ||
        (s.sourceFileName || '').toLowerCase().includes(q)
      );
    });

    return [...scoped].sort((a, b) => {
      if (uploadSort === 'title') return a.title.localeCompare(b.title);
      if (uploadSort === 'updated') return (b.updatedAt || 0) - (a.updatedAt || 0);
      return (b.createdAt || b.updatedAt || 0) - (a.createdAt || a.updatedAt || 0);
    });
  }, [publicSongs, search, uploadScope, uploadSort, currentUserId]);

  const projectByPublicSongId = useMemo(() => {
    const map = new Map<string, LyricProject>();
    for (const p of projects) {
      if (p.publicSongId && !map.has(p.publicSongId)) {
        map.set(p.publicSongId, p);
      }
    }
    return map;
  }, [projects]);

  return (
    <main className="flex-1 overflow-y-auto studio-scroll">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-7 sm:py-11 space-y-8 ui-fade">
        <div className="relative flex flex-col sm:flex-row sm:items-end justify-between gap-5 pb-7 border-b border-[var(--border-subtle)]">
          <div className="relative space-y-2 min-w-0 max-sm:pr-24 flex items-start gap-2">
            <div className="space-y-2 min-w-0">
            <span className="ui-eyebrow">Projects</span>
            <h1 className="ui-page-title">Library &amp; <em>Live Audio</em> Monitor</h1>
            <p className="ui-page-lead">
              All uploaded audio is saved for everyone to use. Watch the latest uploads live, filter your own files, and edit every song with your own auto-saved settings.
            </p>
            </div>
            {/* the brand star in 3D (tap to spin) */}
            <Crystal variant="badge" className="page-crystal" />
          </div>

          <div className="flex items-center gap-3">
            <div className="relative flex-1 sm:flex-none min-w-0">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3.5 z-10 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                aria-label="Search shared songs"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search shared songs"
                className="ui-field !h-10 !pl-8 !rounded-full w-full sm:w-56 text-[13px]"
              />
            </div>
            <IceStarButton onClick={onNewImport} className="!h-10 shrink-0 !font-semibold" testId="upload-audio">
              <Plus className="w-3.5 h-3.5" />
              Upload audio
            </IceStarButton>
          </div>
        </div>

        {/* Your projects: Recent (last 7 days) and History */}
        <RecentHistorySection
          projects={projects}
          activeProjectId={activeProjectId}
          storedMediaIds={storedMediaIds}
          publishingProjectId={publishingProjectId}
          nowMs={nowMs}
          batchLine={batchLine}
          onOpenProject={onOpenProject}
          onDuplicateProject={onDuplicateProject}
          onDeleteProject={onDeleteProject}
          onPublishProjectToPublic={onPublishProjectToPublic}
          onPublishBundle={onPublishBundle}
          onImportBundle={onImportBundle}
          onNewImport={onNewImport}
          onOpenBatch={onOpenBatch}
          onClearAudioHistory={onClearAudioHistory}
        />

        {/* Section 1: Live Audio Upload Monitor & Shared Library */}
        <div className="pt-4 border-t border-[var(--border-subtle)]" />
        <section className="space-y-4">
          <div className="ui-card !rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                  <Radio className="w-3.5 h-3.5 text-[var(--accent)]" />
                  Live upload monitor
                </span>
                <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                  · {publicSongs.length} shared {publicSongs.length === 1 ? 'file' : 'files'}
                </span>
                <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                  · {myUploadsCount} uploaded by you
                </span>
              </div>
              {latestUpload ? (
                <p className="text-xs text-[var(--text-secondary)] truncate">
                  Latest:{' '}
                  <span className="font-medium text-[var(--text-primary)]">{latestUpload.title}</span>
                  {' '}by {latestUpload.createdBy === currentUserId ? 'You' : latestUpload.creatorName}
                  {' '}· {formatRelativeTime(latestUpload.createdAt || latestUpload.updatedAt, nowMs)}
                </p>
              ) : (
                <p className="text-xs text-[var(--text-muted)]">
                  Waiting for the first audio upload — every file appears here live for everyone.
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div
                role="tablist"
                aria-label="Filter uploaded audio"
                className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
              >
                {[
                  { id: 'all' as const, label: `All (${publicSongs.length})` },
                  { id: 'mine' as const, label: `Mine (${myUploadsCount})` },
                  { id: 'others' as const, label: `Others (${othersUploadsCount})` },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={uploadScope === tab.id}
                    onClick={() => setUploadScope(tab.id)}
                    className={`h-7 px-2.5 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                      uploadScope === tab.id
                        ? 'bg-[var(--bg-surface-raised)] text-[var(--text-primary)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <select
                aria-label="Sort uploaded audio"
                value={uploadSort}
                onChange={(e) => setUploadSort(e.target.value as UploadSort)}
                className="h-8 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)]"
              >
                <option value="newest">Latest uploaded</option>
                <option value="updated">Recently updated</option>
                <option value="title">Title (A–Z)</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-[var(--accent)]" />
              <h2 className="text-sm font-semibold tracking-tight">
                {uploadScope === 'mine' ? 'Files you uploaded' : uploadScope === 'others' ? 'Uploaded by others' : 'All shared audio files'}
              </h2>
              <span className="text-xs text-[var(--text-muted)]">({filteredPublicSongs.length})</span>
            </div>
            <p className="text-xs text-[var(--text-muted)] hidden sm:block">
              Audio &amp; lyrics stay available for everyone; your style settings remain private.
            </p>
          </div>

          {filteredPublicSongs.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-2 border border-[var(--border-subtle)] rounded-xl bg-[var(--bg-surface)]">
              <Music2 className="w-5 h-5 mx-auto text-[var(--text-muted)]" />
              <p className="text-xs font-medium text-[var(--text-primary)]">
                {search
                  ? 'No matching uploaded files'
                  : uploadScope === 'mine'
                    ? 'You have not uploaded any audio files yet'
                    : uploadScope === 'others'
                      ? 'No uploads from other accounts yet'
                      : 'No shared audio files uploaded yet'}
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                {search
                  ? 'Try another title, artist, filename, or uploader name.'
                  : 'Upload any audio or video file to make it available live across every account and device.'}
              </p>
              {!search && uploadScope !== 'others' && (
                <button
                  type="button"
                  onClick={onNewImport}
                  className="mt-2 h-8 px-3.5 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-90"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload audio now
                </button>
              )}
            </div>
          ) : (
            <div className="ui-card !rounded-2xl divide-y divide-[var(--border-subtle)] overflow-hidden">
              {filteredPublicSongs.map((song, idx) => {
                const userEdit = projectByPublicSongId.get(song.id);
                const isCreator = song.createdBy === currentUserId;
                const isLoading = loadingPublicSongId === song.id;
                const isConfirmingDelete = confirmDeletePublicId === song.id;
                const sizeLabel = formatFileSize(song.mediaSizeBytes);
                const uploadedTs = song.createdAt || song.updatedAt;
                const isLatest = uploadSort === 'newest' && uploadScope === 'all' && !search.trim() && idx === 0;

                return (
                  <article
                    key={song.id}
                    className={`p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                      userEdit && userEdit.id === activeProjectId
                        ? 'bg-[var(--accent-soft)]/30'
                        : 'hover:bg-[var(--bg-surface-hover)]/45'
                    }`}
                  >
                    <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                      <div
                        className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                          isCreator
                            ? 'bg-[var(--accent-soft)] border-[var(--accent)]/40 text-[var(--accent)]'
                            : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                        title={song.sourceType === 'video' ? 'Video with audio' : 'Audio file'}
                      >
                        {song.sourceType === 'video' ? (
                          <Film className="w-4 h-4" />
                        ) : (
                          <FileAudio className="w-4 h-4" />
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2 min-w-0">
                          <h3 className="text-sm font-semibold text-[var(--text-primary)] truncate">
                            {song.title}
                          </h3>
                          {isLatest && (
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--accent)] shrink-0">
                              Latest
                            </span>
                          )}
                          {isCreator && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-[var(--text-secondary)] shrink-0">
                              <UserCheck className="w-3 h-3 text-[var(--accent)]" />
                              You
                            </span>
                          )}
                        </div>

                        <div className="text-[11px] text-[var(--text-muted)] flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          <span className="text-[var(--text-secondary)] truncate max-w-[160px]">
                            {song.artist || 'Unknown Artist'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>by {isCreator ? 'You' : song.creatorName}</span>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 font-mono-time">
                            <Clock className="w-3 h-3 opacity-70" />
                            {formatRelativeTime(uploadedTs, nowMs)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-time">{formatTimecode(song.durationSec)}</span>
                          {sizeLabel && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-time">{sizeLabel}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>{song.lyrics.length} lines</span>
                          <span aria-hidden="true">·</span>
                          <span className={userEdit ? 'text-[var(--accent)] font-medium' : ''}>
                            {userEdit ? 'Your edit auto-saved' : 'Use with your settings'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 pl-12 sm:pl-0">
                      <button
                        type="button"
                        disabled={isLoading}
                        onClick={() => onOpenPublicSong(song)}
                        className="h-8 px-3 rounded-md bg-[var(--bg-surface-raised)] border border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                      >
                        {isLoading ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
                            Loading audio…
                          </>
                        ) : userEdit ? (
                          'Open my edit'
                        ) : (
                          'Use with my settings'
                        )}
                      </button>

                      {isCreator && (
                        isConfirmingDelete ? (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeletePublicId(null);
                                onDeletePublicSong(song.id);
                              }}
                              className="h-8 px-2.5 rounded-md bg-[var(--danger)]/15 border border-[var(--danger)]/50 text-[11px] font-medium text-[var(--danger)]"
                            >
                              Remove
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeletePublicId(null)}
                              className="h-8 px-2 rounded-md text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Remove public song ${song.title}`}
                            title="Remove from shared uploads"
                            onClick={() => setConfirmDeletePublicId(song.id)}
                            className="h-8 w-8 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-surface-hover)] shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

      </div>
    </main>
  );
};
