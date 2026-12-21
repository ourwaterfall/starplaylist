import React, { useEffect, useMemo, useState } from 'react';
import {
  Clock,
  Copy,
  FileAudio,
  Film,
  Globe,
  Loader2,
  Music2,
  Play,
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

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.artist.toLowerCase().includes(q) ||
        (p.genre || '').toLowerCase().includes(q)
    );
  }, [projects, search]);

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
      <div className="ui-page space-y-8 ui-fade">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div className="space-y-2 min-w-0">
            <span className="ui-eyebrow">Projects</span>
            <h1 className="ui-page-title">Library &amp; Live Audio Monitor</h1>
            <p className="ui-page-lead">
              All uploaded audio is saved for everyone to use. Watch the latest uploads live, filter your own files, and edit every song with your own auto-saved settings.
            </p>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 w-full sm:w-auto min-w-0">
            <div className="relative flex-1 min-w-0 sm:flex-none">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                aria-label="Search projects and public songs"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search title, artist, creator"
                className="ui-field !rounded-full !pl-9 !h-10 w-full lg:!w-64"
              />
            </div>
            <button
              type="button"
              onClick={onNewImport}
              className="ui-btn ui-btn-primary ui-btn-pill !h-10 shrink-0"
            >
              <Plus className="w-4 h-4" />
              Upload audio
            </button>
          </div>
        </div>

        {/* Your projects first: the work you came back for */}
        <section className="space-y-4">
          <div className="flex items-end justify-between gap-4">
            <h2 className="ui-section-title flex items-baseline gap-2">
              Your projects
              <span className="text-xs font-medium text-[var(--text-muted)] tabular-nums">{filteredProjects.length}</span>
            </h2>
            <p className="text-xs text-[var(--text-muted)] hidden sm:block">
              Every project and style setting saves automatically to your account across devices.
            </p>
          </div>

          {filteredProjects.length === 0 ? (
            <div className="ui-card ui-empty ui-fade !rounded-2xl">
              <span className="ui-empty-icon" aria-hidden="true">{search ? <Search className="w-5 h-5" /> : <Music2 className="w-5 h-5" />}</span>
              <p className="text-[15px] font-semibold text-[var(--text-primary)]">
                {search ? 'No matching projects' : 'Your library is empty'}
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                {search
                  ? 'Try a different song title or artist keyword.'
                  : 'Upload an audio or video file or open any shared song above.'}
              </p>
              {!search && (
                <button
                  type="button"
                  onClick={onNewImport}
                  className="ui-btn ui-btn-primary ui-btn-pill mt-2"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload first track
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5 ui-stagger">
              {filteredProjects.map((proj) => {
                const isCurrent = proj.id === activeProjectId;
                const audioReady = proj.sourceType === 'demo' || storedMediaIds.has(proj.id) || Boolean(proj.mediaId);
                const canPublish = proj.sourceType !== 'demo' && !proj.publicSongId && storedMediaIds.has(proj.id);
                const isPublishing = publishingProjectId === proj.id;
                const updatedLabel = formatRelativeTime(proj.updatedAt, nowMs);
                const bg = proj.style.solidColor?.startsWith('#') ? proj.style.solidColor : '#330704';
                const fg = proj.style.activeColor?.startsWith('#') ? proj.style.activeColor : '#F8DB9B';

                return (
                  <article
                    key={proj.id}
                    className={`group/card ui-card ui-card-interactive !rounded-2xl overflow-hidden flex flex-col hover:-translate-y-0.5 ${
                      isCurrent ? '!border-[color-mix(in_srgb,var(--accent)_55%,transparent)] shadow-[0_0_0_3px_var(--accent-soft)]' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onOpenProject(proj.id)}
                      aria-label={`Open ${proj.title}`}
                      className="aspect-video w-full relative overflow-hidden text-left group"
                      style={{ backgroundColor: bg }}
                    >
                      <div
                        aria-hidden="true"
                        className="absolute inset-0 opacity-60 transition-transform duration-700 ease-out group-hover:scale-110"
                        style={{ background: `radial-gradient(70% 90% at 70% 20%, ${fg}33, transparent 60%)` }}
                      />
                      <div
                        className="absolute inset-x-0 top-1/2 -translate-y-1/2 text-center font-bold tracking-[-0.03em] text-[28px] opacity-20 select-none pointer-events-none px-4 truncate uppercase transition-transform duration-700 ease-out group-hover:scale-105"
                        style={{ color: fg }}
                      >
                        {proj.title}
                      </div>
                      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
                      {isCurrent && (
                        <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full bg-black/45 backdrop-blur-md ring-1 ring-white/15 text-[11px] font-semibold text-white">
                          <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" aria-hidden="true" />
                          Open in studio
                        </span>
                      )}
                      <span
                        aria-hidden="true"
                        className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-white/15 backdrop-blur-md ring-1 ring-white/25 flex items-center justify-center text-white opacity-0 scale-90 group-hover:opacity-100 group-hover:scale-100 group-focus-visible:opacity-100 transition-[opacity,transform] duration-300"
                      >
                        <Play className="w-5 h-5 ml-0.5" />
                      </span>
                      <div className="absolute inset-x-4 bottom-3.5 text-white">
                        <div className="text-[15px] font-semibold tracking-[-0.01em] truncate drop-shadow">{proj.title}</div>
                        {proj.artist && <div className="text-xs text-white/75 truncate">{proj.artist}</div>}
                      </div>
                    </button>

                    <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                      <div className="text-[11px] text-[var(--text-muted)] tabular-nums truncate">
                        <span>{formatTimecode(proj.durationSec)}</span>
                        <span aria-hidden="true" className="mx-1">·</span>
                        <span>{proj.lyrics.length} lines</span>
                        <span aria-hidden="true" className="mx-1">·</span>
                        <span className={audioReady ? 'text-[var(--text-secondary)]' : ''}>
                          {proj.publicSongId
                            ? 'Shared audio'
                            : audioReady
                              ? 'Local audio'
                              : 'No audio'}
                        </span>
                        <span aria-hidden="true" className="mx-1">·</span>
                        <span className="hidden min-[420px]:inline">Auto-saved {updatedLabel}</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {canPublish && (
                          <button
                            type="button"
                            aria-label={`Save ${proj.title} audio for everyone`}
                            title="Save audio to shared uploads for everyone"
                            disabled={isPublishing}
                            onClick={() => onPublishProjectToPublic(proj.id)}
                            className="proj-act text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-40"
                          >
                            {isPublishing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Share2 className="w-3.5 h-3.5" />}
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`Duplicate ${proj.title}`}
                          title="Duplicate project"
                          onClick={() => onDuplicateProject(proj.id)}
                          className="proj-act text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[color-mix(in_srgb,var(--text-primary)_8%,transparent)]"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${proj.title}`}
                          title="Delete project"
                          onClick={() => onDeleteProject(proj.id)}
                          className="proj-act text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_12%,transparent)]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Live Audio Upload Monitor & Shared Library */}
        <section className="space-y-4 pt-8 border-t border-[var(--border-subtle)]">
          <div className="ui-card !rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                  <span className="relative inline-flex w-2.5 h-2.5" aria-hidden="true">
                    <span className="absolute inset-0 rounded-full bg-[var(--accent)] opacity-60 animate-ping motion-reduce:animate-none" />
                    <span className="relative w-2.5 h-2.5 rounded-full bg-[var(--accent)]" />
                  </span>
                  <Radio className="sr-only" />
                  Live upload monitor
                </span>
                <span className="text-xs text-[var(--text-muted)] tabular-nums">
                  · {publicSongs.length} shared {publicSongs.length === 1 ? 'file' : 'files'}
                </span>
                <span className="text-xs text-[var(--text-muted)] tabular-nums">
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
                className="ui-seg ui-seg-ind"
                style={{ '--seg-n': 3, '--seg-i': uploadScope === 'all' ? 0 : uploadScope === 'mine' ? 1 : 2 } as React.CSSProperties}
              >
                <span className="ui-seg-puck" aria-hidden="true" />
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
                    className="h-9 !px-3 !text-xs whitespace-nowrap"
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <select
                aria-label="Sort uploaded audio"
                value={uploadSort}
                onChange={(e) => setUploadSort(e.target.value as UploadSort)}
                className="ui-field !w-auto !h-10 !rounded-full text-xs text-[var(--text-secondary)]"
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
              <h2 className="ui-section-title">
                {uploadScope === 'mine' ? 'Files you uploaded' : uploadScope === 'others' ? 'Uploaded by others' : 'All shared audio files'}
              </h2>
              <span className="text-xs text-[var(--text-muted)]">({filteredPublicSongs.length})</span>
            </div>
            <p className="text-xs text-[var(--text-muted)] hidden sm:block">
              Audio &amp; lyrics stay available for everyone; your style settings remain private.
            </p>
          </div>

          {filteredPublicSongs.length === 0 ? (
            <div className="ui-card ui-empty ui-fade !rounded-2xl">
              <span className="ui-empty-icon" aria-hidden="true"><Music2 className="w-5 h-5" /></span>
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                {search
                  ? 'No matching uploaded files'
                  : uploadScope === 'mine'
                    ? 'You have not uploaded any audio files yet'
                    : uploadScope === 'others'
                      ? 'No uploads from other accounts yet'
                      : 'No shared audio files uploaded yet'}
              </p>
              <p className="text-xs text-[var(--text-muted)] max-w-[44ch] leading-relaxed">
                {search
                  ? 'Try another title, artist, filename, or uploader name.'
                  : 'Upload any audio or video file to make it available live across every account and device.'}
              </p>
              {!search && uploadScope !== 'others' && (
                <button
                  type="button"
                  onClick={onNewImport}
                  className="ui-btn ui-btn-primary ui-btn-pill mt-2"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload audio now
                </button>
              )}
            </div>
          ) : (
            <div className="ui-card !rounded-2xl divide-y divide-[var(--border-subtle)] overflow-hidden ui-stagger">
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
                    className={`p-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors duration-200 ${
                      userEdit && userEdit.id === activeProjectId
                        ? 'bg-[var(--accent-soft)]/30'
                        : 'hover:bg-[var(--bg-surface-hover)]/45'
                    }`}
                  >
                    <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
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
                            <span className="ui-badge shrink-0 uppercase">
                              Latest
                            </span>
                          )}
                          {isCreator && (
                            <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[var(--text-secondary)] shrink-0">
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
                        className="ui-btn ui-btn-secondary ui-btn-pill !h-9 !text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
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
                              className="ui-btn ui-btn-danger ui-btn-pill !h-9 !text-xs"
                            >
                              Remove
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeletePublicId(null)}
                              className="ui-btn ui-btn-ghost ui-btn-pill !h-9 !text-xs"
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
                            className="proj-act text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_12%,transparent)] shrink-0"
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

        {/* Section 2: User's Private Projects & Auto-Saved Settings */}
      </div>
    </main>
  );
};
