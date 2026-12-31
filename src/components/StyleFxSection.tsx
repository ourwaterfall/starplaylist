/**
 * A style's Effects section, drawn from its adapter (utils/styleFx/*): the same layout as rain lyrics
 * v1's effect mix (2026-12-26, the user: "for all styles do the same effect preview and toggles and
 * advanced settings ... with the same layout as the effects and preview on rain lyrics").
 *
 * Each effect is an EffectPicker row: a live thumbnail of the style with that effect forced (tap =
 * play it in the player for a few seconds, nothing saved), an on / off switch (or a radio for a
 * pick-one list), and a gear that opens that effect's own settings right under it: the essentials,
 * then a closed Advanced group. Every settings sheet stays mounted (hidden) so the settings search
 * still finds its controls, and a search that matches inside a sheet opens it.
 */
import React, { useMemo, useState, useSyncExternalStore } from 'react';
import { ChevronDown } from 'lucide-react';
import type { AspectRatio, LyricStyleConfig } from '../types/studio';
import { EffectPicker, type PickerRow } from './EffectPicker';
import { thumbSize } from '../utils/effectPicker';
import { getLivePreview, subscribeLivePreview } from '../utils/livePreview';
import { PColor, PSection, PSeg, PSlider, PToggle, panelHint, panelInput, useSettingsQuery } from './styleControls';
import { fxCtlPatch, fxCtlValue, fxPreviewStylePatch, type FxCtl, type FxGroup, type FxRow, type FxSettings, type StyleFxAdapter } from '../utils/styleFx/types';
import { STYLE_FX_SCOPE, toggleStyleFxPreview } from '../utils/styleFx/preview';
import { fxThumbRenderer } from '../utils/styleFx/thumb';
import { fxRowIsDefault, resetFxRowPatch } from '../utils/styleFx/reset';

const capCls = 'text-[11px] text-[var(--text-muted)]';
const selectCls = 'w-full h-9 px-2.5 rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--text-primary)]';

/** The running live-player preview's key for this scope ('' when none). */
function usePreviewKey(): string {
  return useSyncExternalStore(
    subscribeLivePreview,
    () => {
      const p = getLivePreview();
      return p && p.scope === STYLE_FX_SCOPE ? p.key : '';
    },
    () => ''
  );
}

/** A closed-by-default group of the finer settings (always mounted, so search still finds them). */
export function FxAdvanced(p: { children: React.ReactNode; label?: string; testId?: string; open?: boolean }) {
  const [open, setOpen] = useState(false);
  const shown = open || Boolean(p.open);
  return (
    <div data-testid={p.testId} className="rounded-md border border-[var(--border-subtle)]/70">
      <button type="button" aria-expanded={shown} onClick={() => setOpen(!open)} className="w-full min-h-9 px-2.5 flex items-center justify-between gap-2 text-left text-[11.5px] text-[var(--text-secondary)]">
        <span>{p.label ?? 'Advanced'}</span>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${shown ? '' : '-rotate-90'}`} aria-hidden="true" />
      </button>
      <div hidden={!shown} className="px-2.5 pb-2.5 space-y-3">
        {p.children}
      </div>
    </div>
  );
}

/** Does any label of these controls (or the row's own name / hint) contain every word of the query? */
function ctlMatches(q: string, words: string[]): boolean {
  if (!q) return false;
  const hay = words.join(' ').toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}
const ctlWords = (list?: FxCtl[]) => (list ?? []).map((c) => (c.t === 'note' ? '' : c.label));

export function StyleFxSection<S extends FxSettings>(p: {
  adapter: StyleFxAdapter<S>;
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  aspectRatio?: AspectRatio;
  /** Section title (default "Effects & animation"). */
  title?: string;
  testId: string;
  /** Extra controls at the end of the section (e.g. New mix / Reset buttons). */
  children?: React.ReactNode;
  /** Extra settings of one row, drawn after its essentials (controls the data can't describe). */
  rowExtra?: (rowId: string) => React.ReactNode;
}) {
  const { adapter: a, style, onUpdateStyle } = p;
  const s = a.read(style);
  const previewKey = usePreviewKey();
  const query = useSettingsQuery().trim();
  const aspect = p.aspectRatio ?? (style.aspectRatio as AspectRatio | undefined);
  const thumb = thumbSize(aspect);
  const src = a.field ? (style as unknown as Record<string, unknown>)[a.field as string] : style;
  // thumbnail renderers, made again only when the style changes
  const thumbs = useMemo(() => {
    const out: Record<string, ReturnType<typeof fxThumbRenderer>> = {};
    const base = a.thumbBase ? a.thumbBase(s) : null;
    for (const g of a.groups)
      for (const r of g.rows) {
        const patch = fxPreviewStylePatch(a, g, r, style);
        if (base && a.field) (patch as Record<string, unknown>)[a.field as string] = { ...((patch as Record<string, unknown>)[a.field as string] as object), ...base };
        out[`${g.id}:${r.id}`] = fxThumbRenderer(style, patch);
      }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, style.textCase, style.customFontFamily, style.blurProfanity, style.aspectRatio, style.fontFamily, style.activeColor, style.accentColor, a]);

  const ctl = (c: FxCtl<S>, i: number): React.ReactNode => {
    if (c.when && !c.when(s, style)) return null;
    if (c.t === 'note') return <p key={`note-${i}`} className={panelHint}>{typeof c.text === 'function' ? c.text(s) : c.text}</p>;
    const v = fxCtlValue(s, style, c);
    const put = (nv: unknown) => onUpdateStyle(fxCtlPatch(a, style, c, nv));
    switch (c.t) {
      case 'slider':
        return <PSlider key={c.key} label={c.label} value={Number(v ?? 0)} min={c.min} max={c.max} step={c.step} unit={c.unit} digits={c.digits} onChange={put} />;
      case 'toggle':
        return <PToggle key={c.key} label={c.label} checked={Boolean(v)} onChange={put} />;
      case 'seg':
        return (
          <div key={c.key} className="space-y-1 min-w-0">
            <span className={`block ${capCls}`}>{c.label}</span>
            <PSeg<string> label={c.label} value={String(v)} options={c.options} onChange={(nv) => put(c.num ? Number(nv) : nv)} />
          </div>
        );
      case 'select':
        return (
          <label key={c.key} className="flex flex-col gap-1">
            <span className={capCls}>{c.label}</span>
            <select aria-label={c.label} className={selectCls} value={String(v)} onChange={(e) => put(e.target.value)}>
              {c.options.map(([id, l]) => (
                <option key={id} value={id}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        );
      case 'color':
        return <PColor key={c.key} label={c.label} value={String(v ?? '#ffffff')} onChange={put} />;
      case 'text':
        return (
          <label key={c.key} className="flex flex-col gap-1">
            <span className={capCls}>{c.label}</span>
            <input type="text" aria-label={c.label} maxLength={c.maxLength ?? 400} value={String(v ?? '')} placeholder={c.placeholder} onChange={(e) => put(e.target.value)} className={panelInput} />
          </label>
        );
    }
  };
  /** Sliders two to a row; everything else full width. */
  const ctls = (list: FxCtl<S>[] | undefined) => {
    if (!list?.length) return null;
    const out: React.ReactNode[] = [];
    let run: React.ReactNode[] = [];
    const flush = () => {
      if (run.length) out.push(<div key={`grid-${out.length}`} className="grid grid-cols-2 gap-3">{run}</div>);
      run = [];
    };
    list.forEach((c, i) => {
      const n = ctl(c, i);
      if (!n) return;
      if (c.t === 'slider' || c.t === 'color') run.push(n);
      else {
        flush();
        out.push(n);
      }
    });
    flush();
    return out;
  };
  const visible = (list?: FxCtl<S>[]) => (list ?? []).some((c) => !c.when || c.when(s, style));

  const rowSettings = (g: FxGroup<S>, r: FxRow<S>) => {
    const extra = p.rowExtra?.(`${g.id}:${r.id}`);
    if (!visible(r.main) && !visible(r.more) && !extra) return undefined;
    const searchHit = ctlMatches(query, ctlWords(r.more as FxCtl[]));
    return () => (
      <>
        {ctls(r.main)}
        {extra}
        {visible(r.more) && (
          <FxAdvanced testId={`${p.testId}-${g.id}-${r.id}-advanced`} open={searchHit}>
            {ctls(r.more)}
          </FxAdvanced>
        )}
      </>
    );
  };

  const groups = a.groups.filter((g) => !g.when || g.when(s));
  return (
    <PSection group="effects" title={p.title ?? 'Effects & animation'} order={10} testId={p.testId} keywords={`effects animation preview ${a.keywords}`}>
      <span className={capCls}>Switch = on · gear = settings · tap a preview to play it</span>
      {groups.map((g) => {
        const rows: PickerRow[] = g.rows.map((r) => {
          const key = `${g.id}:${r.id}`;
          return {
            id: r.id,
            label: r.label,
            hint: r.hint,
            on: r.on(s),
            render: thumbs[key],
            settings: rowSettings(g, r),
            previewing: previewKey === key,
            onPreview: () => toggleStyleFxPreview(previewKey, key, { styleId: a.styleId, patch: fxPreviewStylePatch(a, g, r, style) }),
            canReset: !fxRowIsDefault(a, g, r, style),
            onReset: () => {
              const patch = resetFxRowPatch(a, g, r, style);
              if (Object.keys(patch).length) onUpdateStyle(patch);
            },
            resetTestId: `fx-reset-${r.id}`,
          };
        });
        const forced = new Set(g.rows.filter((r) => ctlMatches(query, [r.label, ...ctlWords(r.main as FxCtl[]), ...ctlWords(r.more as FxCtl[])])).map((r) => r.id));
        return (
          <div key={g.id} className="space-y-1">
            {(groups.length > 1 || g.caption) && <span className={`block ${capCls}`}>{g.caption ?? g.label}</span>}
            <EffectPicker
              label={g.label}
              testId={`${p.testId}-${g.id}`}
              mode={g.mode}
              keepOne={g.keepOne}
              thumb={thumb}
              rows={rows}
              mountClosed={() => true}
              forceOpen={query ? (id) => forced.has(id) : undefined}
              onToggle={(id) => {
                const r = g.rows.find((x) => x.id === id);
                if (!r) return;
                const on = g.mode === 'single' ? true : !r.on(s);
                onUpdateStyle(fxCtlPatchAll(a, style, r.set(s, on)));
              }}
            />
            {visible(g.more) && (
              <FxAdvanced label={`${g.label}: more settings`} testId={`${p.testId}-${g.id}-more`} open={ctlMatches(query, ctlWords(g.more as FxCtl[]))}>
                {ctls(g.more)}
              </FxAdvanced>
            )}
          </div>
        );
      })}
      {visible(a.more) && (
        <FxAdvanced testId={`${p.testId}-advanced`} open={ctlMatches(query, ctlWords(a.more as FxCtl[]))}>
          {ctls(a.more)}
        </FxAdvanced>
      )}
      {p.children}
    </PSection>
  );
}

/** The style patch for a settings patch (the style's own field, or top-level keys). */
function fxCtlPatchAll<S extends FxSettings>(a: StyleFxAdapter<S>, style: LyricStyleConfig, patch: Partial<S>): Partial<LyricStyleConfig> {
  if (!a.field) return patch as Partial<LyricStyleConfig>;
  return { [a.field]: { ...a.read(style), ...patch } } as Partial<LyricStyleConfig>;
}

export default StyleFxSection;
