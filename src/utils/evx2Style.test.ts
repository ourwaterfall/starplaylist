/**
 * evxlyrics v2 (utils/evx2Style.ts): defaults & clamps, the three lyric faces and their switches,
 * the loose row layout, the motion (glide, entry slide, push-in), the echo shift, the entry flicker
 * and the plan (flips on every word, one frame ahead, as on reference clip 1000042462.mp4).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { presetDefaults } from './styleSettings';
import { STYLE_FAMILIES } from '../data/styleLibrary';
import {
  EVX2_DEFAULTS,
  EVX2_PALETTES,
  EVX2_SLIDE_PX,
  buildEvx2Plan,
  evx2BgLight,
  evx2Colors,
  evx2EchoIn,
  evx2EchoShift,
  evx2FlickerBlink,
  evx2FlickerLevel,
  evx2FontLoads,
  evx2FontPool,
  evx2Glide,
  evx2PhraseAt,
  evx2Push,
  evx2Settings,
  evx2Slide,
  evx2WmBlink,
  evx2WordFace,
  evx2WordFont,
  evx2WordScale,
  evx2WordVis,
  layoutEvx2,
} from './evx2Style';

const measure = (text: string, px: number, font: string) => text.length * px * (font === 'narrow' ? 0.4 : 0.5);
const S = EVX2_DEFAULTS;
const lay = (words: string[], s = S, line = 0, W = 1920, H = 1080) =>
  layoutEvx2(words, { W, H, u: Math.min(H, W * 0.5625), s, line, measure });

test('evxlyrics v2 is registered with its own family, preset and defaults', () => {
  assert.equal(presetDefaults('evxlyrics-v2').animationStyle, 'evxlyrics-v2');
  assert.equal(presetDefaults('evxlyrics-v2').evx2?.v, 1);
  const fam = STYLE_FAMILIES.find((f) => String(f.id) === 'evxlyrics-v2' || (f.styles || []).some((x) => x.id === 'evxlyrics-v2'));
  assert.ok(fam, 'style family entry');
  assert.deepEqual(evx2Settings(undefined), EVX2_DEFAULTS);
  assert.deepEqual(evx2Settings({}), EVX2_DEFAULTS);
  // the reference colours come first
  assert.deepEqual(evx2Colors(S), { bgDark: '#3C2212', bgLight: '#DACAB7', textOnDark: '#DFCDBB', textOnLight: '#3A2211' });
  assert.equal(EVX2_PALETTES[0].id, 'cocoa');
  // bad values are clamped / replaced
  const bad = evx2Settings({
    evx2: {
      palette: 'nope',
      bgDark: 'red',
      textSize: 999,
      sizeMix: -5,
      glide: -3,
      slide: 1e6,
      flickerChance: 500,
      echoScale: 10,
      invertBy: 'wat',
      flipLeadMs: 99999,
      gapMin: 0,
      seed: 1.7,
    },
  } as never);
  assert.equal(bad.palette, 'cocoa');
  assert.equal(bad.bgDark, EVX2_DEFAULTS.bgDark);
  assert.equal(bad.textSize, 200);
  assert.equal(bad.sizeMix, 0);
  assert.equal(bad.glide, 0);
  assert.equal(bad.slide, 200);
  assert.equal(bad.flickerChance, 100);
  assert.equal(bad.echoScale, 100);
  assert.equal(bad.invertBy, 'word');
  assert.equal(bad.flipLeadMs, 500);
  assert.equal(bad.gapMin, 0.3);
  assert.equal(bad.seed, 2);
});

test('three faces: every word picks one at random from the faces switched on', () => {
  assert.deepEqual(evx2FontPool(S), ['cool', 'narrow', 'serif']);
  assert.deepEqual(evx2FontPool({ ...S, fontCoolvetica: false }), ['narrow', 'serif']);
  assert.deepEqual(evx2FontPool({ ...S, fontNarrow: false }), ['cool', 'serif']);
  assert.deepEqual(evx2FontPool({ ...S, fontSerif: false }), ['cool', 'narrow']);
  // every switch off falls back to all three (never an empty pool)
  assert.deepEqual(evx2FontPool({ ...S, fontCoolvetica: false, fontNarrow: false, fontSerif: false }), ['cool', 'narrow', 'serif']);
  // seeded: same input, same face
  assert.equal(evx2WordFont(S, 2, 3), evx2WordFont(S, 2, 3));
  // all three faces appear across a phrase, and only the enabled ones do
  const seen = new Set<string>();
  const seenNarrow = new Set<string>();
  for (let i = 0; i < 60; i++) {
    seen.add(evx2WordFont(S, 0, i));
    seenNarrow.add(evx2WordFont({ ...S, fontCoolvetica: false, fontSerif: false }, 0, i));
  }
  assert.deepEqual([...seen].sort(), ['cool', 'narrow', 'serif']);
  assert.deepEqual([...seenNarrow], ['narrow']);
  // faces: narrow is bold, serif regular, the grotesk bold on big words (Arial fallback) / regular on small ones
  for (let i = 0; i < 40; i++) {
    const f = evx2WordFont(S, 0, i);
    const face = evx2WordFace(S, 0, i, 1);
    if (f === 'narrow') assert.equal(face.weight, 700);
    if (f === 'serif') assert.equal(face.weight, 500);
    if (f === 'cool') assert.ok(face.weight === 400 || face.weight === 700);
  }
  // changing the seed changes the picks
  const a = Array.from({ length: 20 }, (_, i) => evx2WordFont({ ...S, seed: 1 }, 0, i)).join('');
  const b = Array.from({ length: 20 }, (_, i) => evx2WordFont({ ...S, seed: 2 }, 0, i)).join('');
  assert.notEqual(a, b);
});

test('font loads: only the faces switched on, and only for evxlyrics v2', () => {
  const all = evx2FontLoads({ animationStyle: 'evxlyrics-v2' });
  assert.ok(all.includes('400 48px "Coolvetica Rg"'));
  assert.ok(all.includes('700 48px "Arial Narrow"'));
  assert.ok(all.includes('500 48px "Op2 Playfair Italic"'));
  const serifOnly = evx2FontLoads({ animationStyle: 'evxlyrics-v2', evx2: { ...S, fontCoolvetica: false, fontNarrow: false } });
  assert.deepEqual(serifOnly, ['500 48px "Op2 Playfair Italic"']);
  const narrowOnly = evx2FontLoads({ animationStyle: 'evxlyrics-v2', evx2: { ...S, fontCoolvetica: false, fontSerif: false } });
  assert.ok(narrowOnly.includes('700 48px "Arial Narrow"'));
  assert.ok(!narrowOnly.includes('500 48px "Op2 Playfair Italic"'));
  assert.deepEqual(evx2FontLoads({ animationStyle: 'evxlyrics-v1' }), []);
  assert.deepEqual(evx2FontLoads(null), []);
});

test('layout: every word is placed, words never touch, rows stay inside the frame, deterministic', () => {
  const lines = ['shed some light on me please', 'my moon', 'my girl', 'i feel like you deserve me'];
  for (let seed = 1; seed < 30; seed++) {
    for (let li = 0; li < lines.length; li++) {
      const words = lines[li].split(' ');
      const s = { ...S, seed };
      const a = lay(words, s, li);
      const b = lay(words, s, li);
      assert.deepEqual(a, b, 'deterministic');
      assert.equal(a.boxes.length, words.length);
      for (const box of a.boxes) {
        assert.ok(box.x >= 0 && box.x + box.w <= 1920, `inside W: ${box.text}`);
        assert.ok(box.y - box.asc >= 0 && box.y + box.desc <= 1080, `inside H: ${box.text}`);
      }
      for (let i = 0; i < a.boxes.length; i++) {
        for (let j = i + 1; j < a.boxes.length; j++) {
          const p = a.boxes[i];
          const q = a.boxes[j];
          // body/ascender bands must never collide; a descender may dip into the next row's ascender band
          // (the reference's "light" g ends 5 px above "please" l) but never past the next baseline
          const overlap = p.x < q.x + q.w && p.x + p.w > q.x && p.y - p.asc < q.y && p.y > q.y - q.asc;
          assert.ok(p.y + p.desc <= q.y + 1e-6 || q.y + q.desc <= p.y + 1e-6 || Math.abs(p.y - q.y) < 1e-6 || !(p.x < q.x + q.w && p.x + p.w > q.x), `descender crosses a baseline: ${p.text} / ${q.text} (seed ${seed})`);
          assert.ok(!overlap, `words touch: ${p.text} / ${q.text} (seed ${seed})`);
        }
      }
    }
  }
});

test('layout: rows wrap at the row width, small words are smaller, 1-2 word phrases are set bigger', () => {
  const words = 'shed some light on me please'.split(' ');
  const l = lay(words);
  // at least two rows: the third word cannot sit on the first row at reference width
  const ys = [...new Set(l.boxes.map((b) => Math.round(b.y)))];
  assert.ok(ys.length >= 2, 'wrapped into rows');
  // small function words are smaller than content words (at the same mix)
  assert.ok(evx2WordScale('on', 1, 0, 0, 100) < evx2WordScale('light', 1, 0, 0, 100));
  assert.ok(evx2WordScale('me', 1, 0, 0, 100) < evx2WordScale('please', 1, 0, 0, 100));
  // size mix 0 makes them all equal
  assert.equal(evx2WordScale('on', 1, 0, 0, 0), evx2WordScale('light', 1, 0, 0, 0));
  // 1-word phrase is bigger than the same word in a long phrase
  const one = lay(['girl'], S, 0).boxes[0];
  const many = lay(['my', 'girl', 'shed', 'some', 'light'], S, 0).boxes[1];
  assert.ok(one.px > many.px * 1.15, `boost: ${one.px} vs ${many.px}`);
  // position random 0 removes the stagger / nudge / offset: the cluster centre is the frame centre
  const still = lay(words, { ...S, posRandom: 0 });
  assert.ok(Math.abs(still.cx - 960) < 0.001 && Math.abs(still.cy - 540) < 0.001);
  // a wider row width wraps less
  const rowsOf = (rowWidth: number) => new Set(lay(words, { ...S, rowWidth, posRandom: 0 }).boxes.map((b) => Math.round(b.y))).size;
  assert.ok(rowsOf(150) <= rowsOf(100));
});

test('motion: slow sideways glide (mostly left), entry slide from the right that eases out, optional push-in', () => {
  // glide: zero at the phrase start, grows linearly, ~11 px/s at 1080 p, mostly to the left,
  // and the same for every word of the phrase (so the gaps between words stay put)
  let left = 0;
  for (let i = 0; i < 40; i++) {
    assert.equal(evx2Glide(S, 0, i, 0), 0);
    const d = evx2Glide(S, 0, i, 1);
    if (d < 0) left++;
    assert.ok(Math.abs(d) >= 11 * 0.85 - 1e-9 && Math.abs(d) <= 11 * 1.15 + 1e-9, `speed ${d}`);
    assert.ok(Math.abs(evx2Glide(S, 0, i, 2) - 2 * d) < 1e-9, 'constant speed');
    assert.equal(evx2Glide({ ...S, glide: 0 }, 0, i, 2), 0);
    assert.equal(evx2Glide(S, 0, i, 1.5), evx2Glide(S, 0, 0, 1.5));
  }
  assert.equal(left, 40);
  let linesLeft = 0;
  for (let l = 0; l < 40; l++) if (evx2Glide(S, l, 0, 1) < 0) linesLeft++;
  assert.ok(linesLeft >= 20 && linesLeft <= 38, `mostly left: ${linesLeft}/40`);
  // slide: starts at +A (from the right), eases out, gone after a few seconds, never at 0 ms
  let some = false;
  for (let i = 0; i < 40; i++) {
    const a0 = evx2Slide(S, 0, i, 0);
    assert.ok(a0 >= 0 && a0 <= EVX2_SLIDE_PX * 1080 + 1e-9);
    assert.ok(evx2Slide(S, 0, i, 1) < a0 || a0 === 0);
    assert.ok(evx2Slide(S, 0, i, 4) < 1e-3);
    if (a0 > 10) some = true;
    assert.equal(evx2Slide({ ...S, slide: 0 }, 0, i, 0), 0);
  }
  assert.ok(some, 'some words slide in');
  // push-in: still at 0, slightly bigger later, off by default
  assert.equal(evx2Push(5, 0), 1);
  assert.equal(evx2Push(0, 100), 1);
  assert.ok(evx2Push(3, 100) > 1.02 && evx2Push(3, 100) < 1.04);
});

test('echo: one shifted copy per phrase, bounded, faded in after each word', () => {
  for (let line = 0; line < 30; line++) {
    const { dx, dy } = evx2EchoShift(S, line, 1920, 1080);
    assert.ok(Math.abs(dx) <= 0.15 * 1920 + 1e-9);
    assert.ok(Math.abs(dy) <= 0.27 * 1080 + 1e-9);
    assert.deepEqual(evx2EchoShift(S, line, 1920, 1080), { dx, dy });
  }
  const zero = evx2EchoShift({ ...S, echoShift: 0 }, 3, 1920, 1080);
  assert.ok(Math.abs(zero.dx) < 1e-9 && Math.abs(zero.dy) < 1e-9);
  assert.equal(evx2EchoIn(5, 4.9), 0);
  assert.equal(evx2EchoIn(5, 5), 0);
  assert.ok(evx2EchoIn(5, 5.125) > 0.5 && evx2EchoIn(5, 5.125) < 1);
  assert.equal(evx2EchoIn(5, 5.3), 1);
});

test('flicker: the reference blink (2 or 4 frames on, 2 or 4 off at 60 fps), switch and chance respected', () => {
  // reference "moon": on 4 frames, off 2, then on for good
  const moon = [0, 1, 2, 3, 4, 5, 6, 9].map((f) => evx2FlickerLevel((f + 0.5) / 60, [4, 2]));
  assert.deepEqual(moon, [1, 1, 1, 1, 0, 0, 1, 1]);
  // reference "my" (first phrase): on 4, off 4
  const my = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((f) => evx2FlickerLevel((f + 0.5) / 60, [4, 4]));
  assert.deepEqual(my, [1, 1, 1, 1, 0, 0, 0, 0, 1]);
  assert.equal(evx2FlickerLevel(-0.1, [4, 2]), 0);
  assert.equal(evx2FlickerBlink({ ...S, flicker: false }, 0, 0), null);
  assert.equal(evx2FlickerBlink({ ...S, flickerChance: 0 }, 0, 0), null);
  const b = evx2FlickerBlink({ ...S, flickerChance: 100 }, 0, 0);
  assert.ok(b && [2, 4].includes(b[0]) && [2, 4].includes(b[1]));
  // visible at landing with the flicker, dark on its off frames, solid once it is over
  assert.equal(evx2WordVis(2, 1.99, 0, [4, 2]), 0);
  assert.equal(evx2WordVis(2, 2.0, 0, [4, 2]), 1);
  assert.equal(evx2WordVis(2, 2 + 4.5 / 60, 0, [4, 2]), 0);
  assert.equal(evx2WordVis(2, 2.15, 0, [4, 2]), 1);
  assert.equal(evx2WordVis(2, 2.0, 0, null), 1);
  // fade in stays smooth (no flicker dimming on top of a fade)
  assert.ok(evx2WordVis(2, 2.05, 200, null) > 0 && evx2WordVis(2, 2.05, 200, null) < 1);
});

test('plan: the background flips on every word as it lands (one frame ahead) and every gapFlipSec in the dots', () => {
  const mk = (text: string, starts: number[]): LyricLine =>
    ({
      start: starts[0],
      end: starts[starts.length - 1] + 0.4,
      text,
      words: text.split(' ').map((w, i) => ({ text: w, start: starts[i], end: starts[i] + 0.3 })),
    }) as LyricLine;
  const lines = [
    mk('shed some light', [11.883, 12.167, 12.45]),
    mk('my moon', [3.933, 4.5]),
  ];
  const plan = buildEvx2Plan(lines, S, 18.23);
  const wordPhrases = plan.phrases.filter((p) => p.kind === 'words');
  assert.equal(wordPhrases.length, 2);
  // every word start (minus the lead) is a flip
  for (const p of wordPhrases) {
    for (const w of p.words) {
      const at = w.start - S.flipLeadMs / 1000;
      assert.ok(plan.flips.some((f) => Math.abs(f - at) < 0.002), `flip at ${at} (word ${w.text})`);
    }
  }
  // the colour is the opposite after each word lands
  const before = evx2BgLight(plan, 11.883 - 0.02);
  const after = evx2BgLight(plan, 11.883 + 0.02);
  assert.notEqual(before, after);
  const after2 = evx2BgLight(plan, 12.167 + 0.02);
  assert.notEqual(after, after2);
  // the dots gap gets its own flips every gapFlipSec
  const dots = plan.phrases.filter((p) => p.kind === 'dots');
  assert.ok(dots.length >= 2, 'dots phrase for the intro and the gap between lines');
  // the long gap ticks every gapFlipSec
  const gap = dots.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a));
  const inGap = plan.flips.filter((f) => f > gap.start && f < gap.end - 0.05);
  assert.ok(inGap.length >= 3, `flips in dots: ${inGap.length}`);
  for (let i = 1; i < inGap.length; i++) assert.ok(Math.abs(inGap[i] - inGap[i - 1] - S.gapFlipSec) < 0.02, `${inGap[i]} - ${inGap[i - 1]}`);
  assert.ok(Math.abs(inGap[0] - (gap.start + S.gapFlipSec)) < 0.02);
  assert.ok(evx2PhraseAt(plan, gap.start + 0.05) >= 0);
  // invert by line: one flip per line (at its first word), not every word
  const byLine = buildEvx2Plan(lines, { ...S, invertBy: 'line' }, 18.23);
  const flipsInPhrase = byLine.flips.filter((f) => f >= 11.8 && f <= 13.0);
  assert.equal(flipsInPhrase.length, 1);
  // auto invert off: no flips at all
  const off = buildEvx2Plan(lines, { ...S, autoInvert: false }, 18.23);
  assert.equal(off.flips.length, 0);
  // dots off: no dots phrase
  const noDots = buildEvx2Plan(lines, { ...S, dots: false }, 18.23);
  assert.equal(noDots.phrases.filter((p) => p.kind === 'dots').length, 0);
});

test('watermark: small handle on some phrases, blinks now and then', () => {
  const withWm = lay(['shed', 'some', 'light'], { ...S, wmText: '@evx', wmChance: 100 }, 0);
  assert.ok(withWm.wm, 'handle drawn');
  assert.ok(withWm.wm!.px < 0.03 * 1080);
  assert.ok(withWm.wmWith >= 0);
  // it never sits on a word
  for (const b of withWm.boxes) {
    const w = withWm.wm!;
    const touch = w.x < b.x + b.w && w.x + w.w > b.x && w.y - w.asc < b.y + b.desc && w.y + w.desc > b.y - b.asc;
    assert.ok(!touch, `wm over ${b.text}`);
  }
  assert.equal(lay(['shed', 'some'], { ...S, wmText: '@evx', wmChance: 0 }, 0).wm, null);
  assert.equal(lay(['shed', 'some'], { ...S, wmText: '', wmChance: 100 }, 0).wm, null);
  // blink: solid at first, then dips to dark at some point
  let dips = 0;
  for (let f = 0; f < 300; f++) if (evx2WmBlink(S.seed, 0, f / 60) === 0) dips++;
  assert.ok(dips > 0 && dips < 100, `dips ${dips}`);
  assert.equal(evx2WmBlink(S.seed, 0, 0.1), 1);
});
