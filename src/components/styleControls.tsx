/**
 * Small form controls shared by the kenn v1 / natlusmd v1 settings panels (Style tab). Laid out for
 * a 360 px phone: two sliders per row at most, no fixed widths.
 */
import React, { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Bookmark, ChevronDown, Droplets, Gauge, Image as ImageIcon, LayoutGrid, Search, SlidersHorizontal, Sparkles, Stamp, Type, Upload, X } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import type { UserFont } from '../utils/fontStore';

export const panelBox = 'space-y-3 pt-4 border-t border-[var(--border-subtle)]';
export const panelH3 = 'text-xs font-medium text-[var(--text-secondary)]';
export const panelHint = 'text-xs leading-snug text-[var(--text-muted)]';
export const panelInput =
  'w-full min-w-0 h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]';
export const panelBtn =
  'h-9 px-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-input)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] inline-flex items-center justify-center gap-1.5 press';

export function PSlider(p: { label: string; value: number; min: number; max: number; step?: number; unit?: string; digits?: number; onChange: (v: number) => void }) {
  return (
    <div className="space-y-1 min-w-0">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-[var(--text-secondary)] font-medium truncate">{p.label}</span>
        <span className="font-mono-time text-[var(--text-secondary)] shrink-0">
          {p.digits ? p.value.toFixed(p.digits) : Math.round(p.value)}
          {p.unit ?? ''}
        </span>
      </div>
      <input
        type="range"
        aria-label={p.label}
        min={p.min}
        max={p.max}
        step={p.step ?? 1}
        value={p.value}
        onChange={(e) => p.onChange(Number(e.target.value))}
        className="w-full studio-slider"
      />
    </div>
  );
}

export function PToggle(p: { label: string; checked: boolean; onChange: (v: boolean) => void; children?: React.ReactNode; hint?: string }) {
  if (p.children !== undefined) return <ToggleSection label={p.label} hint={p.hint} checked={p.checked} onChange={p.onChange}>{p.children}</ToggleSection>;
  return (
    <label className="flex items-center justify-between gap-2 min-h-9 text-xs font-medium text-[var(--text-secondary)] cursor-pointer">
      <span>{p.label}</span>
      <input type="checkbox" checked={p.checked} onChange={(e) => p.onChange(e.target.checked)} className="accent-[var(--accent)] w-5 h-5 rounded shrink-0" />
    </label>
  );
}

/** A large, thumb-friendly on / off switch row (label, optional one-line hint, switch on the right). */
export function SwitchRow(p: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; controls?: string; ariaLabel?: string; small?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={p.checked}
      aria-label={p.ariaLabel ?? p.label}
      aria-controls={p.controls}
      onClick={() => p.onChange(!p.checked)}
      className={`w-full ${p.small ? 'min-h-10' : 'min-h-11'} py-1.5 flex items-center justify-between gap-3 text-left rounded-md`}
    >
      <span className="min-w-0">
        <span className={`block ${p.small ? 'text-xs' : 'text-[13px]'} font-semibold text-[var(--text-primary)]`}>{p.label}</span>
        {p.hint && <span className="block text-xs leading-snug text-[var(--text-muted)]">{p.hint}</span>}
      </span>
      <span
        aria-hidden="true"
        className={`relative shrink-0 w-11 h-[26px] rounded-full border transition-colors ${
          p.checked ? 'bg-[var(--accent)] border-[var(--accent)]' : 'bg-[var(--bg-input)] border-[var(--border-subtle)]'
        }`}
      >
        <span className={`absolute top-[2px] w-5 h-5 rounded-full bg-white shadow transition-all ${p.checked ? 'left-[20px]' : 'left-[2px]'}`} />
      </span>
    </button>
  );
}

/**
 * Smoothly opens / closes its children (height + fade). Children mount the first time it opens and
 * stay mounted while closed (hidden and inert), so closing never loses anything typed or scrolled.
 */
export function Reveal(p: { open: boolean; children: React.ReactNode; id?: string; testId?: string; indent?: boolean }) {
  const [mounted, setMounted] = useState(p.open);
  useEffect(() => {
    if (p.open) setMounted(true);
  }, [p.open]);
  return (
    <div
      id={p.id}
      data-testid={p.testId}
      data-open={p.open ? 'true' : 'false'}
      aria-hidden={!p.open}
      inert={!p.open}
      className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
        p.open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
      }`}
    >
      <div className="overflow-hidden min-h-0">
        {(mounted || p.open) && (
          <div className={p.indent === false ? 'space-y-3 pt-1 pb-2' : 'ml-1 pl-3 border-l-2 border-[var(--accent)]/35 space-y-3 pt-1 pb-3'}>{p.children}</div>
        )}
      </div>
    </div>
  );
}

/**
 * An effect / feature on-off switch with ALL of its settings directly underneath: the settings open
 * (animated, indented) when it is on and fold away when it is off. Values are never touched by
 * opening or closing, so switching back on shows exactly what was there.
 */
export function ToggleSection(p: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  children?: React.ReactNode;
  ariaLabel?: string;
  testId?: string;
  small?: boolean;
  className?: string;
}) {
  const id = useId();
  const hasBody = React.Children.toArray(p.children).some(Boolean);
  return (
    <div className={p.className} data-testid={p.testId}>
      <SwitchRow label={p.label} hint={p.hint} checked={p.checked} onChange={p.onChange} ariaLabel={p.ariaLabel} small={p.small} controls={hasBody ? id : undefined} />
      {hasBody && (
        <Reveal open={p.checked} id={id}>
          {p.children}
        </Reveal>
      )}
    </div>
  );
}

/**
 * A group of finer settings inside a section. It used to be a closed "Advanced" disclosure; every
 * setting now shows directly under the section / switch it belongs to, so this just groups them
 * (with a small sub-heading when the group has a name).
 */
export function PAdvanced(p: { children: React.ReactNode; label?: string }) {
  const name = p.label?.replace(/\s*\(advanced\)\s*/i, '').trim();
  return (
    <div className="space-y-3" data-testid="settings-group">
      {name && <span className="block text-xs uppercase tracking-wide text-[var(--text-muted)]">{name}</span>}
      {p.children}
    </div>
  );
}

export function PColor(p: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] min-w-0">
      <span className="truncate">{p.label}</span>
      <input
        type="color"
        value={p.value}
        onChange={(e) => p.onChange(e.target.value.toUpperCase())}
        className="w-8 h-7 shrink-0 rounded border border-[var(--border-subtle)] bg-transparent"
        aria-label={p.label}
      />
    </label>
  );
}

export function PSeg<T extends string>(p: { value: T; options: Array<[T, string]>; onChange: (v: T) => void; label: string }) {
  return (
    <div
      className="grid gap-1 p-0.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)]"
      style={{ gridTemplateColumns: `repeat(${p.options.length}, minmax(0, 1fr))` }}
      role="radiogroup"
      aria-label={p.label}
    >
      {p.options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={p.value === v}
          onClick={() => p.onChange(v)}
          className={`h-7 px-1 rounded text-xs truncate ${p.value === v ? 'bg-[var(--accent)] text-black font-semibold' : 'text-[var(--text-secondary)]'}`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

export interface PaletteChoice {
  id: string;
  label: string;
  /** The two swatch colours (dark, light). */
  a: string;
  b: string;
}

/** A scrollable grid of named two-colour palettes (radio group). */
export const PaletteGrid: React.FC<{ label: string; items: PaletteChoice[]; value: string; onPick: (id: string) => void }> = ({ label, items, value, onPick }) => (
  <div className="grid grid-cols-2 gap-1.5 max-h-64 overflow-y-auto pr-1" role="radiogroup" aria-label={label}>
    {items.map((p) => (
      <button
        key={p.id}
        type="button"
        role="radio"
        aria-checked={value === p.id}
        title={p.label}
        onClick={() => onPick(p.id)}
        className={`h-9 px-2 rounded-md border text-[11px] flex items-center gap-2 min-w-0 ${
          value === p.id ? 'border-[var(--accent)] text-[var(--text-primary)]' : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
        }`}
      >
        <span className="flex shrink-0 rounded overflow-hidden border border-white/10" aria-hidden="true">
          <span className="w-3.5 h-5" style={{ background: p.a }} />
          <span className="w-3.5 h-5" style={{ background: p.b }} />
        </span>
        <span className="truncate">{p.label}</span>
      </button>
    ))}
  </div>
);

/**
 * Watermark text box used by every style: the creator handle is the placeholder, and a blank box
 * draws it (watermarkCreator.ts). What the user types is saved with the style like any other setting.
 */
export function WatermarkTextField(p: {
  value: string;
  creator: string;
  ariaLabel: string;
  maxLength?: number;
  id?: string;
  className?: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-1 min-w-0">
      <input
        id={p.id}
        type="text"
        aria-label={p.ariaLabel}
        maxLength={p.maxLength ?? 64}
        value={p.value}
        onChange={(e) => p.onChange(e.target.value)}
        placeholder={p.creator || '@yourhandle'}
        className={p.className ?? panelInput}
      />
      {p.creator && <p className={panelHint}>Leave blank to use {p.creator}.</p>}
    </div>
  );
}


// ---- Organised settings: titled, collapsible sections in one fixed order for every style --------

/**
 * Every style's settings are grouped into these sections, always in this order (the Style tab is a
 * flex column and each section sets its CSS `order`, so sections from a style's own panel and the
 * shared ones from the inspector interleave correctly). A group can hold several sections (e.g.
 * Effects: the style's own effects, then Deep glow, Fractal warp, ...).
 */
export const SETTINGS_GROUPS = {
  presets: { order: 1, label: 'Presets' },
  text: { order: 10, label: 'Text & font' },
  layout: { order: 20, label: 'Layout & size' },
  motion: { order: 30, label: 'Motion & timing' },
  colours: { order: 40, label: 'Colours & palette' },
  background: { order: 50, label: 'Background' },
  effects: { order: 60, label: 'Effects' },
  watermark: { order: 70, label: 'Watermark' },
  advanced: { order: 80, label: 'Advanced' },
} as const;
/** One icon per settings group (section headers). */
const GROUP_ICONS: Record<keyof typeof SETTINGS_GROUPS, React.ComponentType<{ className?: string }>> = {
  presets: Bookmark,
  text: Type,
  layout: LayoutGrid,
  motion: Gauge,
  colours: Droplets,
  background: ImageIcon,
  effects: Sparkles,
  watermark: Stamp,
  advanced: SlidersHorizontal,
};
export type SettingsGroup = keyof typeof SETTINGS_GROUPS;

interface SettingsCtx {
  query: string;
  /** Bumped by Expand all / Collapse all; `openAll` says which. */
  stamp: number;
  openAll: boolean;
  /** Sections report whether they match the search (for the "no matches" line). */
  report: (id: string, matches: boolean | null) => void;
}
const SettingsContext = createContext<SettingsCtx | null>(null);

const OPEN_KEY = 'starplaylist.settingsSections.v1';
function readOpenMap(): Record<string, boolean> {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(OPEN_KEY) : null;
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
function writeOpen(id: string, open: boolean) {
  try {
    const m = readOpenMap();
    m[id] = open;
    localStorage.setItem(OPEN_KEY, JSON.stringify(m));
  } catch {
    /* private mode: just not remembered */
  }
}

/**
 * Host for the organised Style tab: a search box that filters the sections below it (by title and
 * by every label inside), Expand all / Collapse all, and the flex column the sections sort into.
 */
export function SettingsHost(p: { children: React.ReactNode; header?: React.ReactNode; testId?: string }) {
  const [query, setQuery] = useState('');
  const [stamp, setStamp] = useState(0);
  const [openAll, setOpenAll] = useState(true);
  const matchesRef = useRef(new Map<string, boolean>());
  const [anyMatch, setAnyMatch] = useState(true);
  const report = React.useCallback((id: string, m: boolean | null) => {
    if (m === null) matchesRef.current.delete(id);
    else matchesRef.current.set(id, m);
  }, []);
  useLayoutEffect(() => {
    if (!query.trim()) {
      setAnyMatch(true);
      return;
    }
    // sections report in their own layout effects, which run before this parent one
    const any = [...matchesRef.current.values()].some(Boolean);
    setAnyMatch(any);
  });
  const ctx = React.useMemo<SettingsCtx>(() => ({ query: query.trim().toLowerCase(), stamp, openAll, report }), [query, stamp, openAll, report]);
  return (
    <SettingsContext.Provider value={ctx}>
      <div className="flex flex-col gap-4" data-testid={p.testId ?? 'style-settings'}>
        {p.header}
        <div className="order-[5] sticky top-0 z-10 -mx-4 px-4 py-2 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] space-y-1.5" data-testid="settings-search">
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
              <input
                type="search"
                aria-label="Search settings"
                placeholder="Search settings (glow, size, watermark…)"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className={`${panelInput} !rounded-full pl-9 pr-9 !h-11 !text-sm`}
              />
              {query && (
                <button type="button" aria-label="Clear search" onClick={() => setQuery('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center text-[var(--text-muted)]">
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setOpenAll(!openAll);
                setStamp((n) => n + 1);
              }}
              className="shrink-0 h-11 px-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-input)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] press"
            >
              {openAll ? 'Collapse all' : 'Expand all'}
            </button>
          </div>
          {query.trim() && !anyMatch && <p className={panelHint}>No setting matches “{query.trim()}”.</p>}
        </div>
        {p.children}
      </div>
    </SettingsContext.Provider>
  );
}

/**
 * One titled, collapsible settings section. Its open / closed state is remembered on this device.
 * While a search is typed it shows only if its title, group or any label inside matches, and opens.
 * Children stay mounted while collapsed (hidden), so nothing typed is lost and search can see them.
 */
export function PSection(p: {
  group: SettingsGroup;
  /** Section title; defaults to the group's name. */
  title?: string;
  /** Position inside its group (0-99, default 50). */
  order?: number;
  /** Extra words search should find this section by. */
  keywords?: string;
  testId?: string;
  /** Small control at the right of the header (e.g. Shuffle, Reset). */
  action?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const ctx = useContext(SettingsContext);
  const g = SETTINGS_GROUPS[p.group];
  const title = p.title ?? g.label;
  const id = `${p.group}:${title}`;
  const [open, setOpen] = useState(() => {
    const m = readOpenMap();
    return typeof m[id] === 'boolean' ? m[id] : p.defaultOpen ?? true;
  });
  const bodyRef = useRef<HTMLDivElement>(null);
  const [matches, setMatches] = useState(true);
  const q = ctx?.query ?? '';
  const stamp = ctx?.stamp ?? 0;
  useEffect(() => {
    if (stamp > 0 && ctx) setOpen(ctx.openAll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);
  useLayoutEffect(() => {
    if (!q) {
      if (!matches) setMatches(true);
      ctx?.report(id, true);
      return;
    }
    const hay = `${title} ${g.label} ${p.keywords ?? ''} ${visibleText(bodyRef.current)} ${[...(bodyRef.current?.querySelectorAll('[aria-label]') ?? [])].map((el) => el.getAttribute('aria-label')).join(' ')}`.toLowerCase();
    const m = q.split(/\s+/).every((w) => hay.includes(w));
    if (m !== matches) setMatches(m);
    ctx?.report(id, m);
  });
  const reportRef = useRef(ctx?.report);
  reportRef.current = ctx?.report;
  useEffect(() => () => reportRef.current?.(id, null), [id]);
  const shown = q ? matches : true;
  const isOpen = q ? true : open;
  const bodyId = useId();
  const showGroup = title !== g.label;
  const GroupIcon = GROUP_ICONS[p.group];
  return (
    <section
      className="ui-card overflow-hidden"
      style={{ order: g.order * 100 + (p.order ?? 50) }}
      hidden={!shown}
      data-testid={p.testId}
      data-section={id}
      data-group={p.group}
    >
      <div className={`flex items-center gap-2 pr-2 transition-colors ${isOpen ? 'border-b border-[var(--border-subtle)]' : ''}`}>
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={bodyId}
          onClick={() => {
            const next = !open;
            setOpen(next);
            writeOpen(id, next);
          }}
          className="flex-1 min-w-0 min-h-14 px-3 py-2 flex items-center gap-3 text-left rounded-t-[inherit] hover:bg-[var(--bg-surface-hover)]/60 transition-colors"
        >
          <span className="sec-icon" aria-hidden="true">
            <GroupIcon />
          </span>
          <span className="min-w-0 flex-1">
            {showGroup && <span className="ui-eyebrow block !text-[11px]">{g.label}</span>}
            <span className="block text-[15px] font-bold tracking-tight text-[var(--text-primary)] truncate">{title}</span>
          </span>
          <ChevronDown className={`w-[18px] h-[18px] shrink-0 text-[var(--text-muted)] transition-transform duration-200 motion-reduce:transition-none ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
        {p.action}
      </div>
      <div id={bodyId} ref={bodyRef} hidden={!isOpen} className="px-3.5 pt-3.5 pb-4 space-y-4 ui-fade">
        {p.children}
      </div>
    </section>
  );
}

/** Text of a section's labels and values, leaving out the long option lists of drop-downs. */
function visibleText(root: HTMLElement | null): string {
  if (!root || typeof document === 'undefined') return '';
  const out: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.parentElement?.closest('option, optgroup')) continue;
    out.push(n.textContent ?? '');
  }
  return out.join(' ');
}

/** A labelled group of settings inside a section (small sub-heading). */
export function PGroup(p: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="space-y-2 pt-1">
      <span className="ui-eyebrow block">{p.label}</span>
      {p.hint && <p className={panelHint}>{p.hint}</p>}
      {p.children}
    </div>
  );
}

/** "Censor curse words" (top-level `blurProfanity`, default on), read by every renderer that draws words. */
export function CensorToggle(p: { style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void }) {
  return (
    <SwitchRow
      small
      label="Censor curse words"
      hint="Writes curse words as dashed shorthand (f***)."
      checked={p.style.blurProfanity ?? true}
      onChange={(v) => p.onUpdateStyle({ blurProfanity: v })}
    />
  );
}

/**
 * Font override for styles that draw in their own font (top-level `customFontFamily`): pick one of
 * the fonts uploaded on this device or upload one; "Style font" clears it.
 */
export function StyleFontPicker(p: {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
  /** Name of the style's own font, shown as the first option. */
  defaultLabel: string;
  id?: string;
}) {
  const fonts = p.userFonts ?? [];
  const cur = p.style.customFontFamily || '';
  return (
    <div className="space-y-1 min-w-0">
      <label htmlFor={p.id} className="text-[11px] text-[var(--text-muted)]">
        Font
      </label>
      <div className="flex gap-1.5">
        <select
          id={p.id}
          aria-label="Font"
          value={cur}
          onChange={(e) => p.onUpdateStyle({ customFontFamily: e.target.value })}
          className="flex-1 min-w-0 h-9 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
        >
          <option value="">{p.defaultLabel} (style font)</option>
          {fonts.map((f) => (
            <option key={f.id} value={f.family}>
              {f.label} (uploaded)
            </option>
          ))}
          {cur && !fonts.some((f) => f.family === cur) && <option value={cur}>Uploaded font (not on this device)</option>}
        </select>
        {p.onUploadFont && (
          <label className={`${panelBtn} h-9 shrink-0 cursor-pointer`}>
            <Upload className="w-3 h-3" /> Upload
            <input
              type="file"
              accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
              aria-label="Upload a font file"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) p.onUploadFont?.(f);
              }}
            />
          </label>
        )}
      </div>
    </div>
  );
}
