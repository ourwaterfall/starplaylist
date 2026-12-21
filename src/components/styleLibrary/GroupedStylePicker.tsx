import React, { startTransition, useCallback, useEffect, useMemo, useState } from 'react';
import { Library, Play } from 'lucide-react';
import type { LyricAnimationStyle } from '../../types/studio';
import { STYLE_FAMILIES, libraryItems, ungroupedPresets } from '../../data/styleLibrary';
import type { StylePreset } from '../../data/presets';
import { StyleLibrarySheet } from './StyleLibrarySheet';
import { prefetchStyleThumbs } from './StyleThumb';

interface GroupedStylePickerProps {
  activeId: LyricAnimationStyle;
  /** Same handler the old flat list used: switches style, each style keeps its own settings. */
  onSwitchStyle: (id: LyricAnimationStyle) => void;
}

/**
 * Style tab picker: styles grouped by family (similar looks together, versions in order), plus
 * the entry point to the full Style library.
 *
 * A tap marks the row at once and switches the editor's style as a React transition, so the
 * (heavy) editor and preview update never holds up the tap; tapping several rows quickly only
 * applies the last one.
 */
export const GroupedStylePicker: React.FC<GroupedStylePickerProps> = ({ activeId, onSwitchStyle }) => {
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [fullId, setFullId] = useState<LyricAnimationStyle | null>(null);
  const [pendingId, setPendingId] = useState<LyricAnimationStyle | null>(null);
  const items = useMemo(() => libraryItems(), []);
  const other = useMemo(() => ungroupedPresets(), []);
  const groups = useMemo(
    () => STYLE_FAMILIES.map((family) => ({ family, items: items.filter((i) => i.family.id === family.id) })).filter((g) => g.items.length > 0),
    [items]
  );
  const shownId = pendingId ?? activeId;

  // the editor caught up (or something else switched the style): drop the optimistic mark
  useEffect(() => setPendingId(null), [activeId]);
  // warm the cache with the thumbnails the library shows first
  useEffect(() => prefetchStyleThumbs(items.slice(0, 4).map((i) => i.id)), [items]);

  const select = useCallback(
    (id: LyricAnimationStyle) => {
      setPendingId(id);
      startTransition(() => onSwitchStyle(id));
    },
    [onSwitchStyle]
  );
  const openLibrary = useCallback((full: LyricAnimationStyle | null = null) => {
    setFullId(full);
    setLibraryOpen(true);
  }, []);
  const closeLibrary = useCallback(() => setLibraryOpen(false), []);

  return (
    <div className="space-y-2" data-testid="grouped-style-picker">
      <button
        type="button"
        onClick={() => openLibrary(null)}
        data-testid="open-style-library"
        className="w-full h-10 rounded-lg border border-[var(--accent)]/60 bg-[var(--accent-soft)] text-[12px] font-semibold text-[var(--text-primary)] flex items-center justify-center gap-2 hover:border-[var(--accent)]"
      >
        <Library className="w-4 h-4 text-[var(--accent)]" />
        Open style library
        <span className="text-[10.5px] font-normal text-[var(--text-muted)]">examples</span>
      </button>

      <div role="radiogroup" aria-label="Video style presets" className="space-y-2.5">
        {groups.map(({ family, items: famItems }) => {
          const hasActive = famItems.some((i) => i.id === shownId);
          return (
            <div
              key={family.id}
              className={`rounded-xl border overflow-hidden ${
                hasActive ? 'border-[var(--accent)]/45' : 'border-[var(--border-subtle)]'
              } bg-[var(--bg-surface)]`}
              data-testid={`picker-family-${family.id}`}
            >
              <div className="px-2.5 pt-2 pb-1.5 min-w-0">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[var(--accent)]">
                    {family.name}
                  </span>
                  <span className="text-[10px] text-[var(--text-muted)]">
                    {famItems.length} {famItems.length === 1 ? 'style' : 'styles'}
                  </span>
                </div>
                <p className="text-[10.5px] leading-snug text-[var(--text-secondary)] mt-0.5">{family.tagline}</p>
              </div>
              <div className="px-1.5 pb-1.5 space-y-1">
                {famItems.map((item) => (
                  <StyleRow
                    key={item.id}
                    id={item.id}
                    preset={item.preset}
                    version={item.version}
                    active={item.id === shownId}
                    onSelect={select}
                    onPreview={openLibrary}
                  />
                ))}
              </div>
            </div>
          );
        })}
        {other.length > 0 && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
            <div className="px-2.5 pt-2 pb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">Other</div>
            <div className="px-1.5 pb-1.5 space-y-1">
              {other.map((p) => (
                <StyleRow key={p.id} id={p.id} preset={p} version="" active={p.id === shownId} onSelect={select} />
              ))}
            </div>
          </div>
        )}
      </div>

      <StyleLibrarySheet
        open={libraryOpen}
        activeId={activeId}
        initialFullId={fullId}
        onClose={closeLibrary}
        onUseStyle={onSwitchStyle}
      />
    </div>
  );
};

const StyleRow: React.FC<{
  id: LyricAnimationStyle;
  preset: StylePreset;
  version: string;
  active: boolean;
  onSelect: (id: LyricAnimationStyle) => void;
  onPreview?: (id: LyricAnimationStyle) => void;
}> = React.memo(({ id, preset, version, active, onSelect, onPreview }) => (
  <div
    className={`flex items-center rounded-lg border transition-colors ${
      active
        ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
        : 'bg-[var(--bg-input)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
    }`}
  >
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={() => onSelect(id)}
      className="min-w-0 flex-1 px-2.5 py-2 text-left flex items-center gap-2.5"
    >
      <span
        className="w-7 h-7 rounded-md shrink-0 flex items-center justify-center text-[11px] font-bold border border-black/15"
        style={{ backgroundColor: preset.swatchBg, color: preset.swatchFg }}
      >
        Aa
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="text-xs font-semibold truncate text-[var(--text-primary)]">{preset.label}</span>
          {active && (
            <span className="text-[9.5px] font-semibold px-1 rounded bg-[var(--accent)] text-[var(--accent-ink)] shrink-0">IN USE</span>
          )}
        </span>
        <span className="text-[10.5px] text-[var(--text-muted)] block truncate">{preset.summary}</span>
      </span>
    </button>
    {onPreview && (
      <button
        type="button"
        onClick={() => onPreview(id)}
        aria-label={`Watch an example of ${preset.label}`}
        title={version ? `Watch ${preset.label} example` : 'Watch example'}
        className="w-9 h-9 mr-1 shrink-0 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-surface-hover)]"
      >
        <Play className="w-3.5 h-3.5" />
      </button>
    )}
  </div>
));
StyleRow.displayName = 'StyleRow';
