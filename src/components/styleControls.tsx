/**
 * Small form controls shared by the kenn v1 / natlusmd v1 settings panels (Style tab). Laid out for
 * a 360 px phone: two sliders per row at most, no fixed widths.
 */
import React, { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { SHARED_FONTS, sharedFont } from '../utils/fontCatalogue';
import { ChevronDown, RotateCcw, Search, Upload, X } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import type { UserFont } from '../utils/fontStore';
import { SettingReset, useAutoSettingReset, useSettingResetPath } from './styleReset';
import {
  checklistGroups,
  clearPicked,
  isSectionShown,
  pickedCount,
  pickedFor,
  readPickerPrefs,
  setShowAll,
  settingKey,
  togglePicked,
  visibleKeys,
  wholeSectionKey,
  writePickerPrefs,
  type PickItem,
  type PickerPrefs,
} from '../utils/settingsPicker';

export const panelBox = 'space-y-3 pt-4 border-t border-[var(--border-subtle)]';
export const panelH3 = 'text-xs font-medium text-[var(--text-secondary)]';
export const panelHint = 'text-[10.5px] leading-snug text-[var(--text-muted)]';
export const panelInput =
  'w-full min-w-0 h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]';
export const panelBtn =
  'h-8 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center gap-1';

export function PSlider(p: { label: string; value: number; min: number; max: number; step?: number; unit?: string; digits?: number; onChange: (v: number) => void; noReset?: boolean }) {
  const pick = usePick(p.label);
  const probe = p.min !== p.max ? (p.value === p.min ? p.max : p.min) : p.value + 1;
  const reset = useAutoSettingReset(p.label, probe, p.onChange, { skip: p.noReset });
  if (pick.hidden) return null;
  return (
    <div className="space-y-1 min-w-0" {...pick.attrs}>
      <div className="flex justify-between items-center gap-1 text-[11px]">
        <span className="text-[var(--text-muted)] truncate">{p.label}</span>
        <span className="flex items-center gap-0.5 shrink-0">
          {reset.show && <SettingReset label={p.label} onReset={reset.reset} testId={reset.testId} />}
          <span className="font-mono-time text-[var(--text-secondary)]">
            {p.digits ? p.value.toFixed(p.digits) : Math.round(p.value)}
            {p.unit ?? ''}
          </span>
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

/** Whole-feature reset shown beside a feature switch (resets the feature's settings AND its switch). */
export interface FeatureReset {
  /** Show the button only while the feature differs from its default. */
  show: boolean;
  onReset: () => void;
  /** Accessible name; defaults to the switch's label. */
  label?: string;
  testId?: string;
}

export function PToggle(p: { label: string; checked: boolean; onChange: (v: boolean) => void; children?: React.ReactNode; hint?: string; noReset?: boolean; featureReset?: FeatureReset }) {
  const pick = usePick(p.label, p.children !== undefined);
  const reset = useAutoSettingReset(p.label, !p.checked, p.onChange, { skip: p.noReset || p.children !== undefined });
  if (p.children !== undefined) return <ToggleSection label={p.label} hint={p.hint} checked={p.checked} onChange={p.onChange} featureReset={p.featureReset}>{p.children}</ToggleSection>;
  if (pick.hidden) return null;
  return (
    <div className="flex items-center justify-between gap-1 min-w-0" {...pick.attrs}>
      <label className="flex flex-1 items-center justify-between gap-2 min-h-9 text-xs font-medium text-[var(--text-secondary)] cursor-pointer min-w-0">
        <span>{p.label}</span>
        <input type="checkbox" checked={p.checked} onChange={(e) => p.onChange(e.target.checked)} className="accent-[var(--accent)] w-5 h-5 rounded shrink-0" />
      </label>
      {reset.show && <SettingReset label={p.label} onReset={reset.reset} testId={reset.testId} />}
    </div>
  );
}

/** A large, thumb-friendly on / off switch row (label, optional one-line hint, switch on the right). */
export function SwitchRow(p: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  controls?: string;
  ariaLabel?: string;
  small?: boolean;
  /** Not a pickable setting on its own (ToggleSection picks it; the picker's own switch). */
  pickSkip?: boolean;
  /** ToggleSection's own switch: still gets the per-setting reset (the picker's switch does not). */
  resetAllowed?: boolean;
  pickAttrs?: PickAttrs;
  noReset?: boolean;
  /** Whole-feature Reset (its switch and all its settings) beside the switch. */
  featureReset?: FeatureReset;
}) {
  const pick = usePick(p.label, p.pickSkip);
  const reset = useAutoSettingReset(p.label, !p.checked, p.onChange, { skip: p.noReset || (p.pickSkip && !p.resetAllowed) });
  if (!p.pickSkip && pick.hidden) return null;
  return (
    <div className={`w-full flex items-center gap-1 min-w-0 ${p.small ? 'min-h-10' : 'min-h-11'}`} {...(p.pickAttrs ?? pick.attrs)}>
      <button
        type="button"
        role="switch"
        aria-checked={p.checked}
        aria-label={p.ariaLabel ?? p.label}
        aria-controls={p.controls}
        onClick={() => p.onChange(!p.checked)}
        className={`ui-switch-row flex-1 min-w-0 ${p.small ? 'min-h-10' : 'min-h-11'} py-1.5 flex items-center justify-between gap-3 text-left rounded-md`}
      >
        <span className="min-w-0">
          <span className={`block ${p.small ? 'text-[11.5px]' : 'text-xs'} font-medium text-[var(--text-secondary)]`}>{p.label}</span>
          {p.hint && <span className="block text-[10.5px] leading-snug text-[var(--text-muted)]">{p.hint}</span>}
        </span>
        {/* the glass switch (flagship.css): a recessed track, a lit ice fill, a domed knob that stretches as it travels */}
        <span aria-hidden="true" className="ui-switch" data-on={p.checked ? 'true' : 'false'} data-size={p.small ? 'sm' : undefined}>
          <span className="ui-switch-fill" />
          <span className="ui-switch-knob" />
        </span>
      </button>
      {reset.show && <SettingReset label={p.ariaLabel ?? p.label} onReset={reset.reset} testId={reset.testId} />}
      {p.featureReset?.show && (
        <button
          type="button"
          aria-label={`Reset ${p.featureReset.label ?? p.ariaLabel ?? p.label} to default`}
          title={`Reset ${p.featureReset.label ?? p.ariaLabel ?? p.label} to default`}
          data-testid={p.featureReset.testId}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            p.featureReset?.onReset();
          }}
          className="shrink-0 h-7 px-2 inline-flex items-center gap-1 text-[11px] rounded-md border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
        >
          <RotateCcw className="w-3 h-3" aria-hidden="true" /> Reset
        </button>
      )}
    </div>
  );
}

/**
 * Smoothly opens / closes its children (height + fade). Children mount the first time it opens and
 * stay mounted while closed (hidden and inert), so closing never loses anything typed or scrolled.
 */
export function Reveal(p: { open: boolean; children: React.ReactNode; id?: string; testId?: string; indent?: boolean }) {
  // while "Choose settings" is open everything mounts (hidden), so the checklist lists the settings
  // under switches that are off too
  const collecting = useContext(PickContext)?.collecting === true;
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
        {(mounted || p.open || collecting) && (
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
  /** Whole-feature Reset (its switch and all its settings) beside the switch. */
  featureReset?: FeatureReset;
}) {
  const id = useId();
  const pick = usePick(p.label);
  const hasBody = React.Children.toArray(p.children).some(Boolean);
  return (
    <div className={p.className} data-testid={p.testId}>
      {!pick.hidden && (
        <SwitchRow label={p.label} hint={p.hint} checked={p.checked} onChange={p.onChange} ariaLabel={p.ariaLabel} small={p.small} controls={hasBody ? id : undefined} pickSkip resetAllowed pickAttrs={pick.attrs} featureReset={p.featureReset} />
      )}
      {hasBody && (
        <PickParentContext.Provider value={pick.key}>
          <Reveal open={p.checked} id={id}>
            {p.children}
          </Reveal>
        </PickParentContext.Provider>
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
      {name && <span className="block text-[10.5px] uppercase tracking-wide text-[var(--text-muted)]">{name}</span>}
      {p.children}
    </div>
  );
}

export function PColor(p: { label: string; value: string; onChange: (v: string) => void; noReset?: boolean }) {
  const pick = usePick(p.label);
  const probe = p.value.toUpperCase() === '#123456' ? '#654321' : '#123456';
  const reset = useAutoSettingReset(p.label, probe, p.onChange, { skip: p.noReset });
  if (pick.hidden) return null;
  return (
    <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--text-muted)] min-w-0" {...pick.attrs}>
      <label className="flex flex-1 items-center justify-between gap-2 min-w-0 cursor-pointer">
        <span className="truncate">{p.label}</span>
        <input
          type="color"
          value={p.value}
          onChange={(e) => p.onChange(e.target.value.toUpperCase())}
          className="w-8 h-7 shrink-0 rounded border border-[var(--border-subtle)] bg-transparent"
          aria-label={p.label}
        />
      </label>
      {reset.show && <SettingReset label={p.label} onReset={reset.reset} testId={reset.testId} />}
    </div>
  );
}

export function PSeg<T extends string>(p: { value: T; options: Array<[T, string]>; onChange: (v: T) => void; label: string; noReset?: boolean }) {
  const pick = usePick(p.label);
  const probe = p.options.find(([v]) => v !== p.value)?.[0];
  const reset = useAutoSettingReset(p.label, probe, p.onChange, { skip: p.noReset });
  if (pick.hidden) return null;
  const seg = (
    <div
      {...(pick.captions ? {} : pick.attrs)}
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
          className={`h-7 px-1 rounded text-[10.5px] truncate ${p.value === v ? 'bg-[var(--accent)] text-black font-semibold' : 'text-[var(--text-secondary)]'}`}
        >
          {l}
        </button>
      ))}
    </div>
  );
  // only the picked settings show: the loose caption above a row of options is hidden with the
  // other hints, so the row brings its own name
  if (!pick.captions)
    return (
      <div className="flex items-center gap-1 min-w-0" {...pick.attrs}>
        <div className="flex-1 min-w-0">{seg}</div>
        {reset.show && <SettingReset label={p.label} onReset={reset.reset} testId={reset.testId} />}
      </div>
    );
  return (
    <div className="space-y-1 min-w-0" {...pick.attrs}>
      <span className="flex items-center gap-1 min-w-0 text-[11px] text-[var(--text-muted)]">
        <span className="truncate">{p.label}</span>
        {reset.show && <SettingReset label={p.label} onReset={reset.reset} testId={reset.testId} />}
      </span>
      {seg}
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
export const PaletteGrid: React.FC<{ label: string; items: PaletteChoice[]; value: string; onPick: (id: string) => void; noReset?: boolean }> = ({ label, items, value, onPick, noReset }) => {
  const pick = usePick(label);
  const probe = items.find((i) => i.id !== value)?.id;
  const reset = useAutoSettingReset(label, probe, onPick, { skip: noReset });
  if (pick.hidden) return null;
  return (
  <div className="flex items-start gap-1 min-w-0" {...pick.attrs}>
    <div className="grid grid-cols-2 gap-1.5 max-h-64 overflow-y-auto pr-1 flex-1 min-w-0" role="radiogroup" aria-label={label}>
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
            {p.c ? <span className="w-3.5 h-5" style={{ background: p.c }} /> : null}
          </span>
          <span className="truncate">{p.label}</span>
        </button>
      ))}
    </div>
    {reset.show && <SettingReset label={label} onReset={reset.reset} testId={reset.testId} />}
  </div>
  );
};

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
  noReset?: boolean;
}) {
  const pick = usePick('Watermark text');
  const probe = p.value.length >= (p.maxLength ?? 64) ? p.value.slice(0, -1) : `${p.value}x`;
  const reset = useAutoSettingReset('Watermark text', probe, p.onChange, { skip: p.noReset });
  if (pick.hidden) return null;
  return (
    <div className="space-y-1 min-w-0" {...pick.attrs}>
      <div className="flex items-center gap-1 min-w-0">
        <input
          id={p.id}
          type="text"
          aria-label={p.ariaLabel}
          maxLength={p.maxLength ?? 64}
          value={p.value}
          onChange={(e) => p.onChange(e.target.value)}
          placeholder={p.creator || '@yourhandle'}
          className={`flex-1 min-w-0 ${p.className ?? panelInput}`}
        />
        {reset.show && <SettingReset label={p.ariaLabel} onReset={reset.reset} testId={reset.testId} />}
      </div>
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
  // every style opens on its effects (2026-12-26: Effects -> Text & font -> Colours -> Background -> Watermark -> Advanced)
  effects: { order: 5, label: 'Effects' },
  text: { order: 10, label: 'Text & font' },
  layout: { order: 20, label: 'Layout & size' },
  motion: { order: 30, label: 'Motion & timing' },
  colours: { order: 40, label: 'Colours & palette' },
  background: { order: 50, label: 'Background' },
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

/** The settings search typed in the Style tab ('' when none, or outside the Style tab). */
export function useSettingsQuery(): string {
  return useContext(SettingsContext)?.query ?? '';
}


// ---- Show all settings / Choose settings ------------------------------------------------------------
// (pure part, storage and the rules of what shows: ../utils/settingsPicker.ts)

export type PickAttrs = { 'data-pick-show'?: '' };

interface PickCtx {
  /** Every setting shows (the switch is on). */
  showAll: boolean;
  /** "Choose settings" is open: hidden switch bodies mount so their settings can be listed. */
  collecting: boolean;
  visible: ReadonlySet<string>;
  picked: ReadonlySet<string>;
  items: ReadonlyMap<string, PickItem>;
  register: (item: Omit<PickItem, 'seq'>) => void;
  unregister: (key: string) => void;
}
const PickContext = createContext<PickCtx | null>(null);
/** The section a setting is drawn in (set by PSection). */
const SectionPickContext = createContext<{ id: string; title: string; order: number } | null>(null);
/** The switch a setting sits under (set by ToggleSection). */
const PickParentContext = createContext<string | null>(null);

const NO_ATTRS: PickAttrs = {};
const SHOW_ATTRS: PickAttrs = { 'data-pick-show': '' };

/**
 * Registers one setting (by its label, inside its section) with the Style tab's picker and says
 * whether it shows. Outside the Style tab (no SettingsHost / PSection) it always shows.
 */
export function usePick(label: string, skip = false): { hidden: boolean; key: string | null; attrs: PickAttrs; captions: boolean } {
  const host = useContext(PickContext);
  const sec = useContext(SectionPickContext);
  const parent = useContext(PickParentContext);
  const key = host && sec && !skip && label.trim() ? settingKey(sec.id, label) : null;
  const register = host?.register;
  const unregister = host?.unregister;
  useLayoutEffect(() => {
    if (!key || !register || !unregister || !sec) return;
    register({ key, sectionId: sec.id, sectionTitle: sec.title, sectionOrder: sec.order, label: label.trim(), parent });
    return () => unregister(key);
  }, [key, parent, sec?.id, sec?.title, sec?.order, label, register, unregister]);
  if (!host || !key || host.showAll) return { hidden: false, key, attrs: NO_ATTRS, captions: false };
  // picked itself or its section picked whole shows straight away (before the registry has it)
  const hidden = !(host.visible.has(key) || host.picked.has(key) || (sec ? host.picked.has(wholeSectionKey(sec.id)) : false));
  return { hidden, key, attrs: hidden ? NO_ATTRS : SHOW_ATTRS, captions: true };
}

/** A custom control (not one of the shared ones) that can be picked by name. */
export function PickItem(p: { label: string; children: React.ReactNode }) {
  const pick = usePick(p.label);
  if (pick.hidden) return null;
  if (!pick.captions) return <>{p.children}</>;
  return (
    <div className="contents" {...pick.attrs}>
      {p.children}
    </div>
  );
}

function usePickHost(scope: string) {
  const [prefs, setPrefs] = useState<PickerPrefs>(() => readPickerPrefs());
  const [chooserOpen, setChooserOpen] = useState(false);
  const itemsRef = useRef(new Map<string, { item: PickItem; n: number }>());
  const seqRef = useRef(0);
  const [ver, setVer] = useState(0);
  const update = React.useCallback((f: (p: PickerPrefs) => PickerPrefs) => {
    setPrefs((cur) => {
      const next = f(cur);
      writePickerPrefs(next);
      return next;
    });
  }, []);
  const register = React.useCallback((item: Omit<PickItem, 'seq'>) => {
    const m = itemsRef.current;
    const had = m.get(item.key);
    if (had) {
      had.n++;
      const o = had.item;
      if (o.parent !== item.parent || o.sectionTitle !== item.sectionTitle || o.sectionOrder !== item.sectionOrder) {
        had.item = { ...o, ...item };
        setVer((v) => v + 1);
      }
      return;
    }
    m.set(item.key, { item: { ...item, seq: seqRef.current++ }, n: 1 });
    setVer((v) => v + 1);
  }, []);
  const unregister = React.useCallback((key: string) => {
    const m = itemsRef.current;
    const had = m.get(key);
    if (!had) return;
    had.n--;
    if (had.n <= 0) {
      m.delete(key);
      setVer((v) => v + 1);
    }
  }, []);
  const picked = React.useMemo(() => pickedFor(prefs, scope), [prefs, scope]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const items = React.useMemo(() => new Map([...itemsRef.current].map(([k, v]) => [k, v.item])), [ver]);
  const visible = React.useMemo(() => visibleKeys(items.values(), picked), [items, picked]);
  const ctx = React.useMemo<PickCtx>(
    () => ({ showAll: prefs.showAll, collecting: chooserOpen, visible, picked, items, register, unregister }),
    [prefs.showAll, chooserOpen, visible, picked, items, register, unregister]
  );
  return { prefs, update, ctx, chooserOpen, setChooserOpen };
}

/** The "Show all settings" switch and the "Choose settings" button (in the Style tab's top bar). */
function PickerBar(p: { prefs: PickerPrefs; count: number; chooserOpen: boolean; onShowAll: (v: boolean) => void; onToggleChooser: () => void }) {
  return (
    <div className="flex items-center gap-2" data-testid="settings-picker-bar">
      <div className="flex-1 min-w-0">
        <SwitchRow
          small
          pickSkip
          label="Show all settings"
          hint={p.prefs.showAll ? 'Every setting shows' : p.count ? `Only your ${p.count} picked · hidden ones still apply` : 'Nothing picked yet'}
          checked={p.prefs.showAll}
          onChange={p.onShowAll}
        />
      </div>
      <button
        type="button"
        aria-expanded={p.chooserOpen}
        aria-controls="settings-chooser"
        onClick={p.onToggleChooser}
        className={`shrink-0 h-10 px-2.5 rounded-md border text-[11px] ${
          p.chooserOpen ? 'border-[var(--accent)] text-[var(--text-primary)] bg-[var(--bg-input)]' : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
        }`}
      >
        {p.chooserOpen ? 'Done' : 'Choose settings'}
      </button>
    </div>
  );
}

function PickChip(p: { label: string; on: boolean; onToggle: () => void; strong?: boolean }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={p.on}
      onClick={p.onToggle}
      className={`min-h-8 max-w-full px-2.5 py-1 rounded-full border text-[11px] leading-tight text-left inline-flex items-center gap-1 ${
        p.on ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)]' : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
      } ${p.strong ? 'font-semibold' : ''}`}
    >
      <span aria-hidden="true" className="shrink-0 w-3 text-center">{p.on ? '✓' : '+'}</span>
      <span className="min-w-0 break-words">{p.label}</span>
    </button>
  );
}

/** The checklist: every setting the tab has, grouped by section; tick the ones you use. */
function PickChooser(p: { ctx: PickCtx; showAll: boolean; onToggle: (key: string) => void; onClear: () => void; onDone: () => void }) {
  const groups = checklistGroups(p.ctx.items.values());
  const n = pickedCount(p.ctx.items.values(), p.ctx.picked);
  return (
    <div id="settings-chooser" data-testid="settings-chooser" className="order-[6] rounded-lg border border-[var(--accent)]/40 bg-[var(--bg-surface-raised)]/60 p-3 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <span className="block text-[12.5px] font-semibold text-[var(--text-primary)]">Choose the settings you use</span>
          <span className={panelHint}>
            {p.showAll
              ? 'Turn off "Show all settings" to see only these.'
              : 'Only the ticked settings show. Hidden settings keep their values and still apply to the video.'}
          </span>
        </div>
        <button type="button" className={`${panelBtn} shrink-0`} onClick={p.onDone}>
          Done
        </button>
      </div>
      {!n && !p.showAll && (
        <p className="text-[11px] text-amber-500" data-testid="settings-chooser-empty">
          Nothing picked yet, so the settings are hidden. Tick the ones you use below.
        </p>
      )}
      {groups.map((g) => (
        <fieldset key={g.sectionId} className="space-y-1.5 min-w-0" data-pick-group={g.sectionId}>
          <legend className="text-[10.5px] uppercase tracking-wide text-[var(--text-muted)] mb-1">{g.title}</legend>
          <div className="flex flex-wrap gap-1.5">
            <PickChip strong label={g.items.length ? 'Whole section' : 'Show this section'} on={p.ctx.picked.has(wholeSectionKey(g.sectionId))} onToggle={() => p.onToggle(wholeSectionKey(g.sectionId))} />
            {g.items.map((it) => (
              <PickChip key={it.key} label={it.label} on={p.ctx.picked.has(it.key)} onToggle={() => p.onToggle(it.key)} />
            ))}
          </div>
        </fieldset>
      ))}
      <div className="flex items-center justify-between gap-2">
        <span className={panelHint}>{n ? `${n} picked` : 'None picked'} · remembered on this device for every project</span>
        {n > 0 && (
          <button type="button" className={panelBtn} onClick={p.onClear}>
            Clear picks
          </button>
        )}
      </div>
    </div>
  );
}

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
export function SettingsHost(p: {
  children: React.ReactNode;
  header?: React.ReactNode;
  testId?: string;
  /** Which picks apply (one list per video style). */
  scope?: string;
}) {
  const scope = p.scope || 'all';
  const pickHost = usePickHost(scope);
  const { prefs, update, ctx: pickCtx, chooserOpen, setChooserOpen } = pickHost;
  const pickCount = pickedCount(pickCtx.items.values(), pickCtx.picked);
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
    <PickContext.Provider value={pickCtx}>
    <SettingsContext.Provider value={ctx}>
      <div className="flex flex-col gap-4" data-testid={p.testId ?? 'style-settings'} data-pick-mode={prefs.showAll ? 'all' : 'picked'}>
        {p.header}
        <div className="order-[5] sticky top-0 z-10 -mx-4 px-4 py-2 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] space-y-1.5" data-testid="settings-search">
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
              <input
                type="search"
                aria-label="Search settings"
                placeholder="Search settings (glow, size, watermark…)"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className={`${panelInput} pl-8 pr-8 h-10`}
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
              className="shrink-0 h-10 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11px] text-[var(--text-secondary)]"
            >
              {openAll ? 'Collapse all' : 'Expand all'}
            </button>
          </div>
          {query.trim() && !anyMatch && <p className={panelHint}>No setting matches “{query.trim()}”.</p>}
          <PickerBar
            prefs={prefs}
            count={pickCount}
            chooserOpen={chooserOpen}
            onShowAll={(v) => {
              update((cur) => setShowAll(cur, v));
              // turned off with nothing picked: open the checklist so the tab is never just empty
              if (!v && pickCount === 0) setChooserOpen(true);
            }}
            onToggleChooser={() => setChooserOpen(!chooserOpen)}
          />
        </div>
        {chooserOpen && (
          <PickChooser
            ctx={pickCtx}
            showAll={prefs.showAll}
            onToggle={(key) => update((cur) => togglePicked(cur, scope, key))}
            onClear={() => update((cur) => clearPicked(cur, scope))}
            onDone={() => setChooserOpen(false)}
          />
        )}
        {!prefs.showAll && !chooserOpen && pickCount === 0 && (
          <p className={`order-[6] ${panelHint}`} data-testid="settings-picker-empty">
            Only your picked settings show, and none are picked yet. Tap “Choose settings” to tick the ones you use, or turn “Show all settings” back on.
          </p>
        )}
        {p.children}
      </div>
    </SettingsContext.Provider>
    </PickContext.Provider>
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
  const pickCtx = useContext(PickContext);
  const g = SETTINGS_GROUPS[p.group];
  const title = p.title ?? g.label;
  const id = `${p.group}:${title}`;
  const sortOrder = g.order * 100 + (p.order ?? 50);
  const secCtx = React.useMemo(() => ({ id, title, order: sortOrder }), [id, title, sortOrder]);
  // the section itself can be picked whole ("Whole section" in the checklist)
  const register = pickCtx?.register;
  const unregister = pickCtx?.unregister;
  const wholeKey = wholeSectionKey(id);
  useLayoutEffect(() => {
    if (!register || !unregister) return;
    register({ key: wholeKey, sectionId: id, sectionTitle: title, sectionOrder: sortOrder, label: '*', parent: null, whole: true });
    return () => unregister(wholeKey);
  }, [register, unregister, wholeKey, id, title, sortOrder]);
  const pickMode = !!pickCtx && !pickCtx.showAll;
  const wholePicked = pickMode && pickCtx!.picked.has(wholeKey);
  const pickShown = !pickCtx || isSectionShown(id, pickCtx.showAll, pickCtx.items.values(), pickCtx.visible, pickCtx.picked);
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
  const shown = (q ? matches : true) && pickShown;
  const isOpen = q ? true : open;
  const bodyId = useId();
  const showGroup = title !== g.label;
  return (
    <section
      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-raised)]/40"
      style={{ order: sortOrder }}
      hidden={!shown}
      data-testid={p.testId}
      data-section={id}
      data-group={p.group}
    >
      <div className="flex items-center gap-2 pr-2">
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={bodyId}
          onClick={() => {
            const next = !open;
            setOpen(next);
            writeOpen(id, next);
          }}
          className="flex-1 min-w-0 min-h-11 px-3 py-2 flex items-center gap-2 text-left"
        >
          <ChevronDown className={`w-4 h-4 shrink-0 text-[var(--text-muted)] transition-transform ${isOpen ? '' : '-rotate-90'}`} aria-hidden="true" />
          <span className="min-w-0">
            {showGroup && <span className="block text-[9.5px] uppercase tracking-wider text-[var(--text-muted)]">{g.label}</span>}
            <span className="block text-[12.5px] font-semibold text-[var(--text-primary)] truncate">{title}</span>
          </span>
        </button>
        {p.action}
      </div>
      <div id={bodyId} ref={bodyRef} hidden={!isOpen} className="px-3 pb-3 space-y-3" {...(pickMode && !wholePicked ? { 'data-pick-body': '' } : {})}>
        <SectionPickContext.Provider value={secCtx}>{p.children}</SectionPickContext.Provider>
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
      <span className="block text-[10.5px] uppercase tracking-wide text-[var(--text-muted)]">{p.label}</span>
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
 * Font override for styles that draw in their own font (top-level `customFontFamily`): pick a face
 * of the one shared list (fontCatalogue.ts, the same 19 Primo v2 offers), one of the fonts uploaded
 * on this device, or upload one; "Style font" clears it.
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
  // 2026-12-31 shared faces are stored by CSS family (e.g. "OPB Bebas Neue"), which every renderer resolves
  const curShared = sharedFont(cur);
  const curValue = curShared ? curShared.family : cur;
  const pick = usePick('Font');
  const reset = useSettingResetPath('Font', 'customFontFamily');
  if (pick.hidden) return null;
  return (
    <div className="space-y-1 min-w-0" {...pick.attrs}>
      <label htmlFor={p.id} className="text-[11px] text-[var(--text-muted)]">
        Font
      </label>
      <div className="flex gap-1.5">
        <select
          id={p.id}
          aria-label="Font"
          value={curValue}
          onChange={(e) => p.onUpdateStyle({ customFontFamily: e.target.value })}
          className="flex-1 min-w-0 h-9 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
        >
          <option value="">{p.defaultLabel} (style font)</option>
          <optgroup label="Font list">
            {SHARED_FONTS.map((f) => (
              <option key={f.id} value={f.family}>
                {f.label}
              </option>
            ))}
          </optgroup>
          {fonts.length > 0 && (
            <optgroup label="Your fonts">
              {fonts.map((f) => (
                <option key={f.id} value={f.family}>
                  {f.label} (uploaded)
                </option>
              ))}
            </optgroup>
          )}
          {curValue && !curShared && !fonts.some((f) => f.family === curValue) && <option value={curValue}>Uploaded font (not on this device)</option>}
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
        {reset.show && <SettingReset label="Font" onReset={reset.reset} testId={reset.testId} />}
      </div>
    </div>
  );
}
