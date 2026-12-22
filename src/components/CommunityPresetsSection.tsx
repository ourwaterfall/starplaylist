/**
 * Community presets: a cloud library of presets anyone has uploaded, kept per style (stored in the
 * app's database). Everybody can browse it, signed in or not, and use a preset (loads it into the current project) or save a copy to its own
 * presets. Uploading takes one of your saved presets (with an optional note); only the uploader can
 * update or remove their upload. Starts empty: it only ever holds what people upload.
 */
import { PSection } from './styleControls';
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
    <PSection group="presets" title="Community presets" order={30} testId="community-presets-section" action={<span className="text-[11px] text-[var(--text-muted)]">{communityPresets.length} uploaded</span>}>

      <button
        type="button"
        onClick={() => setLibraryOpen(true)}
        className="w-full h-10 rounded-full border border-[color-mix(in_srgb,var(--accent)_55%,transparent)] text-[var(--accent)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-[var(--accent-soft)] transition-colors"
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
        {!currentUid ? (
          <p className="text-xs text-[var(--text-muted)]">Sign in with Google to upload your presets so everyone can use them.</p>
        ) : uploadable.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">Save a preset above first, then upload it here so everyone can use it.</p>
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
              className="ui-field !h-9 text-xs"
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
              className="ui-field !h-9 text-xs"
            />
            <button
              type="submit"
              disabled={!chosen || busyId === 'upload'}
              className="ui-btn ui-btn-primary ui-btn-pill w-full !h-9 !text-xs"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              {busyId === 'upload' ? 'Uploading…' : alreadyUp ? 'Update my upload' : 'Upload to community'}
            </button>
          </form>
        )}
      </div>

      {/* browse */}
      <div
        role="tablist"
        aria-label="Community presets for"
        className="ui-seg ui-seg-ind !flex w-full !rounded-[10px]"
        style={{ '--seg-n': 2, '--seg-i': scope === 'current' ? 0 : 1 } as React.CSSProperties}
      >
        <span className="ui-seg-puck !rounded-[7px]" aria-hidden="true" />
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
            className="h-8 !text-[11px] !rounded-[7px]"
          >
            {label}
          </button>
        ))}
      </div>
      {communityPresets.length > 0 && (
        <label className="flex items-center gap-2 h-9 px-3 rounded-full bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors">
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

      {loadError && <p className="text-xs text-[var(--danger)]">{loadError}</p>}

      {visible.length === 0 ? (
        <p className="text-[11px] text-[var(--text-muted)] py-2.5 px-3 rounded-xl border border-dashed border-[var(--border-strong)]">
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
              {scope === 'all' && <div className="text-[11px] uppercase tracking-wide text-[var(--text-muted)] pt-1">{styleLabel(g.styleId)}</div>}
              {g.items.map((p) => {
                const mine = isCommunityOwner(p, currentUid);
                const busy = busyId === p.id;
                return (
                  <div key={p.id} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2" data-testid="community-preset-row">
                    <div className="flex items-start justify-between gap-2">
                      <button type="button" onClick={() => onUse(p)} className="min-w-0 flex-1 text-left group" title={`Use "${p.name}"`}>
                        <div className="text-xs font-medium text-[var(--text-primary)] truncate group-hover:text-[var(--accent)]">{p.name}</div>
                        <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5 mt-0.5 truncate">
                          <span>{styleLabel(p.styleId)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-time">{p.aspectRatio}</span>
                          <span aria-hidden="true">·</span>
                          <span>{mine ? 'by you' : `by ${p.ownerName || 'a creator'}`}</span>
                        </div>
                        {p.description && <div className="text-xs text-[var(--text-secondary)] mt-1 line-clamp-2">{p.description}</div>}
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
                            className="ui-btn ui-btn-danger ui-btn-pill !min-h-8 !h-8 !px-3 !text-xs"
                          >
                            Remove
                          </button>
                          <button type="button" onClick={() => setConfirmRemove(null)} className="ui-btn ui-btn-ghost ui-btn-pill !min-h-8 !h-8 !px-2.5 !text-xs">
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onUse(p)}
                            className="ui-btn ui-btn-secondary ui-btn-pill !min-h-8 !h-8 !px-3 !text-xs"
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
                              className="proj-act !w-8 !h-8 text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-40"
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
                              className="proj-act !w-8 !h-8 text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_12%,transparent)] disabled:opacity-40"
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
    </PSection>
  );
};
