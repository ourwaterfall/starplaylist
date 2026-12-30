import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  ILHAM_V3_DEFAULTS,
  ILHAM_V3_FONTS,
  ILHAM_V3_GEOM,
  ILHAM_V3_MIN_GAP,
  ILHAM_V3_SPEC,
  ilhamV3ActiveBright,
  ilhamV3ActiveMix,
  ilhamV3Case,
  ilhamV3ClipFade,
  ilhamV3EvenWords,
  ilhamV3Face,
  ilhamV3Float,
  ilhamV3FontLoads,
  ilhamV3LineAlpha,
  ilhamV3LineAt,
  ilhamV3ResetToReference,
  ilhamV3Settings,
  ilhamV3Unit,
  ilhamV3WordAt,
  ilhamV3WordDur,
  planIlhamV3,
  type IlhamV3NumKey,
} from './ilhamV3Style';
import { ANIMATION_STYLES } from '../data/presets';
import { STYLE_FAMILIES } from '../data/styleLibrary';
import { styleUsesVideoBackdrop } from './ilhamStyle';
const style = (v: unknown) => ({ ilhamV3: v }) as unknown as LyricStyleConfig;
function line(text: string, starts: number[], end: number): LyricLine {
  const parts = text.split(' ');
  return { id: `l${starts[0]}`, text, start: starts[0], end, words: parts.map((w, i) => ({ text: w, start: starts[i], end: starts[i + 1] ?? end })) };
}
const NUM_KEYS = Object.keys(ILHAM_V3_SPEC) as IlhamV3NumKey[];

test('settings: missing, broken and out-of-range values fall back to the defaults or are clamped', () => {
  assert.deepEqual(ilhamV3Settings(null), ILHAM_V3_DEFAULTS);
  assert.deepEqual(ilhamV3Settings(style({})), ILHAM_V3_DEFAULTS);
  assert.deepEqual(ilhamV3Settings(style('nope')), ILHAM_V3_DEFAULTS);
  assert.deepEqual(ilhamV3Settings({ ilhamV3: { v: 1 } }), ILHAM_V3_DEFAULTS);
  // the reference look
  assert.equal(ILHAM_V3_DEFAULTS.font, 'narrow');
  assert.equal(ILHAM_V3_DEFAULTS.activeColor, '#8FD8EE');
  assert.equal(ILHAM_V3_DEFAULTS.settleSec, 0.15, 'the reference holds the cyan for 0.15 s');
  assert.equal(ILHAM_V3_DEFAULTS.activeByWord, false, 'the hold is fixed at settleSec, not the word’s sung length');
  assert.equal(ILHAM_V3_DEFAULTS.glow, 0, 'no tight glow (the reference halo is Deep glow)');
  assert.equal(ILHAM_V3_DEFAULTS.shadow, 0);
  assert.equal(ILHAM_V3_DEFAULTS.bgDim, 0, 'the video is left as it is');
  assert.equal(ILHAM_V3_DEFAULTS.bgDesat, 0);
  assert.equal(ILHAM_V3_DEFAULTS.bgTint, 0);
  assert.equal(ILHAM_V3_DEFAULTS.bgContrast, 100);
  assert.equal(ILHAM_V3_DEFAULTS.bgBlur, 0);
  assert.equal(ILHAM_V3_DEFAULTS.vignette, 0);
  assert.equal(ILHAM_V3_DEFAULTS.clipFadeIn, 0.4);
  assert.equal(ILHAM_V3_DEFAULTS.clipFadeOut, 0.6);
  assert.equal(ILHAM_V3_DEFAULTS.wmOpacity, 55);
  assert.equal(ILHAM_V3_DEFAULTS.wmY, 96.8);
  assert.equal(ILHAM_V3_DEFAULTS.holdSec, 0, 'lines cut at their end, like the reference');
  assert.equal(ILHAM_V3_DEFAULTS.fadeOutSec, 0);
  assert.equal(ILHAM_V3_DEFAULTS.wmText, '', 'no handle is prefilled');
  assert.equal(ILHAM_V3_DEFAULTS.wmShow, true);
  assert.equal(ILHAM_V3_DEFAULTS.typeOn, true);
  assert.equal(ILHAM_V3_DEFAULTS.floatOn, true);
  // out of range: clamped
  assert.equal(ilhamV3Settings(style({ textSize: 9999 })).textSize, ILHAM_V3_SPEC.textSize.max);
  assert.equal(ilhamV3Settings(style({ glow: -50 })).glow, ILHAM_V3_SPEC.glow.min);
  assert.equal(ilhamV3Settings(style({ settleSec: 9 })).settleSec, ILHAM_V3_SPEC.settleSec.max);
  assert.equal(ilhamV3Settings(style({ bgContrast: 1 })).bgContrast, ILHAM_V3_SPEC.bgContrast.min);
  // wrong types: defaults
  assert.equal(ilhamV3Settings(style({ textSize: 'big' })).textSize, 100);
  assert.equal(ilhamV3Settings(style({ typeOn: 'yes' })).typeOn, true);
  assert.equal(ilhamV3Settings(style({ floatOn: 0 })).floatOn, true);
  assert.equal(ilhamV3Settings(style({ textCase: 'caps' })).textCase, 'asis');
  // colours: hex kept (upper-cased), junk → default
  assert.equal(ilhamV3Settings(style({ activeColor: '#ffcc00' })).activeColor, '#FFCC00');
  assert.equal(ilhamV3Settings(style({ activeColor: 'cyan' })).activeColor, '#8FD8EE');
  assert.equal(ilhamV3Settings(style({ bgTintColor: '#123456' })).bgTintColor, '#123456');
  // fonts: known ids, uploads and junk
  assert.equal(ilhamV3Settings(style({ font: 'narrowBold' })).font, 'narrowBold');
  assert.equal(ilhamV3Settings(style({ font: 'custom:My Arial Narrow' })).font, 'custom:My Arial Narrow');
  assert.equal(ilhamV3Settings(style({ font: 'comic sans' })).font, 'narrow');
  // watermark text is kept (trimmed to 64)
  assert.equal(ilhamV3Settings(style({ wmText: '@ilhmzhm' })).wmText, '@ilhmzhm');
  assert.equal(ilhamV3Settings(style({ wmText: 'x'.repeat(200) })).wmText.length, 64);
  assert.equal(ilhamV3Settings(style({ wmText: 42 })).wmText, '');
  // valid values are kept
  const custom = { ...ILHAM_V3_DEFAULTS, glow: 80, vignette: 20, activeColor: '#AABBCC', wmText: '@me' };
  assert.deepEqual(ilhamV3Settings(style(custom)), custom);
});

test('spec: every number has a range, every default sits inside it', () => {
  for (const k of NUM_KEYS) {
    const sp = ILHAM_V3_SPEC[k];
    assert.ok(sp.min < sp.max, `${k} range`);
    assert.ok(sp.step > 0, `${k} step`);
    const d = ILHAM_V3_DEFAULTS[k];
    assert.ok(d >= sp.min && d <= sp.max, `${k} default ${d} inside [${sp.min}, ${sp.max}]`);
  }
});

test('reset to reference: every look knob back, keeps the typed handle and an uploaded face', () => {
  const edited = { ...ILHAM_V3_DEFAULTS, glow: 0, settleSec: 1.2, wmText: '@me', font: 'custom:My Narrow', activeColor: '#FF0000' };
  const r = ilhamV3ResetToReference(edited);
  assert.equal(r.glow, ILHAM_V3_DEFAULTS.glow);
  assert.equal(r.settleSec, ILHAM_V3_DEFAULTS.settleSec);
  assert.equal(r.activeColor, ILHAM_V3_DEFAULTS.activeColor);
  assert.equal(r.wmText, '@me');
  assert.equal(r.font, 'custom:My Narrow');
  const r2 = ilhamV3ResetToReference({ ...ILHAM_V3_DEFAULTS, font: 'arial' });
  assert.equal(r2.font, 'narrow', 'a built-in face goes back to the reference face');
});

test('letter case: as written, lower, CAPITALS', () => {
  assert.equal(ilhamV3Case('Mais tu veux la plus bonne', 'asis'), 'Mais tu veux la plus bonne');
  assert.equal(ilhamV3Case('Mais tu veux', 'lower'), 'mais tu veux');
  assert.equal(ilhamV3Case('Mais tu veux', 'upper'), 'MAIS TU VEUX');
});

test('unit: 1 at 1280x720, height-led in 16:9, width-led in 9:16', () => {
  assert.equal(ilhamV3Unit(1280, 720), 1);
  assert.ok(Math.abs(ilhamV3Unit(1920, 1080) - 1.5) < 1e-9);
  assert.ok(Math.abs(ilhamV3Unit(720, 1280) - 720 / 1280) < 1e-9, 'portrait is width-led');
});

test('float: a damped swing across (14 px) and up / down (16 px) in step, restarting on every line', () => {
  const s = ILHAM_V3_DEFAULTS; // floatPeriod 2.05, floatDecay 3
  const G = ILHAM_V3_GEOM;
  // at the phase of the swing the cosine is 1 for both axes
  const x0 = ilhamV3Float(s, G.floatPhaseX);
  assert.ok(Math.abs(x0.x - G.floatX * Math.exp(-G.floatPhaseX / s.floatDecay)) < 1e-6, `x at phase = ${x0.x}`);
  const y0 = ilhamV3Float(s, G.floatPhaseY);
  assert.ok(Math.abs(y0.y - G.floatY * Math.exp(-G.floatPhaseY / s.floatDecay)) < 1e-6, `y at phase = ${y0.y}`);
  // half a period later the swing is on the other side
  const half = G.floatPhaseX + s.floatPeriod / 2;
  const x1 = ilhamV3Float(s, half);
  assert.ok(x1.x < 0 && Math.abs(x1.x + G.floatX * Math.exp(-half / s.floatDecay)) < 1e-6);
  // it dies away
  assert.ok(Math.abs(ilhamV3Float(s, 8).x) < G.floatX * Math.exp(-8 / s.floatDecay) + 1e-9);
  // amount scales it, period stretches it, off is 0,0
  assert.ok(Math.abs(ilhamV3Float({ ...s, floatAmount: 50 }, G.floatPhaseX).x - x0.x / 2) < 1e-6);
  assert.ok(Math.abs(ilhamV3Float({ ...s, floatPeriod: 2 * s.floatPeriod }, G.floatPhaseX).x - x0.x) < 1e-6, 'same phase, slower period');
  assert.deepEqual(ilhamV3Float({ ...s, floatOn: false }, G.floatPhaseX), { x: 0, y: 0 });
  assert.deepEqual(ilhamV3Float({ ...s, floatAmount: 0 }, G.floatPhaseX), { x: 0, y: 0 });
  // zero decay = no settling (constant swing)
  const flat = ilhamV3Float({ ...s, floatDecay: 0 }, G.floatPhaseX + s.floatPeriod);
  assert.ok(Math.abs(flat.x - G.floatX) < 1e-6);
});

test('word state: whole word fades in at its own start, light cyan for 0.15 s, then white', () => {
  const s = ILHAM_V3_DEFAULTS; // wordFade 0.04, settleSec 0.15, settleFade 0
  assert.deepEqual(ilhamV3WordAt(s, -0.01), { alpha: 0, cyan: 0, white: 0 });
  assert.equal(ilhamV3WordAt(s, 0).alpha, 0, 'starts from nothing (one frame fade)');
  const half = ilhamV3WordAt(s, 0.02);
  assert.ok(Math.abs(half.alpha - 0.5) < 1e-9 && half.cyan === 0.5 && half.white === 0);
  const full = ilhamV3WordAt(s, 0.04);
  assert.ok(full.alpha === 1 && full.cyan === 1 && full.white === 0, 'whole word on screen, all cyan');
  const held = ilhamV3WordAt(s, 0.14);
  assert.ok(held.cyan === 1 && held.white === 0, 'still cyan until the hold ends');
  assert.ok(ilhamV3WordAt(s, 0.15).white === 1 && ilhamV3WordAt(s, 0.15).cyan === 0, 'settleFade 0 = white as soon as the hold ends');
  // the hold is fixed by default (the reference keeps every word cyan for 0.15 s)
  assert.equal(s.activeByWord, false);
  assert.equal(ilhamV3WordDur(s, { start: 5.03, end: 5.16 }), 0.15);
  assert.equal(ilhamV3WordDur(s, { start: 5.03, end: 5.5 }), 0.15, 'a long word still turns white after 0.15 s');
  // with activeByWord on the hold is the word's own sung length
  const byWord = { ...s, activeByWord: true };
  assert.ok(Math.abs(ilhamV3WordDur(byWord, { start: 5.03, end: 5.16 }) - 0.13) < 1e-9);
  assert.equal(ilhamV3WordDur(byWord, { start: 5.03, end: 5.031 }), 0.05, 'shortest hold');
  // a held line stretches `end` to the line's end: sungEnd keeps the word's real sung end
  assert.ok(Math.abs(ilhamV3WordDur(byWord, { start: 5.03, end: 6.47, sungEnd: 5.16 }) - 0.13) < 1e-9, 'sungEnd is used');
  assert.ok(Math.abs(ilhamV3WordDur(byWord, { start: 5.03, end: 6.47 }) - 1.44) < 1e-9, 'no sungEnd = the stretched end');
  assert.equal(ilhamV3WordDur({ settleSec: 0.29, activeByWord: false }, { start: 5.03, end: 5.16 }), 0.29, 'fixed hold');
  assert.equal(ilhamV3WordDur({ settleSec: 0, activeByWord: true }, { start: 5.03, end: 5.16 }), 0, 'no hold = no cyan at all');
  assert.ok(ilhamV3WordAt(s, 0.1, 0.13).cyan === 1 && ilhamV3WordAt(s, 0.13, 0.13).white === 1, 'white when the sung word ends');
  // with a cross-fade the switch is gradual
  const mid = ilhamV3WordAt({ ...s, settleFade: 0.07 }, 0.15 + 0.035);
  assert.ok(Math.abs(mid.cyan - 0.5) < 1e-9 && Math.abs(mid.white - 0.5) < 1e-9, 'cross-fades to white over settleFade');
  assert.ok(Math.abs(mid.cyan + mid.white - 1) < 1e-9);
  const white = ilhamV3WordAt({ ...s, settleFade: 0.07 }, 0.15 + 0.07);
  assert.ok(white.alpha === 1 && white.cyan === 0 && white.white === 1, 'white from settleSec + settleFade on');
  // no fade = on at once
  assert.deepEqual(ilhamV3WordAt({ wordFade: 0, settleSec: 0.15, settleFade: 0 }, 0), { alpha: 1, cyan: 1, white: 0 });
});

test('active colour: starts dim cyan (~65 %) and is white by the end of the hold (matches the reference frames)', () => {
  const s = ILHAM_V3_DEFAULTS;
  const m0 = ilhamV3ActiveMix(s, 0, 0.13);
  assert.ok(Math.abs(m0.b - 0.65) < 1e-9 && m0.w === 0);
  const m1 = ilhamV3ActiveMix(s, 0.13, 0.13);
  assert.ok(Math.abs(m1.b - 1) < 1e-9 && Math.abs(m1.w - 0.56) < 1e-9);
  // linear brightening
  let prev = -1;
  for (let t = 0; t <= 0.13; t += 0.01) {
    const b = ilhamV3ActiveBright(s, t, 0.13);
    assert.ok(b >= prev, `monotonic at ${t}`);
    assert.ok(b >= 0.65 - 1e-9 && b <= 1 + 1e-9);
    prev = b;
  }
  assert.equal(ilhamV3ActiveBright({ activeDim: 100, activeWhite: 56 }, 0, 0.29), 1, 'never dim = full throughout');
  // the colour of "bombarder," (RGB measured at 13.80, 13.90, 13.93, 14.00 s of the reference clip)
  const act = [110, 175, 198];
  const col = (u: number) => {
    const m = ilhamV3ActiveMix(s, u * 0.37, 0.37);
    return act.map((c) => Math.min(255, c * m.b + 255 * m.w));
  };
  const near = (got: number[], want: number[], tol: number, what: string) => {
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(got[i] - want[i]) <= tol, `${what}: ${got.map(Math.round)} vs ${want}`);
  };
  near(col(0.18), [84, 136, 153], 16, '13.80 s');
  near(col(0.45), [127, 189, 207], 16, '13.90 s');
  near(col(0.64), [183, 236, 248], 16, '13.93 s');
  near(col(1), [255, 255, 255], 4, 'white at the end');
});

test('plan: a lyric line becomes one screen line, every word keeps its own start', () => {
  const lines = [line('mais tu veux la plus bonne bonne', [5.03, 5.2, 5.45, 5.6, 5.8, 6.05, 6.25], 6.47)];
  const plan = planIlhamV3(lines, ILHAM_V3_DEFAULTS, 25);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].words.length, 7);
  assert.equal(plan[0].start, 5.03);
  assert.deepEqual(plan[0].words.map((w) => w.start), [5.03, 5.2, 5.45, 5.6, 5.8, 6.05, 6.25]);
  assert.equal(plan[0].end, 6.47);
  assert.equal(plan[0].until, 6.47, 'cut at the line end (holdSec 0)');
  assert.equal(plan[0].backToBack, false);
});

test('plan: lines without word timings spread their words evenly; unsorted input is sorted', () => {
  const a: LyricLine = { id: 'a', text: 'bom bom', start: 2, end: 3, words: [] } as unknown as LyricLine;
  const b = line('un deux trois', [0.5, 0.5, 0.5], 1.5);
  const plan = planIlhamV3([a, b], ILHAM_V3_DEFAULTS, 25);
  assert.deepEqual(plan.map((p) => p.start < 2), [true, false], 'sorted by start');
  const ev = ilhamV3EvenWords('un deux trois', 0.5, 1.5);
  assert.equal(ev.length, 3);
  assert.ok(Math.abs(ev[0].start - 0.5) < 1e-9 && Math.abs(ev[1].start - (0.5 + 1 / 3)) < 1e-9);
  assert.deepEqual(plan[0].words.map((w) => w.text), ['un', 'deux', 'trois'], 'the same start on every word → spread evenly');
  assert.ok(Math.abs(plan[0].words[1].start - ev[1].start) < 1e-9);
});

test('plan: word starts are kept in order and at least the minimum gap apart', () => {
  const l = line('a b c', [1.0, 1.0, 1.02], 2.0);
  const plan = planIlhamV3([l], ILHAM_V3_DEFAULTS, 10);
  const st = plan[0].words.map((w) => w.start);
  for (let i = 1; i < st.length; i++) assert.ok(st[i] - st[i - 1] >= ILHAM_V3_MIN_GAP - 1e-9, `gap ${i}`);
});

test('plan: the reference cut — a line leaves the screen the moment it ends; holdSec / fadeOutSec stretch it', () => {
  const l1 = line('first line', [1.0, 1.4], 2.2);
  const l2 = line('second line', [2.5, 2.8], 3.6);
  const l3 = line('third line', [8.0, 8.3], 9.0);
  const plan = planIlhamV3([l1, l2, l3], ILHAM_V3_DEFAULTS, 25);
  assert.equal(plan[0].until, 2.2);
  assert.equal(plan[0].backToBack, false);
  assert.equal(plan[1].until, 3.6);
  assert.equal(plan[1].backToBack, false);
  assert.equal(plan[2].until, 9.0);
  // a line followed right away by the next one is cut at the next start
  const touch = planIlhamV3([l1, line('second line', [2.2, 2.5], 3.6)], ILHAM_V3_DEFAULTS, 25);
  assert.equal(touch[0].until, 2.2);
  assert.equal(touch[0].backToBack, true);
  // with a hold: a line stays holdSec past its end, stretching to the next start when that comes sooner
  const held = planIlhamV3([l1, l2, l3], { holdSec: 0.35, fadeOutSec: 0.12 }, 25);
  assert.equal(held[0].backToBack, true);
  assert.equal(held[0].until, 2.5);
  assert.equal(held[1].backToBack, false);
  assert.equal(held[1].until, 3.6 + 0.35);
  assert.equal(held[2].until, 9.0 + 0.35);
});

test('lineAt: the line on screen at t, -1 before the first, in the gaps and after the last', () => {
  const l1 = line('first line', [1.0, 1.4], 2.2);
  const l2 = line('second line', [2.5, 2.8], 3.6);
  const plan = planIlhamV3([l1, l2], ILHAM_V3_DEFAULTS, 25);
  assert.equal(ilhamV3LineAt(plan, 0.99), -1);
  assert.equal(ilhamV3LineAt(plan, 1.0), 0);
  assert.equal(ilhamV3LineAt(plan, 2.19), 0);
  assert.equal(ilhamV3LineAt(plan, 2.2), -1, 'hard cut at the line end');
  assert.equal(ilhamV3LineAt(plan, 2.5), 1);
  assert.equal(ilhamV3LineAt(plan, 3.6), -1, 'gone after until');
  // with a hold the line stretches to the next start, then cuts
  const held = planIlhamV3([l1, l2], { holdSec: 0.35, fadeOutSec: 0 }, 25);
  assert.equal(ilhamV3LineAt(held, 2.49), 0);
  assert.equal(ilhamV3LineAt(held, 2.5), 1, 'hard cut at the next line');
  assert.equal(ilhamV3LineAt([], 1), -1);
});

test('line alpha: 1 until until, then a hard cut (reference default) or the fadeOutSec fade', () => {
  const l1 = line('first line', [1.0, 1.4], 2.2);
  const l2 = line('second line', [2.5, 2.8], 3.6);
  const s = ILHAM_V3_DEFAULTS;
  const plan = planIlhamV3([l1, l2], s, 25);
  assert.equal(ilhamV3LineAlpha(s, plan[0], 2.0), 1);
  assert.equal(ilhamV3LineAlpha(s, plan[0], 2.19), 1);
  assert.equal(ilhamV3LineAlpha(s, plan[0], 2.2), 0, 'default: cut at the line end, no fade');
  // with a hold and a fade-out
  const sf = { ...s, fadeOutSec: 0.12 };
  const pf = planIlhamV3([l1, l2, line('third line', [8.0, 8.3], 9.0)], { holdSec: 0.35, fadeOutSec: 0.12 }, 25);
  assert.equal(ilhamV3LineAlpha(sf, pf[0], 2.499), 1, 'back to back = hard cut, never fades');
  const lone = pf[1]; // until 3.95, not back to back
  assert.equal(ilhamV3LineAlpha(sf, lone, 3.95 - 0.2), 1);
  assert.ok(Math.abs(ilhamV3LineAlpha(sf, lone, 3.95 - 0.06) - 0.5) < 1e-9);
  assert.equal(ilhamV3LineAlpha(sf, lone, 3.95), 0);
});

test('clip fade (export only): from black over 0.4 s at the start, to black over 0.6 s at the end', () => {
  const s = ILHAM_V3_DEFAULTS;
  assert.equal(ilhamV3ClipFade(s, 0, 24.8), 0);
  assert.equal(ilhamV3ClipFade(s, 24.8, 24.8), 0);
  assert.equal(ilhamV3ClipFade(s, 12, 24.8), 1);
  assert.ok(ilhamV3ClipFade(s, 0.2, 24.8) > 0.45 && ilhamV3ClipFade(s, 0.2, 24.8) < 0.55);
  assert.ok(ilhamV3ClipFade(s, 24.8 - 0.3, 24.8) > 0.45 && ilhamV3ClipFade(s, 24.8 - 0.3, 24.8) < 0.55);
  assert.equal(ilhamV3ClipFade({ clipFade: false, clipFadeIn: 0.4, clipFadeOut: 0.6 }, 0, 24.8), 1, 'off = no fade');
  assert.equal(ilhamV3ClipFade({ clipFade: true, clipFadeIn: 0, clipFadeOut: 0 }, 0, 24.8), 1, 'zero times = no fade');
  assert.equal(ilhamV3ClipFade(s, 0, 0), 1, 'no duration (live preview) = no fade');
});

test('fonts: Arial Narrow first (bundled Liberation Sans Narrow as the fallback), uploads, bold', () => {
  assert.equal(ILHAM_V3_FONTS[0].id, 'narrow');
  assert.ok(ILHAM_V3_FONTS[0].family.includes('Arial Narrow') && ILHAM_V3_FONTS[0].family.includes('Liberation Sans Narrow'));
  assert.equal(ilhamV3Face('narrow').weight, 400);
  assert.equal(ilhamV3Face('narrowBold').weight, 700);
  assert.ok(ilhamV3Face('custom:My Narrow').family.startsWith('"My Narrow"'));
  assert.equal(ilhamV3Face('junk').family, ILHAM_V3_FONTS[0].family);
  const loads = ilhamV3FontLoads({ animationStyle: 'ilham-v3', ilhamV3: { font: 'narrowBold' } } as unknown as LyricStyleConfig);
  assert.ok(loads.includes('700 64px "Liberation Sans Narrow"'));
  assert.ok(loads.includes('400 64px "Liberation Sans Narrow"'));
  const custom = ilhamV3FontLoads({ animationStyle: 'ilham-v3', ilhamV3: { font: 'custom:My Narrow' } } as unknown as LyricStyleConfig);
  assert.ok(custom.includes('400 64px "My Narrow"'));
  assert.deepEqual(ilhamV3FontLoads({ animationStyle: 'ilham-v5', ilhamV3: {} } as unknown as LyricStyleConfig), []);
});

test('registered: preset (Arial Narrow, 16:9, dark flat background), library entry in the ilham family, imported video as its background', () => {
  const p = ANIMATION_STYLES.find((x) => x.id === 'ilham-v3');
  assert.ok(p, 'ilham v3 preset');
  assert.equal(p!.patch.animationStyle, 'ilham-v3');
  assert.equal(p!.patch.fontFamily, 'Arial Narrow');
  assert.equal(p!.patch.aspectRatio, '16:9');
  assert.equal(p!.patch.solidColor, '#05070A');
  assert.equal(p!.patch.watermarkText, '', 'no handle prefilled');
  assert.deepEqual(p!.patch.ilhamV3, { v: 1 });
  assert.equal(p!.swatchBg, '#05070A');
  assert.equal(p!.swatchFg, '#FFFFFF');
  const fam = STYLE_FAMILIES.find((f) => f.id === 'ilham');
  const ids = fam?.styles.map((s) => s.id) ?? [];
  assert.ok(ids.includes('ilham-v3'), 'library entry in the ilham family');
  assert.ok(ids.indexOf('ilham-v3') < ids.indexOf('ilham-v5'), 'oldest first: v3 before v5');
  assert.equal(styleUsesVideoBackdrop({ animationStyle: 'ilham-v3', backdropMode: 'solid' }), true);
});

test('maxWords: lines are cut into short chunks of at most 4 words by default, clamped to 1..4', () => {
  // 2026-12-30: the user wants 1-4 words per line, not always 4 (balanced chunks: 5 -> 3+2, 6 -> 3+3)
  assert.equal(ilhamV3Settings({ ilhamV3: { v: 1 } }).maxWords, 4);
  assert.equal(ILHAM_V3_DEFAULTS.maxWords, 4);
  assert.deepEqual([ILHAM_V3_SPEC.maxWords.min, ILHAM_V3_SPEC.maxWords.max, ILHAM_V3_SPEC.maxWords.step], [1, 4, 1]);
  assert.equal(ilhamV3Settings({ ilhamV3: { v: 1, maxWords: 0 } as never }).maxWords, 1);
  assert.equal(ilhamV3Settings({ ilhamV3: { v: 1, maxWords: 99 } as never }).maxWords, 4);
  assert.equal(ilhamV3Settings({ ilhamV3: { v: 1, maxWords: 6 } as never }).maxWords, 4, 'older saves of 6 are clamped to 4');
  assert.equal(ilhamV3Settings({ ilhamV3: { v: 1, maxWords: 3.4 } as never }).maxWords, 3);
  assert.equal(ilhamV3Settings({ ilhamV3: { v: 1, maxWords: 'x' } as never }).maxWords, 4);
  assert.equal(ilhamV3Settings({ ilhamV3: { v: 1, maxWords: 2 } as never }).maxWords, 2);
});
