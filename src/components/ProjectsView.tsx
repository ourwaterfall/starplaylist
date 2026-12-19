import React, { useMemo, useState } from 'react';
import { Copy, Plus, Search, Trash2 } from 'lucide-react';
import type { LyricProject } from '../types/studio';
import { formatTimecode } from '../utils/lyrics';

interface ProjectsViewProps {
  projects: LyricProject[];
  activeProjectId: string;
  storedMediaIds: Set<string>;
  isSignedIn: boolean;
  onOpenProject: (id: string) => void;
  onDuplicateProject: (id: string) => void;
  onDeleteProject: (id: string) => void;
  onNewImport: () => void;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  activeProjectId,
  storedMediaIds,
  isSignedIn,
  onOpenProject,
  onDuplicateProject,
  onDeleteProject,
  onNewImport,
}) => {
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.artist.toLowerCase().includes(q) ||
        (p.genre || '').toLowerCase().includes(q)
    );
  }, [projects, search]);

  return (
    <main className="flex-1 overflow-y-auto studio-scroll">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[var(--border-subtle)]">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Projects</h1>
            <p className="text-sm text-[var(--text-muted)] mt-1">
              {isSignedIn
                ? 'Automatically saved locally and synced to your Google account.'
                : 'Saved locally with ready audio in your browser. Sign in with Google to sync across devices.'}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                aria-label="Search projects"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search title or artist"
                className="h-9 pl-8 pr-3 w-56 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
            <button
              type="button"
              onClick={onNewImport}
              className="h-9 px-4 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-90 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              New project
            </button>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="py-16 text-center space-y-3 border border-[var(--border-subtle)] rounded-xl bg-[var(--bg-surface)]">
            <p className="text-sm font-medium text-[var(--text-primary)]">
              {search ? 'No matching projects' : 'Your library is empty'}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              {search
                ? 'Try a different song title or artist keyword.'
                : 'Import an audio or video file to create your first synced lyric video.'}
            </p>
            {!search && (
              <button
                type="button"
                onClick={onNewImport}
                className="px-4 py-2 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-medium hover:opacity-90"
              >
                Import first track
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filtered.map((proj) => {
              const isCurrent = proj.id === activeProjectId;
              const audioReady = proj.sourceType === 'demo' || storedMediaIds.has(proj.id);
              const syncedToCloud = Boolean(proj.ownerId && proj.ownerId !== 'local');
              const updatedLabel = new Date(proj.updatedAt).toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
              });
              const bg = proj.style.solidColor?.startsWith('#') ? proj.style.solidColor : '#330704';
              const fg = proj.style.activeColor?.startsWith('#') ? proj.style.activeColor : '#F8DB9B';

              return (
                <article
                  key={proj.id}
                  className={`rounded-xl overflow-hidden border transition-colors bg-[var(--bg-surface)] flex flex-col ${
                    isCurrent ? 'border-[var(--accent)]' : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onOpenProject(proj.id)}
                    className="aspect-video w-full relative overflow-hidden text-left group"
                    style={{ backgroundColor: bg }}
                  >
                    <div
                      className="absolute inset-x-0 top-1/2 -translate-y-1/2 text-center font-semibold tracking-tight text-2xl opacity-20 select-none pointer-events-none px-4 truncate uppercase"
                      style={{ color: fg }}
                    >
                      {proj.title}
                    </div>
                    <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent" />
                    <div className="absolute inset-x-4 bottom-3.5 text-white">
                      <div className="text-sm font-semibold truncate">{proj.title}</div>
                      {proj.artist && <div className="text-xs text-white/75 truncate">{proj.artist}</div>}
                    </div>
                  </button>

                  <div className="p-3.5 flex items-center justify-between gap-2">
                    <div className="text-[11px] text-[var(--text-muted)] tabular-nums truncate">
                      <span>{formatTimecode(proj.durationSec)}</span>
                      <span aria-hidden="true" className="mx-1">·</span>
                      <span>{proj.lyrics.length} lines</span>
                      <span aria-hidden="true" className="mx-1">·</span>
                      <span className={audioReady ? 'text-[var(--text-secondary)]' : ''}>
                        {audioReady ? 'Audio ready' : 'No audio'}
                      </span>
                      <span aria-hidden="true" className="mx-1">·</span>
                      <span>{syncedToCloud ? 'Cloud' : 'Local'}</span>
                      <span aria-hidden="true" className="mx-1">·</span>
                      <span>{updatedLabel}</span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label={`Duplicate ${proj.title}`}
                        title="Duplicate project"
                        onClick={() => onDuplicateProject(proj.id)}
                        className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${proj.title}`}
                        title="Delete project"
                        onClick={() => onDeleteProject(proj.id)}
                        className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-surface-hover)]"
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
      </div>
    </main>
  );
};
