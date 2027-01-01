/**
 * ourplaylist v2 Font changer faces (2026-12-31: the 53-face list was removed and replaced by the one
 * shared list, Primo v2's 19 faces, src/utils/fontCatalogue.ts): the catalogue, its files and licences,
 * selection defaults / persistence, old-id migration, and lazy loading (only selected faces load).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { OP2_ELEGANT_FONTS, OP2_ELEGANT_IDS, OP2_FONTS_DEFAULT, OP2_FONTS_V20, OP2_FONT_GROUPS, op2EnsureFont, op2RegisteredFonts, setOp2FontEnv } from './op2Fonts';
import { SHARED_FONTS, SHARED_FONT_IDS } from './fontCatalogue';
import { OP2_TEXTFX_DEFAULTS, op2FontChoices, sanitizeOp2TextFx } from './op2TextFx';
import { OP2_VERSION, buildOp2Plan, migrateOp2, ourplaylist2Settings } from './ourplaylist2Style';
import { ourplaylistFontLoads } from './ourplaylistShared';
import { op2ClearFonts, op2FilterFonts, op2SelectFonts, op2ToggleFont } from '../components/Op2FontPicker';
import type { LyricLine } from '../types/studio';

const FONTS = join(process.cwd(), 'public', 'fonts');

test('catalogue: the Font changer is the one shared 19-face list (Primo v2), unique ids and families, every group filled', () => {
  assert.equal(OP2_ELEGANT_FONTS.length, 19);
  assert.equal(OP2_ELEGANT_FONTS.length, SHARED_FONTS.length);
  assert.deepEqual([...OP2_ELEGANT_IDS], [...SHARED_FONT_IDS]);
  assert.equal(new Set(OP2_ELEGANT_IDS).size, 19);
  assert.equal(new Set(OP2_ELEGANT_FONTS.map((f) => f.family)).size, 19);
  for (const [g] of OP2_FONT_GROUPS) assert.ok(OP2_ELEGANT_FONTS.some((f) => f.group === g), g);
  for (const f of OP2_ELEGANT_FONTS) assert.equal(f.load, `${f.weight} 48px "${f.family}"`);
  const byId = Object.fromEntries(OP2_ELEGANT_FONTS.map((f) => [f.id, f]));
  // the old 53 faces are gone
  for (const gone of ['allura', 'cinzel', 'bodonimoda', 'greatvibes', 'limelight']) assert.equal(byId[gone], undefined, gone);
  // the faces the style already used are still there, in the same groups
  assert.equal(byId.mickten.label, 'Mickten');
  assert.equal(byId.mickten.group, 'script');
  assert.equal(byId.mickten.connected, true);
  assert.equal(byId.berkshireswash.label, 'Berkshire Swash');
  assert.equal(byId.berkshireswash.group, 'script');
  assert.equal(byId.coolvetica.label, 'Coolvetica Rg');
  assert.equal(byId.coolvetica.group, 'display');
  assert.equal(byId['bebas-neue'].label, 'Bebas Neue');
  assert.equal(byId.vogue.group, 'serif');
  // Mickten falls back to Berkshire Swash; Coolvetica Rg falls back to Onest when the device lacks it
  assert.ok(byId.mickten.stack.includes('"Berkshire Swash"'));
  assert.ok(byId.coolvetica.stack.includes('"Onest"'));
  assert.ok(byId.vogue.stack.includes('"Playfair Display"'));
});

test('files: every bundled face exists (woff2 / ttf) with a licence beside it where one is needed; no-file faces are the device / Google ones', () => {
  const noFile = new Set<string>();
  let total = 0;
  for (const f of OP2_ELEGANT_FONTS) {
    if (!f.file) {
      noFile.add(f.id);
      continue;
    }
    const p = join(FONTS, f.file);
    assert.ok(existsSync(p), `${f.file} exists`);
    const buf = readFileSync(p);
    if (f.file.endsWith('.ttf')) {
      assert.equal(buf.subarray(0, 4).toString('latin1'), '\u0000\u0001\u0000\u0000', `${f.file} is a TrueType file`);
    } else {
      assert.equal(buf.subarray(0, 4).toString('latin1'), 'wOF2', `${f.file} is woff2`);
    }
    const size = statSync(p).size;
    assert.ok(size > 3000 && size < 200000, `${f.file} ${size} B`);
    total += size;
    if (!f.license) {
      assert.equal(f.id, 'mickten', 'only Mickten (the device face) has no licence file');
      continue;
    }
    const lic = join(FONTS, f.license);
    assert.ok(existsSync(lic), `${f.license} exists`);
    const txt = readFileSync(lic, 'utf8');
    assert.ok(txt.length > 100, `${f.license} is a real licence text`);
    if (/OFL/i.test(f.license)) assert.ok(/SIL OPEN FONT LICENSE|Open Font License/i.test(txt), `${f.license} is OFL`);
  }
  assert.deepEqual([...noFile].sort(), ['coolvetica', 'dm-sans', 'fraunces', 'jetbrains-mono', 'plus-jakarta-sans', 'syne', 'vogue']);
  assert.ok(total < 3_000_000, `total ${total} B`);
  // not package dependencies
  const pkg = readFileSync(join(process.cwd(), 'package.json'), 'utf8');
  assert.ok(!/@fontsource|google-webfonts/.test(pkg));
});

test('selection: new projects get the whole shared list; a pre-v21 save that never chose keeps the v20 six (mapped); a chosen list is kept and old ids migrate', () => {
  assert.deepEqual(OP2_TEXTFX_DEFAULTS.fontRandList, [...OP2_FONTS_DEFAULT]);
  assert.deepEqual([...OP2_FONTS_DEFAULT], [...SHARED_FONT_IDS]);
  assert.equal(OP2_FONTS_DEFAULT.length, 19);
  assert.deepEqual(ourplaylist2Settings({} as never).fontRandList, [...OP2_FONTS_DEFAULT]);
  assert.deepEqual(ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION } } as never).fontRandList, [...OP2_FONTS_DEFAULT]);
  const old = ourplaylist2Settings({ ourplaylist2: { v: 20, fontRandOn: true } } as never).fontRandList;
  assert.deepEqual(new Set(old), new Set(OP2_FONTS_V20));
  // old v20 faces that left the list map to the shared face that replaces them (both scripts → Mickten)
  assert.deepEqual(ourplaylist2Settings({ ourplaylist2: { v: 20, fontRandList: ['allura', 'parisienne'] } } as never).fontRandList, ['mickten']);
  // a v21 save keeps what was picked (round trip through the migration), old ids mapped, unknown ids dropped
  const saved = migrateOp2({ v: 21, fontRandList: ['limelight', 'nope', 'alexbrush', 'cinzel'] });
  assert.deepEqual(ourplaylist2Settings({ ourplaylist2: saved } as never).fontRandList, ['coolvetica', 'mickten']);
  // a shared family name saved instead of an id resolves to the same face
  assert.deepEqual(ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION, fontRandList: ['Bebas Neue', 'Playfair Display'] } } as never).fontRandList, ['playfair', 'bebas-neue']);
  assert.deepEqual(sanitizeOp2TextFx({ fontRandList: [] }).fontRandList, [...OP2_FONTS_DEFAULT], 'never empty');
});

test('picker helpers: toggle keeps at least one, Select all / None act on the shown faces, Only this, search', () => {
  assert.deepEqual(op2ToggleFont(['mickten'], 'mickten'), ['mickten'], 'the last face stays');
  assert.deepEqual(op2ToggleFont(['mickten'], 'coolvetica'), ['coolvetica', 'mickten']);
  assert.deepEqual(op2ToggleFont(['coolvetica', 'mickten'], 'coolvetica'), ['mickten']);
  const scripts = op2FilterFonts('script').map((f) => f.id);
  assert.deepEqual(scripts, ['mickten', 'berkshireswash']);
  assert.deepEqual(op2FilterFonts('PLAYFAIR').map((f) => f.id), ['playfair']);
  assert.equal(op2FilterFonts('').length, 19);
  assert.equal(op2SelectFonts([], OP2_ELEGANT_IDS).length, 19);
  // the shared faces are searchable by name
  assert.deepEqual(op2FilterFonts('mickten').map((f) => f.id), ['mickten']);
  assert.deepEqual(op2FilterFonts('berkshire').map((f) => f.id), ['berkshireswash']);
  assert.deepEqual(op2FilterFonts('coolvetica').map((f) => f.id), ['coolvetica']);
  assert.deepEqual(op2FilterFonts('bebas').map((f) => f.id), ['bebas-neue']);
  assert.deepEqual(op2ClearFonts(['mickten', 'coolvetica'], OP2_ELEGANT_IDS), ['mickten'], 'None keeps one');
  assert.deepEqual(op2ClearFonts(['mickten', 'coolvetica'], ['coolvetica']), ['mickten']);
});

test('lazy loading: only the selected faces are registered / loaded (preloads and renders); every shared face is CSS-registered, no FontFace added', async () => {
  const added: string[] = [];
  const loaded: string[] = [];
  const pushLoaded = (font: string): void => { loaded.push(font); };
  class FakeFace {
    constructor(public family: string, public src: string) {}
    load() {
      return Promise.resolve(this);
    }
  }
  setOp2FontEnv({ FontFace: FakeFace as never, fonts: { add: (f: unknown) => void added.push((f as FakeFace).family), load: (s: string) => (pushLoaded(s), Promise.resolve([])) } });
  try {
    const loads = ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 21, fontRandOn: true, fontRandList: ['alexbrush', 'greatvibes', 'limelight'] } });
    assert.deepEqual(op2RegisteredFonts().sort(), ['coolvetica', 'mickten'], 'the three old script / display ids map onto the shared faces');
    assert.deepEqual([...added], [], 'every shared face is already in the CSS (index.css / Google Fonts link)');
    assert.ok(loads.includes('400 48px "Mickten"') && loads.includes('400 48px "Coolvetica"'));
    // off = nothing registered
    const env2 = { FontFace: FakeFace as never, fonts: { add: (f: unknown) => void added.push((f as FakeFace).family), load: (font: string) => { pushLoaded(font); return Promise.resolve([]); } } };
    setOp2FontEnv(env2);
    ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 21, fontRandOn: false, fontRandList: ['mickten'] } });
    assert.deepEqual(op2RegisteredFonts(), []);
    // ensure loads once per face
    assert.equal(await op2EnsureFont('playfair'), true);
    assert.equal(await op2EnsureFont('playfair'), true);
    assert.equal(loaded.filter((s) => s.includes('"Playfair Display"')).length, 1);
    // an old 53-face id still resolves (to the shared face that replaced it)
    assert.equal(await op2EnsureFont('cinzel'), true);
    assert.ok(loaded.some((s) => s === '400 48px "Coolvetica"'));
    assert.equal(await op2EnsureFont('nope'), false);
  } finally {
    setOp2FontEnv(undefined);
  }
  // the words only ever take selected faces
  const line = (ws: Array<[string, number, number]>, end: number): LyricLine => ({ id: ws[0][0], start: ws[0][1], end, text: ws.map((w) => w[0]).join(' '), words: ws.map(([text, start, e]) => ({ text, start, end: e })) }) as unknown as LyricLine;
  const song = Array.from({ length: 12 }, (_, i) => line([[`w${i}`, i * 2, i * 2 + 0.8], [`x${i}`, i * 2 + 0.8, i * 2 + 1.6]], i * 2 + 1.9));
  const s = { ...ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION } } as never), fontRandOn: true, fontRandApply: 'every' as const, fontRandEvery: 1, fontRandList: ['coolvetica', 'mickten', 'playfair'] };
  const plan = buildOp2Plan(song, s, 30);
  const picked = new Set(op2FontChoices(plan, s, 7).values());
  assert.ok(picked.size >= 2 && [...picked].every((id) => s.fontRandList.includes(id)), [...picked].join(','));
});
