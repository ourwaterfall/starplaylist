/**
 * ourplaylist v2 v21 Random font faces (2026-12-26: "make sure I can choose the random fonts, and install
 * 50 of the best, most popular and elegant fonts"): the catalogue, its files and licences, selection
 * defaults / persistence, and lazy loading (only the selected faces are registered).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { OP2_ELEGANT_FONTS, OP2_ELEGANT_IDS, OP2_FONTS_DEFAULT, OP2_FONTS_V20, OP2_FONT_GROUPS, op2EnsureFont, op2RegisteredFonts, setOp2FontEnv } from './op2Fonts';
import { OP2_TEXTFX_DEFAULTS, op2FontChoices, sanitizeOp2TextFx } from './op2TextFx';
import { OP2_VERSION, buildOp2Plan, migrateOp2, ourplaylist2Settings } from './ourplaylist2Style';
import { ourplaylistFontLoads } from './ourplaylistShared';
import { op2ClearFonts, op2FilterFonts, op2SelectFonts, op2ToggleFont } from '../components/Op2FontPicker';
import type { LyricLine } from '../types/studio';

const FONTS = join(process.cwd(), 'public', 'fonts');

test('catalogue: 53 faces (v22: + Mickten, Berkshire Swash, Coolvetica Rg), unique ids and families, every group filled', () => {
  assert.equal(OP2_ELEGANT_FONTS.length, 53);
  assert.equal(new Set(OP2_ELEGANT_IDS).size, 53);
  assert.equal(new Set(OP2_ELEGANT_FONTS.map((f) => f.family)).size, 53);
  for (const [g] of OP2_FONT_GROUPS) assert.ok(OP2_ELEGANT_FONTS.filter((f) => f.group === g).length >= 10, g);
  for (const f of OP2_ELEGANT_FONTS) assert.equal(f.load, `${f.weight} 96px "${f.family}"`);
  // v22: the user's three new faces, the first two at the top of Script, Coolvetica Rg at the top of Display
  const byId = Object.fromEntries(OP2_ELEGANT_FONTS.map((f) => [f.id, f]));
  assert.equal(byId.mickten.label, 'Mickten');
  assert.equal(byId.mickten.group, 'script');
  assert.equal(byId.mickten.connected, true);
  assert.equal(byId.berkshireswash.label, 'Berkshire Swash');
  assert.equal(byId.berkshireswash.group, 'script');
  assert.equal(byId.coolvetica.label, 'Coolvetica Rg');
  assert.equal(byId.coolvetica.group, 'display');
  // all three draw from CSS families the app already has (no FontFace registered on demand)
  for (const id of ['mickten', 'berkshireswash', 'coolvetica']) assert.equal(byId[id].css, true, id);
  // Mickten falls back to Berkshire Swash; Coolvetica Rg falls back to Onest when the device lacks it
  assert.ok(byId.mickten.stack.includes('"Berkshire Swash"'));
  assert.ok(byId.coolvetica.stack.includes('"Onest"'));
});

test('files: every bundled woff2 exists (real woff2, Latin subset sized) with an OFL / Apache licence beside it; reasonable total', () => {
  let total = 0;
  for (const f of OP2_ELEGANT_FONTS) {
    // Coolvetica Rg is the device / uploaded face (no bundled file); it is in the catalogue for picking only
    if (!f.file) {
      assert.equal(f.id, 'coolvetica');
      assert.equal(f.license, '');
      continue;
    }
    const p = join(FONTS, f.file);
    assert.ok(existsSync(p), `${f.file} exists`);
    const buf = readFileSync(p);
    assert.equal(buf.subarray(0, 4).toString('latin1'), 'wOF2', `${f.file} is woff2`);
    const size = statSync(p).size;
    assert.ok(size > 4000 && size < 120000, `${f.file} ${size} B`);
    total += size;
    // Mickten is the device's own copy (no OFL licence file); Berkshire Swash beside it carries the OFL
    if (!f.license) {
      assert.equal(f.id, 'mickten');
      continue;
    }
    const lic = join(FONTS, f.license);
    assert.ok(existsSync(lic), `${f.license} exists`);
    const txt = readFileSync(lic, 'utf8');
    assert.ok(/SIL OPEN FONT LICENSE|Open Font License|Apache License/i.test(txt), `${f.license} is OFL / Apache`);
  }
  assert.ok(total < 3_000_000, `total ${total} B`);
  // not package dependencies
  const pkg = readFileSync(join(process.cwd(), 'package.json'), 'utf8');
  assert.ok(!/@fontsource|google-webfonts/.test(pkg));
});

test('selection: new projects get the curated eight; a pre-v21 save that never chose keeps the v20 six; a chosen list is kept', () => {
  assert.deepEqual(OP2_TEXTFX_DEFAULTS.fontRandList, [...OP2_FONTS_DEFAULT]);
  assert.equal(OP2_FONTS_DEFAULT.length, 8);
  assert.deepEqual(ourplaylist2Settings({} as never).fontRandList, [...OP2_FONTS_DEFAULT]);
  assert.deepEqual(ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION } } as never).fontRandList, [...OP2_FONTS_DEFAULT]);
  const old = ourplaylist2Settings({ ourplaylist2: { v: 20, fontRandOn: true } } as never).fontRandList;
  assert.deepEqual(new Set(old), new Set(OP2_FONTS_V20));
  assert.deepEqual(ourplaylist2Settings({ ourplaylist2: { v: 20, fontRandList: ['allura', 'parisienne'] } } as never).fontRandList, ['allura', 'parisienne']);
  // a v21 save keeps exactly what was picked (round trip through the migration), unknown ids dropped
  const saved = migrateOp2({ v: 21, fontRandList: ['limelight', 'nope', 'alexbrush', 'cinzel'] });
  assert.deepEqual(ourplaylist2Settings({ ourplaylist2: saved } as never).fontRandList, ['alexbrush', 'cinzel', 'limelight']);
  assert.deepEqual(sanitizeOp2TextFx({ fontRandList: [] }).fontRandList, [...OP2_FONTS_DEFAULT], 'never empty');
});

test('picker helpers: toggle keeps at least one, Select all / None act on the shown faces, Only this, search', () => {
  assert.deepEqual(op2ToggleFont(['allura'], 'allura'), ['allura'], 'the last face stays');
  assert.deepEqual(op2ToggleFont(['allura'], 'cinzel'), ['allura', 'cinzel']);
  assert.deepEqual(op2ToggleFont(['allura', 'cinzel'], 'allura'), ['cinzel']);
  const scripts = op2FilterFonts('script').map((f) => f.id);
  assert.ok(scripts.length >= 20 && scripts.includes('pinyonscript'));
  assert.deepEqual(op2FilterFonts('BODONI').map((f) => f.id), ['bodonimoda']);
  assert.equal(op2FilterFonts('').length, 53);
  assert.equal(op2SelectFonts([], OP2_ELEGANT_IDS).length, 53);
  // v22: the new faces are searchable by name
  assert.deepEqual(op2FilterFonts('mickten').map((f) => f.id), ['mickten']);
  assert.deepEqual(op2FilterFonts('berkshire').map((f) => f.id), ['berkshireswash']);
  assert.deepEqual(op2FilterFonts('coolvetica').map((f) => f.id), ['coolvetica']);
  assert.deepEqual(op2ClearFonts(['allura', 'cinzel'], OP2_ELEGANT_IDS), ['allura'], 'None keeps one');
  assert.deepEqual(op2ClearFonts(['allura', 'cinzel'], ['cinzel']), ['allura']);
});

test('lazy loading: only the selected faces are registered / loaded (preloads and renders), the CSS six are not re-added', async () => {
  const added: string[] = [];
  const loaded: string[] = [];
  class FakeFace {
    constructor(public family: string, public src: string) {}
    load() {
      return Promise.resolve(this);
    }
  }
  setOp2FontEnv({ FontFace: FakeFace as never, fonts: { add: (f: unknown) => void added.push((f as FakeFace).family), load: (s: string) => (loaded.push(s), Promise.resolve([])) } });
  try {
    const loads = ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 21, fontRandOn: true, fontRandList: ['alexbrush', 'greatvibes', 'limelight'] } });
    assert.deepEqual(op2RegisteredFonts().sort(), ['alexbrush', 'greatvibes', 'limelight']);
    assert.deepEqual(added.sort(), ['Op2F Alex Brush', 'Op2F Limelight'], 'Great Vibes is already in the CSS');
    assert.ok(loads.includes('400 96px "Op2F Alex Brush"') && loads.includes('400 96px "Op2 Great Vibes"'));
    // off = nothing registered
    setOp2FontEnv({ FontFace: FakeFace as never, fonts: { add: (f: unknown) => void added.push((f as FakeFace).family), load: (s: string) => (loaded.push(s), Promise.resolve([])) } });
    ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 21, fontRandOn: false, fontRandList: ['alexbrush'] } });
    assert.deepEqual(op2RegisteredFonts(), []);
    // ensure loads once per face
    assert.equal(await op2EnsureFont('cinzel'), true);
    assert.equal(await op2EnsureFont('cinzel'), true);
    assert.equal(loaded.filter((s) => s.includes('Cinzel"')).length, 1);
    assert.equal(await op2EnsureFont('nope'), false);
  } finally {
    setOp2FontEnv(undefined);
  }
  // the words only ever take selected faces
  const line = (ws: Array<[string, number, number]>, end: number): LyricLine => ({ id: ws[0][0], start: ws[0][1], end, text: ws.map((w) => w[0]).join(' '), words: ws.map(([text, start, e]) => ({ text, start, end: e })) }) as unknown as LyricLine;
  const song = Array.from({ length: 12 }, (_, i) => line([[`w${i}`, i * 2, i * 2 + 0.8], [`x${i}`, i * 2 + 0.8, i * 2 + 1.6]], i * 2 + 1.9));
  const s = { ...ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION } } as never), fontRandOn: true, fontRandApply: 'every' as const, fontRandEvery: 1, fontRandList: ['cinzel', 'pacifico', 'lora'] };
  const plan = buildOp2Plan(song, s, 30);
  const picked = new Set(op2FontChoices(plan, s, 7).values());
  assert.ok(picked.size >= 2 && [...picked].every((id) => s.fontRandList.includes(id)), [...picked].join(','));
});
