import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  OP2_DEFAULTS,
  OP2_PALETTES,
  OP2_PALETTE_ALIASES,
  OP2_PALETTE_DUPLICATE,
  OP2_TONE_CYCLE,
  OP2_DIP_PERIOD,
  OP2_WM_PLACES,
  buildOp2Plan,
  op2PaletteDistance,
  op2WmPlacement,
  op2Colors,
  op2EndFade,
  op2FlipCount,
  op2Dip,
  op2DipColor,
  op2DipFactors,
  op2ToneAt,
  op2ToneColors,
  op2ToneDip,
  op2IsBig,
  op2BlackAlpha,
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
  OP2_VERSION,
  type Op2Palette,
} from './ourplaylist2Style';
import { presetDefaults } from './styleSettings';
import { cleanStyleForCloudMap } from './lyrics';
import { hexDeltaE, hexToRgb } from './colorDedupe';

function relLum(h: string): number {
  const [r, g, b] = hexToRgb(h)!.map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const x = relLum(a);
  const y = relLum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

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
  assert.equal(s.palette, 'ink-parchment');
  const bad = ourplaylist2Settings({ ourplaylist2: { lineSize: 9999, bigRule: 'nope', bgDark: 'red', wmText: 'x'.repeat(200), symbolPoints: 2.4 } as never });
  assert.equal(bad.lineSize, 250);
  assert.equal(bad.bigRule, 'alternate');
  assert.equal(bad.bgDark, OP2_DEFAULTS.bgDark);
  assert.equal(bad.wmText.length, 64);
  assert.equal(bad.symbolPoints, 4);
});

test('default palette is the user\'s first reference: Ink Navy / Parchment Cream / Burgundy Leather', () => {
  const p = op2Colors(ourplaylist2Settings(null));
  const ip = OP2_PALETTES.find((x) => x.id === 'ink-parchment')!;
  // cream on navy, burgundy on cream, cream on burgundy, as on the reference cards
  assert.deepEqual(p, { bgDark: '#1B2A3D', bgLight: '#EDE3C8', bgMid: '#5C1F2E', textOnDark: '#EDE3C8', textOnLight: '#5C1F2E', textOnMid: '#EDE3C8' });
  assert.equal(OP2_PALETTES[0].id, 'ink-parchment', 'the default comes first');
  for (const k of ['bgDark', 'bgLight', 'bgMid', 'textOnDark', 'textOnLight', 'textOnMid'] as const) assert.equal(OP2_DEFAULTS[k], ip[k], `custom ${k} starts from the default combo`);
  for (const x of OP2_PALETTES) for (const c of [x.bgDark, x.bgLight, x.bgMid, x.textOnDark, x.textOnLight, x.textOnMid]) assert.match(c, /^#[0-9A-F]{6}$/);
  const custom = op2Colors(ourplaylist2Settings({ ourplaylist2: { palette: 'custom', bgLight: '#112233', bgMid: '#445566' } }));
  assert.equal(custom.bgLight, '#112233');
  assert.equal(custom.bgMid, '#445566');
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

test('big lines alternate (normal first) on every 2nd line, long lines too; short rule keeps its word cap', () => {
  assert.equal(op2IsBig('alternate', 0, 3, 5), false);
  assert.equal(op2IsBig('alternate', 1, 3, 5), true);
  assert.equal(op2IsBig('alternate', 1, 9, 5), true, 'a long 2nd line still goes big (one word at a time)');
  assert.equal(op2IsBig('alternate', 3, 12, 5), true);
  assert.equal(op2IsBig('alternate', 2, 2, 5), false);
  assert.equal(op2IsBig('alternate', 2, 2, 5, 3), true, 'every 3rd line');
  assert.equal(op2IsBig('short', 1, 6, 5), false);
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

test('star, mid-tone flicker, fade and unit', () => {
  const pts = op2StarPoints(7, 10, 6, 0);
  assert.equal(pts.length, 14);
  assert.ok(Math.abs(pts[0][0]) < 1e-9 && Math.abs(pts[0][1] + 10) < 1e-9, 'first tip straight up');
  assert.ok(Math.abs(op2StarAngle(1, 73) - (73 * Math.PI) / 180) < 1e-12);
  assert.equal(op2StarIntro(0), 0);
  assert.equal(op2StarIntro(1), 1);
  // the references: the whole frame dips to the mid tone ~7.7 times a second, ~1-2 frames at a time
  const N = 3000;
  let full = 0;
  let half = 0;
  let dips = 0;
  let prev = 0;
  for (let i = 0; i < N; i++) {
    const d = op2Dip(i / 60, 100);
    if (d === 1) full++;
    else if (d > 0) half++;
    if (d === 1 && prev !== 1) dips++;
    prev = d;
  }
  assert.ok(full / N > 0.2 && full / N < 0.36, `share of frames at the mid tone ${full / N}`);
  assert.ok(half / N > 0.12 && half / N < 0.28, `half steps ${half / N}`);
  const perSec = dips / (N / 60);
  assert.ok(Math.abs(perSec - 1 / OP2_DIP_PERIOD) < 0.3, `dips per second ${perSec}`);
  assert.equal(op2Dip(1.234, 0), 0);
  assert.equal(op2Dip(0, 200), 2, 'the slider deepens the dip');
  // v9: a full dip dims every colour by the measured reference ratio (gold -> khaki, navy -> deeper navy)
  const c = { bgLight: '#EDE3C8', bgMid: '#5C1F2E' };
  const f = op2DipFactors(c, 1);
  assert.ok(hexDeltaE(op2DipColor('#F3C87A', f), '#BA9B5F') < 1.5, 'the reference gold dips to its khaki');
  assert.ok(hexDeltaE(op2DipColor('#0A1223', f), '#080E1B') < 2.5, 'the navy dips like the reference (#060E1B-#080D1B)');
  assert.ok(f[0] === f[1] && f[1] === f[2], 'even dim: hue and contrast kept');
  // burgundy text on the cream stays readable through the dip (it was hidden by the old per-channel scaling)
  assert.ok(contrast(op2DipColor('#EDE3C8', f), op2DipColor('#5C1F2E', f)) >= 4.5);
  assert.deepEqual(op2DipFactors(c, 0), [1, 1, 1]);
  assert.equal(op2DipColor('#ABCDEF', [1, 1, 1]), '#ABCDEF');
  assert.equal(op2EndFade(10, 22.5, true), 1);
  assert.equal(op2EndFade(22.5, 22.5, true), 0);
  assert.equal(op2EndFade(22.5, 22.5, false), 1);
  assert.equal(op2Unit(1280, 720), 720);
  assert.equal(op2Unit(360, 640), 270);
});

test('every 2nd line gets its big word with real (long) lyric lines', () => {
  const long = (i: number): LyricLine => {
    const words = 'and I keep on running back to you every night'.split(' ');
    return { id: `x${i}`, text: words.join(' '), start: i * 4, end: i * 4 + 3.5, words: words.map((w, k) => ({ text: w, start: i * 4 + k * 0.3, end: i * 4 + k * 0.3 + 0.28 })) } as LyricLine;
  };
  const lines = Array.from({ length: 8 }, (_, i) => long(i));
  const plan = buildOp2Plan(lines, ourplaylist2Settings(null), 40);
  assert.deepEqual(plan.lines.map((l) => l.big), [false, true, false, true, false, true, false, true]);
});

test('dark strobe: a burst of dark/light flashes on each new line (not the first), at Speed for Burst length', () => {
  const s = ourplaylist2Settings(null);
  const PEAK = 0.3;
  assert.equal(s.blackIntensity, 30, 'the dark phase is 30 % dark by default (not solid black)');
  assert.equal(s.blackRate, 10);
  assert.equal(s.blackMs, 600);
  const plan = buildOp2Plan(REF, s, 22.5);
  const l1 = plan.lines[1].start;
  // 10 flashes / s: dark for the first 50 ms of every 100 ms cycle
  assert.equal(op2BlackAlpha(plan, l1 + 0.01, s), PEAK, 'dark phase right as the line lands');
  assert.equal(op2BlackAlpha(plan, l1 + 0.07, s), 0, 'light phase');
  assert.equal(op2BlackAlpha(plan, l1 + 0.11, s), PEAK, 'dark again: it keeps flashing');
  assert.equal(op2BlackAlpha(plan, l1 + 0.51, s), PEAK, 'still flashing inside the 600 ms burst');
  assert.equal(op2BlackAlpha(plan, l1 + 0.61, s), 0, 'burst over');
  let darks = 0;
  for (let k = 0; k < 600; k++) {
    const t = l1 + k / 1000;
    if (op2BlackAlpha(plan, t, s) > 0 && op2BlackAlpha(plan, t - 0.001, s) === 0) darks++;
  }
  assert.equal(darks, 6, '600 ms at 10 / s = 6 dark flashes');
  assert.equal(op2BlackAlpha(plan, plan.lines[0].start + 0.01, s), 0, 'no strobe before the very first line');
  assert.equal(op2BlackAlpha(plan, l1 + 0.01, { ...s, blackOn: false }), 0);
  assert.equal(op2BlackAlpha(plan, l1 + 0.01, { ...s, blackIntensity: 40 }), 0.4, 'intensity = darkness of the dark phase');
  assert.equal(op2BlackAlpha(plan, l1 + 0.01, { ...s, blackIntensity: 0 }), 0);
  // faster: 20 / s -> 25 ms dark, 25 ms light
  assert.equal(op2BlackAlpha(plan, l1 + 0.03, { ...s, blackRate: 20 }), 0);
  assert.equal(op2BlackAlpha(plan, l1 + 0.055, { ...s, blackRate: 20 }), PEAK);
  // at 30 fps export and 10 / s, consecutive frames alternate dark/light in a 3-frame rhythm
  const f0 = Math.ceil(l1 * 30) / 30;
  const frames = [0, 1, 2, 3, 4, 5].map((i) => op2BlackAlpha(plan, f0 + i / 30, s) > 0);
  assert.ok(frames.includes(true) && frames.includes(false), `frames flash: ${frames}`);
  const big = buildOp2Plan(REF, ourplaylist2Settings({ ourplaylist2: { blackWhere: 'big' } }), 22.5);
  assert.equal(big.flashes.length, plan.lines.filter((l) => l.big).reduce((n, l) => n + l.words.length, 0));
});

test('dark strobe: continuous mode flashes the whole time lyrics are on screen, and nowhere else', () => {
  const s = ourplaylist2Settings({ ourplaylist2: { blackWhere: 'continuous', blackRate: 4 } });
  const PEAK = 0.3;
  const plan = buildOp2Plan(REF, s, 22.5);
  assert.equal(plan.flashes.length, 0);
  const first = plan.lines[0].start;
  const lastEnd = plan.lines.reduce((m, l) => Math.max(m, l.end), 0);
  assert.equal(op2BlackAlpha(plan, first - 0.01, s), 0);
  assert.equal(op2BlackAlpha(plan, first + 0.01, s), PEAK);
  assert.equal(op2BlackAlpha(plan, first + 0.2, s), 0, '4 / s: light from 125 ms to 250 ms');
  const mid = (first + lastEnd) / 2;
  const seen = new Set<number>();
  for (let k = 0; k < 40; k++) seen.add(op2BlackAlpha(plan, mid + k * 0.02, s));
  assert.deepEqual([...seen].sort(), [0, PEAK], 'mid-song still flashing');
  assert.equal(op2BlackAlpha(plan, lastEnd + 0.5, s), 0);
});

test('dark strobe: old saved single-flash settings migrate to a strobe burst, keeping on/off, trigger and darkness', () => {
  const old = ourplaylist2Settings({ ourplaylist2: { v: 4, blackOn: true, blackWhere: 'both', blackMs: 60, blackIntensity: 70 } });
  assert.equal(old.v, OP2_VERSION);
  assert.equal(old.blackOn, true);
  assert.equal(old.blackWhere, 'both');
  assert.equal(old.blackIntensity, 70);
  assert.equal(old.blackMs, 600, 'the 60 ms single flash becomes a 600 ms strobe burst');
  assert.equal(old.blackRate, 10);
  const off = ourplaylist2Settings({ ourplaylist2: { v: 4, blackOn: false, blackMs: 200 } });
  assert.equal(off.blackOn, false, 'a switched-off flash stays off');
  // current-version values are kept and clamped
  const cur = ourplaylist2Settings({ ourplaylist2: { v: 5, blackMs: 1500, blackRate: 99, blackWhere: 'continuous' } });
  assert.equal(cur.blackMs, 1500);
  assert.equal(cur.blackRate, 30);
  assert.equal(cur.blackWhere, 'continuous');
});

test('a long sung line cut into display chunks: each chunk is its own screen, so normal and big still strictly alternate', async () => {
  const { splitDisplayLyrics } = await import('./displayLines');
  const mk = (text: string, t0: number): LyricLine => {
    const ws = text.split(' ');
    return { id: `m${t0}`, text, start: t0, end: t0 + ws.length * 0.3, words: ws.map((w, k) => ({ text: w, start: t0 + k * 0.3, end: t0 + k * 0.3 + 0.28 })) } as LyricLine;
  };
  const shown = splitDisplayLyrics([
    mk('late night drive with the windows down tonight', 0),
    mk('you are my favourite kind of dream again and again', 4),
    mk('stay', 8),
    mk('under neon skies we fall', 9),
  ]);
  assert.ok(shown.length > 4, 'the long lines were cut into chunks');
  const plan = buildOp2Plan(shown, ourplaylist2Settings(null), 20);
  assertStrictAlternation(plan, 'chunked lines');
  // the user's bug: the 8-word first line was two normal screens in a row before the first big one
  assert.deepEqual(plan.lines.slice(0, 2).map((l) => l.big), [false, true], 'its second chunk is the big screen');
});

test('palettes v9: the user\'s reference palettes exactly, 30+ muted editorial combos, readable, no look-alikes; every removed id maps to a new combo', () => {
  assert.ok(OP2_PALETTES.length >= 30 && OP2_PALETTES.length <= 40, `${OP2_PALETTES.length}`);
  const byId = (id: string) => OP2_PALETTES.find((x) => x.id === id)!;
  const cols = (p: Op2Palette) => [p.bgDark, p.textOnDark, p.bgLight, p.textOnLight, p.bgMid, p.textOnMid];
  // the three reference palettes, every bg / text pairing they show (plum on wine is 1.6:1: blush instead)
  assert.deepEqual(cols(byId('ink-parchment')), ['#1B2A3D', '#EDE3C8', '#EDE3C8', '#5C1F2E', '#5C1F2E', '#EDE3C8']);
  assert.deepEqual(cols(byId('burgundy-parchment')), ['#5C1F2E', '#EDE3C8', '#EDE3C8', '#1B2A3D', '#1B2A3D', '#EDE3C8']);
  assert.deepEqual(cols(byId('plum-blush')), ['#2B1B26', '#C97B8B', '#F2D9DE', '#7A1F3D', '#7A1F3D', '#F2D9DE']);
  assert.deepEqual(cols(byId('wine-dusty-rose')), ['#7A1F3D', '#F2D9DE', '#F2D9DE', '#7A1F3D', '#C97B8B', '#FFFAF8']);
  assert.deepEqual(cols(byId('carbon-blush')), ['#07060B', '#DCB1C2', '#DCB1C2', '#201B31', '#201B31', '#DCB1C2']);
  assert.deepEqual(OP2_PALETTES.slice(0, 5).map((x) => x.id), ['ink-parchment', 'burgundy-parchment', 'plum-blush', 'wine-dusty-rose', 'carbon-blush'], 'the references come first');
  for (const p of OP2_PALETTES) {
    // every text-on-background pairing the renderer draws; only the reference's white on Dusty Rose is under 4.5
    const min = p.id === 'wine-dusty-rose' ? 3 : 4.5;
    assert.ok(contrast(p.bgDark, p.textOnDark) >= 4.5, `${p.id} text on dark ${contrast(p.bgDark, p.textOnDark).toFixed(1)}`);
    assert.ok(contrast(p.bgLight, p.textOnLight) >= 4.5, `${p.id} text on light ${contrast(p.bgLight, p.textOnLight).toFixed(1)}`);
    assert.ok(contrast(p.bgMid, p.textOnMid) >= min, `${p.id} text on mid ${contrast(p.bgMid, p.textOnMid).toFixed(1)}`);
    // high contrast between the deep tone and the cream / blush
    assert.ok(contrast(p.bgDark, p.bgLight) >= 7, `${p.id} dark vs light ${contrast(p.bgDark, p.bgLight).toFixed(1)}`);
    // muted: no neon, no saturated primaries (HSV saturation x value stays low on every colour)
    for (const c of [p.bgDark, p.bgLight, p.bgMid]) {
      const [r, g, b] = hexToRgb(c)!;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      assert.ok(chroma <= 100, `${p.id} ${c} is muted (chroma ${chroma})`);
    }
    assert.ok(hexDeltaE(p.bgMid, p.bgLight) >= 10 && hexDeltaE(p.bgMid, p.bgDark) >= 10, `${p.id}: three distinct backgrounds`);
  }
  assert.equal(new Set(OP2_PALETTES.map((p) => p.id)).size, OP2_PALETTES.length);
  assert.equal(new Set(OP2_PALETTES.map((p) => p.label)).size, OP2_PALETTES.length);
  for (let i = 0; i < OP2_PALETTES.length; i++) {
    for (let j = i + 1; j < OP2_PALETTES.length; j++) {
      const d = op2PaletteDistance(OP2_PALETTES[i], OP2_PALETTES[j]);
      assert.ok(d >= OP2_PALETTE_DUPLICATE, `${OP2_PALETTES[i].id} ~ ${OP2_PALETTES[j].id} (${d.toFixed(1)})`);
    }
  }
  const V8 = ['navy-gold', 'charcoal-mist', 'espresso-cream', 'forest-sage', 'burgundy-blush', 'ink-ice', 'plum-lilac', 'abyss-seafoam', 'olive-butter', 'graphite-bone', 'midnight-periwinkle', 'cocoa-peach', 'oxblood-bone', 'pine-cream', 'aubergine-champagne', 'slate-blush', 'black-lilac', 'navy-powder', 'petrol-fog', 'wine-rose', 'moss-wheat', 'smoke-quartz', 'teal-coral', 'hunter-lilac', 'teal-sand', 'espresso-sky', 'ink-bone', 'eggplant-mauve', 'navy-sage', 'forest-gold', 'charcoal-sand', 'midnight-rose', 'plum-butter', 'bark-mint', 'navy-coral', 'olive-lilac', 'graphite-sage', 'burgundy-butter', 'umber-apricot', 'ink-pistachio', 'black-gold', 'pine-peach', 'wine-sky', 'indigo-peach', 'smoke-mint', 'espresso-rose', 'rust-mist', 'aubergine-sage', 'forest-blush', 'navy-bone', 'olive-blush', 'navy-mint', 'espresso-pistachio', 'black-coral', 'plum-ice', 'teal-butter', 'olive-sky'];
  const V7 = ['ice-navy', 'cyan-navy', 'grey-black', 'white-grey', 'rose-wine', 'rose-dusty-rose', 'coral-rust', 'coral-terracotta', 'peach-terracotta', 'peach-brown', 'sand-brown', 'sand-caramel', 'butter-olive', 'lemon-moss', 'lemon-olive', 'pistachio-sage', 'mint-forest', 'mint-sage', 'seafoam-teal', 'aqua-teal', 'aqua-deep-sea', 'ice-deep-sea', 'ice-dusty-blue', 'powder-denim', 'lavender-dusty-violet', 'lavender-indigo', 'lilac-mauve', 'orchid-plum', 'rose-navy', 'blush-black', 'coral-black', 'coral-navy', 'sand-black', 'sand-navy', 'butter-navy', 'butter-black', 'pistachio-black', 'pistachio-navy', 'mint-black', 'mint-navy', 'seafoam-navy', 'seafoam-black', 'sky-black', 'periwinkle-black', 'lilac-black', 'rose-sky', 'peach-lavender', 'lemon-sky', 'mint-blush', 'periwinkle-butter'];
  const OLD = ['purple', 'red', 'blue', 'green', 'pink', 'orange', 'teal', 'yellow', 'mono', 'lilac', 'mono-white', 'cream', 'cherry', 'lime', 'cyan', 'sky', 'coral', 'violet', 'mint', 'peach', 'rose', 'acid', 'indigo', 'bubblegum', 'wine', 'lavender', 'forest', 'denim', 'citrus', 'grape', 'seafoam', 'flame', 'gold', 'crimson', 'hot-pink'];
  for (const gone of [...V8, ...V7, ...OLD]) {
    assert.ok(!OP2_PALETTES.some((p) => p.id === gone), `${gone} was removed`);
    const to = OP2_PALETTE_ALIASES[gone];
    assert.ok(OP2_PALETTES.some((p) => p.id === to), `${gone} -> ${to} exists`);
    assert.equal(OP2_PALETTE_ALIASES[to], undefined, 'one hop, no chains');
    assert.equal(ourplaylist2Settings({ ourplaylist2: { palette: gone } } as never).palette, to);
    assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 8, palette: gone } } as never).palette, to);
  }
  // nearest looks for a few telling ones (by hue / lightness of the dark and light tones)
  assert.equal(OP2_PALETTE_ALIASES['navy-gold'], 'midnight-champagne');
  assert.equal(OP2_PALETTE_ALIASES['espresso-cream'], 'espresso-latte');
  assert.equal(OP2_PALETTE_ALIASES['burgundy-blush'], 'plum-blush');
  assert.equal(OP2_PALETTE_ALIASES['plum-lilac'], 'plum-mauve');
  assert.equal(OP2_PALETTE_ALIASES['charcoal-sand'], 'charcoal-oat');
  assert.equal(OP2_PALETTE_ALIASES['burgundy-butter'], 'burgundy-parchment');
  assert.equal(OP2_PALETTE_ALIASES['black-coral'], 'carbon-blush');
  assert.equal(ourplaylist2Settings({ ourplaylist2: { palette: 'plum-mauve' } } as never).palette, 'plum-mauve');
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 8, palette: 'custom', bgLight: '#112233' } } as never).palette, 'custom', 'own colours are kept');
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 8, palette: 'custom', bgLight: '#112233' } } as never).bgLight, '#112233');
  // untouched older projects move to the nearest combo of their old default
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 6 } } as never).palette, OP2_PALETTE_ALIASES.purple);
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 7 } } as never).palette, OP2_PALETTE_ALIASES['cyan-navy']);
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 8 } } as never).palette, OP2_PALETTE_ALIASES['navy-gold']);
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 9 } } as never).palette, 'ink-parchment');
  // own colours saved before v8 get a mid tone dimmed from their light one, text on mid = text on light
  const own = ourplaylist2Settings({ ourplaylist2: { v: 7, palette: 'custom', bgLight: '#F0D0A0', textOnLight: '#101010' } } as never);
  assert.equal(own.bgMid, '#B9A07B');
  assert.equal(own.textOnMid, '#101010');
});

test('tones v8: swaps step dark -> light -> dark -> mid with the mid tone on, dark / light without', () => {
  const plan = buildOp2Plan(REF, ourplaylist2Settings(null), 22.5);
  assert.deepEqual([...OP2_TONE_CYCLE], ['dark', 'light', 'dark', 'mid']);
  const seen: string[] = [];
  for (let i = 0; i < 5; i++) seen.push(op2ToneAt({ ...plan, flips: [1, 2, 3, 4] }, i + 0.5, false, true));
  // before the first swap dark, so the first word (the first swap) lands on light
  assert.deepEqual(seen, ['dark', 'light', 'dark', 'mid', 'dark']);
  assert.equal(op2ToneAt({ ...plan, flips: [1, 2, 3, 4] }, 1.5, true, true), 'dark', 'startDark: the first word on dark');
  assert.equal(op2ToneAt({ ...plan, flips: [1, 2, 3, 4] }, 2.5, true, true), 'mid');
  for (const t of [0.2, 0.5, 0.7, 1.0, 13.0]) assert.equal(op2ToneAt(plan, t, false, false), op2IsLight(plan, t, false) ? 'light' : 'dark');
  const tones = new Set<string>();
  for (let t = 0; t < 22; t += 0.05) tones.add(op2ToneAt(plan, t, false, true));
  assert.deepEqual([...tones].sort(), ['dark', 'light', 'mid']);
  const c = op2Colors(ourplaylist2Settings(null));
  assert.deepEqual(op2ToneColors(c, 'mid'), { bg: '#5C1F2E', ink: '#EDE3C8' });
  assert.deepEqual(op2ToneColors(c, 'dark'), { bg: '#1B2A3D', ink: '#EDE3C8' });
  assert.deepEqual(op2ToneColors(c, 'light'), { bg: '#EDE3C8', ink: '#5C1F2E' });
  assert.equal(ourplaylist2Settings({ ourplaylist2: { toneCycle: false } } as never).toneCycle, false);
  // a mid background holds steady (it is the dipped colour already); dark and light frames dip
  const at = [0, 0.01, 0.02, 0.03].find((x) => op2Dip(x, 100) === 1)!;
  assert.equal(op2ToneDip('mid', at, 100), 0);
  assert.equal(op2ToneDip('light', at, 100), 1);
  assert.equal(op2ToneDip('dark', at, 100), 1);
});

test('watermark 2026-12-22: never touches the text, stays inside, off the symbols; Around is seeded per line', () => {
  const frames: Array<[number, number]> = [[1920, 1080], [1440, 1080], [1080, 1920], [1080, 1080]];
  const hit = (a: { x0: number; y0: number; x1: number; y1: number }, b: typeof a) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  for (const [W, H] of frames) {
    for (const place of OP2_WM_PLACES) {
      for (let li = 0; li < 12; li++) {
        const tw = W * (0.2 + 0.06 * (li % 8));
        const text = { x0: W / 2 - tw / 2, x1: W / 2 + tw / 2, y0: H / 2 - H * 0.05, y1: H / 2 + H * 0.025 };
        const deco = [{ x0: 0, y0: 0, x1: W * 0.12, y1: W * 0.12 }, { x0: W - W * 0.12, y0: H - W * 0.12, x1: W, y1: H }];
        const inp = { place, light: li % 2 === 0, lineIndex: li, seed: 7, W, H, text, w: W * 0.09, ascent: H * 0.012, descent: H * 0.004, pad: H * 0.008, minBaseline: H / 2 + H * 0.03, inset: 4, avoid: deco };
        const at = op2WmPlacement(inp);
        const box = { x0: at.x, x1: at.x + inp.w, y0: at.y - inp.ascent, y1: at.y + inp.descent };
        const padded = { x0: text.x0 - inp.pad + 0.01, x1: text.x1 + inp.pad - 0.01, y0: text.y0 - inp.pad + 0.01, y1: text.y1 + inp.pad - 0.01 };
        assert.ok(!hit(box, padded), `${W}x${H} ${place} line ${li}: on the text (${at.spot})`);
        for (const d of deco) assert.ok(!hit(box, d), `${W}x${H} ${place} line ${li}: on a corner symbol`);
        const m = 0.03 * Math.min(W, H);
        assert.ok(box.x0 >= m - 1e-6 && box.x1 <= W - m + 1e-6 && box.y0 >= m - 1e-6 && box.y1 <= H - m + 1e-6, `${W}x${H} ${place} inside margins`);
        assert.deepEqual(op2WmPlacement(inp), at, 'deterministic (preview = export)');
      }
    }
  }
  // Around: different spots across lines
  const spots = new Set<string>();
  for (let li = 0; li < 20; li++) {
    spots.add(op2WmPlacement({ place: 'around', light: false, lineIndex: li, seed: 3, W: 1920, H: 1080, text: { x0: 700, x1: 1220, y0: 500, y1: 570 }, w: 160, ascent: 14, descent: 4, pad: 8, minBaseline: 600, inset: 4 }).spot);
  }
  assert.ok(spots.size >= 4, [...spots].join(','));
});

test('ourplaylist v2: word finisher symbols on the syllable steps (custom marks too), and steps never run ahead', () => {
  const st = op2WordSteps('extraordinary', 10, 12, 'syllable', 0, '~');
  assert.deepEqual(st.map((x) => x.part), ['ex~', 'extra~', 'extraor~', 'extraordi~', 'extraordinary']);
  assert.ok(st.every((x, i) => i === 0 || x.t > st[i - 1].t));
  assert.deepEqual(op2WordSteps('shadow', 0, 1, 'syllable', 0, '♡♡').map((x) => x.part), ['sha♡♡', 'shadow']);
  // out-of-order word times: a later word never shows before the word sung ahead of it
  const line = { id: 'x', text: 'a b c', start: 1, end: 3, words: [{ text: 'one', start: 1, end: 1.5 }, { text: 'two', start: 2, end: 2.4 }, { text: 'three', start: 1.6, end: 2.8 }] } as unknown as LyricLine;
  const plan = buildOp2Plan([line], { ...OP2_DEFAULTS, bigRule: 'none' } as never, 10);
  assert.equal(op2Visible(plan.lines[0], 1.7).text, 'one');
  assert.equal(op2Visible(plan.lines[0], 2.05).text, 'one two three');
  const end = buildOp2Plan([line], { ...OP2_DEFAULTS, bigRule: 'none' } as never, 10, { mode: 'line-end', sym: '*', keepMark: false });
  assert.equal(end.lines[0].words[2], 'three*');
});

test('v7 saves: the dark strobe at the old solid-black default goes to 30 %, Anton big words go to Bebas Neue, picks stay', () => {
  const old = ourplaylist2Settings({ ourplaylist2: { v: 6, blackIntensity: 100, bigFont: 'anton' } } as never);
  assert.equal(old.blackIntensity, 30);
  assert.equal(old.bigFont, 'bebas');
  const untouched = ourplaylist2Settings({ ourplaylist2: { v: 5 } } as never);
  assert.equal(untouched.blackIntensity, 30);
  assert.equal(untouched.bigFont, 'bebas');
  const picked = ourplaylist2Settings({ ourplaylist2: { v: 6, blackIntensity: 55, bigFont: 'teko' } } as never);
  assert.equal(picked.blackIntensity, 55, 'a changed strength is kept');
  assert.equal(picked.bigFont, 'teko', 'a changed font is kept');
  const now = ourplaylist2Settings({ ourplaylist2: { v: 7, blackIntensity: 100, bigFont: 'anton' } } as never);
  assert.equal(now.blackIntensity, 100, 'current saves are not migrated again');
  assert.equal(now.bigFont, 'anton');
  assert.equal(OP2_DEFAULTS.fillStyle, 'v1', 'fill style v1 is the default');
  assert.equal(ourplaylist2Settings({ ourplaylist2: { fillStyle: 'v2' } } as never).fillStyle, 'v2');
  assert.equal(ourplaylist2Settings({ ourplaylist2: { fillStyle: 'v9' } } as never).fillStyle, 'v1');
});

test('fill timing follows the sung end, not the display hold (held words keep sungEnd)', async () => {
  const { holdLyricsForDisplay } = await import('./displayHold');
  const raw: LyricLine[] = [
    { id: 'a', text: 'late night', start: 0, end: 1, words: [{ text: 'late', start: 0, end: 0.4 }, { text: 'night', start: 0.5, end: 1 }] },
    { id: 'b', text: 'shadow extraordinary', start: 2, end: 5.7, words: [{ text: 'shadow', start: 2, end: 3 }, { text: 'extraordinary', start: 3.2, end: 5.7 }] },
  ] as LyricLine[];
  const held = holdLyricsForDisplay(raw, 30);
  const plan = buildOp2Plan(held, ourplaylist2Settings(null), 30);
  const big = plan.lines[1];
  assert.equal(big.big, true);
  assert.equal(big.wordTimes[0].end, 3.2, 'shadow is held on screen until the next word');
  assert.equal(big.wordTimes[0].sungEnd, 3, '...but it is sung until 3.0');
  assert.equal(big.wordTimes[1].sungEnd, 5.7, 'the last word is held to the end of the clip, sung until 5.7');
  assert.equal(plan.lines[0].wordTimes[0].sungEnd, 0.4);
  const raw0 = buildOp2Plan(raw, ourplaylist2Settings(null), 30);
  assert.equal(raw0.lines[1].wordTimes[0].sungEnd, raw0.lines[1].wordTimes[0].end, 'unheld words: sungEnd = end');
});

// ---- strict alternation (2026-12-22: "normal words then big words then normal words") ----------

function assertStrictAlternation(plan: { lines: Array<{ big: boolean; words: string[] }> }, label: string): void {
  plan.lines.forEach((l, i) => assert.equal(l.big, i % 2 === 1, `${label}: screen ${i} "${l.words.join(' ')}" should be ${i % 2 ? 'BIG' : 'normal'} (${plan.lines.map((x) => (x.big ? 'B' : 'n')).join('')})`));
  for (let i = 1; i < plan.lines.length; i++) assert.notEqual(plan.lines[i].big, plan.lines[i - 1].big, `${label}: two ${plan.lines[i].big ? 'big' : 'normal'} screens in a row at ${i}`);
}

/** The screens a viewer sees over time (one entry per change of the line on screen). */
function screensOverTime(plan: ReturnType<typeof buildOp2Plan>, from: number, to: number): boolean[] {
  const seen: boolean[] = [];
  let last: number | null = null;
  for (let t = from; t <= to; t += 1 / 30) {
    const l = op2LineAt(plan, t);
    if (!l || l.index === last) continue;
    last = l.index;
    seen.push(l.big);
  }
  return seen;
}

test('strict alternation by default on every sample lyric set the app would show (after its 6-word display split)', async () => {
  const { splitDisplayLyrics } = await import('./displayLines');
  const sets = await import('../../scripts/style-frames/lyrics');
  const s = ourplaylist2Settings(null);
  assert.equal(s.bigRule, 'alternate');
  assert.equal(s.bigEvery, 2);
  const named = Object.entries(sets).filter(([k, v]) => k.endsWith('_LYRICS') && Array.isArray(v)) as Array<[string, LyricLine[]]>;
  assert.ok(named.length >= 10, 'found the sample sets');
  for (const [name, lyr] of named) {
    const shown = splitDisplayLyrics(lyr);
    const plan = buildOp2Plan(shown, s, 30);
    assert.ok(plan.lines.length >= 1, name);
    assertStrictAlternation(plan, name);
    const seq = screensOverTime(plan, 0, 30);
    for (let i = 1; i < seq.length; i++) assert.notEqual(seq[i], seq[i - 1], `${name}: on screen over time ${seq.map((b) => (b ? 'B' : 'n')).join('')}`);
    if (seq.length) assert.equal(seq[0], false, `${name}: the song opens on a normal screen`);
  }
});

test('strict alternation edge cases: one-word lines, very short lines, instrumental gaps, empty lines, first and last line', async () => {
  const { splitDisplayLyrics } = await import('./displayLines');
  const s = ourplaylist2Settings(null);
  // single-word first line, a long gap (instrumental) mid-song, very short lines, empty / whitespace lines
  const lyr: LyricLine[] = [
    timed('oh', [0.5], 1.0),
    timed('yeah', [1.05], 1.3),
    timed('go', [1.35], 1.5),
    { id: 'empty', text: '   ', start: 1.6, end: 2.0, words: [] } as unknown as LyricLine,
    timed('we were dancing all night long until the morning came', [2.0, 2.3, 2.6, 2.9, 3.2, 3.5, 3.8, 4.1, 4.4, 4.7], 5.2),
    // 20 s instrumental
    timed('back', [25.0], 26.0),
    timed('and it never ends', [26.1, 26.4, 26.7, 27.0], 27.6),
    { id: 'blank-words', text: '', start: 27.7, end: 28.0, words: [{ text: ' ', start: 27.7, end: 28 }] } as unknown as LyricLine,
    timed('hey', [28.1], 29.0),
    timed('i go out every night and i come back home before the sun', [29.1, 29.3, 29.5, 29.7, 29.9, 30.1, 30.3, 30.5, 30.7, 30.9, 31.1, 31.3, 31.5], 32.5),
  ];
  const plan = buildOp2Plan(splitDisplayLyrics(lyr), s, 40);
  assertStrictAlternation(plan, 'edge cases');
  assert.equal(plan.lines[0].big, false, 'the first line of the song is normal, even a single word');
  assert.equal(plan.lines[0].words.join(' '), 'oh');
  assert.ok(plan.lines.every((l) => l.words.length > 0), 'empty lines are never a screen');
  const back = plan.lines.find((l) => l.words[0] === 'back');
  assert.ok(back, 'line after the instrumental gap is shown');
  const seq = screensOverTime(plan, 0, 40);
  for (let i = 1; i < seq.length; i++) assert.notEqual(seq[i], seq[i - 1], `over time: ${seq.map((b) => (b ? 'B' : 'n')).join('')}`);
  // the last line keeps its turn (whichever it is) and stays up to the end
  const last = plan.lines[plan.lines.length - 1];
  assert.equal(last.big, (plan.lines.length - 1) % 2 === 1);
  // a single-line song: one normal screen; two lines: normal then big
  assert.deepEqual(buildOp2Plan([timed('solo', [0], 1)], s, 5).lines.map((l) => l.big), [false]);
  assert.deepEqual(buildOp2Plan([timed('one', [0], 1), timed('two', [1.1], 2)], s, 5).lines.map((l) => l.big), [false, true]);
  // big screens still show one word at a time from the lyric flow
  const bigLine = plan.lines.find((l) => l.big && l.words.length > 1)!;
  assert.ok(bigLine);
  assert.equal(op2Visible(bigLine, bigLine.steps[bigLine.steps.length - 1].t + 0.01).text.split(' ').length, 1);
});

test('the "Big on every" setting is kept: every 3rd screen, and the short rule still applies', () => {
  const lyr = [0, 1, 2, 3, 4, 5].map((i) => timed(`line number ${i}`, [i * 2, i * 2 + 0.3, i * 2 + 0.6], i * 2 + 1.5));
  const every3 = buildOp2Plan(lyr, ourplaylist2Settings({ ourplaylist2: { bigEvery: 3 } } as never), 20);
  assert.deepEqual(every3.lines.map((l) => l.big), [false, false, true, false, false, true]);
  const none = buildOp2Plan(lyr, ourplaylist2Settings({ ourplaylist2: { bigRule: 'none' } } as never), 20);
  assert.ok(none.lines.every((l) => !l.big));
});
