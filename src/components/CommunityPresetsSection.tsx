/**
 * Community presets: a cloud library of presets anyone has uploaded, kept per style. Every signed-in
 * account can browse it, use a preset (loads it into the current project) or save a copy to its own
 * presets. Uploading takes one of your saved presets (with an optional note); only the uploader can
 * update or remove their upload. Starts empty: it only ever holds what people upload.
 */
import React, { useMemo, useState } from 'react';
import { CloudUpload, Copy, LayoutGrid, Search, Trash2, Users } from 'lucide-react';
import { PresetLibrary } from './PresetLibrary';
import type { CommunityPreset, LyricAnimationStyle, SavedStylePreset } from '../types/studio';
import { ANIMATION_STYLES } from '../data/presets';
import { filterCommunityPresets, isCommunityOwner } from '../utils/communityPresets';

interface Props {
  communityPresets: CommunityPreset[];
  /** Your own saved presets (the ones you can upload). */
  myPresets: SavedStylePreset[];
  currentUid: string | null;
  currentStyleId: LyricAnimationStyle;
  busyId: string | null;
  loadError?: string | null;
  onUse: (preset: CommunityPreset) => void;
  onSaveCopy: (preset: CommunityPreset) => Promise<boolean> | boolean;
  onUpload: (preset: SavedStylePreset, note: string) => Promise<boolean> | boolean;
  onRemove: (communityId: string) => Promise<void> | void;
}

const styleLabel = (id: string) => ANIMATION_STYLES.find((s) => s.id === id)?.label || id;

export const CommunityPresetsSection: React.FC<Props> = ({
  communityPresets,
  myPresets,
  currentUid,
  currentStyleId,
  busyId,
  loadError,
  onUse,
  onSaveCopy,
  onUpload,
  onRemove,
}) => {
  const [scope, setScope] = useState<'current' | 'all'>('current');
  const [queryText, setQueryText] = useState('');
  const [uploadId, setUploadId] = useState('');
  const [note, setNote] = useState('');
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);

  const visible = useMemo(
    () => filterCommunityPresets(communityPresets, { styleId: scope === 'current' ? currentStyleId : null, query: queryText }),
    [communityPresets, scope, currentStyleId, queryText]
  );
  const countThisStyle = useMemo(() => communityPresets.filter((p) => p.styleId === currentStyleId).length, [communityPresets, currentStyleId]);
  const uploadable = myPresets;
  const chosen = uploadable.find((p) => p.id === uploadId) ?? null;
  const alreadyUp = chosen ? communityPresets.find((c) => c.sourcePresetId === chosen.id && c.ownerId === currentUid) : undefined;

  // group by style when showing every style
  const groups = useMemo(() => {
    if (scope === 'current') return [{ styleId: currentStyleId as string, items: visible }];
    const map = new Map<string, CommunityPreset[]>();
    for (const p of visible) map.set(p.styleId, [...(map.get(p.styleId) ?? []), p]);
    const order = ANIMATION_STYLES.map((s) => s.id as string);
    return [...map.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([styleId, items]) => ({ styleId, items }));
  }, [scope, visible, currentStyleId]);

  return (
    <div className="space-y-2.5 pt-4 border-t border-[var(--border-subtle)]" data-testid="community-presets-section">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-[var(--text-secondary)] inline-flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5" /> Community presets
        </h3>
        <span className="text-[10px] text-[var(--text-muted)]">{communityPresets.length} uploaded</span>
      </div>

      <button
        type="button"
        onClick={() => setLibraryOpen(true)}
        className="w-full h-9 rounded-md border border-[var(--accent)] text-[var(--accent)] text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-[var(--accent)]/10"
      >
        <LayoutGrid className="w-3.5 h-3.5" /> Open preset library ({communityPresets.length})
      </button>
      <PresetLibrary
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        communityPresets={communityPresets}
        currentUid={currentUid}
        initialStyleId={currentStyleId}
        busyId={busyId}
        loadError={loadError}
        onUse={onUse}
        onSaveCopy={onSaveCopy}
        onRemove={onRemove}
      />

      {/* upload one of your presets */}
      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2 space-y-1.5">
        <div className="text-[11px] text-[var(--text-secondary)] font-medium">Upload a preset</div>
        {uploadable.length === 0 ? (
          <p className="text-[10.5px] text-[var(--text-muted)]">Save a preset above first, then upload it here so everyone can use it.</p>
        ) : (
          <form
            className="space-y-1.5"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!chosen) return;
              const ok = await onUpload(chosen, note);
              if (ok) {
                setNote('');
                setUploadId('');
              }
            }}
          >
            <select
              aria-label="Preset to upload"
              value={uploadId}
              onChange={(e) => setUploadId(e.target.value)}
              className="w-full h-8 px-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
            >
              <option value="">Choose one of your presets…</option>
              {uploadable.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({styleLabel(p.styleId)})
                </option>
              ))}
            </select>
            <input
              type="text"
              aria-label="Note for the community (optional)"
              maxLength={140}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Note (optional): what makes it special"
              className="w-full h-8 px-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            <button
              type="submit"
              disabled={!chosen || busyId === 'upload'}
              className="w-full h-8 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              {busyId === 'upload' ? 'Uploading…' : alreadyUp ? 'Update my upload' : 'Upload to community'}
            </button>
          </form>
        )}
      </div>

      {/* browse */}
      <div role="tablist" aria-label="Community presets for" className="grid grid-cols-2 gap-1 p-0.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)]">
        {(
          [
            ['current', `This style (${countThisStyle})`],
            ['all', `All styles (${communityPresets.length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={scope === id}
            onClick={() => setScope(id)}
            className={`h-7 text-[11px] font-medium rounded transition-colors ${
              scope === id ? 'bg-[var(--bg-surface-raised)] text-[var(--text-primary)]' : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {communityPresets.length > 0 && (
        <label className="flex items-center gap-1.5 h-8 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)]">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
          <input
            type="search"
            aria-label="Search community presets"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search by name, style or creator"
            className="flex-1 min-w-0 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
        </label>
      )}

      {loadError && <p className="text-[10.5px] text-[var(--danger)]">{loadError}</p>}

      {visible.length === 0 ? (
        <p className="text-[11px] text-[var(--text-muted)] py-2 px-2.5 rounded-md border border-dashed border-[var(--border-subtle)] bg-[var(--bg-input)]/50">
          {communityPresets.length === 0
            ? 'No community presets yet. Save a preset and upload it to start the library.'
            : queryText.trim()
              ? 'No community presets match that search.'
              : `No community presets for ${styleLabel(currentStyleId)} yet. Be the first to upload one.`}
        </p>
      ) : (
        <div className="space-y-2 max-h-80 overflow-y-auto pr-0.5 studio-scroll">
          {groups.map((g) => (
            <div key={g.styleId} className="space-y-1.5">
              {scope === 'all' && <div className="text-[10px] uppercase tracking-wide text-[var(--text-muted)] pt-1">{styleLabel(g.styleId)}</div>}
              {g.items.map((p) => {
                const mine = isCommunityOwner(p, currentUid);
                const busy = busyId === p.id;
                return (
                  <div key={p.id} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2" data-testid="community-preset-row">
                    <div className="flex items-start justify-between gap-2">
                      <button type="button" onClick={() => onUse(p)} className="min-w-0 flex-1 text-left group" title={`Use "${p.name}"`}>
                        <div className="text-xs font-medium text-[var(--text-primary)] truncate group-hover:text-[var(--accent)]">{p.name}</div>
                        <div className="text-[10px] text-[var(--text-muted)] flex items-center gap-1.5 mt-0.5 truncate">
                          <span>{styleLabel(p.styleId)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-time">{p.aspectRatio}</span>
                          <span aria-hidden="true">·</span>
                          <span>{mine ? 'by you' : `by ${p.ownerName || 'a creator'}`}</span>
                        </div>
                        {p.description && <div className="text-[10.5px] text-[var(--text-secondary)] mt-1 line-clamp-2">{p.description}</div>}
                      </button>
                      {confirmRemove === p.id ? (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              await onRemove(p.id);
                              setConfirmRemove(null);
                            }}
                            className="px-2 py-1 rounded bg-[var(--danger)]/15 border border-[var(--danger)]/50 text-[10.5px] font-medium text-[var(--danger)]"
                          >
                            Remove
                          </button>
                          <button type="button" onClick={() => setConfirmRemove(null)} className="px-1.5 py-1 rounded text-[10.5px] text-[var(--text-muted)]">
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onUse(p)}
                            className="px-2 py-1 rounded text-[10.5px] font-medium bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)]"
                          >
                            Use
                          </button>
                          {!mine && (
                            <button
                              type="button"
                              title="Save a copy to my presets"
                              aria-label={`Save a copy of ${p.name}`}
                              disabled={busy}
                              onClick={() => void onSaveCopy(p)}
                              className="p-1.5 rounded text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-surface)] disabled:opacity-40"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {mine && (
                            <button
                              type="button"
                              title="Remove my upload"
                              aria-label={`Remove ${p.name} from the community`}
                              disabled={busy}
                              onClick={() => setConfirmRemove(p.id)}
                              className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-surface)] disabled:opacity-40"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
