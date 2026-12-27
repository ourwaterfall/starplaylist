/**
 * ourplaylist v2 Random font: the faces to pick from (v21, 50 faces). A searchable list grouped
 * Script / Serif italic / Display; each name is written in its own face, loaded only once its row
 * scrolls into view; a checkbox per face, Select all / None / Only this, a count, and Random / In turn.
 * At least one face always stays selected.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { OP2_ELEGANT_FONTS, OP2_FONT_GROUPS, op2EnsureFont, type Op2ElegantFont } from '../utils/op2Fonts';
import type { Op2FontPick } from '../utils/op2TextFx';
import { PSeg, PickItem, panelHint, panelInput } from './styleControls';

/** The selection after toggling `id` (catalogue order; the last face cannot be turned off). */
export function op2ToggleFont(list: readonly string[], id: string): string[] {
  const on = new Set(list);
  if (on.has(id)) {
    if (on.size <= 1) return [...list];
    on.delete(id);
  } else on.add(id);
  return OP2_ELEGANT_FONTS.map((f) => f.id).filter((x) => on.has(x));
}
/** Select all of `ids` (the visible ones when searching) on top of the selection. */
export function op2SelectFonts(list: readonly string[], ids: readonly string[]): string[] {
  const on = new Set([...list, ...ids]);
  return OP2_ELEGANT_FONTS.map((f) => f.id).filter((x) => on.has(x));
}
/** None: clears `ids` from the selection but keeps one face (the first one left, else the first selected). */
export function op2ClearFonts(list: readonly string[], ids: readonly string[]): string[] {
  const drop = new Set(ids);
  const left = list.filter((x) => !drop.has(x));
  return left.length ? left : list.slice(0, 1);
}
/** Faces whose name matches `q` (case / accent-insensitive; also the group's name). */
export function op2FilterFonts(q: string): Op2ElegantFont[] {
  const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const n = norm(q.trim());
  if (!n) return [...OP2_ELEGANT_FONTS];
  const groupName = Object.fromEntries(OP2_FONT_GROUPS);
  return OP2_ELEGANT_FONTS.filter((f) => norm(f.label).includes(n) || norm(groupName[f.group]).includes(n));
}

/** One row: its name in its own face once the row has been on screen (and the face has loaded). */
function FontRow(p: { f: Op2ElegantFont; checked: boolean; last: boolean; onToggle: () => void; onOnly: () => void; root: React.RefObject<HTMLDivElement | null> }) {
  const ref = useRef<HTMLLabelElement | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || ready) return;
    let live = true;
    let timer = 0;
    const go = () =>
      void op2EnsureFont(p.f.id, { isCancelled: () => !live }).then((ok) => {
        if (live && ok) setReady(true);
      });
    if (typeof IntersectionObserver === 'undefined') {
      go();
      return () => {
        live = false;
      };
    }
    const io = new IntersectionObserver(
      (es) => {
        const visible = es.some((e) => e.isIntersecting);
        if (visible) {
          if (!timer) {
            timer = window.setTimeout(() => {
              timer = 0;
              if (!live) return;
              io.disconnect();
              go();
            }, 100);
          }
        } else if (timer) {
          window.clearTimeout(timer);
          timer = 0;
        }
      },
      { root: p.root.current, rootMargin: '20px 0px' }
    );
    io.observe(el);
    return () => {
      live = false;
      if (timer) window.clearTimeout(timer);
      io.disconnect();
    };
  }, [p.f.id, p.root, ready]);
  return (
    <label
      ref={ref}
      data-font={p.f.id}
      className={`flex items-center gap-2 min-h-11 pl-2 pr-1 rounded-md border ${p.checked ? 'border-[var(--accent)]/60 bg-[var(--accent)]/[0.08]' : 'border-[var(--border-subtle)]'}`}
      title={p.last ? 'At least one face stays selected' : undefined}
    >
      <input type="checkbox" aria-label={p.f.label} checked={p.checked} disabled={p.last} onChange={p.onToggle} className="accent-[var(--accent)] w-4 h-4 shrink-0" />
      <span
        className="min-w-0 flex-1 truncate text-[20px] leading-tight text-[var(--text-primary)]"
        style={ready ? { fontFamily: p.f.stack, fontWeight: p.f.weight } : { fontSize: 14 }}
      >
        {p.f.label}
      </span>
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          p.onOnly();
        }}
        className="shrink-0 min-h-8 px-2 rounded text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2,rgba(127,127,127,0.12))]"
        aria-label={`Only ${p.f.label}`}
      >
        Only this
      </button>
    </label>
  );
}

export function Op2FontPicker(p: { value: string[]; pick: Op2FontPick; onChange: (v: string[]) => void; onPick: (v: Op2FontPick) => void }) {
  const [q, setQ] = useState('');
  const root = useRef<HTMLDivElement | null>(null);
  const shown = useMemo(() => op2FilterFonts(q), [q]);
  const on = new Set(p.value);
  const shownIds = shown.map((f) => f.id);
  const btn = 'min-h-8 px-2.5 rounded-md border border-[var(--border-subtle)] text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]';
  return (
    <PickItem label="Random font faces">
      <div data-testid="op2-font-picker" className="space-y-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
          <input type="search" aria-label="Search fonts" placeholder="Search 50 fonts" value={q} onChange={(e) => setQ(e.target.value)} className={`${panelInput} w-full pl-8`} />
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <span data-testid="op2-font-count" className="text-[12px] font-medium text-[var(--text-primary)] mr-auto">
            {p.value.length} selected
          </span>
          <button type="button" className={btn} onClick={() => p.onChange(op2SelectFonts(p.value, shownIds))}>
            Select all
          </button>
          <button type="button" className={btn} onClick={() => p.onChange(op2ClearFonts(p.value, shownIds))} title="At least one face stays selected">
            None
          </button>
        </div>
        <div ref={root} role="group" aria-label="Random font faces" data-testid="op2-font-list" className="max-h-[340px] overflow-y-auto overscroll-contain pr-1 space-y-3">
          {OP2_FONT_GROUPS.map(([g, name]) => {
            const rows = shown.filter((f) => f.group === g);
            if (!rows.length) return null;
            const n = rows.filter((f) => on.has(f.id)).length;
            return (
              <div key={g} className="space-y-1.5">
                <div className="sticky top-0 z-[1] flex items-center justify-between py-1 bg-[var(--surface-1,var(--bg-panel,#111))] text-[11px] uppercase tracking-wide text-[var(--text-muted)]">
                  <span>{name}</span>
                  <span>
                    {n} / {rows.length}
                  </span>
                </div>
                {rows.map((f) => (
                  <FontRow
                    key={f.id}
                    f={f}
                    root={root}
                    checked={on.has(f.id)}
                    last={on.has(f.id) && on.size <= 1}
                    onToggle={() => p.onChange(op2ToggleFont(p.value, f.id))}
                    onOnly={() => p.onChange([f.id])}
                  />
                ))}
              </div>
            );
          })}
          {!shown.length && <p className={panelHint}>No font matches “{q}”.</p>}
        </div>
        <span className="text-[11px] text-[var(--text-muted)]">Pick from the selected faces</span>
        <PSeg<Op2FontPick>
          label="Pick"
          value={p.pick}
          options={[
            ['random', 'Random'],
            ['cycle', 'In turn'],
          ]}
          onChange={p.onPick}
        />
      </div>
    </PickItem>
  );
}
