import React, { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronLeft, Library, Pause, Play, Search, Sparkles, X } from 'lucide-react';
import type { LyricAnimationStyle } from '../../types/studio';
import {
  pickerFamilies,
  exampleForStyle,
  libraryItems,
  matchesLibraryQuery,
  type StyleFamilyId,
  type StyleLibraryItem,
} from '../../data/styleLibrary';
import { StylePreview } from './StylePreview';
import { scheduler } from './previewEngine';
import { StyleThumb } from './StyleThumb';
import { suspendPreview } from '../../utils/previewSuspend';

/** The families the library offers (hidden styles left out). */
const FAMILIES = pickerFamilies();

interface StyleLibrarySheetProps {
  open: boolean;
  activeId: LyricAnimationStyle;
  onClose: () => void;
  /** Applies the style exactly like the Style tab picker (each style keeps its own settings). */
  onUseStyle: (id: LyricAnimationStyle) => void;
  /** Open straight on one style's full example. */
  initialFullId?: LyricAnimationStyle | null;
}

const LIVE_KEY = 'cadence.styleLibrary.live';

/**
 * "Live" plays ONE card (the one in the middle of the screen once scrolling stops) over its
 * thumbnail. Off by default: every card is a still thumbnail, so scrolling never waits on a renderer.
 */
function initialLive(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  try {
    return window.localStorage.getItem(LIVE_KEY) === '1';
  } catch {
    return false;
  }
}

/** Cards in the first screen load their thumbnails eagerly; the rest lazily as they come near. */
const EAGER_CARDS = 3;

/**
 * Full-screen library of every style, grouped by family. Cards are pre-rendered thumbnails (no
 * canvas per card); "Full example" plays one style with the real renderer; "Live" optionally plays
 * the centred card.
 */
export const StyleLibrarySheet: React.FC<StyleLibrarySheetProps> = ({ open, activeId, onClose, onUseStyle, initialFullId = null }) => {
  const [query, setQuery] = useState('');
  const [family, setFamily] = useState<StyleFamilyId | 'all'>('all');
  const [live, setLive] = useState(initialLive);
  const [focusId, setFocusId] = useState<LyricAnimationStyle | null>(null);
  const [fullId, setFullId] = useState<LyricAnimationStyle | null>(initialFullId);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) setFullId(initialFullId);
  }, [open, initialFullId]);

  // The sheet covers the editor: pause its live preview so it never competes with scrolling here.
  useEffect(() => (open ? suspendPreview() : undefined), [open]);

  // Back button / Escape closes the top layer first.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (fullId) setFullId(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, fullId, onClose]);

  const items = useMemo(() => libraryItems(), []);
  const eagerIds = useMemo(() => new Set(items.slice(0, EAGER_CARDS).map((i) => i.id)), [items]);

  // Live mode: pick the card nearest the middle of the list once scrolling settles.
  const settleRef = useRef(0);
  const pickFocus = useCallback(() => {
    const root = scrollRef.current;
    if (!root) return;
    const mid = root.getBoundingClientRect().top + root.clientHeight / 2;
    let best: string | null = null;
    let bestDist = Infinity;
    root.querySelectorAll<HTMLElement>('[data-card-id]').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) return;
      const d = Math.abs((r.top + r.bottom) / 2 - mid);
      if (d < bestDist) {
        bestDist = d;
        best = el.dataset.cardId ?? null;
      }
    });
    setFocusId(best as LyricAnimationStyle | null);
  }, []);
  const onScroll = useCallback(() => {
    if (!live) return;
    scheduler.hold(300);
    window.clearTimeout(settleRef.current);
    settleRef.current = window.setTimeout(pickFocus, 260);
  }, [live, pickFocus]);
  useEffect(() => {
    if (!open || !live) {
      setFocusId(null);
      return;
    }
    const t = window.setTimeout(pickFocus, 350);
    return () => window.clearTimeout(t);
  }, [open, live, pickFocus]);
  useEffect(() => () => window.clearTimeout(settleRef.current), []);
  const toggleLive = useCallback(() => {
    setLive((v) => {
      try {
        window.localStorage.setItem(LIVE_KEY, v ? '0' : '1');
      } catch {
        // private mode: the choice just isn't remembered
      }
      return !v;
    });
  }, []);
  const visible = useMemo(
    () => items.filter((i) => (family === 'all' || i.family.id === family) && matchesLibraryQuery(i, query)),
    [items, family, query]
  );
  const sections = useMemo(
    () =>
      FAMILIES.map((f) => ({ family: f, items: visible.filter((i) => i.family.id === f.id) })).filter(
        (s) => s.items.length > 0
      ),
    [visible]
  );

  const onFull = useCallback((id: LyricAnimationStyle) => setFullId(id), []);
  // Close first (that paints at once), then switch the editor's style as a transition so the
  // heavy editor update never blocks the tap.
  const use = useCallback(
    (id: LyricAnimationStyle) => {
      setFullId(null);
      onClose();
      requestAnimationFrame(() => startTransition(() => onUseStyle(id)));
    },
    [onClose, onUseStyle]
  );

  if (!open || typeof document === 'undefined') return null;

  const fullItem = fullId ? items.find((i) => i.id === fullId) ?? null : null;

  return createPortal(
    <div
      className="fixed inset-0 z-[80] ui-scrim sm:p-4 flex items-stretch justify-center"
      role="dialog"
      aria-modal="true"
      aria-label="Style library"
      data-testid="style-library"
    >
      <div className="ui-sheet relative w-full max-w-6xl h-full flex flex-col bg-[var(--bg-base)] sm:rounded-2xl sm:border sm:border-[color-mix(in_srgb,var(--accent-hover)_16%,transparent)] sm:shadow-[var(--shadow-lg)] overflow-hidden text-[var(--text-primary)]">
        {/* Header */}
        <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] pt-[max(env(safe-area-inset-top),0px)]">
          <div className="flex items-center gap-2 px-3 pt-3 pb-2">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close style library"
              className="w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="min-w-0 flex-1">
              <h2 className="text-[15px] font-semibold leading-tight flex items-center gap-1.5">
                <Library className="w-4 h-4 text-[var(--accent)]" /> Style library
              </h2>
              <p className="text-[11px] text-[var(--text-muted)] leading-tight mt-0.5">
                {items.length} styles in {FAMILIES.length} families · tap a card to play it
              </p>
            </div>
            <button
              type="button"
              onClick={toggleLive}
              aria-pressed={live}
              title={live ? 'The card in the middle plays' : 'Still thumbnails (fastest)'}
              className={`h-8 px-2.5 shrink-0 rounded-full border text-[11px] font-medium flex items-center gap-1.5 ${
                live
                  ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-subtle)] text-[var(--text-secondary)] bg-[var(--bg-input)]'
              }`}
            >
              {live ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              {live ? 'Live' : 'Still'}
            </button>
          </div>
          <div className="px-3 pb-2">
            <label className="relative block">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search styles (glow, serif, clips, poster…)"
                aria-label="Search styles"
                className="w-full h-9 pl-8 pr-3 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] outline-none"
              />
            </label>
          </div>
          <div className="flex gap-1.5 overflow-x-auto px-3 pb-2.5 studio-scroll" role="tablist" aria-label="Style families">
            <FamilyChip label="All" count={items.length} active={family === 'all'} onClick={() => setFamily('all')} />
            {FAMILIES.map((f) => (
              <FamilyChip
                key={f.id}
                label={f.name}
                count={f.styles.length}
                active={family === f.id}
                onClick={() => {
                  setFamily(f.id);
                  scrollRef.current?.scrollTo({ top: 0 });
                }}
              />
            ))}
          </div>
        </div>

        {/* Families */}
        <div
          ref={scrollRef}
          onScroll={live ? onScroll : undefined}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain studio-scroll px-3 pt-3 pb-[max(env(safe-area-inset-bottom),16px)]"
          style={{ contain: 'strict', WebkitOverflowScrolling: 'touch' }}
        >
          {sections.length === 0 && (
            <div className="py-16 text-center text-[13px] text-[var(--text-muted)]">No style matches “{query}”.</div>
          )}
          {sections.map(({ family: f, items: famItems }) => (
            <section
              key={f.id}
              className="mb-6"
              aria-labelledby={`family-${f.id}`}
              data-testid={`library-family-${f.id}`}
              // off-screen families skip layout and paint until they scroll near
              style={{ contentVisibility: 'auto', containIntrinsicSize: `auto ${famItems.length * 400 + 60}px` }}
            >
              <div className="mb-2.5 px-0.5">
                <div className="flex items-baseline gap-2">
                  <h3 id={`family-${f.id}`} className="text-[13px] font-semibold uppercase tracking-[0.12em] text-[var(--accent)]">
                    {f.name}
                  </h3>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {f.styles.length} {f.styles.length === 1 ? 'style' : 'styles'}
                  </span>
                  <span className="flex-1 h-px bg-[var(--border-subtle)] self-center" />
                </div>
                <p className="text-[12px] text-[var(--text-secondary)] mt-1 leading-snug">{f.tagline}</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {famItems.map((item) => (
                  <StyleCard
                    key={item.id}
                    item={item}
                    active={item.id === activeId}
                    playing={live && !fullId && focusId === item.id}
                    eager={eagerIds.has(item.id)}
                    onFull={onFull}
                    onUse={use}
                  />
                ))}
              </div>
            </section>
          ))}
          <p className="text-[10.5px] text-[var(--text-muted)] text-center pb-2">
            Examples use each style's default look with example lyrics. Your own settings are kept per style.
          </p>
        </div>

        {fullItem && (
          <FullExample item={fullItem} active={fullItem.id === activeId} onBack={() => setFullId(null)} onUse={() => use(fullItem.id)} />
        )}
      </div>
    </div>,
    document.body
  );
};

const FamilyChip: React.FC<{ label: string; count: number; active: boolean; onClick: () => void }> = ({ label, count, active, onClick }) => (
  <button
    type="button"
    role="tab"
    aria-selected={active}
    onClick={onClick}
    className={`h-7 px-3 shrink-0 rounded-full border text-[12px] font-medium flex items-center gap-1.5 transition-colors ${
      active
        ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-ink)]'
        : 'bg-[var(--bg-input)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
    }`}
  >
    {label}
    <span className={active ? 'opacity-70' : 'text-[var(--text-muted)]'}>{count}</span>
  </button>
);

const StyleCard: React.FC<{
  item: StyleLibraryItem;
  active: boolean;
  /** Live mode: this card is the one playing (a canvas over the thumbnail). */
  playing: boolean;
  eager: boolean;
  onFull: (id: LyricAnimationStyle) => void;
  onUse: (id: LyricAnimationStyle) => void;
}> = React.memo(({ item, active, playing, eager, onFull, onUse }) => {
  const example = useMemo(() => (playing ? exampleForStyle(item.id, 'card') : null), [item.id, playing]);
  const full = () => onFull(item.id);
  return (
    <article
      data-tilt
      className={`rounded-xl border overflow-hidden bg-[var(--bg-surface)] flex flex-col shadow-[var(--hl)] hover:shadow-[var(--shadow-md)] ${
        active ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/40 shadow-[0_0_30px_-12px_var(--accent)]' : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
      }`}
      data-testid={`library-card-${item.id}`}
      data-card-id={item.id}
    >
      <button
        type="button"
        onClick={full}
        aria-label={`Play the full example of ${item.label}`}
        className="relative block w-full aspect-video bg-black group overflow-hidden"
      >
        <StyleThumb
          styleId={item.id}
          aspectRatio={item.aspectRatio}
          label={item.label}
          swatchBg={item.preset.swatchBg}
          swatchFg={item.preset.swatchFg}
          eager={eager}
        />
        {playing && example && (
          <span className="absolute inset-0">
            <StylePreview
              styleId={item.id}
              aspectRatio={item.aspectRatio}
              lyrics={example.lyrics}
              durationSec={example.durationSec}
              kind="card"
              live
            />
          </span>
        )}
        <span className="absolute left-2 top-2 h-5 px-1.5 rounded bg-black/60 text-white/85 text-[10px] font-medium flex items-center">
          {item.aspectRatio}
        </span>
        {active && (
          <span className="absolute right-2 top-2 h-5 px-1.5 rounded bg-[var(--accent)] text-[var(--accent-ink)] text-[10px] font-semibold flex items-center gap-1">
            <Check className="w-3 h-3" /> In use
          </span>
        )}
        <span className="absolute right-2 bottom-2 w-8 h-8 rounded-full bg-black/55 text-white flex items-center justify-center opacity-90 group-hover:bg-black/75">
          <Play className="w-3.5 h-3.5 ml-0.5" />
        </span>
      </button>
      <div className="p-3 flex flex-col gap-1.5 flex-1">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-5 h-5 rounded shrink-0 border border-black/20"
            style={{ background: `linear-gradient(135deg, ${item.preset.swatchBg} 50%, ${item.preset.swatchFg} 50%)` }}
            aria-hidden="true"
          />
          <h4 className="text-[14px] font-semibold truncate">{item.label}</h4>
          <span className="ml-auto shrink-0 text-[10px] font-medium px-1.5 h-5 rounded-full flex items-center border border-[var(--border-subtle)] text-[var(--text-secondary)]">
            {item.family.name} · {item.version}
          </span>
        </div>
        <p className="text-[12px] leading-snug text-[var(--text-secondary)]">{item.description}</p>
        <div className="flex flex-wrap gap-1 pt-0.5">
          {item.tags.map((t) => (
            <span key={t} className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-input)] text-[var(--text-muted)]">
              {t}
            </span>
          ))}
        </div>
        <div className="flex gap-2 pt-1.5 mt-auto">
          <button
            type="button"
            onClick={full}
            className="flex-1 h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] text-[12px] font-medium text-[var(--text-primary)] flex items-center justify-center gap-1.5 hover:border-[var(--accent)]"
          >
            <Play className="w-3.5 h-3.5" /> Full example
          </button>
          <button
            type="button"
            onClick={() => onUse(item.id)}
            disabled={active}
            data-testid={`library-use-${item.id}`}
            className={`flex-1 h-9 rounded-lg text-[12px] font-semibold flex items-center justify-center gap-1.5 ${
              active
                ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/50 cursor-default'
                : 'bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]'
            }`}
          >
            {active ? <Check className="w-3.5 h-3.5" /> : <Sparkles className="w-3.5 h-3.5" />}
            {active ? 'In use' : 'Use this style'}
          </button>
        </div>
      </div>
    </article>
  );
});
StyleCard.displayName = 'StyleCard';

function fmt(t: number): string {
  const s = Math.max(0, Math.floor(t));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Full-screen ~18 s example of one style with play / pause, seek and the example lyric sheet. */
const FullExample: React.FC<{ item: StyleLibraryItem; active: boolean; onBack: () => void; onUse: () => void }> = ({
  item,
  active,
  onBack,
  onUse,
}) => {
  const example = useMemo(() => exampleForStyle(item.id, 'full'), [item.id]);
  const [paused, setPaused] = useState(false);
  const [time, setTime] = useState(0);
  const [seek, setSeek] = useState<{ t: number; n: number } | undefined>(undefined);
  const lastUi = useRef(0);
  const onTime = (t: number) => {
    const now = performance.now();
    // progress UI at ~8 Hz is plenty (keeps React out of the 30 fps draw loop)
    if (now - lastUi.current > 120) {
      lastUi.current = now;
      setTime(t);
    }
  };
  const activeLine = example.lyrics.findIndex((l, i) => time >= l.start && time < (example.lyrics[i + 1]?.start ?? Infinity));
  const doSeek = (t: number) => {
    setSeek((s) => ({ t, n: (s?.n ?? 0) + 1 }));
    setTime(t);
  };

  return (
    <div className="absolute inset-0 z-10 flex flex-col bg-[#050506]" data-testid="style-full-example">
      <div className="shrink-0 flex items-center gap-2 px-3 py-2.5 border-b border-white/10 bg-[var(--bg-surface)]">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to the library"
          className="w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-semibold truncate">{item.label}</div>
          <div className="text-[11px] text-[var(--text-muted)] truncate">
            {item.family.name} family · {item.aspectRatio} · full example
          </div>
        </div>
      </div>

      <div className="shrink-0 w-full bg-black flex items-center justify-center" style={{ height: 'min(56vw, 52dvh, 620px)' }}>
        <StylePreview
          styleId={item.id}
          aspectRatio={item.aspectRatio}
          lyrics={example.lyrics}
          durationSec={example.durationSec}
          kind="full"
          live
          paused={paused}
          seekTo={seek}
          onTime={onTime}
        />
      </div>

      {/* Transport */}
      <div className="shrink-0 px-3 pt-3 pb-2 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? 'Play example' : 'Pause example'}
            data-testid="full-example-toggle"
            className="w-11 h-11 shrink-0 rounded-full bg-[var(--accent)] text-[var(--accent-ink)] flex items-center justify-center"
          >
            {paused ? <Play className="w-5 h-5 ml-0.5" /> : <Pause className="w-5 h-5" />}
          </button>
          <div className="flex-1 min-w-0">
            <input
              type="range"
              min={0}
              max={example.durationSec}
              step={0.05}
              value={Math.min(time, example.durationSec)}
              onChange={(e) => doSeek(Number(e.target.value))}
              aria-label="Example position"
              className="w-full accent-[var(--accent)]"
            />
            <div className="flex justify-between text-[10.5px] text-[var(--text-muted)] tabular-nums">
              <span>{fmt(time)}</span>
              <span>{fmt(example.durationSec)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Example lyric sheet */}
      <div className="flex-1 min-h-0 overflow-y-auto studio-scroll px-4 py-3">
        <div className="text-[10.5px] uppercase tracking-[0.14em] text-[var(--text-muted)] mb-1">Example lyrics</div>
        <div className="text-[13px] font-semibold mb-2">
          “{example.example.title}” <span className="font-normal text-[var(--text-muted)]">· written for this example</span>
        </div>
        <ol className="space-y-0.5">
          {example.lyrics.map((l, i) => (
            <li key={l.id}>
              <button
                type="button"
                onClick={() => doSeek(l.start)}
                className={`w-full text-left px-2 py-1 rounded-md text-[13px] transition-colors ${
                  i === activeLine
                    ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] font-medium'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                }`}
              >
                <span className="inline-block w-9 text-[10.5px] tabular-nums text-[var(--text-muted)]">{fmt(l.start)}</span>
                {l.text}
              </button>
            </li>
          ))}
        </ol>
        <p className="text-[12px] text-[var(--text-secondary)] mt-3 leading-snug">{item.description}</p>
      </div>

      <div className="shrink-0 p-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] pb-[max(env(safe-area-inset-bottom),12px)]">
        <button
          type="button"
          onClick={onUse}
          disabled={active}
          className={`w-full h-11 rounded-xl text-[14px] font-semibold flex items-center justify-center gap-2 ${
            active
              ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/50'
              : 'bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]'
          }`}
        >
          {active ? <Check className="w-4 h-4" /> : <Sparkles className="w-4 h-4" />}
          {active ? `${item.label} is in use` : `Use ${item.label}`}
        </button>
      </div>
    </div>
  );
};
