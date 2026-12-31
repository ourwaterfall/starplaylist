/**
 * The effect picker for every style (utils/styleFx/*, components/StyleFxSection.tsx):
 *  - adapter coverage: every listed effect has a thumbnail (a preview patch that shows it on) and a
 *    settings mapping (essentials / Advanced controls whose keys are real settings of that style);
 *  - a preview is never persisted or exported;
 *  - loading a style's default preset changes no setting, and its panel mounts every effect control
 *    (hidden sheets stay mounted, so the settings search still finds them).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { LyricAnimationStyle, LyricStyleConfig } from '../types/studio';
import { presetDefaults } from './styleSettings';
import { STYLE_FX_ADAPTERS } from './styleFx/registry';
import { fxCtlPatch, fxOwnedKeys, fxPreviewSettings, fxPreviewStylePatch, type FxCtl, type FxSettings, type StyleFxAdapter } from './styleFx/types';
import { STYLE_FX_SCOPE, mergeStylePatch, styleFxPreviewApplies, styleWithFxPreview } from './styleFx/preview';
import { fxThumbRenderer, fxThumbStyle, fxSampleTime, FX_SAMPLE_LOOP_SEC } from './styleFx/thumb';
import { startLivePreview, stopLivePreview } from './livePreview';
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
import { KennPanel } from '../components/KennPanel';
import { NatlusPanel } from '../components/NatlusPanel';
import { EvxPanel } from '../components/EvxPanel';
import { Evx2Panel } from '../components/Evx2Panel';
import { RincvzV1Panel } from '../components/RincvzV1Panel';
import { EzretV1Panel } from '../components/EzretV1Panel';
import { SirErokV1Panel } from '../components/SirErokV1Panel';
import { SirErokV2Panel } from '../components/SirErokV2Panel';
import { IlhamV3Panel } from '../components/IlhamV3Panel';
import { IlhamV5Panel } from '../components/IlhamV5Panel';
import { Ourplaylist3Panel } from '../components/Ourplaylist3Panel';
import { Ourplaylist4Panel } from '../components/Ourplaylist4Panel';
import { Thunder2Panel } from '../components/Thunder2Panel';
import { Thunder1Panel } from '../components/Thunder1Panel';
import { Riri3Panel } from '../components/Riri3Panel';
import { VibeyV1Panel } from '../components/VibeyV1Panel';
import { OurplaylistPanel } from '../components/OurplaylistPanel';
import { PrimoPanel } from '../components/PrimoPanel';
import { TypographyEditV1Panel } from '../components/TypographyEditV1Panel';
import { TypographyEditV2Panel } from '../components/TypographyEditV2Panel';
import { TypographyEditV3Panel } from '../components/TypographyEditV3Panel';
import { TypographyEditV4Panel } from '../components/TypographyEditV4Panel';
import { TypographyEditV5Panel } from '../components/TypographyEditV5Panel';
import { LegacyStyleFxPanel } from '../components/LegacyStyleFxPanel';

type AnyAdapter = StyleFxAdapter<FxSettings>;
const TYPO: Array<[LyricAnimationStyle, keyof LyricStyleConfig, typeof TYPO1, Record<string, { min: number; max: number; step: number }>, (s: LyricStyleConfig) => unknown, Record<string, unknown>]> = [
  ['typography-edit-v1', 'typographyEditV1', TYPO1, TYPO_V1_SPEC, typographyEditV1Settings, TYPO_V1_DEFAULTS as unknown as Record<string, unknown>],
  ['typography-edit-v2', 'typographyEditV2', TYPO2, TYPO_V2_SPEC, typographyEditV2Settings, TYPO_V2_DEFAULTS as unknown as Record<string, unknown>],
  ['typography-edit-v3', 'typographyEditV3', TYPO3, TYPO_V3_SPEC, typographyEditV3Settings, TYPO_V3_DEFAULTS as unknown as Record<string, unknown>],
  ['typography-edit-v4', 'typographyEditV4', TYPO4, TYPO_V4_SPEC, typographyEditV4Settings, TYPO_V4_DEFAULTS as unknown as Record<string, unknown>],
  ['typography-edit-v5', 'typographyEditV5', TYPO5, TYPO_V5_SPEC, typographyEditV5Settings, TYPO_V5_DEFAULTS as unknown as Record<string, unknown>],
];

/** Every converted style's adapter, with its default style. */
function allAdapters(): Array<{ a: AnyAdapter; style: LyricStyleConfig }> {
  const out: Array<{ a: AnyAdapter; style: LyricStyleConfig }> = STYLE_FX_ADAPTERS.map((a) => ({ a: a as AnyAdapter, style: presetDefaults(a.styleId) }));
  for (const [id, field, sections, spec, read, defaults] of TYPO) {
    const style = presetDefaults(id);
    out.push({ a: typoFxAdapter({ field, s: read(style) as Record<string, unknown>, spec, sections, style, defaults }).adapter as AnyAdapter, style });
  }
  return out;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const PANELS: Record<string, React.ComponentType<any>> = {
  'kenn-v1': KennPanel,
  'natlusmd-v1': NatlusPanel,
  'evxlyrics-v1': EvxPanel,
  'evxlyrics-v2': Evx2Panel,
  'rincvz-v1': RincvzV1Panel,
  'ezret-v1': EzretV1Panel,
  'sir-erok-v1': SirErokV1Panel,
  'sir-erok-v2': SirErokV2Panel,
  'ilham-v3': IlhamV3Panel,
  'ilham-v5': IlhamV5Panel,
  'ourplaylist-v3': Ourplaylist3Panel,
  'ourplaylist-v4': Ourplaylist4Panel,
  'thunderclouds-v2': Thunder2Panel,
  'thunderclouds-v1': Thunder1Panel,
  'riri-v3': Riri3Panel,
  'vibey-v1': VibeyV1Panel,
  'ourplaylist-v1': OurplaylistPanel,
  'primo-v1': PrimoPanel,
  'typography-edit-v1': TypographyEditV1Panel,
  'typography-edit-v2': TypographyEditV2Panel,
  'typography-edit-v3': TypographyEditV3Panel,
  'typography-edit-v4': TypographyEditV4Panel,
  'typography-edit-v5': TypographyEditV5Panel,
  // 2026-12-27: effects that were loose boxes in the Style tab (drawn inside LyricsInspector)
  editorial: LegacyStyleFxPanel,
  'kinetic-flip': LegacyStyleFxPanel,
  'boxed-narrow': LegacyStyleFxPanel,
  'ilham-v1': LegacyStyleFxPanel,
  'ilham-v1-glow': LegacyStyleFxPanel,
  'ilham-v2': LegacyStyleFxPanel,
  'riri-v1': LegacyStyleFxPanel,
  'riri-v2': LegacyStyleFxPanel,
  'riri-v4': LegacyStyleFxPanel,
};

const ctlsOf = (a: AnyAdapter): FxCtl[] => [...(a.more ?? []), ...a.groups.flatMap((g) => [...(g.more ?? []), ...g.rows.flatMap((r) => [...(r.main ?? []), ...(r.more ?? [])])])];

test('effect picker: 32 styles are converted (rain lyrics v1 and ourplaylist v2 keep their own pickers)', () => {
  const ids = allAdapters().map((x) => x.a.styleId);
  assert.equal(new Set(ids).size, ids.length, 'one adapter per style');
  assert.equal(ids.length, 32);
  assert.ok(!ids.includes('rain-lyrics-v1') && !ids.includes('ourplaylist-v2'));
  for (const id of ids) assert.ok(PANELS[id], `${id} has its panel in this test`);
});

test('adapter coverage: every effect has a thumbnail (its preview shows it on) and a settings mapping', () => {
  for (const { a, style } of allAdapters()) {
    const s = a.read(style);
    assert.ok(a.groups.length > 0, `${a.styleId}: no effects`);
    for (const g of a.groups) {
      assert.ok(g.rows.length > 0, `${a.styleId}/${g.id}: empty list`);
      const ids = g.rows.map((r) => r.id);
      assert.equal(new Set(ids).size, ids.length, `${a.styleId}/${g.id}: duplicate row ids`);
      for (const r of g.rows) {
        const where = `${a.styleId}/${g.id}/${r.id}`;
        // thumbnail: the preview patch draws the style with this effect on (and, in a mix, alone)
        const ps = fxPreviewSettings(a, g, r, s);
        assert.ok(r.on(ps), `${where}: not on in its own preview`);
        const patch = fxPreviewStylePatch(a, g, r, style);
        assert.ok(Object.keys(patch).length > 0, `${where}: empty preview patch`);
        assert.equal(typeof fxThumbRenderer(style, patch), 'function', `${where}: no thumbnail renderer`);
        // settings mapping: essentials or Advanced (a note counts for an effect with nothing to tune)
        // (a pick-one row is itself the setting: its hint shows when picked; the list's shared settings sit under it)
        if (g.mode === 'multi') assert.ok((r.main?.length ?? 0) + (r.more?.length ?? 0) > 0, `${where}: no settings`);
        // the switch writes the setting back and forth
        if (g.mode === 'multi') {
          const off = { ...s, ...r.set(s, false) };
          assert.equal(r.on(off), false, `${where}: switch off`);
          assert.equal(r.on({ ...off, ...r.set(off, true) }), true, `${where}: switch on`);
        } else assert.equal(r.on({ ...s, ...r.set(s, true) }), true, `${where}: pick`);
      }
    }
    // every control writes a real setting of this style
    for (const c of ctlsOf(a)) {
      if (!c.key) continue;
      const has = c.top ? c.key in (style as object) || c.key === 'textCase' : c.key in s;
      assert.ok(has, `${a.styleId}: control "${c.label}" writes unknown key ${c.key}`);
      const p = fxCtlPatch(a, style, c, (s as FxSettings)[c.key]);
      if (a.field) assert.deepEqual(Object.keys(p), [a.field], `${a.styleId}: ${c.key} writes outside its settings`);
    }
    assert.ok(fxOwnedKeys(a).length > 0, `${a.styleId}: owns no settings`);
  }
});

test('effect picker: rows and controls carry no duplicate labels inside one style (search finds one control)', () => {
  for (const { a } of allAdapters()) {
    const seen = new Map<string, number>();
    for (const c of ctlsOf(a)) {
      if (c.t === 'note' || !c.label) continue;
      // the same key may show under two conditions (one at a time); otherwise a label is one control
      const k = `${c.label}|${c.key}`;
      seen.set(k, (seen.get(k) ?? 0) + (c.when ? 0 : 1));
    }
    for (const [k, n] of seen) assert.ok(n <= 1, `${a.styleId}: "${k}" twice`);
  }
});

test('preview: applied to live-player frames only, never exported, never saved', () => {
  const style = presetDefaults('kenn-v1');
  const before = JSON.stringify(style);
  startLivePreview(STYLE_FX_SCOPE, 'giant:echo', { styleId: 'kenn-v1', patch: { kenn: { ...(style.kenn as object), echo: false, giantChance: 100 } } as Partial<LyricStyleConfig> });
  const live = styleWithFxPreview(style, { livePreview: true, renderQuality: 'preview' });
  assert.notEqual(live, style);
  assert.equal((live.kenn as { giantChance: number }).giantChance, 100);
  assert.equal(styleWithFxPreview(style, { livePreview: true, renderQuality: 'preview' }), live, 'the same object every frame of one preview');
  assert.equal(styleWithFxPreview(style, { livePreview: true, renderQuality: 'export' }), style, 'an export never applies it');
  assert.equal(styleWithFxPreview(style, { renderQuality: 'preview' }), style, 'other renders (library cards, thumbnails) never apply it');
  assert.equal(styleWithFxPreview(presetDefaults('natlusmd-v1'), { livePreview: true }).animationStyle, 'natlusmd-v1');
  const nat = presetDefaults('natlusmd-v1');
  assert.equal(styleWithFxPreview(nat, { livePreview: true }), nat, 'another style ignores it');
  assert.equal(styleFxPreviewApplies({ livePreview: true, renderQuality: 'export' }), false);
  assert.equal(JSON.stringify(style), before, 'the saved style is untouched');
  stopLivePreview();
  assert.equal(styleWithFxPreview(style, { livePreview: true }), style, 'stopped: nothing left over');
  // every frame (motion blur sub-frames too) reads it only for the live player, not while exporting
  const src = fs.readFileSync('src/utils/canvasRenderer.ts', 'utf8');
  assert.match(src, /function renderStyleFrame\(opts: RenderFrameOptions\) \{[\s\S]{0,200}if \(opts\.livePreview && opts\.renderQuality !== 'export'\) opts = \{ \.\.\.opts, style: styleWithFxPreview\(opts\.style, opts\) \};/);
});

test('thumbnails: the sample loops, and the heavy shared post effects are left out of a thumbnail', () => {
  assert.equal(fxSampleTime(0), 0);
  assert.ok(Math.abs(fxSampleTime(FX_SAMPLE_LOOP_SEC * 1000 + 250) - 0.25) < 1e-9);
  const base = { ...presetDefaults('kenn-v1'), motionBlur: { enabled: true }, deepGlow: { enabled: true }, raindrops: { enabled: true }, fractalWarpEnabled: true } as unknown as LyricStyleConfig;
  const t = fxThumbStyle(base, { kenn: { echo: false } } as never) as unknown as Record<string, { enabled?: boolean } | boolean>;
  for (const k of ['motionBlur', 'deepGlow', 'raindrops', 'tiktokWm']) assert.equal((t[k] as { enabled: boolean }).enabled, false, k);
  assert.equal(t.fractalWarpEnabled, false);
  assert.equal((base.motionBlur as { enabled: boolean }).enabled, true, 'the project style is untouched');
  assert.deepEqual(mergeStylePatch(base, { kenn: { echo: false } } as never).kenn, { ...(base.kenn as object), echo: false }, 'nested settings are merged, not replaced');
});

test('loading each style\'s default preset changes no setting; its panel mounts every effect control', () => {
  for (const { a, style } of allAdapters()) {
    const calls: unknown[] = [];
    const before = JSON.stringify(style);
    const Panel = PANELS[a.styleId];
    const html = renderToStaticMarkup(React.createElement(Panel, { style, userFonts: [], onUploadFont: () => undefined, onUpdateStyle: (p: Partial<LyricStyleConfig>) => calls.push(p) } as never));
    assert.equal(calls.length, 0, `${a.styleId}: wrote settings on load`);
    assert.equal(JSON.stringify(style), before, `${a.styleId}: style mutated`);
    // normalising the defaults is a no-op (no migration that alters looks)
    if (a.field) assert.deepEqual(a.read({ ...style, [a.field]: a.read(style) } as LyricStyleConfig), a.read(style), `${a.styleId}: settings change on a reload`);
    for (const g of a.groups) for (const r of g.rows) assert.ok(html.includes(`-row-${r.id}"`), `${a.styleId}: row ${r.id} missing`);
    const s = a.read(style);
    for (const c of ctlsOf(a)) {
      if (c.t === 'note' || !c.label || (c.when && !c.when(s, style))) continue;
      const lbl = c.label.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
      assert.ok(html.includes(lbl), `${a.styleId}: control "${c.label}" not mounted (search could not find it)`);
    }
  }
});
