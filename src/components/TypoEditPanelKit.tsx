/**
 * Shared building blocks of the five "typography edit" panels (v1-v5). Each panel declares its
 * sections as data (the setting keys are written right in the panel file, so settingsCoverage sees
 * every control); this kit draws them with the app's own controls: sliders, segmented choices,
 * colours, the face picker with an Upload button, the palette grid, and effect switches whose
 * settings open directly beneath them (ToggleSection) when they are on.
 */
import React from 'react';
import { RotateCcw, Shuffle } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import type { UserFont } from '../utils/fontStore';
import type { NumSpec, TypoFace, TypoPalette } from '../utils/typoEditCommon';
import { CensorToggle, PColor, PSection, PSeg, PSlider, PToggle, PaletteGrid, WatermarkTextField, panelBtn, panelHint, type SettingsGroup } from './styleControls';
import { FacePicker } from './FacePicker';
import { creatorHandle } from '../utils/watermarkCreator';
import { StyleFxSection } from './StyleFxSection';
import type { FxCtl, FxGroup, FxRow, StyleFxAdapter } from '../utils/styleFx/types';

export type Ctl =
  | { k: 'slider'; key: string; label: string; unit?: string; digits?: number }
  | { k: 'toggle'; key: string; label: string; hint?: string; children?: Ctl[] }
  | { k: 'seg'; key: string; label: string; options: Array<[string, string]> }
  | { k: 'color'; key: string; label: string }
  | { k: 'face'; key: string; label: string; faces: readonly TypoFace[]; hint?: string }
  | { k: 'text'; key: string; label: string; max?: number }
  | { k: 'wm'; key: string }
  | { k: 'hint'; text: string }
  | { k: 'grid'; items: Ctl[] }
  | { k: 'reroll'; key: string; label: string }
  | { k: 'censor' };

export interface PanelSection {
  group: SettingsGroup;
  title: string;
  testId: string;
  order?: number;
  keywords?: string;
  items: Ctl[];
}

export const sl = (key: string, label: string, unit = '', digits?: number): Ctl => ({ k: 'slider', key, label, unit, digits });
export const tg = (key: string, label: string, children?: Ctl[], hint?: string): Ctl => ({ k: 'toggle', key, label, children, hint });
export const seg = (key: string, label: string, options: Array<[string, string]>): Ctl => ({ k: 'seg', key, label, options });
export const col = (key: string, label: string): Ctl => ({ k: 'color', key, label });
export const grid = (...items: Ctl[]): Ctl => ({ k: 'grid', items });
export const hint = (text: string): Ctl => ({ k: 'hint', text });

type Obj = Record<string, unknown>;

export interface KitProps {
  /** Nested field name in the style ("typographyEditV1"). */
  field: keyof LyricStyleConfig;
  /** Normalised settings. */
  s: Obj;
  spec: Record<string, NumSpec>;
  palettes: readonly TypoPalette[];
  /** Palette swatch keys and the custom colour keys the palette fills. */
  paletteKeys: Array<keyof TypoPalette & string>;
  defaults: Obj;
  sections: PanelSection[];
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts: UserFont[];
  onUploadFont?: (file: File) => void;
  testId: string;
  label: string;
  /** The settings key that holds the palette id. */
  paletteKey: string;
}

/** The colours a palette id stands for (the custom colours for 'custom'). */
export function paletteColors(palettes: readonly TypoPalette[], s: Obj, keys: string[], paletteKey = 'palette'): Record<string, string> {
  const p = palettes.find((x) => x.id === s[paletteKey]);
  const out: Record<string, string> = {};
  for (const k of keys) out[k] = p ? (p as unknown as Record<string, string>)[k] : String(s[k]);
  return out;
}

type FxS = Record<string, unknown>;

/** A kit control as an effect-picker control (null = one the picker can't draw, e.g. a face picker). */
function toFx(c: Ctl, spec: Record<string, NumSpec>, when?: (s: FxS) => boolean): FxCtl<FxS>[] | null {
  switch (c.k) {
    case 'slider': {
      const sp = spec[c.key];
      return sp ? [{ t: 'slider', key: c.key, label: c.label, min: sp.min, max: sp.max, step: sp.step, unit: c.unit, digits: c.digits, when }] : [];
    }
    case 'seg':
      return [{ t: 'seg', key: c.key, label: c.label, options: c.options, when }];
    case 'color':
      return [{ t: 'color', key: c.key, label: c.label, when }];
    case 'text':
      return [{ t: 'text', key: c.key, label: c.label, maxLength: c.max ?? 40, when }];
    case 'hint':
      return [{ t: 'note', text: c.text, when }];
    case 'grid': {
      const out: FxCtl<FxS>[] = [];
      for (const it of c.items) {
        const x = toFx(it, spec, when);
        if (!x) return null;
        out.push(...x);
      }
      return out;
    }
    case 'toggle': {
      const key = c.key;
      const sub = (s: FxS) => Boolean(s[key]) && (!when || when(s));
      const out: FxCtl<FxS>[] = [{ t: 'toggle', key, label: c.label, when }];
      for (const it of c.children ?? []) {
        const x = toFx(it, spec, sub);
        if (!x) return null;
        out.push(...x);
      }
      return out;
    }
    default:
      return null;
  }
}

/**
 * The effect picker of a typography edit panel (2026-12-26): every effect switch of its Effects and
 * Camera sections (and an "Off"-able choice such as the underline bar) becomes a picker row with a live
 * thumbnail, its switch and its settings under the gear; what is left stays in its section.
 */
export function typoFxAdapter(p: Pick<KitProps, 'field' | 's' | 'spec' | 'sections' | 'style' | 'defaults'>): { adapter: StyleFxAdapter<FxS>; rest: PanelSection[] } {
  const groups: FxGroup<FxS>[] = [];
  const rest: PanelSection[] = [];
  for (const sec of p.sections) {
    if (sec.group !== 'effects' && sec.group !== 'motion') {
      rest.push(sec);
      continue;
    }
    const rows: FxRow<FxS>[] = [];
    const left: Ctl[] = [];
    for (const c of sec.items) {
      if (c.k === 'toggle') {
        const kids: FxCtl<FxS>[] = [];
        let ok = true;
        for (const it of c.children ?? []) {
          const x = toFx(it, p.spec);
          if (!x) ok = false;
          else kids.push(...x);
        }
        if (!ok) {
          left.push(c);
          continue;
        }
        const key = c.key;
        rows.push({ id: key, label: c.label, hint: c.hint, on: (s) => Boolean(s[key]), set: (_s, on) => ({ [key]: on }), main: kids.length ? kids : [{ t: 'note', text: c.hint ?? 'No settings of its own.' }] });
      } else if (c.k === 'seg' && c.options.some(([v]) => v === 'off') && c.options.length > 1) {
        const key = c.key;
        const first = c.options.find(([v]) => v !== 'off')![0];
        rows.push({
          id: key,
          label: c.label,
          on: (s) => s[key] !== 'off',
          set: (s, on) => ({ [key]: on ? (s[key] === 'off' ? first : s[key]) : 'off' }),
          main: [{ t: 'seg', key, label: c.label, options: c.options }],
        });
      } else left.push(c);
    }
    // what is left: a setting of one row (its key starts with the row's, e.g. underlineSize) joins that
    // row's settings, the others become the list's shared settings; only what the picker can't draw
    // stays in the section
    const more: FxCtl<FxS>[] = [];
    const keep: Ctl[] = [];
    if (rows.length)
      for (const c of left) {
        const x = toFx(c, p.spec);
        if (!x) {
          keep.push(c);
          continue;
        }
        for (const fc of x) {
          const owner = fc.key ? rows.find((r) => fc.key !== r.id && fc.key!.startsWith(r.id)) : undefined;
          if (owner) owner.main = [...(owner.main ?? []), fc];
          else more.push(fc);
        }
      }
    else keep.push(...left);
    if (rows.length) groups.push({ id: sec.testId, label: sec.title, mode: 'multi', rows, more: more.length ? more : undefined });
    if (keep.length) rest.push({ ...sec, items: keep });
  }
  const s = p.s;
  const adapter: StyleFxAdapter<FxS> = {
    styleId: p.style.animationStyle,
    field: p.field,
    read: () => s,
    defaultsOf: () => p.defaults as FxS,
    keywords: groups.flatMap((g) => g.rows.map((r) => r.label)).join(' '),
    thumbBase: () => ('wmShow' in s ? { wmShow: false } : {}),
    groups,
  };
  return { adapter, rest };
}

export const TypoEditPanel: React.FC<KitProps> = (p) => {
  const { s, spec } = p;
  const fx = React.useMemo(() => typoFxAdapter(p), [p.style[p.field], p.sections, p.field, p.spec, p.style.animationStyle]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (patch: Obj) => p.onUpdateStyle({ [p.field]: { ...s, ...patch } } as Partial<LyricStyleConfig>);
  const cur = paletteColors(p.palettes, s, p.paletteKeys, p.paletteKey);
  const draw = (c: Ctl, i: number): React.ReactNode => {
    switch (c.k) {
      case 'slider': {
        const sp = spec[c.key];
        if (!sp) return null;
        return <PSlider key={c.key} label={c.label} value={Number(s[c.key])} min={sp.min} max={sp.max} step={sp.step} unit={c.unit} digits={c.digits} onChange={(v) => set({ [c.key]: v })} />;
      }
      case 'toggle':
        return c.children && c.children.length ? (
          <PToggle key={c.key} label={c.label} hint={c.hint} checked={Boolean(s[c.key])} onChange={(v) => set({ [c.key]: v })}>
            <div className="space-y-3">{c.children.map(draw)}</div>
          </PToggle>
        ) : (
          <PToggle key={c.key} label={c.label} hint={c.hint} checked={Boolean(s[c.key])} onChange={(v) => set({ [c.key]: v })} />
        );
      case 'seg':
        return <PSeg<string> key={c.key} label={c.label} value={String(s[c.key])} options={c.options} onChange={(v) => set({ [c.key]: v })} />;
      case 'color': {
        const isPal = p.paletteKeys.includes(c.key as keyof TypoPalette & string);
        const v = isPal ? cur[c.key] : String(s[c.key]);
        return <PColor key={c.key} label={c.label} value={v} onChange={(nv) => (isPal ? set({ ...cur, [c.key]: nv, [p.paletteKey]: 'custom' }) : set({ [c.key]: nv }))} />;
      }
      case 'face':
        return (
          <FacePicker
            key={c.key}
            id={`${p.testId}-${c.key}`}
            label={c.label}
            value={String(s[c.key])}
            options={c.faces.map((f) => ({ id: f.id, label: f.label }))}
            userFonts={p.userFonts}
            onUploadFont={p.onUploadFont}
            onChange={(v) => set({ [c.key]: v })}
            hint={c.hint}
          />
        );
      case 'text':
        return (
          <label key={c.key} className="block space-y-1 text-[11px] text-[var(--text-muted)]">
            <span>{c.label}</span>
            <input
              type="text"
              value={String(s[c.key] ?? '')}
              maxLength={c.max ?? 40}
              onChange={(e) => set({ [c.key]: e.target.value })}
              className="w-full h-9 px-2.5 rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
            />
          </label>
        );
      case 'wm':
        return <WatermarkTextField key={c.key} value={String(s[c.key] ?? '')} creator={creatorHandle(p.style)} ariaLabel={`${p.label} watermark text`} maxLength={40} onChange={(v) => set({ [c.key]: v })} />;
      case 'hint':
        return (
          <p key={`h${i}`} className={panelHint}>
            {c.text}
          </p>
        );
      case 'grid':
        return (
          <div key={`g${i}`} className="grid grid-cols-2 gap-3">
            {c.items.map(draw)}
          </div>
        );
      case 'reroll':
        return (
          <button key={c.key} type="button" className={panelBtn} onClick={() => set({ [c.key]: Math.floor(Math.random() * 99999) })}>
            <Shuffle className="w-3 h-3" /> {c.label}
          </button>
        );
      case 'censor':
        return <CensorToggle key="censor" style={p.style} onUpdateStyle={p.onUpdateStyle} />;
    }
  };
  return (
    <div data-testid={p.testId} className="contents">
      <PSection group="colours" title={`Palettes (${p.palettes.length})`} testId={`${p.testId}-palettes`} keywords="palette colour combo background text accent">
        <PaletteGrid
          label={`${p.label} palettes`}
          items={[...p.palettes.map((x) => ({ id: x.id, label: x.label, a: x.bg, b: x.text, c: x.accent })), { id: 'custom', label: 'Custom', a: cur.bg ?? '#000000', b: cur.text ?? '#FFFFFF', c: cur.accent }]}
          value={String(s[p.paletteKey])}
          onPick={(id) => set({ [p.paletteKey]: id })}
        />
        <p className={panelHint}>Pick a palette, or change any colour below to make your own (Custom).</p>
      </PSection>
      {fx.adapter.groups.length > 0 && <StyleFxSection adapter={fx.adapter} style={p.style} onUpdateStyle={p.onUpdateStyle} testId={`${p.testId}-fx`} />}
      {fx.rest.map((sec) => (
        <PSection key={sec.testId} group={sec.group} title={sec.title} order={sec.order} testId={sec.testId} keywords={sec.keywords}>
          {sec.items.map(draw)}
        </PSection>
      ))}
      <PSection group="advanced" title="Reset look" testId={`${p.testId}-reset`} keywords="reset reference default">
        <button type="button" className={panelBtn} onClick={() => set({ ...p.defaults, wmText: s.wmText, seed: s.seed })}>
          <RotateCcw className="w-3 h-3" /> Reset everything to the reference look
        </button>
      </PSection>
    </div>
  );
};

export default TypoEditPanel;
