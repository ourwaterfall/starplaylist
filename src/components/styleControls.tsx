/**
 * Small form controls shared by the kenn v1 / natlusmd v1 settings panels (Style tab). Laid out for
 * a 360 px phone: two sliders per row at most, no fixed widths.
 */
import React, { useEffect, useId, useState } from 'react';

export const panelBox = 'space-y-3 pt-4 border-t border-[var(--border-subtle)]';
export const panelH3 = 'text-xs font-medium text-[var(--text-secondary)]';
export const panelHint = 'text-[10.5px] leading-snug text-[var(--text-muted)]';
export const panelInput =
  'w-full min-w-0 h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]';
export const panelBtn =
  'h-8 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center gap-1';

export function PSlider(p: { label: string; value: number; min: number; max: number; step?: number; unit?: string; digits?: number; onChange: (v: number) => void }) {
  return (
    <div className="space-y-1 min-w-0">
      <div className="flex justify-between gap-1 text-[11px]">
        <span className="text-[var(--text-muted)] truncate">{p.label}</span>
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
        <span className={`block ${p.small ? 'text-[11.5px]' : 'text-xs'} font-medium text-[var(--text-secondary)]`}>{p.label}</span>
        {p.hint && <span className="block text-[10.5px] leading-snug text-[var(--text-muted)]">{p.hint}</span>}
      </span>
      <span
        aria-hidden="true"
        className={`relative shrink-0 w-10 h-6 rounded-full border transition-colors ${
          p.checked ? 'bg-[var(--accent)] border-[var(--accent)]' : 'bg-[var(--bg-input)] border-[var(--border-subtle)]'
        }`}
      >
        <span className={`absolute top-0.5 w-[18px] h-[18px] rounded-full bg-white shadow transition-all ${p.checked ? 'left-[18px]' : 'left-0.5'}`} />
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
      {name && <span className="block text-[10.5px] uppercase tracking-wide text-[var(--text-muted)]">{name}</span>}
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
          className={`h-7 px-1 rounded text-[10.5px] truncate ${p.value === v ? 'bg-[var(--accent)] text-black font-semibold' : 'text-[var(--text-secondary)]'}`}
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
