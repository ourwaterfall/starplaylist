import React, { startTransition, useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronRight, Library, Play } from 'lucide-react';
import { StyleThumb } from './StyleThumb';
import type { AspectRatio, LyricAnimationStyle } from '../../types/studio';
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
    <div className="space-y-4" data-testid="grouped-style-picker">
      <button
        type="button"
        onClick={() => openLibrary(null)}
        data-testid="open-style-library"
        className="w-full min-h-12 px-3 rounded-2xl border border-[color-mix(in_srgb,var(--accent)_40%,transparent)] bg-[radial-gradient(120%_160%_at_100%_0%,color-mix(in_srgb,var(--accent)_18%,transparent),transparent_60%),var(--bg-surface-raised)] text-left flex items-center gap-3 press"
      >
        <span className="sec-icon" aria-hidden="true">
          <Library />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-[var(--text-primary)]">Open style library</span>
          <span className="block text-xs text-[var(--text-muted)]">Watch examples of every style</span>
        </span>
        <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
      </button>

      <div role="radiogroup" aria-label="Video style presets" className="space-y-4">
        {groups.map(({ family, items: famItems }, gi) => {
          const hasActive = famItems.some((i) => i.id === shownId);
          return (
            <div key={family.id} data-testid={`picker-family-${family.id}`}>
              <div className="flex items-baseline gap-2 min-w-0 px-0.5">
                <span className={`text-[13px] font-extrabold uppercase tracking-[0.14em] ${hasActive ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'}`}>
                  {family.name}
                </span>
                <span className="text-[11.5px] text-[var(--text-muted)]">
                  {famItems.length} {famItems.length === 1 ? 'style' : 'styles'}
                </span>
              </div>
              <p className="text-xs leading-snug text-[var(--text-secondary)] mt-0.5 mb-2 px-0.5">{family.tagline}</p>
              <div className="style-rail">
                {famItems.map((item, ii) => (
                  <StyleCard
                    key={item.id}
                    id={item.id}
                    preset={item.preset}
                    label={item.label}
                    aspectRatio={item.aspectRatio}
                    version={item.version}
                    active={item.id === shownId}
                    eager={gi === 0 && ii < 2}
                    onSelect={select}
                    onPreview={openLibrary}
                  />
                ))}
              </div>
            </div>
          );
        })}
        {other.length > 0 && (
          <div>
            <div className="px-0.5 mb-2 text-[13px] font-extrabold uppercase tracking-[0.14em] text-[var(--text-muted)]">Other</div>
            <div className="style-rail">
              {other.map((p) => (
                <StyleCard key={p.id} id={p.id} preset={p} label={p.label} aspectRatio={(p.patch.aspectRatio as AspectRatio | undefined) ?? '16:9'} version="" active={p.id === shownId} onSelect={select} />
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

/** One style in a family rail: its pre-rendered thumbnail, name and summary; a play button opens its example. */
const StyleCard: React.FC<{
  id: LyricAnimationStyle;
  preset: StylePreset;
  label: string;
  aspectRatio: AspectRatio;
  version: string;
  active: boolean;
  eager?: boolean;
  onSelect: (id: LyricAnimationStyle) => void;
  onPreview?: (id: LyricAnimationStyle) => void;
}> = React.memo(({ id, preset, label, aspectRatio, version, active, eager, onSelect, onPreview }) => (
  <div className="style-card relative" role="radio" aria-checked={active} aria-label={label} tabIndex={0}
    onClick={() => onSelect(id)}
    onKeyDown={(e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onSelect(id);
      }
    }}
  >
    <span className="thumb">
      <StyleThumb styleId={id} aspectRatio={aspectRatio} label={preset.label} swatchBg={preset.swatchBg} swatchFg={preset.swatchFg} eager={eager} />
      {active && (
        <span className="absolute top-1.5 left-1.5 z-[1] inline-flex items-center gap-1 h-[22px] px-2 rounded-full bg-[var(--accent)] text-[var(--accent-ink)] text-[11px] font-bold shadow-[var(--shadow-sm)]">
          <Check className="w-3 h-3" strokeWidth={3} /> In use
        </span>
      )}
    </span>
    <span className="block px-2.5 pt-2 pb-2.5 min-w-0">
      <span className="block text-[13px] font-bold truncate text-[var(--text-primary)]">{preset.label}</span>
      <span className="text-[11.5px] leading-snug text-[var(--text-muted)] line-clamp-2 min-h-[2.6em]">{preset.summary}</span>
    </span>
    {onPreview && (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onPreview(id);
        }}
        aria-label={`Watch an example of ${preset.label}`}
        title={version ? `Watch ${preset.label} example` : 'Watch example'}
        className="absolute right-1.5 top-1.5 z-[1] w-9 h-9 rounded-full flex items-center justify-center bg-black/65 text-white border border-white/20 hover:bg-[var(--accent)] hover:text-[var(--accent-ink)] press"
      >
        <Play className="w-3.5 h-3.5 ml-px" fill="currentColor" />
      </button>
    )}
  </div>
));
StyleCard.displayName = 'StyleCard';
