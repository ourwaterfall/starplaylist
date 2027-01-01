/**
 * 2026-12-31 One shared font list for every style (the user: "remove all the fonts in font changer on
 * ourplaylist v2 and add the font on primo v2 the whole list, add all those fonts across all styles,
 * and if a style has a default font of its own keep it, and make sure all fonts are synced across all
 * files"): src/utils/fontCatalogue.ts is the single source of truth (Primo v2's 19 faces); every
 * style's font list offers it, each style keeps its own default, and old ids migrate.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { SHARED_FONTS, SHARED_FONT_GROUPS, SHARED_FONT_IDS, SHARED_FONT_LOADS, SHARED_FONT_OPTIONS, SHARED_FONT_VALUES, sharedFaceOptions, sharedFont, sharedFontId, sharedFontLoads, sharedFontLoadsInStyle } from './fontCatalogue';
import { FONT_OPTIONS } from '../data/presets';
import { formatCanvasFontStack, classicFontWeight } from './fonts';
import { OP2_ELEGANT_IDS, OP2_FONTS_DEFAULT, migrateOp2FontId, migrateOp2FontList } from './op2Fonts';
import { OP2_LINE_FONTS, ourplaylist2Settings } from './ourplaylist2Style';
import { OP_BIG_FONTS, OP2_BIG_FONT_DEFAULT, ourplaylistFontLoads, sanitizeBigFont } from './ourplaylistShared';
import { ourplaylistSettings } from './ourplaylistStyle';
import { ILHAM_V3_FONTS, ilhamV3Settings } from './ilhamV3Style';
import { ILHAM_V5_FONTS, ilhamV5Settings } from './ilhamV5Style';
import { OURPLAYLIST4_FONTS, ourplaylist4Settings } from './ourplaylist4Style';
import { SIR_FONTS, sirErokV1Settings } from './sirErokV1Style';
import { EROK2_FONTS, sirErokV2Settings } from './sirErokV2Style';
import { EZRET_BIG_FONTS, EZRET_LINE_FONTS, ezretV1Settings } from './ezretV1Style';
import { RINC_BIG_FONTS, RINC_SMALL_FONTS, rincvzV1Settings } from './rincvzV1Style';
import { RAIN_BIG_FONTS, RAIN_RANDOM_FONTS, RAIN_SCRIPT_FONTS, RAIN_SERIF_FONTS, RAIN_SMALL_FONTS, rainLyricsV1Settings } from './rainLyricsV1Style';
import { TYPO_V1_FACES, typographyEditV1Settings } from './typographyEditV1Style';
import { TYPO_V2_FACES, typographyEditV2Settings } from './typographyEditV2Style';
import { TYPO_V3_FACES, TYPO_V3_SIG_FACES, typographyEditV3Settings } from './typographyEditV3Style';
import { TYPO_V4_FACES, typographyEditV4Settings } from './typographyEditV4Style';
import { TYPO_V5_FACES, typographyEditV5Settings } from './typographyEditV5Style';
import { riri3Settings } from './riri3Style';
import { vibeyV1Settings } from './vibeyV1Style';
import { thunder2Settings } from './thunder2Style';
import { fontsForAnimationStyle } from './styleFontLoads';

const ALL = [...SHARED_FONT_IDS];

test('the shared list is Primo v2\'s FONT_OPTIONS: 19 faces, one catalogue, every style-facing export synced', () => {
  assert.equal(SHARED_FONTS.length, 19);
  assert.equal(FONT_OPTIONS.length, 19);
  assert.deepEqual(FONT_OPTIONS.map((f) => f.value), SHARED_FONT_OPTIONS.map((f) => f.value));
  assert.deepEqual([...SHARED_FONT_VALUES], SHARED_FONTS.map((f) => f.value));
  assert.deepEqual([...SHARED_FONT_LOADS], SHARED_FONTS.map((f) => f.load));
  assert.deepEqual([...OP2_ELEGANT_IDS], ALL, 'ourplaylist v2 Font changer is the shared list');
  assert.deepEqual(SHARED_FONT_GROUPS.map(([g]) => g), ['sans', 'serif', 'script', 'display', 'mono']);
  assert.deepEqual(ALL, ['coolvetica', 'arial', 'arial-narrow', 'plus-jakarta-sans', 'fraunces', 'dm-sans', 'syne', 'oswald', 'jetbrains-mono', 'playfair', 'vogue', 'mickten', 'berkshireswash', 'bebas-neue', 'victory-striker', 'might', 'breaking', 'marathon', 'biscora']);
  // the old ourplaylist v2 53-face list is gone from the code base: no Op2F faces, no old font fetch script refs
  const op2 = readFileSync(join(process.cwd(), 'src', 'utils', 'op2Fonts.ts'), 'utf8');
  assert.ok(!op2.includes('Op2F '), 'the 53 Google faces (Op2F ...) are removed');
  assert.ok(!/greatvibes:\s*\{/.test(op2), 'no 53-face catalogue left');
  // sharedFont resolves ids, saved family names and legacy ids
  assert.equal(sharedFont('bebas-neue')?.id, 'bebas-neue');
  assert.equal(sharedFont('Bebas Neue')?.id, 'bebas-neue');
  assert.equal(sharedFont('OPB Bebas Neue')?.id, 'bebas-neue');
  assert.equal(sharedFont('narrow')?.id, 'arial-narrow');
  assert.equal(sharedFont('coolveticarg')?.id, 'coolvetica');
  assert.equal(sharedFont('nope'), null);
  assert.equal(sharedFontId('Playfair Display'), 'playfair');
  // every face has a stack, a load and a weight
  for (const f of SHARED_FONTS) {
    assert.ok(f.stack.includes(`"${f.family}"`), f.id);
    assert.equal(f.load, `${f.weight} 48px "${f.family}"`);
  }
});

test('every style\'s font list offers the shared 19 (the style\'s own face wins only where its id is the same face)', () => {
  type Row = { id: string; load?: string };
  const expectAll = (name: string, rows: readonly Row[], shadowed: string[] = []) => {
    const ids = new Set(rows.map((r) => r.id));
    for (const id of ALL) {
      if (shadowed.includes(id)) continue;
      assert.ok(ids.has(id), `${name} is missing the shared face "${id}"`);
      const row = rows.find((r) => r.id === id)!;
      if (row.load) assert.equal(row.load, sharedFont(id)!.load, `${name} "${id}" loads the shared descriptor`);
    }
  };
  expectAll('ourplaylist v2 Font changer', SHARED_FONTS);
  expectAll('OP2_LINE_FONTS (normal words)', OP2_LINE_FONTS.map((id) => ({ id })));
  expectAll('ilham v3', ILHAM_V3_FONTS, ['arial']);
  expectAll('ilham v5', ILHAM_V5_FONTS, ['arial']);
  expectAll('ourplaylist v4', OURPLAYLIST4_FONTS, ['arial']);
  expectAll('sir.erok v1', SIR_FONTS, ['vogue', 'playfair', 'fraunces']);
  expectAll('sir.erok v2', EROK2_FONTS, ['arial']);
  expectAll('ezret v1 line', EZRET_LINE_FONTS, ['playfair', 'fraunces']);
  expectAll('ezret v1 big', EZRET_BIG_FONTS, ['oswald']);
  expectAll('rincvz big', RINC_BIG_FONTS, ['oswald']);
  expectAll('rincvz small', RINC_SMALL_FONTS, ['arial']);
  expectAll('rain serif', RAIN_SERIF_FONTS, ['fraunces', 'playfair']);
  expectAll('rain script', RAIN_SCRIPT_FONTS);
  expectAll('rain random', RAIN_RANDOM_FONTS, ['arial']);
  expectAll('rain big', RAIN_BIG_FONTS, ['oswald']);
  expectAll('rain small', RAIN_SMALL_FONTS, ['coolvetica', 'arial']);
  expectAll('typography edit v1', TYPO_V1_FACES);
  expectAll('typography edit v2', TYPO_V2_FACES, ['playfair']);
  expectAll('typography edit v3', TYPO_V3_FACES, ['oswald']);
  expectAll('typography edit v3 signature', TYPO_V3_SIG_FACES);
  expectAll('typography edit v4', TYPO_V4_FACES, ['oswald']);
  expectAll('typography edit v5', TYPO_V5_FACES, ['playfair']);
  // sharedFaceOptions: the style's own entries first, then the shared list without repeats
  const opts = sharedFaceOptions([{ id: 'anton', label: 'Anton' }, { id: 'mickten', label: 'Mickten' }]);
  assert.equal(opts[0].id, 'anton');
  assert.equal(opts.length, 20);
  assert.equal(new Set(opts.map((o) => o.id)).size, 20);
  // ourplaylist v2 big words: the picker adds the style's own extras around the shared list
  assert.ok(OP_BIG_FONTS.length >= 10);
});

test('each style keeps its own default font', () => {
  assert.equal(ilhamV3Settings({} as never).font, 'narrow');
  assert.equal(ILHAM_V3_FONTS[0].id, 'narrow');
  assert.equal(ilhamV5Settings({} as never).font, 'narrow');
  assert.equal(ILHAM_V5_FONTS[0].id, 'narrow');
  assert.equal(ourplaylist4Settings({} as never).font, 'inter');
  assert.equal(OURPLAYLIST4_FONTS[0].id, 'inter');
  assert.equal(sirErokV1Settings({} as never).font, 'vogue');
  assert.equal(SIR_FONTS[0].id, 'vogue');
  assert.equal(sirErokV2Settings({} as never).font, 'roboto');
  assert.equal(EROK2_FONTS[0].id, 'roboto');
  assert.equal(ezretV1Settings({} as never).lineFont, 'instrument');
  assert.equal(ezretV1Settings({} as never).bigFont, 'oswald');
  assert.equal(EZRET_LINE_FONTS[0].id, 'instrument');
  assert.equal(EZRET_BIG_FONTS[0].id, 'oswald');
  assert.equal(rincvzV1Settings({} as never).bigFont, 'league');
  assert.equal(rincvzV1Settings({} as never).smallFont, 'onest');
  assert.equal(RINC_BIG_FONTS[0].id, 'league');
  assert.equal(RINC_SMALL_FONTS[0].id, 'onest');
  const rain = rainLyricsV1Settings({} as never);
  assert.equal(rain.randomFont, 'narrow');
  assert.equal(rain.bigFont, 'anton');
  assert.equal(rain.smallFont, 'coolvetica');
  assert.equal(RAIN_RANDOM_FONTS[0].id, 'narrow');
  assert.equal(RAIN_BIG_FONTS[0].id, 'bebas', 'the style\'s own big-face order is kept');
  assert.ok(RAIN_BIG_FONTS.some((f) => f.id === 'anton'), 'its default Anton face stays on the list');
  assert.equal(RAIN_SMALL_FONTS[0].id, 'coolvetica');
  assert.equal(typographyEditV1Settings({} as never).font, 'roboto');
  assert.equal(typographyEditV2Settings({} as never).font, 'oldstandard');
  assert.equal(typographyEditV3Settings({} as never).font, 'oswald');
  assert.equal(typographyEditV4Settings({} as never).font, 'bebas');
  assert.equal(typographyEditV5Settings({} as never).font, 'oldstandard');
  assert.equal(TYPO_V1_FACES[0].id, 'roboto');
  // ourplaylist v1 and v2
  assert.equal(ourplaylistSettings({} as never).lineFont, 'coolvetica');
  assert.equal(ourplaylistSettings({} as never).bigFont, 'arial-narrow');
  assert.equal(ourplaylist2Settings({} as never).lineFont, 'coolvetica');
  assert.equal(ourplaylist2Settings({} as never).bigFont, OP2_BIG_FONT_DEFAULT);
  assert.equal(OP2_BIG_FONT_DEFAULT, 'bebas-neue');
  assert.equal(OP2_FONTS_DEFAULT.length, 19);
  // the other style pickers
  assert.equal(riri3Settings({} as never).font, 'narrow');
  assert.equal(vibeyV1Settings({} as never).scriptFont, 'italianno');
  assert.equal(thunder2Settings({} as never).font, 'script');
});

test('migration: old saved ids resolve onto the shared list and the canvas stack / weight helpers use it', () => {
  assert.equal(migrateOp2FontId('greatvibes'), 'mickten');
  assert.equal(migrateOp2FontId('cinzel'), 'coolvetica');
  assert.equal(migrateOp2FontId('bodoniModa'), 'playfair');
  assert.equal(migrateOp2FontId('mickten'), 'mickten');
  assert.equal(migrateOp2FontId('Bebas Neue'), 'bebas-neue');
  assert.equal(migrateOp2FontId('nope'), null);
  assert.deepEqual(migrateOp2FontList(['limelight', 'nope', 'alexbrush', 'cinzel']), ['coolvetica', 'mickten']);
  assert.equal(sanitizeBigFont('bebas', 'anton'), 'bebas-neue');
  assert.equal(sanitizeBigFont('Bebas Neue', 'anton'), 'bebas-neue');
  assert.equal(sanitizeBigFont('oswald', 'anton'), 'oswald');
  // canvas stacks: shared faces resolve by saved value / id / legacy name
  for (const f of SHARED_FONTS) {
    assert.equal(formatCanvasFontStack(f.value), f.stack, f.value);
    assert.equal(formatCanvasFontStack(f.id), f.stack, f.id);
  }
  assert.equal(formatCanvasFontStack('Bebas Neue', ''), sharedFont('bebas-neue')!.stack);
  assert.equal(classicFontWeight('Bebas Neue', 700), 400, 'single-weight faces never fake a bold');
  assert.equal(classicFontWeight('Coolvetica', 800), 400);
  assert.equal(classicFontWeight('Playfair Display', 700), 700);
  assert.equal(classicFontWeight('Arial Narrow', 400), 400);
  assert.equal(classicFontWeight('Oswald', 400), 500, 'multi-weight faces never go below 500');
  assert.equal(classicFontWeight('Oswald', 700), 700);
});

test('font loading is synced: every style loads the shared face it names, and the catalogue covers the CSS', () => {
  assert.deepEqual(sharedFontLoads(['mickten', 'Bebas Neue', 'custom:My Hand', 'nope']), ['400 48px "Mickten"', '400 48px "OPB Bebas Neue"', '400 64px "My Hand"']);
  assert.deepEqual(sharedFontLoadsInStyle({ a: 'mickten', b: { c: 'Playfair Display' }, fontRandList: ['bebas-neue'] }), ['400 48px "Mickten"', '500 48px "Playfair Display"'], 'the Font changer list has its own loader');
  // a style that names a shared face in any of its own fields gets that load from fontsForAnimationStyle
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ['ilham-v3', { ilhamV3: { font: 'mickten' } }, '400 48px "Mickten"'],
    ['sir-erok-v1', { sirErokV1: { font: 'bebas-neue' } }, '400 48px "OPB Bebas Neue"'],
    ['sir-erok-v2', { sirErokV2: { font: 'playfair' } }, '500 48px "Playfair Display"'],
    ['ourplaylist-v4', { ourplaylist4: { font: 'syne' } }, '700 48px "Syne"'],
    ['rincvz-v1', { rincvzV1: { bigFont: 'marathon', smallFont: 'oswald' } }, '400 48px "Marathon"'],
    ['ezret-v1', { ezretV1: { lineFont: 'fraunces', bigFont: 'breaking' } }, '600 48px "Fraunces"'],
    ['ezret-v1 breaking', { ezretV1: { lineFont: 'fraunces', bigFont: 'breaking' } }, '400 48px "Breaking"'],
    ['rain-lyrics-v1', { rainLyricsV1: { randomFont: 'jetbrains-mono' } }, '500 48px "JetBrains Mono"'],
    ['typography-edit-v1', { typographyEditV1: { font: 'syne' } }, '700 48px "Syne"'],
    ['thunderclouds-v2', { thunder2: { font: 'mickten' } }, '400 48px "Mickten"'],
    ['riri-v3', { riri3: { font: 'playfair' } }, '500 48px "Playfair Display"'],
    ['vibey-v1', { vibeyV1: { scriptFont: 'mickten' } }, '400 48px "Mickten"'],
    ['kenn-v1', { customFontFamily: 'OPB Bebas Neue' }, '400 48px "OPB Bebas Neue"'],
  ];
  for (const [animationStyle, extra, load] of cases) {
    const loads = fontsForAnimationStyle({ animationStyle, ...extra } as never, 'export');
    assert.ok(loads.includes(load), `${animationStyle}: ${load} missing from ${JSON.stringify(loads)}`);
  }
  // an uploaded / unknown family still loads with its own 48px descriptor
  assert.ok(fontsForAnimationStyle({ animationStyle: 'kenn-v1', customFontFamily: 'My Hand' } as never, 'preview').includes('400 48px "My Hand"'));
  // ourplaylist v2 normal words (any shared face) and big words load in preview and export
  for (const mode of ['preview', 'export'] as const) {
    const loads = fontsForAnimationStyle({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 30, lineFont: 'mickten', bigFont: 'bebas-neue' } } as never, mode);
    assert.ok(loads.includes('400 48px "Mickten"') && loads.includes('400 48px "OPB Bebas Neue"'), mode);
  }
  // every shared face is reachable for the canvas: a bundled file in public/fonts, an @font-face in
  // index.css, or the Google Fonts link in index.html
  const css = readFileSync(join(process.cwd(), 'src', 'index.css'), 'utf8');
  const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8');
  const bundled = new Set(readdirSync(join(process.cwd(), 'public', 'fonts')));
  for (const f of SHARED_FONTS) {
    const families = [...f.stack.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    const inCss = families.some((fam) => css.includes(`font-family: '${fam}'`) || css.includes(`font-family: "${fam}"`));
    const inGoogle = families.some((fam) => html.includes(`family=${fam.replace(/ /g, '+')}`));
    const hasFile = !!f.file && bundled.has(f.file);
    assert.ok(inCss || inGoogle || hasFile || f.id === 'coolvetica', `${f.id} (${f.family}) is not bundled, in index.css or the Google Fonts link`);
  }
  // ourplaylist v2 load list still carries the chosen faces
  assert.ok(ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 30, lineFont: 'mickten', bigFont: 'syne' } }).includes('400 48px "Mickten"'));
});
