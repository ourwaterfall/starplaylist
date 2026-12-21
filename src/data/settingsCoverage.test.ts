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
import { KENN_DEFAULTS } from '../utils/kennStyle';
import { NATLUS_DEFAULTS } from '../utils/natlusStyle';
import { OP2_DEFAULTS } from '../utils/ourplaylist2Style';
import { OURPLAYLIST_DEFAULTS } from '../utils/ourplaylistStyle';
import { PRIMO_DEFAULTS } from '../utils/primoStyle';
import { RIRI3_DEFAULTS } from '../utils/riri3Style';
import { RIRI_DEFAULTS } from '../utils/ririStyle';
import { THUNDER1_DEFAULTS } from '../utils/thunder1Style';
import { THUNDER2_DEFAULTS } from '../utils/thunder2Style';
import { ILHAM_V1_GLOW_DEFAULTS, ILHAM_V2_DEFAULTS, ILHAM_V2_NEW_DEFAULTS, RIRI_V2_DEFAULTS } from '../utils/ilhamFx';
import { FRACTAL_RIDGES_DEFAULTS } from '../utils/fractalRidges';
import { DEEP_GLOW_DEFAULTS } from '../utils/deepGlow';
import { WORD_FINISHER_DEFAULTS } from '../utils/wordFinisher';

const read = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

/** A control writes `key` when the source has `key:` (a patch) or `'key'` (a key-driven helper). */
function writes(src: string, key: string): boolean {
  return new RegExp(`\\b${key}\\s*:`).test(src) || src.includes(`'${key}'`) || src.includes(`"${key}"`);
}

const DEFAULTS: Record<string, object> = {
  kenn: KENN_DEFAULTS,
  natlus: NATLUS_DEFAULTS,
  evx: EVX_DEFAULTS,
  ourplaylist: OURPLAYLIST_DEFAULTS,
  ourplaylist2: OP2_DEFAULTS,
  primo: PRIMO_DEFAULTS,
  riri3: RIRI3_DEFAULTS,
  riri: RIRI_DEFAULTS,
  thunder1: THUNDER1_DEFAULTS,
  thunder2: THUNDER2_DEFAULTS,
  ilhamFx: { ...ILHAM_V1_GLOW_DEFAULTS, ...ILHAM_V2_DEFAULTS, ...ILHAM_V2_NEW_DEFAULTS, ...RIRI_V2_DEFAULTS },
  'ilhamFx.fractal': FRACTAL_RIDGES_DEFAULTS,
  deepGlow: DEEP_GLOW_DEFAULTS,
  finisher: WORD_FINISHER_DEFAULTS,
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
    // the shared controls live in styleControls.tsx (CensorToggle / StyleFontPicker) and the inspector
    const shared = read('src/components/styleControls.tsx') + read('src/components/LyricsInspector.tsx');
    const unwritten = fam.exposed.filter((k) => keys.has(k) && !writes(ui, k) && !writes(shared, k));
    assert.deepEqual(unwritten, [], `${name}: listed as exposed but nothing writes ${unwritten.join(', ')}`);
  }
});

test('the Effects quick-switch card is gone and every style panel is built from sections', () => {
  const insp = read('src/components/LyricsInspector.tsx');
  assert.ok(!insp.includes('StyleEffectsCard'), 'the simplified Effects card is back in the Style tab');
  assert.ok(insp.includes('<SettingsHost>'), 'Style tab is not organised in sections');
  for (const f of ['Kenn', 'Natlus', 'Evx', 'Ourplaylist', 'Ourplaylist2', 'Primo', 'Riri3', 'Thunder1', 'Thunder2']) {
    const src = read(`src/components/${f}Panel.tsx`);
    assert.ok(src.includes('<PSection'), `${f}Panel has no sections`);
    assert.ok(!src.includes('className={panelBox}'), `${f}Panel still has an unsectioned box`);
  }
});
