/**
 * Every setting of every style is reachable from its Style-tab panel: each key of the style's own
 * nested settings and each top-level key its renderer reads has a control that writes it (or is
 * listed as internal with a reason in settingsCoverage.ts).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NESTED_SETTINGS, TOP_LEVEL_FAMILIES, TOP_LEVEL_INTERNAL } from './settingsCoverage';
import { ANIMATION_STYLES } from './presets';
import { EVX_DEFAULTS } from '../utils/evxStyle';
import { EVX2_DEFAULTS } from '../utils/evx2Style';
import { KENN_DEFAULTS } from '../utils/kennStyle';
import { NATLUS_DEFAULTS } from '../utils/natlusStyle';
import { OP2_DEFAULTS } from '../utils/ourplaylist2Style';
import { OURPLAYLIST_DEFAULTS } from '../utils/ourplaylistStyle';
import { PRIMO_DEFAULTS } from '../utils/primoStyle';
import { RIRI3_DEFAULTS } from '../utils/riri3Style';
import { VIBEY_V1_DEFAULTS } from '../utils/vibeyV1Style';
import { RINCVZ_V1_DEFAULTS } from '../utils/rincvzV1Style';
import { EZRET_V1_DEFAULTS } from '../utils/ezretV1Style';
import { SIR_EROK_V1_DEFAULTS } from '../utils/sirErokV1Style';
import { SIR_EROK_V2_DEFAULTS } from '../utils/sirErokV2Style';
import { RAIN_LYRICS_V1_DEFAULTS } from '../utils/rainLyricsV1Style';
import { RIRI_DEFAULTS } from '../utils/ririStyle';
import { THUNDER1_DEFAULTS } from '../utils/thunder1Style';
import { THUNDER2_DEFAULTS } from '../utils/thunder2Style';
import { ILHAM_V1_GLOW_DEFAULTS, ILHAM_V2_DEFAULTS, ILHAM_V2_NEW_DEFAULTS, RIRI_V2_DEFAULTS } from '../utils/ilhamFx';
import { FRACTAL_RIDGES_DEFAULTS } from '../utils/fractalRidges';
import { DEEP_GLOW_DEFAULTS } from '../utils/deepGlow';
import { WORD_FINISHER_DEFAULTS } from '../utils/wordFinisher';
import { RAINDROP_DEFAULTS } from '../utils/raindrops';
import { GALAXY_DEFAULTS } from '../utils/galaxy';
import { TIKTOK_WM_DEFAULTS } from '../utils/tiktokWatermark';
import { ILHAM_V3_DEFAULTS } from '../utils/ilhamV3Style';
import { ILHAM_V5_DEFAULTS } from '../utils/ilhamV5Style';
import { OURPLAYLIST3_DEFAULTS } from '../utils/ourplaylist3Style';
import { OURPLAYLIST4_DEFAULTS } from '../utils/ourplaylist4Style';
import { MOTION_BLUR_DEFAULTS } from '../utils/motionBlur';
import { BEAT_INVERT_DEFAULTS } from '../utils/beatInvert';
import { TYPO_V1_DEFAULTS } from '../utils/typographyEditV1Style';
import { TYPO_V2_DEFAULTS } from '../utils/typographyEditV2Style';
import { TYPO_V3_DEFAULTS } from '../utils/typographyEditV3Style';
import { TYPO_V4_DEFAULTS } from '../utils/typographyEditV4Style';
import { TYPO_V5_DEFAULTS } from '../utils/typographyEditV5Style';
import { FRACTAL_WARP_V2_DEFAULTS } from '../utils/fractalWarpV2';

const read = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

/** A control writes `key` when the source has `key:` (a patch) or `'key'` (a key-driven helper). */
function writes(src: string, key: string): boolean {
  return new RegExp(`\\b${key}\\s*:`).test(src) || src.includes(`'${key}'`) || src.includes(`"${key}"`);
}

const DEFAULTS: Record<string, object> = {
  kenn: KENN_DEFAULTS,
  natlus: NATLUS_DEFAULTS,
  evx: EVX_DEFAULTS,
  evx2: EVX2_DEFAULTS,
  ourplaylist: OURPLAYLIST_DEFAULTS,
  ourplaylist2: OP2_DEFAULTS,
  primo: PRIMO_DEFAULTS,
  riri3: RIRI3_DEFAULTS,
  vibeyV1: VIBEY_V1_DEFAULTS,
  rincvzV1: RINCVZ_V1_DEFAULTS,
  ezretV1: EZRET_V1_DEFAULTS,
  sirErokV1: SIR_EROK_V1_DEFAULTS,
  sirErokV2: SIR_EROK_V2_DEFAULTS,
  rainLyricsV1: RAIN_LYRICS_V1_DEFAULTS,
  ilhamV3: ILHAM_V3_DEFAULTS,
  ilhamV5: ILHAM_V5_DEFAULTS,
  ourplaylist3: OURPLAYLIST3_DEFAULTS,
  ourplaylist4: OURPLAYLIST4_DEFAULTS,
  typographyEditV1: TYPO_V1_DEFAULTS,
  typographyEditV2: TYPO_V2_DEFAULTS,
  typographyEditV3: TYPO_V3_DEFAULTS,
  typographyEditV4: TYPO_V4_DEFAULTS,
  typographyEditV5: TYPO_V5_DEFAULTS,
  riri: RIRI_DEFAULTS,
  thunder1: THUNDER1_DEFAULTS,
  thunder2: THUNDER2_DEFAULTS,
  ilhamFx: { ...ILHAM_V1_GLOW_DEFAULTS, ...ILHAM_V2_DEFAULTS, ...ILHAM_V2_NEW_DEFAULTS, ...RIRI_V2_DEFAULTS },
  'ilhamFx.fractal': FRACTAL_RIDGES_DEFAULTS,
  deepGlow: DEEP_GLOW_DEFAULTS,
  finisher: WORD_FINISHER_DEFAULTS,
  raindrops: RAINDROP_DEFAULTS,
  galaxy: GALAXY_DEFAULTS,
  tiktokWm: TIKTOK_WM_DEFAULTS,
  motionBlur: MOTION_BLUR_DEFAULTS,
  beatInvert: BEAT_INVERT_DEFAULTS,
  fractalWarpV2: FRACTAL_WARP_V2_DEFAULTS,
};

function styleConfigKeys(): Set<string> {
  const src = read('src/types/studio.ts');
  const body = src.match(/export interface LyricStyleConfig \{([\s\S]*?)\n\}/)?.[1] ?? '';
  return new Set([...body.matchAll(/^\s+([a-zA-Z0-9]+)\??:/gm)].map((m) => m[1]));
}

test('every style in the picker has a settings family', () => {
  const covered = new Set(Object.values(TOP_LEVEL_FAMILIES).flatMap((f) => f.styles));
  for (const p of ANIMATION_STYLES) {
    const id = p.patch.animationStyle ?? p.id;
    assert.ok(covered.has(id), `${p.id} (${id}) has no entry in TOP_LEVEL_FAMILIES`);
  }
});

test('every key of each style\'s own settings has a control in its panel', () => {
  for (const n of NESTED_SETTINGS) {
    const defaults = DEFAULTS[n.field];
    assert.ok(defaults, `no defaults for ${n.field}`);
    const src = n.ui.map(read).join('\n');
    const missing = Object.keys(defaults).filter((k) => !(k in n.internal) && !writes(src, k));
    assert.deepEqual(missing, [], `${n.field}: no control writes ${missing.join(', ')}`);
    for (const k of Object.keys(n.internal)) assert.ok(k in defaults, `${n.field}.${k} is listed internal but is not a setting any more`);
  }
});

test('every top-level setting a renderer reads is exposed in that style\'s panel', () => {
  const keys = styleConfigKeys();
  for (const [name, fam] of Object.entries(TOP_LEVEL_FAMILIES)) {
    const reads = new Set<string>();
    for (const r of fam.renderers) for (const m of read(r).matchAll(/\b(?:style|st|cfg|config)\??\.([a-zA-Z0-9]+)/g)) if (keys.has(m[1])) reads.add(m[1]);
    const exposed = new Set(fam.exposed);
    const missing = [...reads].filter((k) => !exposed.has(k) && !(k in TOP_LEVEL_INTERNAL) && !(fam.unused && k in fam.unused));
    assert.deepEqual(missing, [], `${name}: renderer reads ${missing.join(', ')} but its panel has no control`);
    const ui = fam.ui.map(read).join('\n');
    // the shared controls live in styleControls.tsx (CensorToggle / StyleFontPicker), the inspector and
    // RaindropsSection.tsx (Raindrops v1 / v2 / v3, every style)
    const shared = read('src/components/styleControls.tsx') + read('src/components/LyricsInspector.tsx') + read('src/components/RaindropsSection.tsx') + read('src/components/GalaxySection.tsx') + read('src/components/BeatInvertSection.tsx');
    const unwritten = fam.exposed.filter((k) => keys.has(k) && !writes(ui, k) && !writes(shared, k));
    assert.deepEqual(unwritten, [], `${name}: listed as exposed but nothing writes ${unwritten.join(', ')}`);
  }
});

test('the Effects quick-switch card is gone and every style panel is built from sections', () => {
  const insp = read('src/components/LyricsInspector.tsx');
  assert.ok(!insp.includes('StyleEffectsCard'), 'the simplified Effects card is back in the Style tab');
  assert.ok(/<SettingsHost[\s>]/.test(insp), 'Style tab is not organised in sections');
  for (const f of ['Kenn', 'Natlus', 'Evx', 'Evx2', 'Ourplaylist', 'Ourplaylist2', 'Ourplaylist3', 'Primo', 'Riri3', 'Thunder1', 'Thunder2', 'VibeyV1', 'RincvzV1', 'EzretV1', 'SirErokV1', 'SirErokV2', 'RainLyricsV1', 'TypographyEditV1', 'TypographyEditV2', 'TypographyEditV3', 'TypographyEditV4', 'TypographyEditV5']) {
    const src = read(`src/components/${f}Panel.tsx`);
    // the typography edit panels declare their sections as data, drawn by TypoEditPanelKit.tsx (PSections)
    const viaKit = src.includes('<TypoEditPanel') && read('src/components/TypoEditPanelKit.tsx').includes('<PSection');
    assert.ok(src.includes('<PSection') || viaKit, `${f}Panel has no sections`);
    assert.ok(!src.includes('className={panelBox}'), `${f}Panel still has an unsectioned box`);
  }
});

/** Where each nested settings interface is declared (its keys must all have a default). */
const INTERFACES: Record<string, [string, string]> = {
  kenn: ['src/utils/kennStyle.ts', 'KennSettings'],
  natlus: ['src/utils/natlusStyle.ts', 'NatlusSettings'],
  evx: ['src/utils/evxStyle.ts', 'EvxSettings'],
  evx2: ['src/utils/evx2Style.ts', 'Evx2Settings'],
  ourplaylist: ['src/utils/ourplaylistStyle.ts', 'OurplaylistSettings'],
  ourplaylist2: ['src/utils/ourplaylist2Style.ts', 'Ourplaylist2Settings'],
  primo: ['src/utils/primoStyle.ts', 'PrimoSettings'],
  riri3: ['src/utils/riri3Style.ts', 'Riri3Settings'],
  vibeyV1: ['src/utils/vibeyV1Style.ts', 'VibeyV1Settings'],
  rincvzV1: ['src/utils/rincvzV1Style.ts', 'RincvzV1Settings'],
  ezretV1: ['src/utils/ezretV1Style.ts', 'EzretV1Settings'],
  sirErokV1: ['src/utils/sirErokV1Style.ts', 'SirErokV1Settings'],
  sirErokV2: ['src/utils/sirErokV2Style.ts', 'SirErokV2Settings'],
  rainLyricsV1: ['src/utils/rainLyricsV1Style.ts', 'RainLyricsV1Settings'],
  ilhamV3: ['src/utils/ilhamV3Style.ts', 'IlhamV3Settings'],
  ilhamV5: ['src/utils/ilhamV5Style.ts', 'IlhamV5Settings'],
  ourplaylist3: ['src/utils/ourplaylist3Style.ts', 'Ourplaylist3Settings'],
  ourplaylist4: ['src/utils/ourplaylist4Style.ts', 'Ourplaylist4Settings'],
  typographyEditV1: ['src/utils/typographyEditV1Style.ts', 'TypographyEditV1Settings'],
  typographyEditV2: ['src/utils/typographyEditV2Style.ts', 'TypographyEditV2Settings'],
  typographyEditV3: ['src/utils/typographyEditV3Style.ts', 'TypographyEditV3Settings'],
  typographyEditV4: ['src/utils/typographyEditV4Style.ts', 'TypographyEditV4Settings'],
  typographyEditV5: ['src/utils/typographyEditV5Style.ts', 'TypographyEditV5Settings'],
  riri: ['src/types/studio.ts', 'RiriSettings'],
  thunder1: ['src/utils/thunder1Style.ts', 'Thunder1Settings'],
  thunder2: ['src/utils/thunder2Style.ts', 'Thunder2Settings'],
  ilhamFx: ['src/types/studio.ts', 'IlhamFxSettings'],
  'ilhamFx.fractal': ['src/utils/fractalRidges.ts', 'FractalRidgesSettings'],
  deepGlow: ['src/types/studio.ts', 'DeepGlowSettings'],
  finisher: ['src/types/studio.ts', 'WordFinisherSettings'],
  raindrops: ['src/types/studio.ts', 'RaindropSettings'],
  galaxy: ['src/types/studio.ts', 'GalaxySettings'],
  tiktokWm: ['src/utils/tiktokWatermark.ts', 'TikTokWmSettings'],
  motionBlur: ['src/utils/motionBlur.ts', 'MotionBlurSettings'],
  beatInvert: ['src/utils/beatInvert.ts', 'BeatInvertSettings'],
  fractalWarpV2: ['src/utils/fractalWarpV2.ts', 'FractalWarpV2Settings'],
};

test('every key of each nested settings interface has a default (so Reset, presets and export carry it)', () => {
  for (const n of NESTED_SETTINGS) {
    const [file, name] = INTERFACES[n.field] ?? [];
    assert.ok(file, `no interface location for ${n.field}`);
    const body = read(file).match(new RegExp(`export interface ${name}(?: extends [\\w, ]+)? \\{([\\s\\S]*?)\\n\\}`))?.[1];
    assert.ok(body, `${name} not found in ${file}`);
    const keys = [...body.matchAll(/^ {2}([a-zA-Z0-9]+)\??:/gm)].map((m) => m[1]);
    const defaults = DEFAULTS[n.field] as Record<string, unknown>;
    const missing = keys.filter((k) => !(k in defaults));
    assert.deepEqual(missing, [], `${name}: ${missing.join(', ')} declared but has no default`);
  }
});

test('Deep glow (shown for every style) is applied to the self-contained styles too', () => {
  const src = read('src/utils/canvasRenderer.ts');
  for (const fn of ['renderThunder2Frame', 'renderThunder1Lazy', 'renderRiri3Frame', 'renderRincvzV1Frame', 'renderEzretV1Frame', 'renderSirErokV1Frame', 'renderSirErokV2Frame', 'renderPrimoFrame', 'renderTypographyEditV1Frame', 'renderTypographyEditV2Frame', 'renderTypographyEditV3Frame', 'renderTypographyEditV4Frame', 'renderTypographyEditV5Frame']) {
    assert.ok(new RegExp(`drawWithDeepGlow\\(\\(target\\) =>\\s*${fn}\\(\\{\\s*ctx: target`).test(src), `${fn} is drawn without Deep glow`);
  }
  for (const fn of ['renderEvxFrame', 'renderEvx2Frame', 'renderNatlusFrame', 'renderKennFrame']) {
    assert.ok(src.includes(`${fn}({ ...input, ctx: target })`), `${fn} is drawn without Deep glow`);
  }
  // ourplaylist v4 and ilham v3 draw inside drawWithTextDeepGlow: the scene onto the frame and the
  // lyrics onto their own layer, which is the only source of Deep glow (the background never blooms)
  assert.ok(/drawWithTextDeepGlow\(op4T, \(sceneCtx, textCtx\) => \{[\s\S]{0,1200}renderOurplaylist4Frame\(\{ \.\.\.op4Input, ctx: sceneCtx, textCtx \}\)/.test(src), 'renderOurplaylist4Frame is drawn without Deep glow');
  assert.ok(/drawWithTextDeepGlow\(v3T, \(sceneCtx, textCtx\) => \{[\s\S]{0,1200}renderIlhamV3Frame\(\{ \.\.\.v3Input, ctx: sceneCtx, textCtx \}\)/.test(src), 'renderIlhamV3Frame is drawn without Deep glow');
  // ourplaylist v2 (like kenn v1) draws inside drawWithDeepGlow, warped or straight onto its target
  assert.ok(/drawWithDeepGlow\(\(target\) => \{[\s\S]{0,1200}renderOurplaylist2Frame\(\{ \.\.\.op2Input, ctx: target \}\)/.test(src), 'renderOurplaylist2Frame is drawn without Deep glow');
  // rain lyrics v1 (like vibey v1) draws inside drawWithDeepGlow, warped (text or whole video) or straight
  assert.ok(/drawWithDeepGlow\(\(target\) => \{[\s\S]{0,1200}renderRainLyricsV1Frame\(\{ \.\.\.rainInput, ctx: target \}\)/.test(src), 'renderRainLyricsV1Frame is drawn without Deep glow');
  // vibey v1 (like ourplaylist v2) draws inside drawWithDeepGlow, warped or straight onto its target
  assert.ok(/drawWithDeepGlow\(\(target\) => \{[\s\S]{0,1200}renderVibeyV1Frame\(\{ \.\.\.vibeyInput, ctx: target \}\)/.test(src), 'renderVibeyV1Frame is drawn without Deep glow');
});

test('classic-style controls only show for the style that draws them', () => {
  const insp = read('src/components/LyricsInspector.tsx');
  const gate = (label: string) => insp.slice(Math.max(0, insp.indexOf(label) - 400), insp.indexOf(label));
  assert.match(gate('<span>Soft pearl sheen</span>'), /animationStyle === 'editorial' && \(/, 'the sheen switch shows for styles that never draw it');
  assert.match(gate('>Big words</span>'), /animationStyle === 'kinetic-flip' && \(/, 'the Big words slider shows for styles without big-word lines');
});

test('a full save (finisher, deep glow, uploaded font, photos, preset credit) keeps every non-default setting under the 80-key cap', async () => {
  const { presetDefaults } = await import('../utils/styleSettings');
  const { cleanStyleForCloudMap } = await import('../utils/lyrics');
  for (const p of ANIMATION_STYLES) {
    const d = presetDefaults(p.id) as unknown as Record<string, unknown>;
    const full: Record<string, unknown> = {
      ...d,
      deepGlow: { ...DEEP_GLOW_DEFAULTS, enabled: true },
      finisher: { ...WORD_FINISHER_DEFAULTS, mode: 'typing' },
      customFontFamily: 'My Upload',
      watermarkCreator: 'someone',
      backgroundPhotoIds: ['photo_1'],
    };
    const saved = cleanStyleForCloudMap(full) as unknown as Record<string, unknown>;
    assert.ok(Object.keys(saved).length <= 79, `${p.id}: ${Object.keys(saved).length} keys`);
    for (const k of Object.keys(full)) {
      if (k in saved) continue;
      assert.deepEqual(full[k], d[k], `${p.id}: ${k} was dropped from the save but is not its default`);
    }
  }
});
