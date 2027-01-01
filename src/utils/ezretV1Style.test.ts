import test from 'node:test';
import { SHARED_FONTS } from './fontCatalogue';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  EZRET_COMBOS,
  EZRET_GEOM,
  EZRET_LINE_FONTS,
  EZRET_BIG_FONTS,
  EZRET_V1_DEFAULTS,
  EZRET_V1_SPEC,
  EZRET_CUSTOM_BIG_SQUEEZE,
  ezretBigFace,
  ezretBigFit,
  ezretBigText,
  ezretChunks,
  ezretColors,
  ezretCutAt,
  ezretCutLead,
  ezretCutProgress,
  ezretEndFadeAt,
  ezretFillStretch,
  ezretFlicker,
  ezretHash,
  ezretIntroProgress,
  ezretLandingK,
  ezretLineFace,
  ezretPlanKey,
  ezretPrefixes,
  ezretResetToReference,
  ezretStateAt,
  ezretV1FontLoads,
  ezretV1Settings,
  ezretWeave,
  planEzret,
  type EzretV1Settings,
} from './ezretV1Style';
import { ANIMATION_STYLES } from '../data/presets';
import { familyCreator, STYLE_FAMILIES } from '../data/styleLibrary';
import { STYLE_EFFECTS, readPath, writePath } from './styleEffects';
import { presetDefaults } from './styleSettings';

/** A lyric line whose words have their own start / end and whose line holds until lineEnd. */
function line(text: string, spans: Array<[number, number]>, lineEnd: number): LyricLine {
  const ws = text.split(' ').map((w, i) => ({ text: w, start: spans[i][0], end: spans[i][1] }));
  return { id: `l${spans[0][0]}`, text, start: spans[0][0], end: lineEnd, words: ws } as unknown as LyricLine;
}
/** One short word, one multi-word typed line, one long word and a five-word line. */
const LINES: LyricLine[] = [
  line('other', [[0.5, 1.2]], 1.8),
  line('Baby there is no', [[2.0, 2.3], [2.3, 2.6], [2.6, 2.8], [2.8, 3.2]], 3.4),
  line('paparazzi', [[3.6, 4.9]], 5.6),
  line('we light it up tonight', [[6.0, 6.4], [6.4, 6.8], [6.8, 7.0], [7.0, 7.3], [7.3, 8.0]], 9.0),
];
const S = (patch: Partial<EzretV1Settings> = {}): EzretV1Settings => ({ ...EZRET_V1_DEFAULTS, ...patch });
const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('settings: defaults fill a blank save, ranges clamp, broken values fall back', () => {
  const d = ezretV1Settings({});
  assert.deepEqual(d, EZRET_V1_DEFAULTS);
  assert.deepEqual(ezretV1Settings(null), EZRET_V1_DEFAULTS);
  const s = ezretV1Settings({
    ezretV1: {
      wType: 500,
      wSlam: -20,
      transDur: 0.001,
      flicker: -3,
      halo: 999,
      maxWords: 99,
      endFade: 'x',
      wmText: 'a'.repeat(100),
      combo: 'not-a-combo',
      light: 'red',
      dark: '#abc',
      lineFont: 'nope',
      bigFont: 'custom:My Big Font',
      wmSide: 'auto',
      grow: 'yes',
      flip: 0,
      seed: 1e9,
    } as never,
  });
  assert.equal(s.wType, EZRET_V1_SPEC.wType.max);
  assert.equal(s.wSlam, 0);
  assert.equal(s.transDur, 0.02);
  assert.equal(s.flicker, 0);
  assert.equal(s.halo, 200);
  assert.equal(s.maxWords, 8);
  assert.equal(s.endFade, EZRET_V1_DEFAULTS.endFade);
  assert.equal(s.wmText.length, 64);
  assert.equal(s.combo, 'reference');
  assert.equal(s.light, EZRET_V1_DEFAULTS.light);
  assert.equal(s.dark, EZRET_V1_DEFAULTS.dark);
  assert.equal(s.lineFont, 'instrument');
  assert.equal(s.bigFont, 'custom:My Big Font');
  assert.equal(s.wmSide, 'auto');
  assert.equal(s.grow, true);
  assert.equal(s.flip, true);
  assert.equal(s.seed, 99999);
  assert.equal(ezretV1Settings({ ezretV1: { maxWords: 3.6 } }).maxWords, 4);
});

test('20 smooth colour pairs: unique ids, valid hex, the first is the reference neutral', () => {
  assert.equal(EZRET_COMBOS.length, 20);
  assert.equal(new Set(EZRET_COMBOS.map((c) => c.id)).size, 20);
  for (const c of EZRET_COMBOS) for (const k of ['light', 'dark', 'inkLight', 'inkDark'] as const) assert.match(c[k], /^#[0-9A-F]{6}$/, `${c.id}.${k}`);
  assert.deepEqual(EZRET_COMBOS[0], { id: 'reference', label: 'Reference grey', light: '#F3F3F3', dark: '#000000', inkLight: '#050505', inkDark: '#F4F4F4' });
  assert.deepEqual(ezretColors({ combo: 'navy-mist', light: '#111111', inkLight: '#222222', dark: '#333333', inkDark: '#444444' }), { light: '#E4EDF8', inkLight: '#0B1B2E', dark: '#0B1B2E', inkDark: '#E4EDF8' });
  assert.deepEqual(ezretColors({ combo: 'custom', light: '#111111', inkLight: '#222222', dark: '#333333', inkDark: '#444444' }), { light: '#111111', inkLight: '#222222', dark: '#333333', inkDark: '#444444' });
});

test('Reset all effects goes back to the reference but keeps the typed watermark, uploaded fonts and seed', () => {
  const r = ezretResetToReference(S({ wType: 0, flicker: 20, halo: 0, combo: 'navy-mist', wmText: '@me', lineFont: 'custom:My Serif', bigFont: 'anton', seed: 42 }));
  assert.equal(r.wType, EZRET_V1_DEFAULTS.wType);
  assert.equal(r.flicker, EZRET_V1_DEFAULTS.flicker);
  assert.equal(r.halo, EZRET_V1_DEFAULTS.halo);
  assert.equal(r.combo, 'reference');
  assert.equal(r.wmText, '@me');
  assert.equal(r.lineFont, 'custom:My Serif');
  assert.equal(r.bigFont, 'oswald');
  assert.equal(r.seed, 42);
});

test('syllable pieces follow the reference ("o|ther", "pa|pa|ra|zzi", "to|night")', () => {
  assert.deepEqual(ezretChunks('other'), ['o', 'ther']);
  assert.deepEqual(ezretChunks('famous'), ['fa', 'mous']);
  assert.deepEqual(ezretChunks('until'), ['un', 'til']);
  assert.deepEqual(ezretChunks('paparazzi'), ['pa', 'pa', 'ra', 'zzi']);
  assert.deepEqual(ezretChunks('superstar'), ['su', 'per', 'star']);
  assert.deepEqual(ezretChunks('tonight'), ['to', 'night']);
  assert.deepEqual(ezretChunks('Melody'), ['Me', 'lody']);
  assert.deepEqual(ezretChunks('love'), ['love']);
  assert.deepEqual(ezretChunks('light'), ['light']);
  for (const w of ['paparazzi', 'everybody', 'superstar', 'famous', 'nobody']) assert.ok(ezretChunks(w).length <= 4, w);
  // the pieces always join back into the word
  for (const w of ['paparazzi', 'Melody', 'tonight', 'Baby', "Don't"]) assert.equal(ezretChunks(w).join(''), w);
  assert.deepEqual(ezretPrefixes('paparazzi'), ['pa', 'papa', 'papara', 'paparazzi']);
  assert.equal(ezretBigText("Don't, stop!"), "DON'TSTOP");
  assert.equal(ezretBigText('baby~'), 'BABY');
});

test('flicker: a one-sided smooth dip of the reference strength; weave: a few pixels of drift', () => {
  let sum = 0;
  let sum2 = 0;
  let min = 1;
  let max = 0;
  let n = 0;
  for (let t = 0; t < 20; t += 1 / 30) {
    const v = ezretFlicker(t, 1, 9);
    sum += v;
    sum2 += v * v;
    min = Math.min(min, v);
    max = Math.max(max, v);
    n++;
  }
  const mean = sum / n;
  const std = Math.sqrt(sum2 / n - mean * mean);
  assert.ok(mean > 0.88 && mean < 0.95, `mean ${mean}`);
  assert.ok(std > 0.03 && std < 0.08, `std ${std}`);
  assert.ok(min > 0.72 && min < 0.86, `min ${min}`);
  assert.ok(max <= 1);
  assert.equal(ezretFlicker(1.23, 1, 0), 1);
  assert.equal(ezretFlicker(1.23, 1, 9), ezretFlicker(1.23, 1, 9));
  assert.notEqual(ezretFlicker(1.23, 1, 9), ezretFlicker(1.23, 2, 9));
  assert.ok(ezretFlicker(1.23, 1, 25) < ezretFlicker(1.23, 1, 9));
  assert.deepEqual(ezretWeave(1, 1, 0), { dx: 0, dy: 0, k: 1 });
  const w = ezretWeave(1.7, 1, 100);
  assert.ok(Math.abs(w.dx) < 0.006 && Math.abs(w.dy) < 0.003 && Math.abs(w.k - 1) < 0.005);
  assert.deepEqual(ezretWeave(1.7, 1, 100), w);
  assert.deepEqual(ezretWeave(1.7, 1, 200).dx, w.dx * 2);
  const h = ezretHash(3, 10, 2);
  assert.ok(h >= 0 && h < 1);
  assert.equal(h, ezretHash(3, 10, 2));
  assert.notEqual(h, ezretHash(3, 10, 3));
});

test('the planner gives the test lyric the reference choreography with the default settings', () => {
  const plan = planEzret(LINES, S(), 12);
  assert.deepEqual(
    plan.states.map((s) => s.kind),
    ['slam', 'slam', 'line', 'line', 'line', 'line', 'fill', 'fill', 'fill', 'fill', 'line', 'line', 'line', 'line', 'line', 'line']
  );
  // "other" slams in pieces, built up
  assert.equal(plan.states[0].text, 'O');
  assert.equal(plan.states[0].prevText, 'OTHER');
  assert.equal(plan.states[1].text, 'OTHER');
  assert.equal(plan.states[0].first, true);
  assert.equal(plan.states[1].last, true);
  assert.equal(plan.states[0].t, 0.5);
  // the typed line grows word by word
  assert.deepEqual(plan.states.slice(2, 6).map((s) => s.text), ['Baby', 'Baby there', 'Baby there is', 'Baby there is no']);
  assert.deepEqual(plan.states.slice(2, 6).map((s) => s.prevText), ['', 'Baby', 'Baby there', 'Baby there is']);
  assert.deepEqual(plan.states.slice(2, 6).map((s) => s.t), [2.0, 2.3, 2.6, 2.8]);
  assert.equal(plan.states[2].first, true);
  assert.equal(plan.states[5].last, true);
  // "paparazzi" is outlined and fills in syllable by syllable
  assert.deepEqual(plan.states.slice(6, 10).map((s) => s.text), ['PA', 'PA', 'RA', 'ZZI']);
  assert.deepEqual(plan.states.slice(6, 10).map((s) => s.at), [0, 2, 4, 6]);
  assert.ok(plan.states.slice(6, 10).every((s) => s.prevText === 'PAPARAZZI'));
  assert.equal(plan.states[6].first, true);
  assert.equal(plan.states[9].last, true);
  // the five-word line types in syllable by syllable, the last piece ending on the full line
  assert.equal(plan.states[15].text, 'we light it up tonight');
  assert.equal(plan.states[15].prevText, 'we light it up to');
  assert.equal(plan.states[15].last, true);
  // every piece after the first lands after the one before it
  for (let i = 1; i < plan.states.length; i++) assert.ok(plan.states[i].t >= plan.states[i - 1].t + EZRET_GEOM.minStep * 0.5 - 1e-9);
  assert.deepEqual(plan.flips, plan.states.slice(1).map((s) => s.t));
  assert.equal(plan.first, 0.5);
  // deterministic
  assert.deepEqual(planEzret(LINES, S(), 12), plan);
});

test('backgrounds flip on every piece (or once per line with flip off); startLight swaps them', () => {
  const on = planEzret(LINES, S(), 12);
  assert.deepEqual(on.states.map((s) => s.bg), on.states.map((_, i) => (i % 2 === 0 ? 'light' : 'dark')));
  const dark = planEzret(LINES, S({ startLight: false }), 12);
  assert.deepEqual(dark.states.map((s) => s.bg), dark.states.map((_, i) => (i % 2 === 0 ? 'dark' : 'light')));
  const off = planEzret(LINES, S({ flip: false }), 12);
  // lines 0, 1, 2, 3 -> light, dark, light, dark
  assert.deepEqual(off.states.map((s) => s.bg), ['light', 'light', 'dark', 'dark', 'dark', 'dark', 'light', 'light', 'light', 'light', 'dark', 'dark', 'dark', 'dark', 'dark', 'dark']);
  assert.equal(off.flips.length, on.flips.length);
});

test('the watermark sits under a finished typed line that holds long enough; auto alternates sides', () => {
  const plan = planEzret(LINES, S(), 12);
  assert.deepEqual(plan.states.filter((s) => s.wm).map((s) => s.index), [5, 15]);
  assert.equal(plan.states[5].wmSide, 'left');
  assert.equal(plan.states[15].wmSide, 'left');
  // a longer hold requirement drops the shorter line, the last line always holds
  assert.deepEqual(planEzret(LINES, S({ wmHold: 0.9 }), 12).states.filter((s) => s.wm).map((s) => s.index), [15]);
  const auto = planEzret(LINES, S({ wmSide: 'auto' }), 12);
  assert.deepEqual(auto.states.filter((s) => s.wm).map((s) => s.wmSide), ['left', 'right']);
  const right = planEzret(LINES, S({ wmSide: 'right' }), 12);
  assert.ok(right.states.filter((s) => s.wm).every((s) => s.wmSide === 'right'));
  // a long-word fill-in never carries it
  assert.ok(plan.states.slice(6, 10).every((s) => !s.wm));
});

test('switched-off effects: wType 0 slams every word, wSlam 0 types, wFill 0 slams long words, grow off slams whole', () => {
  const noType = planEzret(LINES, S({ wType: 0 }), 12);
  assert.ok(!noType.states.some((s) => s.kind === 'line'));
  assert.ok(noType.states.some((s) => s.kind === 'slam'));
  assert.ok(noType.states.some((s) => s.kind === 'fill'));
  // "we light it up tonight" with typed lines off: every word is its own slam
  const words = noType.states.filter((s) => s.line === 3 && s.first).map((s) => s.prevText);
  assert.deepEqual(words, ['WE', 'LIGHT', 'IT', 'UP', 'TONIGHT']);

  const noSlam = planEzret(LINES, S({ wSlam: 0 }), 12);
  // "other" is now a typed line, "paparazzi" still fills in, the multi-word line still types
  assert.equal(noSlam.states[0].kind, 'line');
  assert.ok(!noSlam.states.some((s) => s.kind === 'slam'));
  assert.ok(noSlam.states.some((s) => s.kind === 'fill'));

  const noFill = planEzret(LINES, S({ wFill: 0 }), 12);
  assert.ok(!noFill.states.some((s) => s.kind === 'fill'));
  const pap = noFill.states.filter((s) => s.kind === 'slam' && s.prevText === 'PAPARAZZI');
  assert.deepEqual(pap.map((s) => s.text), ['PA', 'PAPA', 'PAPARA', 'PAPARAZZI']);

  const noGrow = planEzret(LINES, S({ grow: false }), 12);
  const other = noGrow.states.filter((s) => s.line === 0);
  assert.deepEqual(other.map((s) => s.text), ['OTHER']);
  // with everything off, the long word is typed too
  const none = planEzret(LINES, S({ wType: 0, wSlam: 0, wFill: 0 }), 12);
  assert.ok(none.states.every((s) => s.kind === 'line'));
});

test('lineCase lower lowercases typed lines only; long lines are cut to maxWords words', () => {
  const lower = planEzret(LINES, S({ lineCase: 'lower' }), 12);
  assert.equal(lower.states[2].text, 'baby');
  assert.equal(lower.states[15].text, 'we light it up tonight');
  const long = line('one two three four five six seven eight nine ten eleven twelve', Array.from({ length: 12 }, (_, i) => [i * 0.5, i * 0.5 + 0.45] as [number, number]), 6.2);
  const plan = planEzret([long], S({ maxWords: 5 }), 8);
  // 12 words -> 3 parts of 4 words, each its own typed line (line 0, 1, 2)
  assert.deepEqual([...new Set(plan.states.map((s) => s.line))], [0, 1, 2]);
  assert.equal(plan.states.filter((s) => s.last && s.kind === 'line').length, 3);
  assert.equal(plan.states[plan.states.length - 1].text, 'nine ten eleven twelve');
});

test('the end fades the last word to black (or holds with endFade 0)', () => {
  const plan = planEzret(LINES, S(), 12);
  close(plan.fadeOutFrom, 9.0);
  close(plan.fadeOutTo, 9.35);
  assert.equal(ezretEndFadeAt(plan, 8.9), 0);
  close(ezretEndFadeAt(plan, 9.175), 0.5);
  assert.equal(ezretEndFadeAt(plan, 9.4), 1);
  // with a known duration the fade ends 0.1 s before the song ends
  const early = planEzret(LINES, S(), 8.6);
  close(early.fadeOutFrom, 8.15);
  close(early.fadeOutTo, 8.5);
  const off = planEzret(LINES, S({ endFade: 0 }), 12);
  assert.equal(off.fadeOutFrom, Number.POSITIVE_INFINITY);
  assert.equal(ezretEndFadeAt(off, 100), 0);
  // a longer fade starts earlier
  const long = planEzret(LINES, S({ endFade: 1.0 }), 12);
  close(long.fadeOutFrom, 9.0);
  close(long.fadeOutTo, 10.0);
});

test('state lookup, cut dissolve, intro fade and landing shapes', () => {
  const plan = planEzret(LINES, S(), 12);
  assert.equal(ezretStateAt(plan, 0.4), -1);
  assert.equal(ezretStateAt(plan, 0.5), 0);
  assert.equal(ezretStateAt(plan, 0.787), 0);
  assert.equal(ezretStateAt(plan, 0.79), 1);
  assert.equal(ezretStateAt(plan, 2.0), 2);
  assert.equal(ezretStateAt(plan, 2.29), 2);
  assert.equal(ezretStateAt(plan, 999), plan.states.length - 1);

  assert.equal(ezretCutProgress(1.0 - 0.055, 1.0, 0.07), 0);
  close(ezretCutProgress(1.0, 1.0, 0.07), 0.055 / 0.07, 1e-9);
  assert.equal(ezretCutProgress(1.0 + 0.07, 1.0, 0.07), 1);
  assert.equal(ezretCutProgress(1.0 - 0.1, 1.0, 0.07), 0);
  // smooth (default) vs instant colour flip
  assert.equal(S().cutMode, 'smooth');
  assert.equal(ezretCutLead(S()), 0.055);
  assert.equal(ezretCutLead(S({ cutMode: 'instant' })), 0);
  assert.equal(ezretCutAt(1.0 - 0.03, 1.0, S()), ezretCutProgress(1.0 - 0.03, 1.0, 0.07));
  const inst = S({ cutMode: 'instant' });
  assert.equal(ezretCutAt(1.0 - 0.03, 1.0, inst), 0);
  assert.equal(ezretCutAt(1.0 - 1e-6, 1.0, inst), 0);
  assert.equal(ezretCutAt(1.0, 1.0, inst), 1);
  assert.equal(ezretCutAt(1.0 + 0.01, 1.0, inst), 1);
  assert.equal(ezretV1Settings({ ezretV1: { cutMode: 'nope' as never } }).cutMode, 'smooth');
  assert.equal(ezretV1Settings({ ezretV1: { cutMode: 'instant' } }).cutMode, 'instant');

  assert.equal(ezretIntroProgress(0.5 - 0.02, 0.5), 0);
  close(ezretIntroProgress(0.5, 0.5), 0.01 / 0.07, 1e-9);
  assert.equal(ezretIntroProgress(0.6, 0.5), 1);

  assert.equal(ezretLandingK(-0.1, 'fill'), 1);
  assert.equal(ezretLandingK(0, 'fill'), 0);
  close(ezretLandingK(0.02, 'fill'), 0.02 / (EZRET_GEOM.fillHold + EZRET_GEOM.fillDecay), 1e-9);
  assert.equal(ezretLandingK(0.2, 'fill'), 1);
  close(ezretLandingK(EZRET_GEOM.slamSec / 2, 'slam'), 0.5, 1e-9);
  close(ezretLandingK(EZRET_GEOM.popSec / 2, 'line'), 0.5, 1e-9);
  assert.equal(ezretLandingK(1, 'line'), 1);
  // filled syllable lands 1.9x tall at the cut and settles to 1
  close(ezretFillStretch(0, 100), 1 + EZRET_GEOM.stretch, 1e-9);
  close(ezretFillStretch(0.03, 100), 1 + EZRET_GEOM.stretch * (1 - 0.03 / (EZRET_GEOM.fillHold + EZRET_GEOM.fillDecay)), 1e-9);
  assert.equal(ezretFillStretch(0.2, 100), 1);
  assert.equal(ezretFillStretch(0, 0), 1);
  assert.equal(ezretFillStretch(0, 200), 1 + 2 * EZRET_GEOM.stretch);
});

test('giant words: squeezed to the face, fitted to the box when too wide', () => {
  const W = 1280;
  const fit = ezretBigFit(1000, W, { bigWidth: 100 }, 0.59);
  assert.equal(fit.long, false);
  close(fit.sx, 0.59);
  close(ezretBigFit(1000, W, { bigWidth: 140 }, 0.59).sx, 0.59 * 1.4);
  const wide = ezretBigFit(3000, W, { bigWidth: 100 }, 0.59);
  assert.equal(wide.long, true);
  close(wide.sx, (EZRET_GEOM.bigMaxW * W) / 3000);
  assert.equal(ezretBigFit(0, W, { bigWidth: 100 }, 0.59).sx, 0.59);
});

test('fonts: the reference serif / Oswald / Onest by default, other bundled or uploaded faces on request', () => {
  assert.deepEqual(ezretV1FontLoads(null), []);
  assert.deepEqual(ezretV1FontLoads({ animationStyle: 'classic', ezretV1: {} } as never), []);
  const d = ezretV1FontLoads({ animationStyle: 'ezret-v1', ezretV1: {} } as never);
  assert.ok(d.includes('400 96px "Ezret Serif"'));
  assert.ok(d.includes('500 48px "Onest"'));
  assert.ok(d.includes('700 96px "OPB Oswald"'));
  const up = ezretV1FontLoads({ animationStyle: 'ezret-v1', ezretV1: { lineFont: 'custom:My "Serif"', bigFont: 'custom:My Big', wmText: '@me' } } as never);
  assert.ok(up.includes('400 96px "My Serif"'));
  assert.ok(up.includes('400 96px "My Big"'));
  assert.ok(!up.includes('700 96px "OPB Oswald"'));
  const other = ezretV1FontLoads({ animationStyle: 'ezret-v1', ezretV1: { lineFont: 'bodoni', bigFont: 'anton' } } as never);
  assert.ok(other.includes('500 96px "Ezret Bodoni"'));
  assert.ok(other.includes('400 96px "Op2 Big"'));
  // the reference serif stays loaded as the fallback face of every line font stack
  assert.ok(other.includes('400 96px "Ezret Serif"'));
  assert.ok(!other.includes('700 96px "OPB Oswald"'));
  // faces
  assert.equal(ezretLineFace('instrument').weight, 400);
  assert.equal(ezretLineFace('nope').family, EZRET_LINE_FONTS[0].family);
  assert.ok(ezretLineFace('custom:My Serif').family.startsWith('"My Serif"'));
  assert.equal(ezretBigFace('oswald').squeeze, EZRET_GEOM.bigSqueeze);
  assert.equal(ezretBigFace('nope').family, EZRET_BIG_FONTS[0].family);
  assert.equal(ezretBigFace('custom:My Big').squeeze, EZRET_CUSTOM_BIG_SQUEEZE);
  assert.ok(EZRET_LINE_FONTS.length >= 5);
  assert.ok(EZRET_BIG_FONTS.length >= 5);
  // every font has a load descriptor
  // (the shared 19 faces carry their catalogue load descriptor: weight + 48px + CSS family)
  for (const f of [...EZRET_LINE_FONTS, ...EZRET_BIG_FONTS]) assert.match(f.load, /^\d{3} (48|96)px ".+"$/);
  // every shared face is offered for the line and the big words (the style's own ids win on a clash)
  for (const sf of SHARED_FONTS) {
    if (sf.id !== 'playfair' && sf.id !== 'fraunces') assert.ok(EZRET_LINE_FONTS.some((f) => f.id === sf.id), `line ${sf.id}`);
    if (sf.id !== 'oswald') assert.ok(EZRET_BIG_FONTS.some((f) => f.id === sf.id), `big ${sf.id}`);
  }
  // the style keeps its own defaults
  assert.equal(ezretV1Settings({ ezretV1: {} } as never).lineFont, 'instrument');
  assert.equal(ezretV1Settings({ ezretV1: {} } as never).bigFont, 'oswald');
  assert.equal(ezretLineFace('bebas-neue').family, SHARED_FONTS.find((f) => f.id === 'bebas-neue')!.stack);
});

test('the plan key changes with everything the plan depends on', () => {
  const base = ezretPlanKey(S(), 12);
  assert.equal(base, ezretPlanKey(S({ flicker: 0, halo: 0, light: '#FFFFFF' }), 12));
  for (const p of [{ wType: 0 }, { wFill: 0 }, { wSlam: 0 }, { grow: false }, { flip: false }, { startLight: false }, { lineCase: 'lower' as const }, { wmHold: 0.1 }, { wmSide: 'auto' as const }, { endFade: 0 }, { maxWords: 3 }]) {
    assert.notEqual(ezretPlanKey(S(p), 12), base, JSON.stringify(p));
  }
  assert.notEqual(ezretPlanKey(S(), 12.2), base);
});

test('registered: preset (16:9, one nested field), library family with the @erzel.lyrics credit, effects switches', () => {
  const p = ANIMATION_STYLES.find((x) => x.id === 'ezret-v1');
  assert.ok(p);
  assert.equal(p!.patch.animationStyle, 'ezret-v1');
  assert.equal(p!.patch.aspectRatio, '16:9');
  assert.ok(STYLE_FAMILIES.some((f) => f.id === 'ezret' && f.styles.some((s) => s.id === 'ezret-v1' && s.version === 'v1')));
  assert.equal(familyCreator('ezret-v1'), '@erzel.lyrics');
  const effects = STYLE_EFFECTS['ezret-v1']!;
  for (const id of ['flip', 'type', 'fill', 'slam', 'grow', 'stretch', 'blur', 'halo', 'flicker', 'weave', 'endFade', 'watermark', 'deepGlow']) assert.ok(effects.some((e) => e.id === id), id);
  // switching an effect off writes into the nested field and the planner follows
  const st = presetDefaults('ezret-v1');
  assert.equal(st.animationStyle, 'ezret-v1');
  assert.deepEqual(st.ezretV1, { v: 1 });
  const off = writePath(st, 'ezretV1.wSlam', 0);
  assert.equal(readPath(off, 'ezretV1.wSlam'), 0);
  assert.ok(!planEzret(LINES, ezretV1Settings(off), 12).states.some((s) => s.kind === 'slam'));
});
