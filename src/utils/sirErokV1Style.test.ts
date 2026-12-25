import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  SIR_EFFECTS,
  SIR_EROK_V1_DEFAULTS,
  SIR_PALETTES,
  planSirErok,
  sirAccentOnLight,
  sirColors,
  sirEndAt,
  sirErokV1FontLoads,
  sirErokV1Settings,
  sirFitLine,
  sirHoldOf,
  sirLightAt,
  sirMaxZoom,
  sirRedHeight,
  sirResetToReference,
  sirSegAt,
  sirShownAt,
  sirMaxSpread,
  sirSpread,
  sirSpreadTracking,
  sirStretch,
  sirZoom,
  SIR_EROK_V1_SPEC,
  SIR_RED_EVERY_OPTIONS,
  type SirErokV1Settings,
  sirFontFamily,
} from './sirErokV1Style';
import { ANIMATION_STYLES } from '../data/presets';
import { familyCreator, familyOf } from '../data/styleLibrary';
import { presetDefaults } from './styleSettings';
import { sanitizeProjectForCloud } from './lyrics';

const L = (ws: Array<[string, number]>, end: number): LyricLine => {
  const words = ws.map(([text, start], i) => ({ text, start, end: ws[i + 1]?.[1] ?? end }));
  return { id: `l${ws[0][1]}`, text: words.map((w) => w.text).join(' '), start: words[0].start, end, words } as unknown as LyricLine;
};
/** The reference clip's opening (times measured frame by frame). */
const REF: LyricLine[] = [
  L([['I', 0.4], ['KNEW', 0.4], ['YOU', 0.667], ['WERE', 0.967]], 1.967),
  L([['YOU', 2.37], ['WERE', 2.4], ['GONNA', 2.667]], 3.03),
  L([['COME', 3.03], ['TO', 3.23], ['ME', 3.57]], 3.93),
  L([['AND', 3.93], ['HERE', 4.1], ['YOU', 4.23], ['ARE', 4.5]], 5.27),
  L([['HEY,', 55.83], ['HEY,', 56.0], ['HEY,', 56.15], ['HEY', 56.33]], 56.8),
];
const S = (p: Partial<SirErokV1Settings> = {}): SirErokV1Settings => ({ ...SIR_EROK_V1_DEFAULTS, ...p });

test('settings: defaults fill a blank save, ranges clamp, broken values fall back', () => {
  assert.deepEqual(sirErokV1Settings({}), SIR_EROK_V1_DEFAULTS);
  assert.deepEqual(sirErokV1Settings(undefined), SIR_EROK_V1_DEFAULTS);
  const s = sirErokV1Settings({ sirErokV1: { bgOpacity: 900, maxCap: -1, palette: 'nope', accent: 'red', font: 'custom:My Serif', flipBy: 'x', seed: 1e9, redFrom: 50, redTo: 20 } as never });
  assert.equal(s.bgOpacity, 100);
  assert.equal(s.maxCap, 8);
  assert.equal(s.palette, SIR_EROK_V1_DEFAULTS.palette);
  assert.equal(s.accent, SIR_EROK_V1_DEFAULTS.accent);
  assert.equal(s.font, 'custom:My Serif');
  assert.equal(s.flipBy, 'line');
  assert.equal(s.seed, 99999);
  assert.ok(s.redTo >= s.redFrom);
});

test('an old save with only a version opens on the reference look (backward compatible)', () => {
  const s = sirErokV1Settings({ sirErokV1: { v: 1 } });
  assert.deepEqual(s, SIR_EROK_V1_DEFAULTS);
  // the font is Vogue (Bodoni Moda draws until it is uploaded); v1 saves on the old Playfair default move to it
  assert.equal(SIR_EROK_V1_DEFAULTS.font, 'vogue');
  assert.equal(sirErokV1Settings({ sirErokV1: { v: 1, font: 'playfair' } as never }).font, 'vogue');
  assert.equal(sirErokV1Settings({ sirErokV1: { font: 'playfair' } as never }).font, 'vogue');
  assert.equal(sirErokV1Settings({ sirErokV1: { v: 2, font: 'playfair' } as never }).font, 'playfair');
  assert.equal(sirErokV1Settings({ sirErokV1: { v: 1, font: 'bodoni' } as never }).font, 'bodoni');
  assert.ok(sirFontFamily('vogue').startsWith('"Vogue", "Bodoni Moda"'));
  assert.ok(sirFontFamily('custom:Mine').includes('"Bodoni Moda"'));
  const p = presetDefaults('sir-erok-v1');
  assert.equal(p.animationStyle, 'sir-erok-v1');
  assert.deepEqual(sirErokV1Settings(p), SIR_EROK_V1_DEFAULTS);
});

test('30+ palettes, unique ids, the first one is the reference', () => {
  assert.ok(SIR_PALETTES.length >= 30, String(SIR_PALETTES.length));
  assert.equal(new Set(SIR_PALETTES.map((p) => p.id)).size, SIR_PALETTES.length);
  const ref = SIR_PALETTES[0];
  assert.equal(ref.dark, '#000000');
  assert.equal(ref.inkDark, '#FFFFFF');
  assert.equal(ref.accent, '#F41A0A');
  assert.equal(SIR_EROK_V1_DEFAULTS.palette, ref.id);
  for (const p of SIR_PALETTES) for (const c of [p.dark, p.light, p.inkDark, p.inkLight, p.accent]) assert.match(c, /^#[0-9A-F]{6}$/, p.id);
  // the red on the white background is the measured lighter red (#FD5E51 for #F41A0A)
  const onLight = sirAccentOnLight(ref.accent, ref.light);
  const r = parseInt(onLight.slice(1, 3), 16);
  const g = parseInt(onLight.slice(3, 5), 16);
  assert.ok(r > 240 && g > 60 && g < 110, onLight);
  assert.deepEqual(sirColors({ ...S(), palette: 'custom', accent: '#123456' }).accent, '#123456');
});

test('plan is deterministic for the same lyrics, settings and seed (preview == export)', () => {
  const a = planSirErok(REF, S({ seed: 7 }));
  const b = planSirErok(JSON.parse(JSON.stringify(REF)), S({ seed: 7 }));
  assert.deepEqual(a, b);
  const c = planSirErok(REF, S({ seed: 8 }));
  assert.equal(c.segs.length, a.segs.length);
});

test('effects: "only" forces one, weights at 0 never pick it, repeated words lean to the tilt', () => {
  for (const e of SIR_EFFECTS) for (const sg of planSirErok(REF, S({ only: e })).segs) assert.equal(sg.effect, e);
  const none = S({ redEvery: 0, wRedLine: 0, wStretch: 0, wTilt: 0 });
  for (let seed = 0; seed < 40; seed++) for (const sg of planSirErok(REF, { ...none, seed }).segs) assert.equal(sg.effect, 'fit');
  let tilts = 0;
  for (let seed = 0; seed < 200; seed++) if (planSirErok(REF, S({ seed })).segs[4].effect === 'tilt') tilts++;
  assert.ok(tilts > 40, `hey hey hey hey tilted in ${tilts}/200 mixes`);
});

test('timing: words land at their own times, lines swap background per line, gaps hold none', () => {
  const p = planSirErok(REF, S());
  const seg = p.segs[0];
  assert.deepEqual(sirShownAt(seg, 0.39), { n: 0, landed: seg.start });
  assert.equal(sirShownAt(seg, 0.41).n, 2);
  assert.equal(sirShownAt(seg, 0.7).n, 3);
  assert.equal(sirSegAt(p, 2.2), -1); // the black gap 1.97 - 2.37
  assert.equal(sirSegAt(p, 2.5), 1);
  assert.notEqual(p.segs[0].light, p.segs[1].light);
  assert.equal(sirLightAt(null, S(), 2.2, true), false);
  // per-word swaps
  const pw = planSirErok(REF, S({ flipBy: 'word' }));
  assert.notEqual(sirLightAt(pw.segs[0], S({ flipBy: 'word' }), 0.5, false), sirLightAt(pw.segs[0], S({ flipBy: 'word' }), 0.7, false));
});

test('zoom: slow then faster, ~13 % by the next word (measured OF ANYTHING 1.13 s hold)', () => {
  const hold = 1.13;
  const at = (t: number) => sirZoom(t, hold, 13, 0.25) - 1;
  assert.ok(at(0.33) < 0.02, String(at(0.33)));
  assert.ok(at(0.7) > 0.03 && at(0.7) < 0.08, String(at(0.7)));
  assert.ok(Math.abs(at(1.13) - 0.13) < 0.005);
  // monotone
  let prev = 0;
  for (let t = 0; t <= 1.13; t += 0.033) {
    assert.ok(at(t) >= prev - 1e-12);
    prev = at(t);
  }
  const p = planSirErok(REF, S());
  assert.ok(Math.abs(sirHoldOf(p.segs[0], 3) - 0.3) < 1e-6);
});

test('word type fit: the line never leaves its box, whatever its length or the settings', () => {
  for (const [W, H] of [
    [768, 576],
    [1280, 720],
    [720, 1280],
    [1080, 1080],
  ]) {
    for (const adv of [0.4, 1.5, 3, 6, 12, 30, 80]) {
      for (const st of [S(), S({ boxWidth: 40, maxCap: 45, minCap: 20, minSqueeze: 30 }), S({ boxWidth: 95, maxCap: 8 })]) {
        const f = sirFitLine(adv, 0.71, W, H, st);
        assert.ok(f.w <= (st.boxWidth / 100) * W + 1e-6, `${W}x${H} adv ${adv}: ${f.w}`);
        assert.ok(f.cap <= (st.maxCap / 100) * H + 1e-6);
        assert.ok(f.sx <= 1 && f.sx >= st.minSqueeze / 100 - 1e-9);
      }
    }
  }
  // one short word is capped by height (reference "I'M": cap 0.24 H), a long line fills the width
  const short = sirFitLine(1.2, 0.71, 768, 576, S());
  assert.ok(Math.abs(short.cap - 0.24 * 576) < 1);
  const long = sirFitLine(9, 0.71, 768, 576, S());
  assert.ok(Math.abs(long.w - 0.74 * 768) < 1);
  // the zoom and the tilt never take it out of the frame
  const z = sirMaxZoom(700, 120, 18, 0.92 * 768, 0.86 * 576);
  const a = (18 * Math.PI) / 180;
  assert.ok((700 * Math.cos(a) + 120 * Math.sin(a)) * z <= 0.92 * 768 + 1e-6);
});

test('red word grows accelerating 23 % -> 43 % H; stretch keeps growing to its height', () => {
  assert.ok(Math.abs(sirRedHeight(0, 23, 43) - 0.23) < 1e-9);
  assert.ok(Math.abs(sirRedHeight(1, 23, 43) - 0.43) < 1e-9);
  assert.ok(sirRedHeight(0.5, 23, 43) < 0.33, 'accelerates (slower first half)');
  assert.equal(sirStretch(0, 220), 1);
  assert.ok(Math.abs(sirStretch(1, 220) - 2.2) < 1e-9);
});

test('the end handle shows after the last line, or the last 2.7 s when lines hold to the end', () => {
  const p = planSirErok(REF, S());
  assert.ok(Math.abs(sirEndAt(p, 0) - (p.lastEnd + 0.15)) < 1e-9);
  const held = planSirErok([{ ...REF[4], end: 61.2 } as LyricLine], S());
  const e = sirEndAt(held, 61.2);
  assert.ok(Math.abs(e - 58.5) < 1e-9, String(e));
});

test('wiring: preset, family, creator handle, font loads, cloud save keeps the field', () => {
  const preset = ANIMATION_STYLES.find((x) => x.id === 'sir-erok-v1');
  assert.ok(preset);
  assert.equal(preset!.patch.aspectRatio, '4:3');
  assert.equal(familyOf('sir-erok-v1')?.id, 'sirerok');
  assert.equal(familyCreator('sir-erok-v1'), '@sir.erok');
  const loads = sirErokV1FontLoads({ animationStyle: 'sir-erok-v1' });
  assert.ok(loads.some((f) => f.includes('"Bodoni Moda"')) && loads.some((f) => f.includes('"Vogue"')));
  assert.deepEqual(sirErokV1FontLoads({ animationStyle: 'kenn-v1' }), []);
  const reset = sirResetToReference(S({ wmText: '@me', bgOpacity: 80, font: 'custom:X' }));
  assert.equal(reset.wmText, '@me');
  assert.equal(reset.bgOpacity, SIR_EROK_V1_DEFAULTS.bgOpacity);
  assert.equal(reset.font, 'custom:X');
  const proj = { id: 'p', title: 't', artist: '', lyrics: [], style: { ...presetDefaults('sir-erok-v1'), sirErokV1: { v: 1, bgOpacity: 33 } } } as never;
  const safe = sanitizeProjectForCloud(proj, 'u') as unknown as { style: { sirErokV1?: { bgOpacity?: number } } };
  assert.equal(safe.style.sirErokV1?.bgOpacity, 33);
});

test('a red word can cut the background as it lands; the next line swaps from there', () => {
  const st = S({ only: 'red', redCut: 100 });
  const p = planSirErok(REF.slice(0, 2), st);
  const a = p.segs[0];
  assert.ok(a.redCut);
  assert.equal(sirLightAt(a, st, 0.5, false), a.light);
  assert.equal(sirLightAt(a, st, 1.0, false), !a.light); // "WERE" lands at 0.967
  assert.equal(p.segs[1].light, a.light); // swapped from the cut colour
  const none = planSirErok(REF.slice(0, 2), S({ only: 'red', redCut: 0 }));
  assert.ok(!none.segs[0].redCut);
  assert.notEqual(none.segs[1].light, none.segs[0].light);
});

/** n plain lines, one per second, three words each (all able to carry the red word). */
const LINES = (n: number): LyricLine[] => Array.from({ length: n }, (_, i) => L([['ONE', i * 2], ['TWO', i * 2 + 0.3], ['THREE', i * 2 + 0.6]], i * 2 + 1.5));

test('red word frequency: "every N lines" (1-6) puts it on line 1 then exactly every Nth line', () => {
  assert.deepEqual([...SIR_RED_EVERY_OPTIONS], [1, 2, 3, 4, 5, 6]);
  assert.equal(SIR_EROK_V1_DEFAULTS.redEvery, 3);
  for (const n of [1, 2, 3, 4, 5, 6]) {
    for (const seed of [1, 7, 4242]) {
      const segs = planSirErok(LINES(24), S({ redEvery: n, seed })).segs;
      const reds = segs.filter((sg) => sg.effect === 'red').map((sg) => sg.index);
      const want = segs.map((sg) => sg.index).filter((i) => i % n === 0);
      assert.deepEqual(reds, want, `every ${n} (seed ${seed})`);
    }
  }
  // 0 = off: no red word at all, whatever the seed
  for (let seed = 0; seed < 30; seed++) assert.ok(planSirErok(LINES(12), S({ redEvery: 0, seed })).segs.every((sg) => sg.effect !== 'red'));
  // the reference opening at the default: "I KNEW YOU WERE" (line 1) and "AND HERE YOU ARE" (line 4) are red
  const ref = planSirErok(REF, S()).segs;
  assert.equal(ref[0].effect, 'red');
  assert.equal(ref[3].effect, 'red');
  assert.notEqual(ref[1].effect, 'red');
  assert.notEqual(ref[2].effect, 'red');
  // a line whose last word has no letter passes the red word on to the next line, then the count restarts
  const odd = [L([['ONE', 0], ['—', 0.3]], 1), ...LINES(6).map((l, i) => ({ ...l, start: l.start + 2, words: l.words!.map((w) => ({ ...w, start: w.start + 2, end: w.end + 2 })), end: l.end + 2, id: `o${i}` }) as LyricLine)];
  const os = planSirErok(odd, S({ redEvery: 3 })).segs.map((sg) => sg.effect === 'red');
  assert.deepEqual(os.slice(0, 5), [false, true, false, false, true]);
  // "only" still wins over the count
  for (const sg of planSirErok(LINES(6), S({ only: 'stretch', redEvery: 1 })).segs) assert.equal(sg.effect, 'stretch');
});

test('red word frequency: range clamps, old saves migrate (v2 wRed off stays off, on moves to every 3rd)', () => {
  assert.equal(sirErokV1Settings({ sirErokV1: { redEvery: 9 } as never }).redEvery, 6);
  assert.equal(sirErokV1Settings({ sirErokV1: { redEvery: -2 } as never }).redEvery, 0);
  // a fractional value (a slider mid-drag) counts as the nearest whole number of lines
  const frac = planSirErok(LINES(9), S({ redEvery: 2.4 })).segs.filter((sg) => sg.effect === 'red').map((sg) => sg.index);
  assert.deepEqual(frac, [0, 2, 4, 6, 8]);
  assert.equal(SIR_EROK_V1_SPEC.redEvery.max, 6);
  assert.equal(sirErokV1Settings({ sirErokV1: { v: 2, wRed: 0 } as never }).redEvery, 0);
  assert.equal(sirErokV1Settings({ sirErokV1: { v: 2, wRed: 45 } as never }).redEvery, 3);
  assert.equal(sirErokV1Settings({ sirErokV1: { v: 2 } as never }).redEvery, 3);
  assert.equal(sirErokV1Settings({ sirErokV1: { v: 3, wRed: 0, redEvery: 5 } as never }).redEvery, 5);
  assert.ok(!('wRed' in sirErokV1Settings({ sirErokV1: { v: 2, wRed: 45 } as never })));
});

test('held line: the letter spacing opens (cap height fixed) ~13 % by the next word, fitted on the clip', () => {
  assert.equal(SIR_EROK_V1_DEFAULTS.holdMotion, 'spacing');
  assert.equal(sirErokV1Settings({ sirErokV1: { v: 2 } as never }).holdMotion, 'spacing');
  assert.equal(sirErokV1Settings({ sirErokV1: { holdMotion: 'zoom' } as never }).holdMotion, 'zoom');
  assert.equal(sirErokV1Settings({ sirErokV1: { holdMotion: 'x' } as never }).holdMotion, 'spacing');
  // measured "COME TO ME" (0.37 s hold, 598 -> 660 px): 29 % of its opening done at half the hold, 68 % at 0.8
  const come = (u: number) => sirSpread(u * 0.37, 0.37, 13, 0.25) - 1;
  assert.ok(Math.abs(come(0.5) / come(1) - 0.29) < 0.05, String(come(0.5) / come(1)));
  assert.ok(Math.abs(come(0.8) / come(1) - 0.68) < 0.05, String(come(0.8) / come(1)));
  // monotone
  for (let u = 0.05; u <= 1; u += 0.05) assert.ok(come(u) >= come(u - 0.05));
  // measured "OF ANYTHING" (1.13 s): +12.8 % at the end
  assert.ok(Math.abs(sirSpread(1.13, 1.13, 13, 0.25) - 1.13) < 1e-9);
  assert.equal(sirSpread(0, 1, 13, 0.25), 1);
  assert.equal(sirSpread(0.5, 1, 0, 0.25), 1);
  // tracking that gives the width: adv grows by perEm per em of spacing
  const adv1 = 6.2; // "COME TO ME" at 1 px
  const dtr = sirSpreadTracking(adv1, 10, 1.104);
  assert.ok(Math.abs(adv1 + 10 * dtr - adv1 * 1.104) < 1e-9);
  assert.equal(sirSpreadTracking(adv1, 0, 1.2), 0); // a single letter has nothing to open
  assert.equal(sirSpreadTracking(adv1, 10, 1), 0);
  // never wider than the frame allows (tilt included); the height plays no part
  const f = sirMaxSpread(600, 80, 18, 0.92 * 768);
  const a = (18 * Math.PI) / 180;
  assert.ok(600 * f * Math.cos(a) + 80 * Math.sin(a) <= 0.92 * 768 + 1e-6);
  assert.equal(sirMaxSpread(800, 80, 0, 700), 1);
});
