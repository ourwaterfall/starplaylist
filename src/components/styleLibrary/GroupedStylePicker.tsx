import React, { startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Library, Play } from 'lucide-react';
import type { LyricAnimationStyle } from '../../types/studio';
import { libraryItems, ungroupedPresets } from '../../data/styleLibrary';
import { pickerCards, type PickerCard } from '../../data/stylePickerCards';
import { StyleLibrarySheet } from './StyleLibrarySheet';
import { StyleThumb, prefetchStyleThumbs } from './StyleThumb';

interface GroupedStylePickerProps {
  activeId: LyricAnimationStyle;
  /** Same handler the old list used: switches style, each style keeps its own settings. */
  onSwitchStyle: (id: LyricAnimationStyle) => void;
}

/** Card width in px (two cards and a peek of the third fit a 360 px phone). */
const CARD_W = 148;

/**
 * Style tab picker: every style as a tappable card (thumbnail + name) in ONE horizontal row that
 * snaps card by card, families kept together in library order. A row of family chips above it
 * jumps to a family and follows the scroll, so the whole picker stays one short block and the
 * selected style's settings sit right under it.
 *
 * A tap marks the card at once (ring + check) and switches the editor's style as a React
 * transition, so the heavy editor / preview update never holds up the tap; tapping several cards
 * quickly only applies the last one. The style in use is scrolled into view when the tab opens.
 */
export const GroupedStylePicker: React.FC<GroupedStylePickerProps> = ({ activeId, onSwitchStyle }) => {
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [fullId, setFullId] = useState<LyricAnimationStyle | null>(null);
  const [pendingId, setPendingId] = useState<LyricAnimationStyle | null>(null);
  const cards = useMemo(() => pickerCards(libraryItems(), ungroupedPresets()), []);
  const groups = useMemo(() => {
    const out: { id: string; name: string; first: number; count: number }[] = [];
    cards.forEach((c, i) => {
      const last = out[out.length - 1];
      if (last && last.id === c.groupId) last.count += 1;
      else out.push({ id: c.groupId, name: c.groupName, first: i, count: 1 });
    });
    return out;
  }, [cards]);
  const shownId = pendingId ?? activeId;
  const shown = cards.find((c) => c.id === shownId) ?? null;

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const chipsRef = useRef<HTMLDivElement | null>(null);
  const [viewGroup, setViewGroup] = useState<string>(() => shown?.groupId ?? groups[0]?.id ?? '');
  const lockUntil = useRef(0);

  // the editor caught up (or something else switched the style): drop the optimistic mark
  useEffect(() => setPendingId(null), [activeId]);
  // warm the cache with the cards around the one in use
  useEffect(() => {
    const at = Math.max(0, cards.findIndex((c) => c.id === activeId));
    prefetchStyleThumbs(cards.slice(Math.max(0, at - 1), at + 4).map((c) => c.id));
    // only on mount: later cards load lazily as they scroll in
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scrollToCard = useCallback((id: string, behavior: ScrollBehavior, onlyIfHidden: boolean) => {
    const scroller = scrollerRef.current;
    const card = scroller?.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(id)}"]`);
    if (!scroller || !card) return;
    const left = card.offsetLeft - scroller.offsetLeft;
    const visible = left >= scroller.scrollLeft && left + card.offsetWidth <= scroller.scrollLeft + scroller.clientWidth;
    if (onlyIfHidden && visible) return;
    // horizontal only, so the page itself never jumps
    scroller.scrollTo({ left: Math.max(0, left - 16), behavior });
  }, []);

  const scrollChipIntoView = useCallback((groupId: string) => {
    const row = chipsRef.current;
    const chip = row?.querySelector<HTMLElement>(`[data-chip-id="${CSS.escape(groupId)}"]`);
    if (!row || !chip) return;
    const left = chip.offsetLeft - row.offsetLeft;
    if (left < row.scrollLeft || left + chip.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollTo({ left: Math.max(0, left - 16), behavior: 'smooth' });
    }
  }, []);

  // style in use first in view when the tab opens; follow outside switches (undo, presets)
  const mounted = useRef(false);
  useLayoutEffect(() => {
    scrollToCard(activeId, mounted.current ? 'smooth' : 'auto', mounted.current);
    if (!mounted.current) {
      const g = cards.find((c) => c.id === activeId)?.groupId;
      if (g) {
        setViewGroup(g);
        requestAnimationFrame(() => scrollChipIntoView(g));
      }
    }
    mounted.current = true;
  }, [activeId, cards, scrollToCard, scrollChipIntoView]);

  // chip that follows the scroll: the family of the first card in view
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (performance.now() < lockUntil.current) return;
        const x = scroller.scrollLeft + 24;
        const els = scroller.querySelectorAll<HTMLElement>('[data-card-id]');
        let g = '';
        for (const el of els) {
          if (el.offsetLeft - scroller.offsetLeft + el.offsetWidth > x) {
            g = el.dataset.groupId ?? '';
            break;
          }
        }
        // scrolled to the very end: the last family is the one in view
        if (scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 2 && els.length) g = els[els.length - 1].dataset.groupId ?? g;
        if (g) {
          setViewGroup((prev) => {
            if (prev !== g) scrollChipIntoView(g);
            return g;
          });
        }
      });
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [scrollChipIntoView]);

  const select = useCallback(
    (id: LyricAnimationStyle) => {
      setPendingId(id);
      startTransition(() => onSwitchStyle(id));
    },
    [onSwitchStyle]
  );
  const jumpToGroup = useCallback(
    (groupId: string) => {
      const first = cards.find((c) => c.groupId === groupId);
      if (!first) return;
      lockUntil.current = performance.now() + 700;
      setViewGroup(groupId);
      scrollChipIntoView(groupId);
      scrollToCard(first.id, 'smooth', false);
    },
    [cards, scrollToCard, scrollChipIntoView]
  );
  const openLibrary = useCallback((full: LyricAnimationStyle | null = null) => {
    setFullId(full);
    setLibraryOpen(true);
  }, []);
  const closeLibrary = useCallback(() => setLibraryOpen(false), []);

  return (
    <div className="space-y-2" data-testid="grouped-style-picker">
      {/* family chips: jump to a family; the one in view is filled, the one in use has a dot */}
      <div className="-mx-4 flex items-center gap-1.5">
        <div
          ref={chipsRef}
          className="no-scrollbar min-w-0 flex-1 flex items-center gap-1.5 overflow-x-auto pl-4 pr-1 py-0.5"
          role="toolbar"
          aria-label="Jump to a style family"
          data-testid="style-chips"
        >
          {groups.map((g) => {
            const inView = g.id === viewGroup;
            const inUse = shown?.groupId === g.id;
            return (
              <button
                key={g.id}
                type="button"
                data-chip-id={g.id}
                data-testid={`style-chip-${g.id}`}
                aria-pressed={inView}
                onClick={() => jumpToGroup(g.id)}
                className={`shrink-0 h-8 px-3 rounded-full border text-[11.5px] font-semibold whitespace-nowrap flex items-center gap-1.5 transition-colors ${
                  inView
                    ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-ink)]'
                    : 'bg-[var(--bg-input)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {inUse && (
                  <span
                    aria-label="style in use"
                    className={`w-1.5 h-1.5 rounded-full ${inView ? 'bg-[var(--accent-ink)]' : 'bg-[var(--accent)]'}`}
                  />
                )}
                {g.name}
                {g.count > 1 && <span className={`text-[10px] font-medium ${inView ? 'opacity-70' : 'text-[var(--text-muted)]'}`}>{g.count}</span>}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => openLibrary(null)}
          data-testid="open-style-library"
          aria-label="Open style library with examples"
          title="Style library (examples)"
          className="shrink-0 mr-4 h-8 w-10 rounded-full border border-[var(--accent)]/60 bg-[var(--accent-soft)] flex items-center justify-center text-[var(--accent)]"
        >
          <Library className="w-4 h-4" />
        </button>
      </div>

      {/* the cards: one row, swipe sideways, snaps card by card */}
      <div
        ref={scrollerRef}
        role="radiogroup"
        aria-label="Video style presets"
        data-testid="style-cards"
        className="no-scrollbar -mx-4 px-4 scroll-px-4 flex overflow-x-auto snap-x snap-mandatory overscroll-x-contain pb-1 pt-0.5"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        {cards.map((card, i) => (
          <StyleCard
            key={card.id}
            card={card}
            newGroup={i > 0 && cards[i - 1].groupId !== card.groupId}
            active={card.id === shownId}
            eager={i < 3}
            onSelect={select}
            onPreview={card.hasExample ? openLibrary : undefined}
          />
        ))}
        {/* trailing space so the last card can snap to the start edge */}
        <span aria-hidden="true" className="shrink-0 w-1" />
      </div>

      {shown && (
        <p className="text-[11px] leading-snug text-[var(--text-muted)] min-h-[2.4em]" data-testid="style-in-use">
          <span className="font-semibold text-[var(--text-primary)]">{shown.label}</span>
          {shown.blurb ? <> · {shown.blurb}</> : null}
        </p>
      )}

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

const StyleCard: React.FC<{
  card: PickerCard;
  newGroup: boolean;
  active: boolean;
  eager: boolean;
  onSelect: (id: LyricAnimationStyle) => void;
  onPreview?: (id: LyricAnimationStyle) => void;
}> = React.memo(({ card, newGroup, active, eager, onSelect, onPreview }) => (
  <div
    data-card-id={card.id}
    data-group-id={card.groupId}
    data-testid={`style-card-${card.id}`}
    className={`relative shrink-0 snap-start ${newGroup ? 'ml-4' : 'ml-2'} first:ml-0`}
    style={{ width: CARD_W }}
  >
    <button
      type="button"
      role="radio"
      aria-checked={active}
      aria-label={`${card.label} (${card.groupName})`}
      onClick={() => onSelect(card.id)}
      className={`block w-full text-left rounded-xl border-2 overflow-hidden transition-colors touch-manipulation ${
        active
          ? 'border-[var(--accent)] bg-[var(--accent-soft)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--accent)_25%,transparent)]'
          : 'border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-strong)]'
      }`}
    >
      <span className="relative block w-full bg-black" style={{ aspectRatio: '16 / 9' }}>
        <StyleThumb
          styleId={card.id}
          aspectRatio={card.aspectRatio}
          label="Aa"
          swatchBg={card.swatchBg}
          swatchFg={card.swatchFg}
          eager={eager}
        />
        {active && (
          <span className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-[var(--accent)] text-[var(--accent-ink)] flex items-center justify-center shadow">
            <Check className="w-3.5 h-3.5" strokeWidth={3} />
          </span>
        )}
      </span>
      <span className="block px-2 pt-1.5 pb-2 min-w-0">
        <span className="block text-[12px] font-semibold leading-tight truncate text-[var(--text-primary)]">{card.label}</span>
        <span className={`block text-[10px] uppercase tracking-[0.08em] leading-tight truncate mt-0.5 ${active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}`}>
          {active ? 'In use' : card.groupName}
        </span>
      </span>
    </button>
    {onPreview && (
      <button
        type="button"
        onClick={() => onPreview(card.id)}
        aria-label={`Watch an example of ${card.label}`}
        title={`Watch ${card.label} example`}
        className="absolute left-1 top-1 w-8 h-8 rounded-full flex items-center justify-center"
      >
        <span className="w-6 h-6 rounded-full bg-black/60 text-white flex items-center justify-center">
          <Play className="w-3 h-3 ml-px" fill="currentColor" />
        </span>
      </button>
    )}
  </div>
));
StyleCard.displayName = 'StyleCard';
