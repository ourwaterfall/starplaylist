/**
 * vibey v1: the second pass over the red / black reference clip (1000032824), the Effects picker's
 * on / off switches, the presets, and the "in turn" order (the director's Custom order).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  VIBEY_EFFECTS,
  VIBEY_PRESETS,
  VIBEY_RED_EFFECTS,
  VIBEY_V1_DEFAULTS,
  VIBEY_V1_SPEC,
  VIBEY_WIPE_SEC,
  buildVibeyPlan,
  vibeyApplyPreset,
  vibeyBannerAt,
  vibeyBeatAt,
  vibeyBgLight,
  vibeyEffectsOn,
  vibeyLeftRows,
  vibeyOutroAt,
  vibeyPanelAt,
  vibeyPresetOf,
  vibeySerifEntry,
  vibeyStretchAt,
  vibeyV1Settings,
  vibeyWipeAt,
  vibeyWordsAlpha,
} from './vibeyV1Style';
import { vibeyIntroFrame } from './vibeyIntro';
import { VIBEY_EFFECT_INFO, VIBEY_ORIG_EFFECTS } from './vibeyDirector';

function timed(text: string, starts: number[], end: number): LyricLine {
  const parts = text.split(' ');
  const words = parts.map((w, i) => ({ text: w, start: starts[i], end: i + 1 < parts.length ? starts[i + 1] : end }));
  return { id: `l${starts[0]}`, text, start: starts[0], end, words } as unknown as LyricLine;
}

/** The red reference's lyric, word starts read from the frames where each word lands (30 fps). */
const RED: LyricLine[] = [
  timed('dishes breaking', [0.467, 1.167], 2.08),
  timed('dishes breaking dishes', [2.1, 2.967, 3.8], 4.15),
  timed("i'm breaking dishes up in here", [4.167, 4.367, 4.933, 5.5, 5.767, 6.067], 6.66),
  timed('all night', [6.7, 7.167], 8.5),
  timed("I ain't gon stop until", [8.567, 8.9, 9.167, 9.367, 9.733], 10.3),
  timed('i see', [10.367, 10.567], 10.95),
  timed('police lights', [10.967, 11.533], 12.85),
  timed("i'mma fight a man tonight", [12.867, 13.4, 13.7, 13.95, 14.633], 15.18),
  timed("i'mma fight a man tonight", [15.2, 15.633, 16.1, 16.3, 16.867], 17.42),
  timed("i'mma fight a man", [17.433, 17.967, 18.25, 18.45], 19.45),
  { ...timed('a man', [19.467, 19.667], 24.8), words: [{ text: 'a', start: 19.467, end: 19.667 }, { text: 'man', start: 19.667, end: 24.8, sungEnd: 20.5 }] } as unknown as LyricLine,
];

const S = (patch: Record<string, unknown> = {}) => vibeyV1Settings({ vibeyV1: patch } as never);
const RED_PRESET = () => vibeyApplyPreset(S(), 'red');

test('24 effects, each named and grouped in the picker; the six red-pass ones are appended (the older mix is unchanged)', () => {
  assert.equal(VIBEY_EFFECTS.length, 24);
  assert.deepEqual(VIBEY_EFFECTS.slice(0, 7), ['big', 'script', 'type', 'stack', 'single', 'italic', 'fade']);
  assert.deepEqual(VIBEY_EFFECTS.slice(-6), [...VIBEY_RED_EFFECTS]);
  assert.deepEqual(new Set(VIBEY_EFFECT_INFO.map((e) => e.id)), new Set(VIBEY_EFFECTS));
  assert.equal(new Set(VIBEY_EFFECT_INFO.map((e) => e.label)).size, VIBEY_EFFECT_INFO.length, 'no two effects share a name');
  for (const e of VIBEY_EFFECT_INFO) assert.ok(e.label && e.hint.length > 10 && ['big', 'lines', 'words'].includes(e.group), e.id);
  for (const e of VIBEY_RED_EFFECTS) assert.equal(VIBEY_EFFECT_INFO.find((x) => x.id === e)?.family, 'red');
});

test('a save from before the red-pass effects keeps its mix (they start off there); a new save has them on', () => {
  const old = vibeyV1Settings({ vibeyV1: { v: 3, wBig: 60 } } as never);
  for (const k of ['wWords', 'wWalk', 'wSerif', 'wRedOutline', 'wLeft', 'wRedStutter'] as const) assert.equal(old[k], 0, k);
  const fresh = S();
  for (const k of ['wWords', 'wWalk', 'wSerif', 'wRedOutline', 'wLeft', 'wRedStutter'] as const) assert.ok(fresh[k] > 0, k);
  const plan = buildVibeyPlan(RED, old, 25);
  assert.ok(!plan.segs.some((g) => VIBEY_RED_EFFECTS.includes(g.effect)));
});

test('the "vibey original" preset plans exactly what the old seven-effect mix planned', () => {
  const lines = RED.slice(0, 8);
  const orig = buildVibeyPlan(lines, vibeyApplyPreset(S(), 'original'), 30);
  const zero = Object.fromEntries(VIBEY_EFFECT_INFO.filter((e) => e.family !== 'orig').map((e) => [e.weightKey, 0]));
  const old = buildVibeyPlan(lines, S(zero), 30);
  assert.deepEqual(orig.segs.map((g) => g.effect), old.segs.map((g) => g.effect));
  for (const g of orig.segs) assert.ok((VIBEY_ORIG_EFFECTS as readonly string[]).includes(g.effect), g.effect);
});

test('switching an effect off (picker) keeps its how-often value and never picks it', () => {
  const s = S({ fxOff: ['big', 'serif', 'nonsense'] });
  assert.deepEqual(s.fxOff, ['big', 'serif'], 'unknown ids are dropped');
  assert.equal(s.wBig, VIBEY_V1_DEFAULTS.wBig);
  const plan = buildVibeyPlan(RED, s, 25);
  assert.ok(!plan.segs.some((g) => g.effect === 'big' || g.effect === 'serif'));
  assert.ok(!vibeyEffectsOn(s).includes('big'));
});

test('Red night preset: the lines take the reference effects in turn (Custom order), in the reference order', () => {
  const plan = buildVibeyPlan(RED, RED_PRESET(), 24.87);
  assert.equal(RED_PRESET().director, 'custom');
  assert.deepEqual(
    plan.segs.map((g) => g.effect),
    ['words', 'redOutline', 'walk', 'serif', 'left', 'words', 'serif', 'words', 'words', 'words', 'redStutter']
  );
  // star intro from black, the first line on red, red / black colours
  assert.ok(plan.introEnd > 0.4 && plan.introEnd < 0.5);
  const s = RED_PRESET();
  assert.equal(s.combo, 'blood-black');
  assert.equal(vibeyBgLight(plan, s, 0.6), true);
});

test('word-by-word lines: a repeated line comes back in CAPS; FIGHT and MAN flash, TONIGHT does not; "breaking" stretch-snaps', () => {
  const plan = buildVibeyPlan(RED, RED_PRESET(), 24.87);
  const first = plan.segs[0];
  assert.equal(first.words[1].text, 'breaking');
  assert.equal(first.words[1].stretch, true);
  const caps = plan.segs[8];
  assert.equal(caps.caps, true);
  assert.equal(plan.segs[7].caps, false);
  assert.deepEqual(caps.words.map((w) => Boolean(w.flash)), [false, true, false, true, false]);
  assert.ok(!plan.segs[7].words.some((w) => w.flash), 'no flash on lower-case lines (flash on CAPS lines)');
  const off = buildVibeyPlan(RED, { ...RED_PRESET(), flashOn: 'off', stretch: 0 }, 24.87);
  assert.ok(!off.segs.some((g) => g.words.some((w) => w.flash || w.stretch)));
  // stretch: tall for two frames, then at rest; first word fades in over 0.1 s
  assert.ok(vibeyStretchAt(0) > 6 && vibeyStretchAt(1 / 30 + 0.001) > 6);
  assert.equal(vibeyStretchAt(0.07), 1);
  assert.equal(vibeyWordsAlpha(0, 0.1), 0);
  assert.equal(vibeyWordsAlpha(0.1, 0.1), 1);
});

test('hold colours through a line: line effects flip once, one-word effects on every word, stutter on every beat', () => {
  const s = RED_PRESET();
  const plan = buildVibeyPlan(RED, s, 24.87);
  const stepsIn = (a: number, b: number) => plan.steps.filter((t) => t >= a - 1e-9 && t < b - 1e-9).length;
  assert.equal(stepsIn(plan.segs[0].start, plan.segs[0].until), 1, 'words line');
  assert.equal(stepsIn(plan.segs[1].start, plan.segs[1].until), 1, 'outline');
  assert.equal(stepsIn(plan.segs[2].start, plan.segs[2].until), 6, 'scattered: every word');
  const st = plan.segs[10];
  assert.ok(st.beats && st.beats.length >= 4 && st.beats.length <= 6, 'stutter beats');
  assert.ok(Math.abs(st.beats![0].t - (19.667 + 0.833)) < 0.1, `first beat ${st.beats![0].t} (reference 20.53)`);
  for (const b of st.beats!) {
    assert.ok(b.a >= 0 && b.b <= 3 && b.b > b.a && b.b - b.a < 3, 'a part of MAN, never all of it');
    assert.ok(plan.steps.includes(b.t), 'each beat swaps the colours');
  }
  assert.equal(vibeyBeatAt(st.beats, 20.0), -1);
  assert.equal(vibeyBeatAt(st.beats, st.beats![1].t + 0.01), 1);
  // without line hold (the vibey reference) every word of every line swaps
  const all = buildVibeyPlan(RED, { ...s, lineHold: false }, 24.87);
  assert.ok(all.steps.length > plan.steps.length);
});

test('left stack: "I ain\'t / gon / STOP" + "until" in the side panel, which sweeps across into the next line', () => {
  assert.deepEqual(vibeyLeftRows(['I', "ain't", 'gon', 'stop', 'until'], true), [[0, 1], [2], [3]]);
  assert.deepEqual(vibeyLeftRows(['a', 'b', 'c', 'd', 'e', 'f', 'g'], false).length, 4);
  const plan = buildVibeyPlan(RED, RED_PRESET(), 24.87);
  const left = plan.segs[4];
  assert.equal(left.words[4].panel, true);
  assert.ok(left.wipe !== undefined && left.wipe <= left.until);
  assert.equal(vibeyWipeAt(left.wipe! - VIBEY_WIPE_SEC - 0.01, left.wipe!), 0);
  assert.equal(vibeyWipeAt(left.wipe!, left.wipe!), 1);
  assert.equal(vibeyPanelAt(-0.01).off, 1);
  assert.equal(vibeyPanelAt(0.2).off, 0);
  assert.equal(vibeyPanelAt(0.2).smear, 0);
  const noPanel = buildVibeyPlan(RED, { ...RED_PRESET(), sidePanel: false }, 24.87);
  assert.ok(!noPanel.segs[4].words.some((w) => w.panel));
});

test('serif entries: blur + zoom from 0.78x, a smear from above; exactly at rest from the entry time; pure', () => {
  const b0 = vibeySerifEntry('blur', 0, 0.13);
  assert.ok(Math.abs(b0.scale - 0.78) < 1e-9 && b0.blur > 0.02);
  const s0 = vibeySerifEntry('smear', 0, 0.12);
  assert.ok(s0.dy < -0.4 && s0.smear > 0.5);
  for (const k of ['blur', 'smear', 'cut'] as const) {
    assert.deepEqual(vibeySerifEntry(k, 0.2, 0.15), { dy: 0, scale: 1, blur: 0, smear: 0 });
    assert.deepEqual(vibeySerifEntry(k, 0.05, 0.15), vibeySerifEntry(k, 0.05, 0.15));
  }
  // the smear falls and shrinks monotonically
  let prev = vibeySerifEntry('smear', 0, 0.12);
  for (let i = 1; i <= 4; i++) {
    const e = vibeySerifEntry('smear', i / 30, 0.12);
    assert.ok(e.dy >= prev.dy && e.smear <= prev.smear);
    prev = e;
  }
  const mix = buildVibeyPlan(RED, RED_PRESET(), 24.87);
  assert.deepEqual(mix.segs[3].words.map((w) => w.entry), ['blur', 'smear'], 'ALL blurs in, NIGHT smears in');
  const bn = vibeyBannerAt(0.2);
  assert.deepEqual(bn, { rules: 1, dx: 0, smear: 0 });
  assert.ok(vibeyBannerAt(0).dx < -0.4);
});

test('fast star zoom intro: covers the frame at 80 % (0.37 s of 0.46 s), not at 40 %', () => {
  for (const [W, H] of [[720, 405], [720, 1280], [1080, 1080]]) {
    const o = { anim: 'zoomStar', symbols: ['star5sharp'], mix: 'cycle' as const, seed: 1, size: 100 };
    assert.ok(vibeyIntroFrame(o, 0.46 * 0.81, 0.46, W, H).covered);
    assert.ok(!vibeyIntroFrame(o, 0.46 * 0.4, 0.46, W, H).covered);
    const a = vibeyIntroFrame(o, 0, 0.46, W, H).items[0];
    assert.ok(Math.abs(a.scale - 0.135 * Math.min(W, H)) < 1, 'tip radius ~13.5 % of the short side at the start');
  }
});

test('ending fade to black over the last N s', () => {
  assert.equal(vibeyOutroAt(10, 24.87, 0), 1);
  assert.equal(vibeyOutroAt(20, 24.87, 1.7), 1);
  assert.ok(vibeyOutroAt(24.0, 24.87, 1.7) < 0.5);
  assert.equal(vibeyOutroAt(24.8, 24.87, 1.7), 0);
});

test('in turn (Custom order): the order plays in turn, cycling, skipping effects that are switched off', () => {
  const lines = RED.slice(0, 6);
  const s = S({ director: 'custom', order: ['redOutline', 'serif', 'walk', 'nope'] });
  assert.deepEqual(s.order, ['redOutline', 'serif', 'walk']);
  assert.deepEqual(buildVibeyPlan(lines, s, 12).segs.map((g) => g.effect), ['redOutline', 'serif', 'walk', 'redOutline', 'serif', 'walk']);
  const off = S({ director: 'custom', order: ['redOutline', 'serif'], fxOff: ['redOutline'] });
  assert.deepEqual(buildVibeyPlan(lines.slice(0, 3), off, 12).segs.map((g) => g.effect), ['serif', 'serif', 'serif']);
});

test('presets: applied over the defaults, keeping the watermark and fonts; Reset = the default mix; the active one is recognised', () => {
  const mine = S({ wmText: '@me', wmShow: true, scriptFont: 'allison', wBig: 3, fxOff: ['fade'] });
  for (const p of VIBEY_PRESETS) {
    const r = vibeyApplyPreset(mine, p.id);
    assert.equal(r.wmText, '@me');
    assert.equal(r.scriptFont, 'allison');
    assert.deepEqual(vibeyV1Settings({ vibeyV1: r } as never), r, `${p.id} survives a save / load`);
    assert.equal(vibeyPresetOf(r), p.id);
    assert.ok(vibeyEffectsOn(r).length >= 3, `${p.id} leaves effects on`);
  }
  const reset = vibeyApplyPreset(mine, 'default');
  assert.equal(reset.wBig, VIBEY_V1_DEFAULTS.wBig);
  assert.deepEqual(reset.fxOff, []);
  assert.equal(vibeyPresetOf(mine), null);
});

test('every new number has a range, and a broken save falls back to the defaults', () => {
  for (const k of ['wWords', 'wWalk', 'wSerif', 'wRedOutline', 'wLeft', 'wRedStutter', 'wordsSize', 'wordsFadeSec', 'stretch', 'walkSpan', 'serifSize', 'serifWidth', 'serifInSec', 'leftSize', 'redStutterSec', 'outroSec'] as const) {
    assert.ok(k in VIBEY_V1_SPEC, k);
  }
  const s = S({ order: 'zig', flashOn: 3, serifIn: 'x', serifSize: 999, fxOff: null, lineHold: 'yes' });
  assert.deepEqual(s.order, []);
  assert.equal(s.flashOn, 'caps');
  assert.equal(s.serifIn, 'mix');
  assert.equal(s.serifSize, VIBEY_V1_SPEC.serifSize.max);
  assert.deepEqual(s.fxOff, []);
  assert.equal(s.lineHold, false);
});
