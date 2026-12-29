/**
 * Font options drawn as tiles, each name in its own face (2026-12-29, big-word fonts). A native
 * <select> can not show option fonts on Android Chrome, so the big-word font pickers use these.
 */
import React from 'react';

export interface FontTileOption {
  value: string;
  label: string;
  /** Full CSS font-family stack the label is drawn in (none = the UI font). */
  stack?: string;
  weight?: number;
  /** Small note on the right ("personal" for the personal-use faces). */
  note?: string;
}

export function FontTile(p: FontTileOption & { selected: boolean; onPick: (v: string) => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={p.selected}
      aria-label={p.label}
      title={p.note ? `${p.label} (${p.note})` : p.label}
      onClick={() => p.onPick(p.value)}
      className={`min-w-0 h-10 px-2 rounded-[10px] border text-left flex items-center gap-1 ${
        p.selected
          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
          : 'border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-strong)] text-[var(--text-secondary)]'
      }`}
    >
      <span className="truncate text-[17px] leading-none" style={p.stack ? { fontFamily: p.stack, fontWeight: p.weight ?? 400 } : undefined}>
        {p.label}
      </span>
      {p.note && <span className="ml-auto shrink-0 text-[9px] text-[var(--text-muted)]">{p.note}</span>}
    </button>
  );
}

/** A scrolling two-column radio group of font tiles. */
export function FontTileGrid(p: { id: string; labelledBy: string; value: string; options: readonly FontTileOption[]; onChange: (v: string) => void }) {
  return (
    <div id={p.id} role="radiogroup" aria-labelledby={p.labelledBy} className="grid grid-cols-2 gap-1.5 max-h-60 overflow-y-auto pr-0.5">
      {p.options.map((o) => (
        <FontTile key={o.value} {...o} selected={p.value === o.value} onPick={p.onChange} />
      ))}
    </div>
  );
}

/** The CSS stack of a single family name, with a condensed-caps fallback. */
export const tileStack = (family: string) => `"${family.replace(/"/g, '')}", "OPB Bebas Neue", Impact, sans-serif`;
