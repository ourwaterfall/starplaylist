import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricProject } from '../types/studio';
import { ANIMATION_STYLES, createDemoProject } from '../data/presets';
import { normalizeProjectStyles, presetDefaults, resetActiveStyle, switchProjectStyle } from './styleSettings';
import { sanitizeProjectForCloud } from './lyrics';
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
  kennDrops,
  kennSceneIndexAt,
  kennSettings,
  kennWatermarkOn,
  smearProgress,
  splitOpen,
  stackRowsBalanced,
  swapOps,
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
  assert.equal(s.wmText, '@Ken lyrics');
  assert.equal(s.wmMode, 'giant');
});

test('settings are validated (bad values fall back, ranges clamp)', () => {
  const s = kennSettings({ kenn: { dark: 'navy', light: '#abcdef', flip: 'sometimes' as never, textSize: 9999, rain: -5, wmText: 42 as never } });
  assert.equal(s.dark, KENN_DEFAULTS.dark);
  assert.equal(s.light, '#ABCDEF');
  assert.equal(s.flip, 'word');
  assert.equal(s.textSize, 200);
  assert.equal(s.rain, 0);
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

test('exits: smear over the last smearMs, circle wipe in the last 0.17 s (ease-in), scenes cover the timeline', () => {
  const plan = buildKennPlan(REF, S({ giantMode: 'list', giantWords: 'baby, gold, sensitive', circle: false }));
  const sc = plan.scenes[0];
  assert.equal(sc.exit, 'smear');
  assert.equal(smearProgress(sc, sc.end - 0.5, 240), 0);
  assert.ok(smearProgress(sc, sc.end - 0.12, 240) > 0.4);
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
  assert.deepEqual(kennDrops(3, 5.5, 60), kennDrops(3, 5.5, 60));
  assert.equal(kennDrops(3, 5.5, 0).length, 0);
});

test('stack rows are balanced by length ("it\'s pure perfection / when we kiss and")', () => {
  assert.deepEqual(stackRowsBalanced(["it's", 'pure', 'perfection', 'when', 'we', 'kiss', 'and']), [3, 4]);
  assert.deepEqual(stackRowsBalanced(['a']), [1]);
});

test('watermark: under plain giant words by default (BABY), never when blank', () => {
  const s = S();
  assert.equal(kennWatermarkOn(s, { kind: 'giant', fx: 'plain', companion: null }), true);
  assert.equal(kennWatermarkOn(s, { kind: 'giant', fx: 'echo', companion: null }), false);
  assert.equal(kennWatermarkOn(s, { kind: 'build', fx: 'plain', companion: null }), false);
  assert.equal(kennWatermarkOn(S({ wmMode: 'always' }), null), true);
  assert.equal(kennWatermarkOn(S({ wmText: '  ' }), { kind: 'giant', fx: 'plain', companion: null }), false);
});

test('rain swap maps each colour onto the other exactly (P + N - x per channel)', () => {
  const { diff, add } = swapOps('#000127', '#D3DDF2');
  const apply = (x: number[]) => x.map((v, i) => Math.abs(v - diff[i]) + add[i]);
  assert.deepEqual(apply([0, 1, 39]), [211, 221, 242]);
  assert.deepEqual(apply([211, 221, 242]), [0, 1, 39]);
});

test('Firestore: the style map stays within 80 keys with the nested kenn field kept; switching / reset keep settings apart', () => {
  const keys = Object.keys(presetDefaults('kenn-v1')).length + 1;
  assert.ok(keys <= 80, `${keys} style fields`);
  let p: LyricProject = { ...createDemoProject(), style: presetDefaults('kinetic-flip'), styleSettings: {} };
  p = switchProjectStyle(p, 'kenn-v1');
  p = { ...p, style: { ...p.style, kenn: { ...kennSettings(p.style), rain: 12, wmText: '@me' } } };
  const cloud = sanitizeProjectForCloud(p, 'u1') as unknown as { style: Record<string, unknown> };
  assert.ok(Object.keys(cloud.style).length <= 80);
  assert.equal((cloud.style.kenn as { rain: number }).rain, 12);
  p = switchProjectStyle(p, 'ourplaylist-v1');
  p = switchProjectStyle(p, 'kenn-v1');
  assert.equal(kennSettings(p.style).wmText, '@me');
  const n = normalizeProjectStyles(JSON.parse(JSON.stringify(p)));
  assert.equal(kennSettings(n.style).rain, 12, 'kept through a reload');
  p = resetActiveStyle(p);
  assert.equal(kennSettings(p.style).rain, KENN_DEFAULTS.rain);
  const a = presetDefaults('kenn-v1');
  a.kenn = { ...a.kenn, rain: 1 };
  assert.notEqual(kennSettings(presetDefaults('kenn-v1')).rain, 1, 'independent copies');
});
