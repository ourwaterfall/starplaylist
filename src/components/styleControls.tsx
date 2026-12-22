/**
 * Small form controls shared by the kenn v1 / natlusmd v1 settings panels (Style tab). Laid out for
 * a 360 px phone: two sliders per row at most, no fixed widths.
 */
import React, { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, Search, Upload, X } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import type { UserFont } from '../utils/fontStore';

export const panelBox = 'space-y-3 pt-4 border-t border-[var(--border-subtle)]';
export const panelH3 = 'text-xs font-semibold text-[var(--text-secondary)]';
export const panelHint = 'text-xs leading-snug text-[var(--text-muted)]';
export const panelInput =
  'w-full min-w-0 h-9 px-3 rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] shadow-[inset_0_1px_2px_rgba(0,0,0,0.12)]';
export const panelBtn =
  'h-8 px-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-raised)] shadow-[var(--hl)] text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] active:scale-[0.97] transition-[color,border-color,transform] duration-150 inline-flex items-center justify-center gap-1.5';

export function PSlider(p: { label: string; value: number; min: number; max: number; step?: number; unit?: string; digits?: number; onChange: (v: number) => void }) {
  return (
    <div className="space-y-0.5 min-w-0">
      <div className="flex items-center justify-between gap-1 text-[11px]">
        <span className="text-[var(--text-secondary)] font-medium truncate">{p.label}</span>
        <span className="font-mono-time text-[11px] text-[var(--text-primary)] tabular-nums shrink-0 px-1.5 py-px rounded-md bg-[color-mix(in_srgb,var(--text-primary)_6%,transparent)]">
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
      className={`group w-full ${p.small ? 'min-h-10' : 'min-h-11'} py-1.5 flex items-center justify-between gap-3 text-left rounded-md`}
    >
      <span className="min-w-0">
        <span className={`block ${p.small ? 'text-[12px]' : 'text-[13px]'} font-medium ${p.checked ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'} transition-colors`}>{p.label}</span>
        {p.hint && <span className="block text-xs leading-snug text-[var(--text-muted)]">{p.hint}</span>}
      </span>
      <span
        aria-hidden="true"
        className={`relative shrink-0 w-11 h-[26px] rounded-full border transition-[background-color,border-color,box-shadow] duration-200 ${
          p.checked
            ? 'bg-[var(--accent)] border-transparent shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_0_14px_-4px_var(--accent)]'
            : 'bg-[color-mix(in_srgb,var(--text-primary)_9%,var(--bg-input))] border-[var(--border-strong)]'
        }`}
      >
        <span
          className={`absolute top-[2px] left-[2px] w-5 h-5 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.35)] transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] group-active:scale-95 ${p.checked ? 'translate-x-[18px]' : 'translate-x-0'}`}
        />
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
          <div className={p.indent === false ? 'space-y-3 pt-1 pb-2' : 'ml-1.5 pl-3.5 border-l-2 border-[color-mix(in_srgb,var(--accent)_30%,transparent)] space-y-3 pt-1 pb-3'}>{p.children}</div>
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
      {name && <span className="ui-eyebrow block pt-1">{name}</span>}
      {p.children}
    </div>
  );
}

export function PColor(p: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex items-center justify-between gap-2 text-[11px] font-medium text-[var(--text-secondary)] min-w-0">
      <span className="truncate">{p.label}</span>
      <input
        type="color"
        value={p.value}
        onChange={(e) => p.onChange(e.target.value.toUpperCase())}
        className="w-9 h-8 shrink-0 rounded-[10px] border border-[var(--border-subtle)] bg-transparent"
        aria-label={p.label}
      />
    </label>
  );
}

export function PSeg<T extends string>(p: { value: T; options: Array<[T, string]>; onChange: (v: T) => void; label: string }) {
  const idx = Math.max(0, p.options.findIndex(([v]) => v === p.value));
  return (
    <div
      className="ui-seg ui-seg-ind !flex w-full !rounded-[10px]"
      style={{ '--seg-n': p.options.length, '--seg-i': idx } as React.CSSProperties}
      role="radiogroup"
      aria-label={p.label}
    >
      <span className="ui-seg-puck !rounded-[7px]" aria-hidden="true" />
      {p.options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={p.value === v}
          onClick={() => p.onChange(v)}
          className={`h-8 !px-1 !rounded-[7px] !text-xs truncate ${p.value === v ? '!font-semibold' : ''}`}
        >
          <span className="truncate">{l}</span>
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
  /** Optional third swatch (a tonal trio's mid tone). */
  c?: string;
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
        className={`h-9 px-2 rounded-[10px] border text-[11px] flex items-center gap-2 min-w-0 transition-colors ${
          value === p.id ? 'border-[color-mix(in_srgb,var(--accent)_60%,transparent)] bg-[var(--accent-soft)] text-[var(--text-primary)] font-medium' : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
        }`}
      >
        <span className="flex shrink-0 rounded overflow-hidden border border-white/10" aria-hidden="true">
          <span className="w-3.5 h-5" style={{ background: p.a }} />
          <span className="w-3.5 h-5" style={{ background: p.b }} />
          {p.c ? <span className="w-3.5 h-5" style={{ background: p.c }} /> : null}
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
        <div className="order-[5] sticky top-0 z-10 -mx-4 px-4 py-2.5 bg-[color-mix(in_srgb,var(--bg-surface)_95%,transparent)] border-b border-[var(--border-subtle)] space-y-1.5" data-testid="settings-search">
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
              <input
                type="search"
                aria-label="Search settings"
                placeholder="Search settings (glow, size, watermark…)"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className={`${panelInput} !rounded-full pl-9 pr-8 h-10 text-[13px]`}
              />
              {query && (
                <button type="button" aria-label="Clear search" onClick={() => setQuery('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[color-mix(in_srgb,var(--text-primary)_8%,transparent)]">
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
              className="shrink-0 h-10 px-3.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-raised)] shadow-[var(--hl)] text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors"
            >
              {openAll ? 'Collapse all' : 'Expand all'}
            </button>
          </div>
          {query.trim() && !anyMatch && <p className={`${panelHint} ui-fade px-1`}>No setting matches “{query.trim()}”.</p>}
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
  return (
    <section
      className="ui-card !rounded-2xl overflow-hidden"
      style={{ order: g.order * 100 + (p.order ?? 50) }}
      hidden={!shown}
      data-testid={p.testId}
      data-section={id}
      data-group={p.group}
    >
      <div className={`flex items-center gap-2 pr-2.5 transition-colors duration-200 ${isOpen ? 'border-b border-[var(--border-subtle)]' : ''}`}>
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={bodyId}
          onClick={() => {
            const next = !open;
            setOpen(next);
            writeOpen(id, next);
          }}
          className="group flex-1 min-w-0 min-h-[52px] px-3 py-2 flex items-center gap-3 text-left rounded-t-2xl hover:bg-[color-mix(in_srgb,var(--text-primary)_3%,transparent)] transition-colors"
        >
          <span aria-hidden="true" className={`w-6 h-6 shrink-0 rounded-full flex items-center justify-center transition-colors duration-200 ${isOpen ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[color-mix(in_srgb,var(--text-primary)_6%,transparent)] text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'}`}>
            <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${isOpen ? '' : '-rotate-90'}`} />
          </span>
          <span className="min-w-0">
            {showGroup && <span className="ui-eyebrow block">{g.label}</span>}
            <span className="block text-[14px] leading-snug font-semibold tracking-[-0.01em] text-[var(--text-primary)] break-words">{title}</span>
          </span>
        </button>
        {p.action}
      </div>
      <div id={bodyId} ref={bodyRef} hidden={!isOpen} className="ui-fade px-3.5 pt-3.5 pb-4 space-y-3.5">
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
      <label htmlFor={p.id} className="text-[11px] font-medium text-[var(--text-secondary)]">
        Font
      </label>
      <div className="flex gap-1.5">
        <select
          id={p.id}
          aria-label="Font"
          value={cur}
          onChange={(e) => p.onUpdateStyle({ customFontFamily: e.target.value })}
          className="flex-1 min-w-0 h-9 px-2.5 rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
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
