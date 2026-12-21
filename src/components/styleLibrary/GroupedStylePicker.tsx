import React, { startTransition, useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronRight, Library, Play } from 'lucide-react';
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
        className="group relative w-full h-12 overflow-hidden rounded-2xl border border-[color-mix(in_srgb,var(--accent)_40%,transparent)] bg-[linear-gradient(110deg,color-mix(in_srgb,var(--accent)_20%,var(--bg-surface)),var(--bg-surface)_65%)] shadow-[var(--hl)] text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-3 px-3 text-left hover:border-[color-mix(in_srgb,var(--accent)_70%,transparent)] active:scale-[0.99] transition-[border-color,transform] duration-200"
      >
        <span className="w-8 h-8 rounded-xl bg-[var(--accent-soft)] ring-1 ring-[color-mix(in_srgb,var(--accent)_35%,transparent)] flex items-center justify-center shrink-0">
          <Library className="w-4 h-4 text-[var(--accent)]" />
        </span>
        <span className="flex-1 min-w-0">
          Open style library
          <span className="block text-[11px] font-normal text-[var(--text-muted)] leading-tight">Watch every style in action · examples</span>
        </span>
        <ChevronRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--accent)] group-hover:translate-x-0.5 transition-[color,transform] duration-200" aria-hidden="true" />
      </button>

      <div role="radiogroup" aria-label="Video style presets" className="space-y-2.5">
        {groups.map(({ family, items: famItems }) => {
          const hasActive = famItems.some((i) => i.id === shownId);
          return (
            <div
              key={family.id}
              className={`rounded-2xl border overflow-hidden shadow-[var(--hl)] transition-colors duration-300 ${
                hasActive ? 'border-[color-mix(in_srgb,var(--accent)_35%,transparent)]' : 'border-[var(--border-subtle)]'
              } bg-[var(--bg-surface)]`}
              data-testid={`picker-family-${family.id}`}
            >
              <div className="px-3 pt-2.5 pb-2 min-w-0">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--accent)]">
                    {family.name}
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {famItems.length} {famItems.length === 1 ? 'style' : 'styles'}
                  </span>
                </div>
                <p className="text-xs leading-snug text-[var(--text-secondary)] mt-0.5">{family.tagline}</p>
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
            <div className="px-2.5 pt-2 pb-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">Other</div>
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
    className={`flex items-center rounded-xl border transition-[background-color,border-color,box-shadow] duration-200 ${
      active
        ? 'bg-[var(--accent-soft)] border-[color-mix(in_srgb,var(--accent)_60%,transparent)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--accent)_10%,transparent)]'
        : 'bg-[color-mix(in_srgb,var(--text-primary)_2.5%,var(--bg-input))] border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]'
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
        className="w-8 h-8 rounded-lg shrink-0 flex items-center justify-center text-[11px] font-bold ring-1 ring-inset ring-white/10 shadow-[0_1px_2px_rgba(0,0,0,0.3)]"
        style={{ backgroundColor: preset.swatchBg, color: preset.swatchFg }}
      >
        Aa
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="text-xs font-semibold truncate text-[var(--text-primary)]">{preset.label}</span>
          {active && (
            <span className="ui-badge ui-pop !h-[18px] !text-[11px] shrink-0">In use</span>
          )}
        </span>
        <span className="text-xs text-[var(--text-muted)] block truncate">{preset.summary}</span>
      </span>
    </button>
    {onPreview && (
      <button
        type="button"
        onClick={() => onPreview(id)}
        aria-label={`Watch an example of ${preset.label}`}
        title={version ? `Watch ${preset.label} example` : 'Watch example'}
        className="w-10 h-10 mr-1 shrink-0 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors"
      >
        <Play className="w-3.5 h-3.5" />
      </button>
    )}
  </div>
));
StyleRow.displayName = 'StyleRow';
