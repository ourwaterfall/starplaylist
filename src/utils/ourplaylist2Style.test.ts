import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  OP2_BIG_SIZE_MAX,
  OP2_DEFAULTS,
  op2BigFitScale,
  OP2_PALETTES,
  buildOp2Plan,
  op2Colors,
  op2EndFade,
  op2FlipCount,
  op2Flicker,
  op2IsBig,
  op2IsLight,
  op2LineAt,
  op2StarAngle,
  op2StarIntro,
  op2StarPoints,
  op2Unit,
  op2Visible,
  op2WmLabel,
  op2WmX,
  op2WordSteps,
  ourplaylist2Settings,
} from './ourplaylist2Style';
import { presetDefaults } from './styleSettings';
import { cleanStyleForCloudMap } from './lyrics';

function timed(text: string, starts: number[], end: number): LyricLine {
  const parts = text.split(' ');
  return { id: `l${starts[0]}`, text, start: starts[0], end, words: parts.map((w, i) => ({ text: w, start: starts[i], end: i + 1 < parts.length ? starts[i + 1] : end })) };
}

const REF: LyricLine[] = [
  timed("I'll, I'll, I'll show you", [0.0, 0.401, 0.634, 0.801, 1.469], 2.0),
  timed('What we are', [2.103, 2.704, 3.104], 4.4),
  timed("I'm, I'm, I'm a star", [4.54, 5.107, 5.775, 6.342, 6.976], 7.4),
  timed('Haunt you you you', [9.88, 10.715, 11.549, 12.283], 12.8),
  timed('They call us cuckoo', [12.884, 13.752, 14.253, 14.653], 15.6),
];

test('defaults are the reference and saves are sanitised', () => {
  const s = ourplaylist2Settings(null);
  assert.deepEqual(s, OP2_DEFAULTS);
  assert.equal(s.wmText, '', 'watermark is blank by default');
  assert.equal(s.palette, 'purple');
  const bad = ourplaylist2Settings({ ourplaylist2: { lineSize: 9999, bigRule: 'nope', bgDark: 'red', wmText: 'x'.repeat(200), symbolPoints: 2.4 } as never });
  assert.equal(bad.lineSize, 250);
  assert.equal(bad.bigRule, 'alternate');
  assert.equal(bad.bgDark, OP2_DEFAULTS.bgDark);
  assert.equal(bad.wmText.length, 64);
  assert.equal(bad.symbolPoints, 4);
});

test('reference palette matches the measured colours', () => {
  const p = op2Colors(ourplaylist2Settings(null));
  assert.equal(p.bgDark, '#00001E');
  assert.equal(p.bgLight, '#74429C');
  assert.equal(p.textOnLight, '#000226');
  assert.equal(p.textOnDark, '#8F51C4');
  for (const x of OP2_PALETTES) assert.match(x.bgLight, /^#[0-9A-F]{6}$/);
  const custom = op2Colors(ourplaylist2Settings({ ourplaylist2: { palette: 'custom', bgLight: '#112233' } }));
  assert.equal(custom.bgLight, '#112233');
});

test('preset carries its own nested settings and stays under the Firestore key cap', () => {
  const st = presetDefaults('ourplaylist-v2');
  assert.equal(st.animationStyle, 'ourplaylist-v2');
  assert.ok(st.ourplaylist2);
  assert.equal(st.watermarkText, '');
  const cloud = cleanStyleForCloudMap(st) as unknown as Record<string, unknown>;
  assert.ok(Object.keys(cloud).length <= 80);
  assert.ok('ourplaylist2' in cloud);
});

test('big lines alternate (normal first) and long lines stay normal', () => {
  assert.equal(op2IsBig('alternate', 0, 3, 5), false);
  assert.equal(op2IsBig('alternate', 1, 3, 5), true);
  assert.equal(op2IsBig('alternate', 1, 6, 5), false);
  assert.equal(op2IsBig('short', 0, 2, 3), true);
  assert.equal(op2IsBig('none', 1, 1, 5), false);
  const plan = buildOp2Plan(REF, ourplaylist2Settings(null), 22.5);
  assert.deepEqual(plan.lines.map((l) => l.big), [false, true, false, true, false]);
});

test('colours swap on every word: the reference sequence purple, navy, purple, navy', () => {
  const plan = buildOp2Plan(REF, ourplaylist2Settings(null), 22.5);
  const at = (t: number) => (op2IsLight(plan, t, false) ? 'P' : 'N');
  assert.equal(at(0.2), 'P');
  assert.equal(at(0.5), 'N');
  assert.equal(at(0.7), 'P');
  assert.equal(at(1.0), 'N');
  assert.equal(at(1.8), 'P');
  assert.equal(at(2.3), 'N'); // WHAT on navy (no extra swap right before the next line)
  assert.equal(at(13.0), 'N'); // They on navy
  // startDark flips the whole sequence
  assert.equal(op2IsLight(plan, 0.2, true), false);
});

test('idle swaps keep the beat while a line holds', () => {
  const plan = buildOp2Plan(REF, ourplaylist2Settings(null), 22.5);
  const held = plan.flips.filter((f) => f > 15.2 && f < 19);
  assert.ok(held.length >= 5, `beat swaps during the cuckoo hold: ${held.length}`);
  for (let i = 1; i < held.length; i++) assert.ok(Math.abs(held[i] - held[i - 1] - 0.55) < 1e-6);
  const none = buildOp2Plan(REF, ourplaylist2Settings({ ourplaylist2: { idleFlipSec: 0 } }), 22.5);
  assert.equal(none.flips.filter((f) => f > 15.2 && f < 19).length, 0);
  assert.equal(op2FlipCount([1, 2, 3], 2), 2);
  assert.equal(op2FlipCount([], 2), 0);
});

test('words come in by syllable when there is time, whole otherwise', () => {
  const syl = op2WordSteps('promise', 1, 1.6, 'syllable', 0);
  assert.ok(syl.length >= 2);
  assert.equal(syl[syl.length - 1].part, 'promise');
  assert.ok(syl.every((x, i) => i === 0 || x.t > syl[i - 1].t));
  assert.equal(op2WordSteps('promise', 1, 1.05, 'syllable', 0).length, 1);
  assert.equal(op2WordSteps('promise', 1, 2, 'word', 0).length, 1);
});

test('normal lines show the words so far, big lines one word', () => {
  const plan = buildOp2Plan(REF, ourplaylist2Settings({ ourplaylist2: { reveal: 'word' } }), 22.5);
  const l0 = op2LineAt(plan, 0.7)!;
  assert.equal(op2Visible(l0, 0.7).text, "I'll, I'll, I'll");
  const l1 = op2LineAt(plan, 2.8)!;
  assert.equal(l1.big, true);
  assert.equal(op2Visible(l1, 2.8).text, 'we');
  assert.equal(op2LineAt(plan, -1), null);
  // a line holds until the next starts (the star line stays up until HAUNT at 9.88)
  assert.equal(op2LineAt(plan, 9.5)?.index, 2);
  assert.equal(op2Visible(l0, 1.6).complete, true);
});

test('watermark: every 3rd normal line, jumps with the colour', () => {
  const plan = buildOp2Plan(REF, ourplaylist2Settings(null), 22.5);
  assert.deepEqual(plan.lines.map((l) => l.wm), [false, false, false, false, true]);
  assert.equal(op2WmLabel('  ourplaylist ', true), '- ourplaylist -');
  assert.equal(op2WmLabel('', true), '');
  // measured: right edge 6 px inside the line end on navy, starting 27 % into the line on purple
  assert.equal(op2WmX('jump', false, 340, 934, 154, 6), 934 - 6 - 154);
  assert.ok(Math.abs(op2WmX('jump', true, 340, 934, 154, 6) - (340 + 0.27 * 594)) < 1e-9);
  assert.equal(op2WmX('centre', true, 0, 100, 20, 0), 40);
});

test('star, flicker, fade and unit', () => {
  const pts = op2StarPoints(7, 10, 6, 0);
  assert.equal(pts.length, 14);
  assert.ok(Math.abs(pts[0][0]) < 1e-9 && Math.abs(pts[0][1] + 10) < 1e-9, 'first tip straight up');
  assert.ok(Math.abs(op2StarAngle(1, 73) - (73 * Math.PI) / 180) < 1e-12);
  assert.equal(op2StarIntro(0), 0);
  assert.equal(op2StarIntro(1), 1);
  let sum = 0;
  let sq = 0;
  const N = 3000;
  for (let i = 0; i < N; i++) {
    const v = op2Flicker(i / 30, 100);
    sum += v;
    sq += v * v;
  }
  const mean = sum / N;
  const sd = Math.sqrt(sq / N - mean * mean);
  assert.ok(Math.abs(mean - 1) < 0.02 && sd > 0.06 && sd < 0.1, `flicker sd ${sd}`);
  assert.equal(op2Flicker(1.234, 0), 1);
  assert.equal(op2EndFade(10, 22.5, true), 1);
  assert.equal(op2EndFade(22.5, 22.5, true), 0);
  assert.equal(op2EndFade(22.5, 22.5, false), 1);
  assert.equal(op2Unit(1280, 720), 720);
  assert.equal(op2Unit(360, 640), 270);
});

// ---- v2: Coolvetica Rg default, clean big words, bigger big-word sizes ---------------------------

test('v2 defaults: Coolvetica Rg face, big words clean (no worn print), bigger size range', () => {
  const s = ourplaylist2Settings(null);
  assert.equal(s.v, 2);
  assert.equal(s.font, 'coolvetica');
  assert.equal(s.bigFont, 'same');
  assert.equal(s.bigGrunge, 0, 'big words carry no grunge by default');
  assert.equal(s.grunge, 100, 'normal lines keep the reference worn print');
  assert.equal(s.bigFit, true);
  assert.equal(s.bigMaxWidth, 90);
  // the other reference defaults are unchanged
  assert.equal(s.bigSize, 100);
  assert.equal(s.bigSqueeze, 52);
  assert.equal(s.lineSqueeze, 87);
  assert.equal(s.grain, 0);
  // big word size goes well past the old 150 % cap
  assert.equal(ourplaylist2Settings({ ourplaylist2: { bigSize: 320 } }).bigSize, 320);
  assert.equal(ourplaylist2Settings({ ourplaylist2: { bigSize: 9999 } }).bigSize, OP2_BIG_SIZE_MAX);
  assert.ok(OP2_BIG_SIZE_MAX >= 300);
  assert.equal(ourplaylist2Settings({ ourplaylist2: { font: 'comic' } as never }).font, 'coolvetica');
  assert.equal(ourplaylist2Settings({ ourplaylist2: { bigMaxWidth: 5 } }).bigMaxWidth, 40);
});

test('v1 saves move to Coolvetica and clean big words; explicit v2 choices stay', () => {
  const old = ourplaylist2Settings({ ourplaylist2: { v: 1, grunge: 150, bigSize: 120 } });
  assert.equal(old.font, 'coolvetica');
  assert.equal(old.bigGrunge, 0);
  assert.equal(old.grunge, 150, 'their line texture is kept');
  assert.equal(old.bigSize, 120);
  const picked = ourplaylist2Settings({ ourplaylist2: { v: 2, font: 'condensed', bigFont: 'condensed', bigGrunge: 80 } });
  assert.equal(picked.font, 'condensed');
  assert.equal(picked.bigFont, 'condensed');
  assert.equal(picked.bigGrunge, 80);
});

test('preset draws in Coolvetica Rg at regular weight', () => {
  const st = presetDefaults('ourplaylist-v2');
  assert.equal(st.fontFamily, 'Coolvetica');
  assert.equal(st.fontWeight, 400);
  assert.equal(st.customFontFamily, '');
});

test('big word fit: keeps the word inside the frame only when asked', () => {
  // fits: nothing to do
  assert.equal(op2BigFitScale(500, 300, 1280, 720, true, 90), 1);
  // too wide: shrinks to the max width
  assert.ok(Math.abs(op2BigFitScale(2304, 300, 1280, 720, true, 90) - 0.5) < 1e-9);
  // a wider limit lets it grow more
  assert.ok(op2BigFitScale(2304, 300, 1280, 720, true, 100) > op2BigFitScale(2304, 300, 1280, 720, true, 90));
  // too tall: cap kept to 90 % of the height
  assert.ok(Math.abs(op2BigFitScale(500, 1296, 1280, 720, true, 90) - 0.5) < 1e-9);
  // fitting off: drawn at the requested size
  assert.equal(op2BigFitScale(5000, 2000, 1280, 720, false, 90), 1);
});
