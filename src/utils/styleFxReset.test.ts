/**
 * Whole-effect reset (utils/styleFx/reset.ts): one Reset per picker row puts that effect's on / off
 * state and ALL of its own settings back to the active style's defaults, and touches nothing else.
 * Checked over every adapter (all 32 styles, every row), plus the exact Sir Erok v2 scenario and a
 * single-mode (pick-one) list.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { LyricAnimationStyle, LyricStyleConfig } from '../types/studio';
import { presetDefaults } from './styleSettings';
import { STYLE_FX_ADAPTERS } from './styleFx/registry';
import { fxCtlPatch, fxCtlValue, type FxCtl, type FxGroup, type FxRow, type FxSettings, type StyleFxAdapter } from './styleFx/types';
import { fxRowIsDefault, resetFxRowPatch } from './styleFx/reset';
import { typoFxAdapter } from '../components/TypoEditPanelKit';
import { SECTIONS as TYPO1 } from '../components/TypographyEditV1Panel';
import { SECTIONS as TYPO2 } from '../components/TypographyEditV2Panel';
import { SECTIONS as TYPO3 } from '../components/TypographyEditV3Panel';
import { SECTIONS as TYPO4 } from '../components/TypographyEditV4Panel';
import { SECTIONS as TYPO5 } from '../components/TypographyEditV5Panel';
import { TYPO_V1_DEFAULTS, TYPO_V1_SPEC, typographyEditV1Settings } from './typographyEditV1Style';
import { TYPO_V2_DEFAULTS, TYPO_V2_SPEC, typographyEditV2Settings } from './typographyEditV2Style';
import { TYPO_V3_DEFAULTS, TYPO_V3_SPEC, typographyEditV3Settings } from './typographyEditV3Style';
import { TYPO_V4_DEFAULTS, TYPO_V4_SPEC, typographyEditV4Settings } from './typographyEditV4Style';
import { TYPO_V5_DEFAULTS, TYPO_V5_SPEC, typographyEditV5Settings } from './typographyEditV5Style';
import { EffectPicker, type PickerRow } from '../components/EffectPicker';
import { StyleFxSection } from '../components/StyleFxSection';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAdapter = StyleFxAdapter<any>;
type Style = LyricStyleConfig;
type Obj = Record<string, unknown>;

const TYPO: Array<[LyricAnimationStyle, keyof LyricStyleConfig, typeof TYPO1, Record<string, { min: number; max: number; step: number }>, (s: LyricStyleConfig) => unknown, Obj]> = [
  ['typography-edit-v1', 'typographyEditV1', TYPO1, TYPO_V1_SPEC, typographyEditV1Settings, TYPO_V1_DEFAULTS as unknown as Obj],
  ['typography-edit-v2', 'typographyEditV2', TYPO2, TYPO_V2_SPEC, typographyEditV2Settings, TYPO_V2_DEFAULTS as unknown as Obj],
  ['typography-edit-v3', 'typographyEditV3', TYPO3, TYPO_V3_SPEC, typographyEditV3Settings, TYPO_V3_DEFAULTS as unknown as Obj],
  ['typography-edit-v4', 'typographyEditV4', TYPO4, TYPO_V4_SPEC, typographyEditV4Settings, TYPO_V4_DEFAULTS as unknown as Obj],
  ['typography-edit-v5', 'typographyEditV5', TYPO5, TYPO_V5_SPEC, typographyEditV5Settings, TYPO_V5_DEFAULTS as unknown as Obj],
];

type Entry = { a: AnyAdapter; style: Style; make: (style: Style) => AnyAdapter };

function allAdapters(): Entry[] {
  const out: Entry[] = STYLE_FX_ADAPTERS.map((a) => ({ a: a as AnyAdapter, style: presetDefaults(a.styleId), make: () => a as AnyAdapter }));
  for (const [id, field, sections, spec, read, defaults] of TYPO) {
    const style = presetDefaults(id);
    const make = (st: Style) => typoFxAdapter({ field, s: read(st) as Obj, spec, sections, style: st, defaults }).adapter as AnyAdapter;
    out.push({ a: make(style), style, make });
  }
  return out;
}

function applyPatch(a: AnyAdapter, style: Style, patch: Partial<Style>): Style {
  if (!a.field) return { ...style, ...patch } as Style;
  return { ...style, [a.field]: { ...a.read(style), ...patch } } as Style;
}

function ctls(r: FxRow): Array<Exclude<FxCtl, { t: 'note' }>> {
  return [...(r.main ?? []), ...(r.more ?? [])].filter((c): c is Exclude<FxCtl, { t: 'note' }> => c.t !== 'note' && !!c.key);
}

function ctlValue(a: AnyAdapter, style: Style, c: Exclude<FxCtl, { t: 'note' }>): unknown {
  return fxCtlValue(a.read(style), style, c);
}

/** A value clearly different from the control's current value (within its own options / range). */
function otherValue(c: Exclude<FxCtl, { t: 'note' }>, cur: unknown): unknown {
  switch (c.t) {
    case 'slider': {
      const n = Number(cur ?? 0);
      return Math.abs(n - c.min) > 1e-9 ? c.min : c.max;
    }
    case 'toggle':
      return !cur;
    case 'seg':
    case 'select': {
      const pick = c.options.find(([id]) => id !== String(cur)) ?? c.options[0];
      return c.t === 'seg' && c.num ? Number(pick[0]) : pick[0];
    }
    case 'color':
      return String(cur).toLowerCase() === '#123456' ? '#654321' : '#123456';
    case 'text':
      return `${String(cur ?? '')}x`;
  }
}

/** A style with every setting of one row changed to a non-default value. */
function dirtyRow(mk: (style: Style) => AnyAdapter, style: Style, r: FxRow): Style {
  let out = style;
  for (const c of ctls(r)) {
    const a = mk(out);
    const v = otherValue(c, ctlValue(a, out, c));
    out = { ...out, ...fxCtlPatch(a, out, c, v) } as Style;
  }
  return out;
}

/** The style with the row's on / off state moved away from the default (if it can be). */
function dirtyState(a: AnyAdapter, g: FxGroup, style: Style, r: FxRow, defStyle: Style): Style {
  const s = a.read(style);
  if (g.mode === 'multi') {
    const defOn = r.on(a.read(defStyle));
    return r.on(s) === defOn ? applyPatch(a, style, r.set(s, !defOn)) : style;
  }
  // pick-one list: pick some row other than the default one
  const defPicked = g.rows.find((x) => x.on(a.read(defStyle)));
  const curPicked = g.rows.find((x) => x.on(s));
  if (curPicked !== defPicked) return style;
  const target = g.rows.find((x) => x !== defPicked);
  if (!target) return style;
  return applyPatch(a, style, target.set(s, true));
}

/** Every setting a row owns equals the default row's value. */
function assertRowAtDefault(a: AnyAdapter, r: FxRow, style: Style, defStyle: Style, label: string): void {
  const s = a.read(style);
  const ds = a.read(defStyle);
  assert.equal(r.on(s), r.on(ds), `${label}: on / off state is default`);
  for (const k of new Set([...Object.keys(r.set(s, true)), ...Object.keys(r.set(s, false))])) {
    assert.deepEqual(s[k], ds[k], `${label}: state key ${k} is default`);
  }
  for (const c of ctls(r)) {
    const label2 = `${label}: ${c.key} (${c.label})`;
    const v = ctlValue(a, style, c);
    const dv = ctlValue(a, defStyle, c);
    assert.deepEqual(v, dv, label2);
  }
}

/** Every setting of every OTHER row is unchanged. */
function assertOtherRowsUnchanged(a: AnyAdapter, g: FxGroup, r: FxRow, before: Style, after: Style, label: string): void {
  const ownKeys = new Set(ctls(r).map((c) => c.key));
  for (const o of g.rows) {
    if (o === r) continue;
    for (const c of ctls(o)) {
      // a setting two rows of the same list share (e.g. editorial's line fade-out) belongs to the reset row too
      if (ownKeys.has(c.key)) continue;
      assert.deepEqual(ctlValue(a, after, c), ctlValue(a, before, c), `${label}: other row ${o.id} setting ${c.key} unchanged`);
    }
    if (g.mode === 'multi') assert.equal(o.on(a.read(after)), o.on(a.read(before)), `${label}: other row ${o.id} on/off unchanged`);
  }
}

test('whole-effect reset: every adapter row starts at default and resets to {}', () => {
  const all = allAdapters();
  assert.ok(all.length >= 32);
  for (const { a, style } of all) {
    for (const g of a.groups) {
      for (const r of g.rows) {
        const label = `${a.styleId}/${g.id}/${r.id}`;
        assert.equal(fxRowIsDefault(a, g, r, style), true, `${label}: default style row is at default`);
        assert.deepEqual(resetFxRowPatch(a, g, r, style), {}, `${label}: default reset is an empty patch`);
      }
    }
  }
});

test('whole-effect reset: every adapter row resets all its own settings and state, nothing else', () => {
  const all = allAdapters();
  for (const { a: base, style, make } of all) {
    for (const g of base.groups) {
      for (const r of g.rows) {
        const label = `${base.styleId}/${g.id}/${r.id}`;
        let dirty = dirtyRow(make, style, r);
        dirty = dirtyState(make(dirty), g, dirty, r, style);
        if (JSON.stringify(dirty) === JSON.stringify(style)) continue;
        const a = make(dirty);
        assert.equal(fxRowIsDefault(a, g, r, dirty), false, `${label}: dirty row is not at default`);
        const patch = resetFxRowPatch(a, g, r, dirty);
        assert.ok(Object.keys(patch).length > 0, `${label}: dirty row has a reset patch`);
        const after = { ...dirty, ...patch } as Style;
        const aAfter = make(after);
        assertRowAtDefault(aAfter, r, after, style, label);
        assertOtherRowsUnchanged(aAfter, g, r, dirty, after, label);
        assert.equal(fxRowIsDefault(aAfter, g, r, after), true, `${label}: at default after reset`);
        assert.deepEqual(resetFxRowPatch(aAfter, g, r, after), {}, `${label}: resetting again changes nothing`);
      }
    }
  }
});

test('whole-effect reset: Sir Erok v2 Auto text stretch reset leaves Handle off', () => {
  const a = STYLE_FX_ADAPTERS.find((x) => x.styleId === 'sir-erok-v2') as AnyAdapter;
  const style = presetDefaults('sir-erok-v2');
  const g = a.groups.find((x) => x.rows.some((r) => r.id === 'stretch'))!;
  const stretch = g.rows.find((r) => r.id === 'stretch')!;
  const handleGroup = a.groups.find((x) => x.rows.some((r) => r.id === 'handle'))!;
  const handle = handleGroup.rows.find((r) => r.id === 'handle')!;
  let dirty = style;
  // change Intensity, Speed and Stretches, then turn Handle off
  for (const [key, value] of [['stretchIntensity', 80], ['stretchSpeed', 40], ['stretchScope', 'word']] as const) {
    const c = ctls(stretch).find((x) => x.key === key)!;
    dirty = { ...dirty, ...fxCtlPatch(a, dirty, c, value) } as Style;
  }
  dirty = applyPatch(a, dirty, handle.set(a.read(dirty), false));
  assert.equal(handle.on(a.read(dirty)), false, 'handle is off before reset');
  assert.equal(fxRowIsDefault(a, g, stretch, dirty), false, 'stretch is dirty');
  assert.equal(fxRowIsDefault(a, handleGroup, handle, dirty), false, 'handle is dirty');

  const after = { ...dirty, ...resetFxRowPatch(a, g, stretch, dirty) } as Style;
  assert.equal(stretch.on(a.read(after)), true, 'Auto text stretch is back on');
  assert.equal(a.read(after).stretchIntensity, a.read(style).stretchIntensity, 'Intensity back to default');
  assert.equal(a.read(after).stretchSpeed, a.read(style).stretchSpeed, 'Speed back to default');
  assert.equal(a.read(after).stretchScope, a.read(style).stretchScope, 'Stretches back to default');
  assert.equal(handle.on(a.read(after)), false, 'Handle stays off');
  assert.equal(fxRowIsDefault(a, g, stretch, after), true, 'stretch is at default');
  assert.equal(fxRowIsDefault(a, handleGroup, handle, after), false, 'handle is still dirty');
});

test('whole-effect reset: pick-one list picks its default row again', () => {
  const a = STYLE_FX_ADAPTERS.find((x) => x.styleId === 'ilham-v5') as AnyAdapter;
  const style = presetDefaults('ilham-v5');
  const g = a.groups.find((x) => x.mode === 'single')!;
  const defRow = g.rows.find((r) => r.on(a.read(style)))!;
  const other = g.rows.find((r) => r !== defRow)!;
  // pick another row and change one of its settings
  let dirty = applyPatch(a, style, other.set(a.read(style), true));
  const c = ctls(other)[0];
  if (c) dirty = { ...dirty, ...fxCtlPatch(a, dirty, c, otherValue(c, ctlValue(a, dirty, c))) } as Style;
  assert.equal(other.on(a.read(dirty)), true, 'other row is picked');
  const after = { ...dirty, ...resetFxRowPatch(a, g, other, dirty) } as Style;
  assert.equal(defRow.on(a.read(after)), true, 'default row is picked again');
  assert.equal(other.on(a.read(after)), false, 'other row is unpicked');
  assertRowAtDefault(a, other, after, style, 'ilham-v5 single row');
  assert.equal(fxRowIsDefault(a, g, other, after), true, 'single row at default');
});

test('whole-effect reset: picker shows Reset only on a dirty row with a unique label and test id', () => {
  const a = STYLE_FX_ADAPTERS.find((x) => x.styleId === 'sir-erok-v2') as AnyAdapter;
  const style = presetDefaults('sir-erok-v2');
  const g = a.groups.find((x) => x.rows.some((r) => r.id === 'stretch'))!;
  const stretch = g.rows.find((r) => r.id === 'stretch')!;
  const c = ctls(stretch).find((x) => x.key === 'stretchIntensity')!;
  const dirty = { ...style, ...fxCtlPatch(a, style, c, 80) } as Style;
  let patches: Array<Partial<Style>> = [];
  const render = (s: Style) =>
    renderToStaticMarkup(
      React.createElement(StyleFxSection, {
        adapter: a,
        style: s,
        onUpdateStyle: (p: Partial<Style>) => patches.push(p),
        testId: 'fx',
      })
    );
  const clean = render(style);
  assert.ok(!clean.includes('data-testid="fx-reset-stretch"'), 'no Reset on a default row');
  assert.ok(!clean.includes('Reset Auto text stretch effect to default'), 'no Reset label on a default row');
  const dirtyHtml = render(dirty);
  assert.ok(dirtyHtml.includes('data-testid="fx-reset-stretch"'), 'Reset shown on the dirty row');
  assert.ok(dirtyHtml.includes('aria-label="Reset Auto text stretch effect to default"'), 'Reset has an accessible label');
  // only the dirty row has a reset button
  const resets = dirtyHtml.match(/data-testid="fx-reset-[^"]+"/g) ?? [];
  assert.deepEqual(resets, ['data-testid="fx-reset-stretch"'], 'only the changed effect shows Reset');
  // clicking it applies the reset patch (simulate the row's onReset handler)
  patches = [];
  const rows: PickerRow[] = [
    {
      id: 'stretch',
      label: 'Auto text stretch',
      on: true,
      canReset: !fxRowIsDefault(a, g, stretch, dirty),
      onReset: () => patches.push(resetFxRowPatch(a, g, stretch, dirty)),
    },
  ];
  const picker = renderToStaticMarkup(
    React.createElement(EffectPicker, { label: 'Effects', testId: 'fx', mode: 'multi', rows, onToggle: () => {}, thumb: { w: 64, h: 36 } })
  );
  assert.ok(picker.includes('data-testid="fx-reset-stretch"'));
  // the handler itself produces the reset patch
  rows[0].onReset!();
  assert.equal(patches.length, 1);
  const after = { ...dirty, ...patches[0] } as Style;
  assert.equal(fxRowIsDefault(a, g, stretch, after), true, 'reset patch puts the row at default');
});
