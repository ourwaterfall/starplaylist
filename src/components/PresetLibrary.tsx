/**
 * Preset Library: a full-screen view of every preset people have uploaded, for every style. Each
 * style has its own tab (with a count, empty ones too); cards show the look's colours, the creator
 * and the note, with Use / Save a copy (or Remove for your own). Only uploaded presets appear here.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Copy, Search, Trash2, X } from 'lucide-react';
import type { CommunityPreset } from '../types/studio';
import { ANIMATION_STYLES } from '../data/presets';
import { filterCommunityPresets, isCommunityOwner } from '../utils/communityPresets';

interface Props {
  open: boolean;
  onClose: () => void;
  communityPresets: CommunityPreset[];
  currentUid: string | null;
  initialStyleId?: string | null;
  busyId: string | null;
  loadError?: string | null;
  onUse: (preset: CommunityPreset) => void;
  onSaveCopy: (preset: CommunityPreset) => Promise<boolean> | boolean;
  onRemove: (communityId: string) => Promise<void> | void;
}

function swatch(p: CommunityPreset): [string, string] {
  const st = p.style as unknown as Record<string, unknown>;
  const bg = String(st.solidColor || st.gradientFrom || ANIMATION_STYLES.find((s) => s.id === p.styleId)?.swatchBg || '#111');
  const fg = String(st.activeColor || ANIMATION_STYLES.find((s) => s.id === p.styleId)?.swatchFg || '#eee');
  return [bg, fg];
}

export const PresetLibrary: React.FC<Props> = ({ open, onClose, communityPresets, currentUid, initialStyleId, busyId, loadError, onUse, onSaveCopy, onRemove }) => {
  const [styleId, setStyleId] = useState<string>('all');
  const [q, setQ] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  useEffect(() => {
    if (open) setStyleId(initialStyleId && communityPresets.some((p) => p.styleId === initialStyleId) ? initialStyleId : 'all');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of communityPresets) m.set(p.styleId, (m.get(p.styleId) ?? 0) + 1);
    return m;
  }, [communityPresets]);
  const list = useMemo(() => filterCommunityPresets(communityPresets, { styleId: styleId === 'all' ? null : styleId, query: q }), [communityPresets, styleId, q]);
  const label = (id: string) => ANIMATION_STYLES.find((s) => s.id === id)?.label || id;

  if (!open) return null;
  return (
    <div role="dialog" aria-modal="true" aria-label="Preset library" className="fixed inset-0 z-[60] bg-[var(--scrim)] flex items-stretch sm:items-center justify-center">
      <div className="ui-sheet bg-[var(--bg-surface)] w-full sm:max-w-5xl sm:h-[86vh] h-full sm:rounded-[24px] shadow-[var(--shadow-lg)] border border-[var(--border-subtle)] flex flex-col overflow-hidden">
        <div className="flex items-center gap-2 px-4 h-14 border-b border-[var(--border-subtle)] shrink-0">
          <h2 className="text-lg font-extrabold tracking-tight text-[var(--text-primary)] whitespace-nowrap shrink-0">Preset library</h2>
          <span className="text-xs text-[var(--text-muted)] truncate">{communityPresets.length} uploaded by the community</span>
          <button type="button" onClick={onClose} aria-label="Close preset library" className="ui-icon-btn ml-auto">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 pt-3 space-y-2 shrink-0">
          <label className="flex items-center gap-1.5 h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)]">
            <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
            <input
              type="search"
              aria-label="Search the preset library"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by name, style or creator"
              className="flex-1 min-w-0 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
            />
          </label>
          <div role="tablist" aria-label="Styles" className="flex gap-1.5 overflow-x-auto pb-2 studio-scroll">
            {[{ id: 'all', label: 'All styles' }, ...ANIMATION_STYLES.map((s) => ({ id: s.id as string, label: s.label }))].map((s) => {
              const n = s.id === 'all' ? communityPresets.length : counts.get(s.id) ?? 0;
              const on = styleId === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setStyleId(s.id)}
                  className={`shrink-0 h-8 px-3 rounded-full text-xs font-medium border transition-colors ${
                    on ? 'bg-[var(--accent)] text-[var(--accent-ink)] border-transparent' : 'bg-[var(--bg-input)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                  } ${n === 0 && !on ? 'opacity-60' : ''}`}
                >
                  {s.label} <span className="opacity-70">({n})</span>
                </button>
              );
            })}
          </div>
          {loadError && <p className="text-[11px] text-[var(--danger)]">{loadError}</p>}
        </div>

        <div className="flex-1 overflow-y-auto px-4 pb-4 studio-scroll">
          {list.length === 0 ? (
            <div className="h-full min-h-[200px] flex items-center justify-center text-center text-xs text-[var(--text-muted)] px-6">
              {q.trim()
                ? 'No uploaded presets match that search.'
                : styleId === 'all'
                  ? 'Nobody has uploaded a preset yet. Save one of your looks and upload it to start the library.'
                  : `No one has uploaded a ${label(styleId)} preset yet. Be the first.`}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {list.map((p) => {
                const [bg, fg] = swatch(p);
                const mine = isCommunityOwner(p, currentUid);
                const busy = busyId === p.id;
                return (
                  <div key={p.id} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] overflow-hidden flex flex-col" data-testid="library-card">
                    <button type="button" onClick={() => onUse(p)} className="h-24 flex items-center justify-center px-3" style={{ background: bg }} title={`Use "${p.name}"`}>
                      <span className="text-lg font-bold truncate max-w-full" style={{ color: fg }}>
                        {p.name}
                      </span>
                    </button>
                    <div className="p-2.5 space-y-1 flex-1 flex flex-col">
                      <div className="text-[11px] text-[var(--text-muted)] truncate">
                        {label(p.styleId)} · {p.aspectRatio} · {mine ? 'by you' : `by ${p.ownerName || 'a creator'}`}
                      </div>
                      {p.description && <div className="text-xs text-[var(--text-secondary)] line-clamp-2">{p.description}</div>}
                      <div className="flex items-center gap-1.5 pt-1.5 mt-auto">
                        <button
                          type="button"
                          onClick={() => {
                            onUse(p);
                            onClose();
                          }}
                          className="flex-1 h-8 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-medium"
                        >
                          Use
                        </button>
                        {!mine && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void onSaveCopy(p)}
                            className="h-8 px-2.5 rounded-md border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] inline-flex items-center gap-1 disabled:opacity-40"
                          >
                            <Copy className="w-3.5 h-3.5" /> Save copy
                          </button>
                        )}
                        {mine &&
                          (confirm === p.id ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                await onRemove(p.id);
                                setConfirm(null);
                              }}
                              className="h-8 px-2.5 rounded-md bg-[var(--danger)]/15 border border-[var(--danger)]/50 text-xs font-medium text-[var(--danger)]"
                            >
                              Confirm remove
                            </button>
                          ) : (
                            <button
                              type="button"
                              aria-label={`Remove ${p.name} from the library`}
                              onClick={() => setConfirm(p.id)}
                              className="h-8 px-2.5 rounded-md border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--danger)]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
