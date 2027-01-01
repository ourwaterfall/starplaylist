/**
 * ourplaylist v2 Font changer (Random font until v22): the faces to pick from (v22, 53 faces). A
 * searchable list grouped Script / Serif italic / Display; each name is written in its own face,
 * loaded only once its row scrolls into view; a checkbox per face, Select all / None / Only this, a
 * count, and Random / In turn / Two faces. Two faces (v22) skips the list: Face A and Face B take
 * turns (Mickten then Coolvetica Rg by default), either can be any of the 53 faces, and each face
 * has its own letter case (v22b: First letter capital / ALL UPPERCASE / all lowercase / As typed) and
 * its own size (v22d: Face A size / Face B size, 60 - 140 %).
 * At least one face always stays selected.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { OP2_ELEGANT_FONTS, OP2_FONT_GROUPS, op2EnsureFont, type Op2ElegantFont } from '../utils/op2Fonts';
import { OP2_FACE_CASES, OP2_FACE_CASE_LABELS, OP2_TEXTFX_RANGES, type Op2FaceCase, type Op2FontAltStart, type Op2FontPick } from '../utils/op2TextFx';
import { PSeg, PSlider, PickItem, panelHint, panelInput } from './styleControls';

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

export function Op2FontPicker(p: {
  value: string[];
  pick: Op2FontPick;
  onChange: (v: string[]) => void;
  onPick: (v: Op2FontPick) => void;
  /** 'Two faces': the face of the 1st, 3rd, ... changed word, and of the 2nd, 4th, ... one. */
  altA: string;
  altB: string;
  altStart: Op2FontAltStart;
  onAltA: (v: string) => void;
  onAltB: (v: string) => void;
  onAltStart: (v: Op2FontAltStart) => void;
  /** 'Two faces': each face's own letter case (First letter capital, ALL UPPERCASE, all lowercase, ...). */
  altACase: Op2FaceCase;
  altBCase: Op2FaceCase;
  onAltACase: (v: Op2FaceCase) => void;
  onAltBCase: (v: Op2FaceCase) => void;
  /** 'Two faces': each face's own size, % (60 - 140; 100 = as tall as a block big word). */
  altASize: number;
  altBSize: number;
  onAltASize: (v: number) => void;
  onAltBSize: (v: number) => void;
}) {
  const [q, setQ] = useState('');
  const root = useRef<HTMLDivElement | null>(null);
  const shown = useMemo(() => op2FilterFonts(q), [q]);
  const on = new Set(p.value);
  const shownIds = shown.map((f) => f.id);
  const btn = 'min-h-8 px-2.5 rounded-md border border-[var(--border-subtle)] text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]';
  const alt = p.pick === 'alternate';
  const faceSelect = (which: 'a' | 'b', label: string, val: string, onVal: (v: string) => void) => (
    <label className="block min-w-0 space-y-1">
      <span className="block text-[11px] text-[var(--text-muted)]">{label}</span>
      <select aria-label={label} data-testid={`op2-font-alt-${which}`} className={`${panelInput} w-full`} value={val} onChange={(e) => onVal(e.target.value)}>
        {OP2_FONT_GROUPS.map(([g, name]) => (
          <optgroup key={g} label={name}>
            {OP2_ELEGANT_FONTS.filter((f) => f.group === g).map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
  const caseSelect = (which: 'a' | 'b', label: string, val: Op2FaceCase, onVal: (v: Op2FaceCase) => void) => (
    <label className="block min-w-0 space-y-1">
      <span className="block text-[11px] text-[var(--text-muted)]">{label}</span>
      <select aria-label={label} data-testid={`op2-font-alt-${which}-case`} className={`${panelInput} w-full`} value={val} onChange={(e) => onVal(e.target.value as Op2FaceCase)}>
        {OP2_FACE_CASES.map((c) => (
          <option key={c} value={c}>
            {OP2_FACE_CASE_LABELS[c]}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <PickItem label="Font changer faces">
      <div data-testid="op2-font-picker" className="space-y-2">
        {alt ? (
          <div data-testid="op2-font-alt" className="space-y-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="min-w-0 space-y-2">
                {faceSelect('a', 'Face A', p.altA, p.onAltA)}
                {caseSelect('a', 'Face A letter case', p.altACase, p.onAltACase)}
                <PSlider label="Face A size" value={p.altASize} min={OP2_TEXTFX_RANGES.fontRandAltASize[0]} max={OP2_TEXTFX_RANGES.fontRandAltASize[1]} step={5} unit="%" onChange={p.onAltASize} />
              </div>
              <div className="min-w-0 space-y-2">
                {faceSelect('b', 'Face B', p.altB, p.onAltB)}
                {caseSelect('b', 'Face B letter case', p.altBCase, p.onAltBCase)}
                <PSlider label="Face B size" value={p.altBSize} min={OP2_TEXTFX_RANGES.fontRandAltBSize[0]} max={OP2_TEXTFX_RANGES.fontRandAltBSize[1]} step={5} unit="%" onChange={p.onAltBSize} />
              </div>
            </div>
            <PSeg<Op2FontAltStart>
              label="Starts with"
              value={p.altStart}
              options={[
                ['a', 'Face A'],
                ['b', 'Face B'],
              ]}
              onChange={p.onAltStart}
            />
            <p className={panelHint}>Two faces: every big word alternates — Face A, Face B, Face A… (Face B first when Starts with is Face B). Default: Mickten (First letter capital, 100 %), then Coolvetica Rg (all lowercase, 100 %). Each face has its own letter case (First letter capital, ALL UPPERCASE, all lowercase, As typed, or Same as “Letter case (these faces)”) and its own size (Face A size / Face B size, 60 - 140 %; a face too wide or tall for the frame still fits it). For only some big words alternating, pick In turn with these two faces selected and set Use on / Every N.</p>
          </div>
        ) : (
          <>
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
              <input type="search" aria-label="Search fonts" placeholder={`Search ${OP2_ELEGANT_FONTS.length} fonts`} value={q} onChange={(e) => setQ(e.target.value)} className={`${panelInput} w-full pl-8`} />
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
            <div ref={root} role="group" aria-label="Font changer faces" data-testid="op2-font-list" className="max-h-[340px] overflow-y-auto overscroll-contain pr-1 space-y-3">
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
          </>
        )}
        <PSeg<Op2FontPick>
          label="Pick"
          value={p.pick}
          options={[
            ['random', 'Random'],
            ['cycle', 'In turn'],
            ['alternate', 'Two faces'],
          ]}
          onChange={p.onPick}
        />
      </div>
    </PickItem>
  );
}
