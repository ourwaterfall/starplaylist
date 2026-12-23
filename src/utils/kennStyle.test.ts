import test from 'node:test';
import { syllableSteps } from './syllableTiming';
import assert from 'node:assert/strict';
import type { LyricLine, LyricProject } from '../types/studio';
import { ANIMATION_STYLES, createDemoProject } from '../data/presets';
import { normalizeProjectStyles, presetDefaults, resetActiveStyle, switchProjectStyle } from './styleSettings';
import { sanitizeProjectForCloud } from './lyrics';
import { withResolvedWatermark } from './watermarkCreator';
import {
  KENN_DEFAULTS,
  KENN_ECHO_LIFE,
  buildKennPlan,
  buildLetters,
  circleProgress,
  echoGhosts,
  flipCount,
  giantList,
  giantText,
  kennBgLight,
  KENN_PALETTES,
  outlineChunk,
  squeezeOn,
  kennSceneIndexAt,
  kennSettings,
  kennWatermarkOn,
  splitOpen,
  stackRowsBalanced,
  visibleWords,
  type KennSettings,
} from './kennStyle';

const mk = (id: string, words: Array<[string, number]>, end: number): LyricLine => {
  const ws = words.map(([text, start], i) => ({ text, start, end: words[i + 1]?.[1] ?? end }));
  return { id, text: ws.map((w) => w.text).join(' '), start: ws[0].start, end, words: ws };
};

// The first lines of the reference clip (1000032780), timed from its frames.
const REF: LyricLine[] = [
  mk('a', [['sugar', 1.2], ['honey', 2.22], ['sexy', 2.95], ['baby', 3.72]], 4.7),
  mk('b', [['when', 4.72], ['we', 4.98], ['touch', 5.22], ['it', 5.72], ['turns', 5.97], ['to', 6.22], ['gold', 6.68]], 8.1),
  mk('c', [['sensitive', 8.22]], 9.8),
  mk('d', [['And', 10.0], ['Delicate', 10.25], ['Kinda', 10.6], ['Like', 10.9], ['a', 11.1], ['Tuberose', 11.3]], 14.6),
];
const S = (patch: Partial<KennSettings> = {}): KennSettings => kennSettings({ kenn: { ...KENN_DEFAULTS, ...patch } });

test('preset: exact name, 16:9, settings nested in one field, shared watermark blank, own handle "@Ken lyrics"', () => {
  const preset = ANIMATION_STYLES.find((p) => p.id === 'kenn-v1');
  assert.ok(preset);
  assert.equal(preset.label, 'kenn v1');
  const d = presetDefaults('kenn-v1');
  assert.equal(d.animationStyle, 'kenn-v1');
  assert.equal(d.aspectRatio, '16:9');
  assert.equal(d.watermarkText, '', 'the shared watermark stays blank');
  assert.equal(typeof d.kenn, 'object');
  const s = kennSettings(d);
  assert.equal(s.dark, '#000127');
  assert.equal(s.light, '#D3DDF2');
  assert.equal(s.flip, 'word');
  assert.equal(s.wmText, '', 'the box is blank: the creator handle is drawn instead');
  assert.equal(withResolvedWatermark(s, d).wmText, '@Ken lyrics');
  // old saves that stored the previous default read as blank (same handle drawn)
  assert.equal(kennSettings({ kenn: { wmText: '@Ken lyrics' } }).wmText, '');
  assert.equal(s.wmMode, 'giant');
});

test('settings are validated (bad values fall back, ranges clamp)', () => {
  const s = kennSettings({ kenn: { dark: 'navy', light: '#abcdef', flip: 'sometimes' as never, textSize: 9999, grain: -5, wmText: 42 as never } });
  assert.equal(s.dark, KENN_DEFAULTS.dark);
  assert.equal(s.light, '#ABCDEF');
  assert.equal(s.flip, 'word');
  assert.equal(s.textSize, 200);
  assert.equal(s.grain, 0);
  assert.equal(s.wmText, KENN_DEFAULTS.wmText);
  assert.deepEqual(kennSettings(undefined), kennSettings({}));
});

test('giant words: listed words / phrases, ALL CAPS words, punctuation and apostrophes dropped', () => {
  assert.deepEqual(giantList('gold, dont forget ,, Sensitive'), [['gold'], ['dont', 'forget'], ['sensitive']]);
  assert.equal(giantText("Don't forget,"), 'DONT FORGET');
  const plan = buildKennPlan(REF, S({ giantMode: 'list', giantWords: 'baby, gold, sensitive' }));
  const giants = plan.scenes.filter((x) => x.kind === 'giant').map((x) => giantText(x.words.map((w) => w.text).join(' ')));
  assert.deepEqual(giants, ['BABY', 'GOLD', 'SENSITIVE']);
  const caps = buildKennPlan([mk('x', [['we', 1], ['are', 1.3], ['GOLD', 1.6]], 3)], S({ giantMode: 'auto', giantChance: 0 }));
  assert.equal(caps.scenes[caps.scenes.length - 1].kind, 'giant', 'words in capitals always go giant');
  const off = buildKennPlan(REF, S({ giantMode: 'off', giantWords: 'gold' }));
  assert.ok(off.scenes.every((x) => x.kind !== 'giant'));
});

test('a line is cut around its giant word: the words before type on, the giant word is its own scene', () => {
  const plan = buildKennPlan(REF.slice(0, 1), S({ giantMode: 'list', giantWords: 'baby', scatterChance: 0, stackChance: 0, karaokeChance: 0, thinChance: 0 }));
  assert.equal(plan.scenes.length, 2);
  assert.equal(plan.scenes[0].kind, 'build');
  assert.deepEqual(plan.scenes[0].words.map((w) => w.text), ['sugar', 'honey', 'sexy']);
  assert.equal(plan.scenes[1].kind, 'giant');
  assert.equal(plan.scenes[0].end, 3.72, 'the line holds until the giant word cuts in');
  // the build types word by word
  assert.equal(visibleWords(plan.scenes[0], 1.5), 1);
  assert.equal(visibleWords(plan.scenes[0], 2.5), 2);
  assert.equal(visibleWords(plan.scenes[0], 3.0), 3);
});

test('background flips on every new word (reference: sugar light, honey dark, sexy light, BABY dark), dark before the first word', () => {
  const plan = buildKennPlan(REF.slice(0, 1), S({ giantMode: 'list', giantWords: 'baby' }));
  assert.equal(kennBgLight(plan, 0.5), false, 'opens dark');
  assert.equal(kennBgLight(plan, 1.5), true);
  assert.equal(kennBgLight(plan, 2.5), false);
  assert.equal(kennBgLight(plan, 3.2), true);
  assert.equal(kennBgLight(plan, 4.0), false);
  assert.equal(flipCount(plan, 10), 4);
  const perLine = buildKennPlan(REF.slice(0, 1), S({ giantMode: 'list', giantWords: 'baby', flip: 'scene' }));
  assert.deepEqual(perLine.flips, [1.2, 3.72]);
});

test('split: the next line opens in the giant word with a 0.2 s ease, the giant scene holds it', () => {
  const plan = buildKennPlan(REF.slice(2), S({ giantMode: 'list', giantWords: 'sensitive', split: true, splitChance: 100 }));
  assert.equal(plan.scenes.length, 1);
  const g = plan.scenes[0];
  assert.equal(g.kind, 'giant');
  assert.ok(g.companion);
  assert.equal(g.companionStart, 10.0);
  assert.equal(splitOpen(g, 9.9), 0);
  assert.ok(splitOpen(g, 10.1) > 0.5 && splitOpen(g, 10.1) < 1);
  assert.equal(splitOpen(g, 10.3), 1);
  assert.notEqual(g.fx, 'echo', 'no echo ghosts behind a split word');
  const none = buildKennPlan(REF.slice(2), S({ giantMode: 'list', giantWords: 'sensitive', split: false }));
  assert.equal(none.scenes.length, 2);
});

test('build: the first part of the giant word, then the whole word half way through it (SENSI -> SENSITIVE)', () => {
  const w = { text: 'sensitive', start: 8.22, end: 10.0 };
  assert.equal(buildLetters(w, 8.3, 'SENSITIVE'), 5);
  assert.equal(buildLetters(w, 9.2, 'SENSITIVE'), 9);
});

test('echo ghost: zooms out 1.2x -> ~1.9x, slides left, fades towards the background in 4-frame steps, gone after 1 s', () => {
  const a = echoGhosts(0.06)[0];
  const b = echoGhosts(0.46)[0];
  const c = echoGhosts(0.9)[0];
  assert.ok(Math.abs(a.scale - 1.31) < 0.04, `scale ${a.scale}`);
  assert.ok(Math.abs(b.scale - 1.74) < 0.04);
  assert.ok(a.dx > 0 && c.dx < 0, 'slides from the right to the left');
  assert.ok(a.mix < b.mix && b.mix < c.mix);
  assert.equal(echoGhosts(0.14)[0].mix, echoGhosts(0.2)[0].mix, 'stepped like the reference');
  assert.equal(echoGhosts(KENN_ECHO_LIFE + 0.01).length, 0);
  assert.equal(echoGhosts(0.1).length, 3, 'two trailing copies early on');
});

test('exits: hard cuts (no smear any more), circle wipe in the last 0.17 s (ease-in), scenes cover the timeline', () => {
  const plan = buildKennPlan(REF, S({ giantMode: 'list', giantWords: 'baby, gold, sensitive', circle: false }));
  assert.ok(plan.scenes.every((x) => x.exit === 'cut'));
  const circ = { end: 10, exit: 'circle' as const };
  assert.equal(circleProgress(circ, 9.8), 0);
  assert.ok(circleProgress(circ, 9.9) > 0 && circleProgress(circ, 9.9) < 0.5);
  assert.equal(circleProgress(circ, 10.001), 0);
  for (let i = 0; i < plan.scenes.length; i++) {
    const s = plan.scenes[i];
    assert.ok(s.end > s.start);
    if (i + 1 < plan.scenes.length) assert.ok(s.end <= plan.scenes[i + 1].start + 1e-9);
    assert.equal(kennSceneIndexAt(plan, (s.start + s.end) / 2), i);
  }
  assert.equal(kennSceneIndexAt(plan, 0.5), -1);
});

test('deterministic: the same lyrics + seed give the same plan; another seed can differ', () => {
  const a = buildKennPlan(REF, S({ seed: 7 }));
  const b = buildKennPlan(REF, S({ seed: 7 }));
  assert.deepEqual(a, b);
  const kinds = new Set<string>();
  for (let seed = 0; seed < 40; seed++) kinds.add(buildKennPlan(REF, S({ seed })).scenes.map((x) => x.kind + x.fx).join());
  assert.ok(kinds.size > 3, 'seeds vary the layouts');
});

test('stack rows are balanced by length ("it\'s pure perfection / when we kiss and")', () => {
  assert.deepEqual(stackRowsBalanced(["it's", 'pure', 'perfection', 'when', 'we', 'kiss', 'and']), [3, 4]);
  assert.deepEqual(stackRowsBalanced(['a']), [1]);
});

test('watermark: under plain giant words by default (BABY), never when the resolved text is empty', () => {
  const R = (patch: Partial<KennSettings> = {}) => withResolvedWatermark(S(patch), { animationStyle: 'kenn-v1' });
  const s = R();
  assert.equal(kennWatermarkOn(s, { kind: 'giant', fx: 'plain', companion: null }), true);
  assert.equal(kennWatermarkOn(s, { kind: 'giant', fx: 'echo', companion: null }), false);
  assert.equal(kennWatermarkOn(s, { kind: 'build', fx: 'plain', companion: null }), false);
  assert.equal(kennWatermarkOn(R({ wmMode: 'always' }), null), true);
  assert.equal(kennWatermarkOn(R({ wmMode: 'off' }), null), false);
  assert.equal(kennWatermarkOn(S({ wmText: '  ' }), { kind: 'giant', fx: 'plain', companion: null }), false);
});

function lum(hex: string): number {
  const c = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

test('palettes: 35+ named deep-dark / pale-tint pairs with strong contrast; a preset id sets both colours; custom keeps its own', () => {
  assert.ok(KENN_PALETTES.length >= 35, `${KENN_PALETTES.length} palettes`);
  assert.equal(new Set(KENN_PALETTES.map((p) => p.id)).size, KENN_PALETTES.length, 'unique ids');
  assert.equal(new Set(KENN_PALETTES.map((p) => p.label)).size, KENN_PALETTES.length, 'unique names');
  for (const p of KENN_PALETTES) {
    assert.ok(contrast(p.dark, p.light) >= 10, `${p.label} contrast ${contrast(p.dark, p.light).toFixed(1)}`);
    assert.ok(lum(p.dark) < 0.03 && lum(p.light) > 0.6, `${p.label}: deep dark + pale tint`);
  }
  assert.deepEqual(KENN_PALETTES[0], { id: 'navy-ice', label: 'Navy / Ice', dark: '#000127', light: '#D3DDF2' }, 'the reference first');
  const forest = kennSettings({ kenn: { palette: 'forest-mint' } });
  assert.equal(forest.dark, '#03200F');
  assert.equal(forest.light, '#D8F0E0');
  const custom = kennSettings({ kenn: { palette: 'custom', dark: '#111111', light: '#eeeeee' } });
  assert.deepEqual([custom.dark, custom.light], ['#111111', '#EEEEEE']);
  // a v1 save (no palette field): its own colours become custom, untouched ones the reference palette
  assert.equal(kennSettings({ kenn: { v: 1, dark: '#222222', light: '#DDDDDD' } }).palette, 'custom');
  assert.equal(kennSettings({ kenn: { v: 1, dark: '#000127', light: '#D3DDF2' } }).palette, 'navy-ice');
  assert.equal(kennSettings({ kenn: { palette: 'nope' } }).palette, 'navy-ice');
});

test('v1 saves load: rain / smear fields are ignored, every other setting kept', () => {
  const s = kennSettings({ kenn: { v: 1, rain: 80, smear: true, smearMs: 300, wobble: 35, seed: 9 } as never });
  assert.equal(s.seed, 9);
  assert.equal(s.wobble, 35, 'an explicit wobble is kept');
  assert.equal('rain' in s, false);
  assert.equal('smear' in s, false);
  assert.equal(KENN_DEFAULTS.wobble, 0, 'no rain refraction by default (Fractal Warp instead)');
});

test('outline giant words light up syllable by syllable and stay lit (SHA, then SHADOW)', () => {
  const sh = { words: [{ text: 'shadow', start: 2, end: 3 }], start: 2 };
  assert.equal(outlineChunk(sh, 1.99, 'SHADOW'), null, 'all outlined before it is sung');
  assert.deepEqual(outlineChunk(sh, 2, 'SHADOW'), [0, 3], 'SHA lit the moment it is sung, DOW still an outline');
  // DOW at the shared syllable timing (syllable length: "sha" 1.4 vs "dow" 1.65 x 1.2 -> 2.414 s)
  const dow = syllableSteps(['sha', 'shadow'], 2, 3).times[1];
  assert.ok(dow > 2.3 && dow < 2.5, String(dow));
  assert.deepEqual(outlineChunk(sh, dow - 0.01, 'SHADOW'), [0, 3]);
  assert.deepEqual(outlineChunk(sh, dow, 'SHADOW'), [0, 6], 'DOW lights on its own syllable; SHA stays lit');
  const sc = { words: [{ text: 'immaturity', start: 8.88, end: 10.2 }], start: 8.88 };
  let prev = 0;
  for (let t = 8.88; t < 10.3; t += 0.02) {
    const c = outlineChunk(sc, t, 'IMMATURITY')!;
    assert.equal(c[0], 0, 'cumulative: never goes back to an outline');
    assert.ok(c[1] >= prev && [2, 4, 7, 10].includes(c[1]), `hard syllable steps only: ${c[1]}`);
    prev = c[1];
  }
  assert.equal(prev, 10);
  const two = { words: [{ text: 'dont', start: 19.4, end: 19.9 }, { text: 'forget', start: 19.9, end: 21 }], start: 19.4 };
  assert.deepEqual(outlineChunk(two, 19.6, 'DONT FORGET'), [0, 4]);
  assert.deepEqual(outlineChunk(two, 20.0, 'DONT FORGET'), [0, 8], 'DONT stays lit, FOR lights');
  assert.deepEqual(outlineChunk(two, 20.6, 'DONT FORGET'), [0, 11]);
});

test('squeeze flash: one frame at the start of the scenes picked for it', () => {
  const sc = { squeeze: true, start: 5, end: 7 };
  assert.equal(squeezeOn(sc, 4.99), false);
  assert.equal(squeezeOn(sc, 5.0), true);
  assert.equal(squeezeOn(sc, 5.0 + 1 / 30), true);
  assert.equal(squeezeOn(sc, 5.0 + 2 / 30), false);
  assert.equal(squeezeOn({ ...sc, squeeze: false }, 5.01), false);
  let n = 0;
  let total = 0;
  for (let seed = 0; seed < 30; seed++) {
    const plan = buildKennPlan(REF, S({ seed }));
    total += plan.scenes.length - 1;
    n += plan.scenes.filter((x) => x.squeeze).length;
  }
  assert.ok(n > 0 && n < total * 0.4, `some cuts squeeze (${n}/${total})`);
  assert.ok(buildKennPlan(REF, S({ squeeze: false })).scenes.every((x) => !x.squeeze));
});

test('long lines prefer stacked / outline-caps / thin layouts; layouts rarely repeat back to back', () => {
  const long = (i: number) => mk(`l${i}`, ["you", 'know', 'you', 'are', 'my', 'treasure', 'chest'].map((w, k) => [w, i * 4 + k * 0.4] as [string, number]), i * 4 + 3.5);
  const lines = Array.from({ length: 30 }, (_, i) => long(i));
  const plan = buildKennPlan(lines, S({ giantMode: 'off' }));
  const kinds = plan.scenes.map((x) => x.kind);
  const fancy = kinds.filter((k) => k === 'stack' || k === 'karaoke' || k === 'thin').length;
  assert.ok(fancy / kinds.length > 0.55, `long lines mostly stacked / caps / thin (${fancy}/${kinds.length})`);
  let repeats = 0;
  for (let i = 1; i < kinds.length; i++) if (kinds[i] === kinds[i - 1]) repeats++;
  assert.equal(repeats, 0, 'never the same layout twice in a row');
});

test('Firestore: the style map stays within 80 keys with the nested kenn field kept; switching / reset keep settings apart', () => {
  const keys = Object.keys(presetDefaults('kenn-v1')).length + 1;
  assert.ok(keys <= 80, `${keys} style fields`);
  let p: LyricProject = { ...createDemoProject(), style: presetDefaults('kinetic-flip'), styleSettings: {} };
  p = switchProjectStyle(p, 'kenn-v1');
  p = { ...p, style: { ...p.style, kenn: { ...kennSettings(p.style), grain: 12, wmText: '@me' } } };
  const cloud = sanitizeProjectForCloud(p, 'u1') as unknown as { style: Record<string, unknown> };
  assert.ok(Object.keys(cloud.style).length <= 80);
  assert.equal((cloud.style.kenn as { grain: number }).grain, 12);
  p = switchProjectStyle(p, 'ourplaylist-v1');
  p = switchProjectStyle(p, 'kenn-v1');
  assert.equal(kennSettings(p.style).wmText, '@me');
  const n = normalizeProjectStyles(JSON.parse(JSON.stringify(p)));
  assert.equal(kennSettings(n.style).grain, 12, 'kept through a reload');
  p = resetActiveStyle(p);
  assert.equal(kennSettings(p.style).grain, KENN_DEFAULTS.grain);
  const a = presetDefaults('kenn-v1');
  a.kenn = { ...a.kenn, grain: 1 };
  assert.notEqual(kennSettings(presetDefaults('kenn-v1')).grain, 1, 'independent copies');
});

test('v3: words that share a start are spaced out (none skipped), solo lines, lower-case starts', async () => {
  const { spaceOutWords, lowerFirstWord, kennLineWords, KENN_MIN_WORD_SEC, buildKennPlan, kennSettings, visibleWords } = await import('./kennStyle');
  const ws = [{ start: 1 }, { start: 1 }, { start: 1.02 }, { start: 1.02 }, { start: 2 }];
  spaceOutWords(ws, 3);
  for (let i = 1; i < ws.length; i++) assert.ok(ws[i].start - ws[i - 1].start >= KENN_MIN_WORD_SEC - 1e-9, `word ${i} too close`);
  // every word of a bunched 4-word line gets frames of its own
  const line = { id: 'x', text: 'i am good without', start: 5, end: 5.6, words: ['i', 'am', 'good', 'without'].map((text) => ({ text, start: 5, end: 5.1 })) };
  const words = kennLineWords(line as never);
  const seen = new Set<number>();
  for (let t = 5; t < 5.6; t += 1 / 30) seen.add(visibleWords({ words }, t));
  assert.deepEqual([...seen].filter((n) => n > 0).sort(), [1, 2, 3, 4]);
  assert.equal(lowerFirstWord('Scared'), 'scared');
  assert.equal(lowerFirstWord("Don't"), "don't");
  assert.equal(lowerFirstWord('I'), 'I');
  assert.equal(lowerFirstWord("I'm"), "I'm");
  assert.equal(lowerFirstWord('IMMATURITY'), 'IMMATURITY');
  const s = kennSettings({ kenn: { v: 3, soloChance: 100, giantMode: 'off' } });
  const plan = buildKennPlan([{ id: 'a', text: "i'm good without you", start: 1, end: 3 } as never], s);
  assert.equal(plan.scenes[0].kind, 'solo');
  const old = kennSettings({ kenn: { v: 2, scriptChance: 30 } });
  assert.equal(old.scriptChance, 60, 'untouched v2 default moves to the v3 one');
});
