import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  OP2_DEFAULTS,
  OP2_PALETTES,
  OP2_PALETTE_ALIASES,
  OP2_PALETTE_DUPLICATE,
  OP2_WM_PLACES,
  buildOp2Plan,
  op2PaletteDistance,
  op2WmPlacement,
  op2Colors,
  op2EndFade,
  op2FlipCount,
  op2Flicker,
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
  assert.equal(s.blackRate, 10);
  assert.equal(s.blackMs, 600);
  const plan = buildOp2Plan(REF, s, 22.5);
  const l1 = plan.lines[1].start;
  // 10 flashes / s: dark for the first 50 ms of every 100 ms cycle
  assert.equal(op2BlackAlpha(plan, l1 + 0.01, s), 1, 'dark phase right as the line lands');
  assert.equal(op2BlackAlpha(plan, l1 + 0.07, s), 0, 'light phase');
  assert.equal(op2BlackAlpha(plan, l1 + 0.11, s), 1, 'dark again: it keeps flashing');
  assert.equal(op2BlackAlpha(plan, l1 + 0.51, s), 1, 'still flashing inside the 600 ms burst');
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
  assert.equal(op2BlackAlpha(plan, l1 + 0.055, { ...s, blackRate: 20 }), 1);
  // at 30 fps export and 10 / s, consecutive frames alternate dark/light in a 3-frame rhythm
  const f0 = Math.ceil(l1 * 30) / 30;
  const frames = [0, 1, 2, 3, 4, 5].map((i) => op2BlackAlpha(plan, f0 + i / 30, s) > 0);
  assert.ok(frames.includes(true) && frames.includes(false), `frames flash: ${frames}`);
  const big = buildOp2Plan(REF, ourplaylist2Settings({ ourplaylist2: { blackWhere: 'big' } }), 22.5);
  assert.equal(big.flashes.length, plan.lines.filter((l) => l.big).reduce((n, l) => n + l.words.length, 0));
});

test('dark strobe: continuous mode flashes the whole time lyrics are on screen, and nowhere else', () => {
  const s = ourplaylist2Settings({ ourplaylist2: { blackWhere: 'continuous', blackRate: 4 } });
  const plan = buildOp2Plan(REF, s, 22.5);
  assert.equal(plan.flashes.length, 0);
  const first = plan.lines[0].start;
  const lastEnd = plan.lines.reduce((m, l) => Math.max(m, l.end), 0);
  assert.equal(op2BlackAlpha(plan, first - 0.01, s), 0);
  assert.equal(op2BlackAlpha(plan, first + 0.01, s), 1);
  assert.equal(op2BlackAlpha(plan, first + 0.2, s), 0, '4 / s: light from 125 ms to 250 ms');
  const mid = (first + lastEnd) / 2;
  const seen = new Set<number>();
  for (let k = 0; k < 40; k++) seen.add(op2BlackAlpha(plan, mid + k * 0.02, s));
  assert.deepEqual([...seen].sort(), [0, 1], 'mid-song still flashing');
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

test('a long sung line cut into display chunks counts once: its chunks are all normal or all big', async () => {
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
  const bySource = plan.lines.map((l) => [l.words.join(' '), l.big] as const);
  const second = bySource.filter(([t]) => /you|are|favourite|dream|again/.test(t));
  assert.ok(second.length >= 2 && second.every(([, b]) => b), `every chunk of the 2nd sung line is big: ${JSON.stringify(bySource)}`);
  assert.ok(bySource.filter(([t]) => /late|tonight|windows/.test(t)).every(([, b]) => !b));
  assert.equal(bySource.find(([t]) => t === 'stay')?.[1], false);
  assert.equal(bySource.find(([t]) => t.startsWith('under'))?.[1], true);
});

test('palettes 2026-12-22: 30+ palettes, no look-alikes, removed look-alikes map to their twin', () => {
  assert.ok(OP2_PALETTES.length >= 30, `${OP2_PALETTES.length}`);
  assert.equal(new Set(OP2_PALETTES.map((p) => p.id)).size, OP2_PALETTES.length);
  for (let i = 0; i < OP2_PALETTES.length; i++) {
    for (let j = i + 1; j < OP2_PALETTES.length; j++) {
      const d = op2PaletteDistance(OP2_PALETTES[i], OP2_PALETTES[j]);
      assert.ok(d >= OP2_PALETTE_DUPLICATE, `${OP2_PALETTES[i].id} ~ ${OP2_PALETTES[j].id} (${d.toFixed(1)})`);
    }
  }
  for (const [gone, to] of Object.entries(OP2_PALETTE_ALIASES)) {
    assert.ok(!OP2_PALETTES.some((p) => p.id === gone));
    assert.equal(ourplaylist2Settings({ ourplaylist2: { palette: gone } } as never).palette, to);
  }
  assert.equal(ourplaylist2Settings({ ourplaylist2: { palette: 'seafoam' } } as never).palette, 'seafoam');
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
