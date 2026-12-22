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
    <div role="dialog" aria-modal="true" aria-label="Preset library" className="fixed inset-0 z-[60] flex items-stretch sm:items-center justify-center sm:p-4">
      <div className="absolute inset-0 ui-scrim" aria-hidden="true" />
      <div className="ui-dialog ui-dialog-sheet relative w-full sm:max-w-5xl sm:h-[86vh] h-full max-sm:!rounded-none max-sm:!border-0 sm:!rounded-[1.5rem] flex flex-col overflow-hidden">
        <div className="flex items-center gap-2 px-4 sm:px-5 h-16 border-b border-[var(--border-subtle)] shrink-0">
          <h2 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">Preset library</h2>
          <span className="text-[11px] text-[var(--text-muted)]">{communityPresets.length} uploaded by the community</span>
          <button type="button" onClick={onClose} aria-label="Close preset library" className="ml-auto p-2 rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-input)]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 pt-3 space-y-2 shrink-0">
          <label className="flex items-center gap-2 h-10 px-3.5 rounded-full bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] focus-within:border-[color-mix(in_srgb,var(--accent)_70%,transparent)] focus-within:shadow-[var(--ring)] transition-[border-color,box-shadow]">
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
          <div role="tablist" aria-label="Styles" className="flex gap-1.5 overflow-x-auto pb-2 no-scrollbar">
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
                    on ? 'bg-[var(--text-primary)] text-[var(--bg-canvas)] border-transparent' : 'bg-[var(--bg-input)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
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
                  <div key={p.id} className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-raised)] shadow-[var(--hl)] hover:border-[var(--border-strong)] transition-colors overflow-hidden flex flex-col" data-testid="library-card">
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
                          className="ui-btn ui-btn-primary ui-btn-pill flex-1 !h-9 !text-xs"
                        >
                          Use
                        </button>
                        {!mine && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void onSaveCopy(p)}
                            className="ui-btn ui-btn-secondary ui-btn-pill !h-9 !text-xs"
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
                              className="ui-btn ui-btn-danger ui-btn-pill !h-9 !text-xs"
                            >
                              Confirm remove
                            </button>
                          ) : (
                            <button
                              type="button"
                              aria-label={`Remove ${p.name} from the library`}
                              onClick={() => setConfirm(p.id)}
                              className="proj-act text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_12%,transparent)]"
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
