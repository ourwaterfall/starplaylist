/**
 * ourplaylist v2 v11 (2026-12-22, the user: "I don't like those colors most of them look similar ...
 * do all the colors in the rainbow ... cyan, violet, etc.", "please fix the preview because it's
 * flashing like crazy", "for all of the color combos I can adjust the intensity of the colors for
 * both the dark, and light"):
 *  - the full-spectrum combos: same-hue dark + light, sorted round the wheel, readable, and no two
 *    perceptually close (CIEDE2000 and OKLab minimums);
 *  - the intensity controls on every combo (Custom too), kept >= 3:1, reaching the renderer;
 *  - the flashing: one colour swap per screen by default, in step with normal / BIG, and nothing
 *    (swaps, strobe, flicker) faster than 3 flashes a second.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  OP2_DEFAULTS,
  OP2_DIP_PERIOD,
  OP2_MIN_ADJUSTED_CONTRAST,
  OP2_MIN_REVEAL_GAP,
  OP2_PALETTES,
  OP2_PALETTE_MIN_DE,
  OP2_PALETTE_MIN_OKLAB,
  OP2_STROBE_RATE_MAX,
  OP2_VERSION,
  buildOp2Plan,
  op2AdjustColor,
  op2ColorInfo,
  op2Colors,
  op2Contrast,
  op2LineAt,
  op2PaletteDistance,
  op2StrobeSwapped,
  op2ToneAt,
  ourplaylist2Settings,
  type Ourplaylist2Settings,
} from './ourplaylist2Style';
import { hexToOklch, oklabDistance, oklchMaxChroma, oklchToHex } from './op2Oklch';
import { renderOurplaylist2Frame } from './ourplaylist2Renderer';
import { presetDefaults } from './styleSettings';

const byId = (id: string) => OP2_PALETTES.find((p) => p.id === id)!;
const isCross = (label: string) => label.includes('&');
const NEUTRAL = new Set(['mocha', 'slate']);
const hueDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

// ---- the combos -----------------------------------------------------------------------------------

test('rainbow: 36-48 combos with plain names covering the whole wheel and the unique extras', () => {
  assert.ok(OP2_VERSION >= 11);
  assert.ok(OP2_PALETTES.length >= 36 && OP2_PALETTES.length <= 48, `${OP2_PALETTES.length}`);
  const names = new Set(OP2_PALETTES.map((p) => p.label));
  for (const n of [
    'Red', 'Light Red', 'Coral', 'Orange', 'Amber', 'Yellow', 'Lime', 'Green', 'Mint', 'Teal', 'Cyan', 'Light Blue', 'Blue', 'Indigo', 'Violet', 'Purple', 'Magenta', 'Pink', 'Rose',
    'Lavender', 'Peach', 'Seafoam', 'Periwinkle', 'Cherry', 'Plum', 'Turquoise', 'Gold',
    'Navy & Pink', 'Purple & Peach', 'Teal & Coral', 'Black & White', 'Ink Navy & Parchment Cream',
  ]) assert.ok(names.has(n), `${n} is a combo`);
  assert.equal(OP2_DEFAULTS.palette, 'light-blue', 'the default is clearly colourful');
});

test('rainbow: every single-hue combo is one dark + one light colour of the SAME hue family, and reads as a colour', () => {
  for (const p of OP2_PALETTES) {
    if (isCross(p.label)) continue;
    const d = hexToOklch(p.bgDark);
    const l = hexToOklch(p.bgLight);
    assert.ok(d.l < 0.45 && l.l > 0.65, `${p.id}: a deep dark (${d.l.toFixed(2)}) and a bright light (${l.l.toFixed(2)})`);
    if (NEUTRAL.has(p.id)) continue;
    assert.ok(hueDiff(d.h, l.h) <= 20, `${p.id}: same hue family (dark ${d.h.toFixed(0)}°, light ${l.h.toFixed(0)}°)`);
    assert.ok(d.c >= 0.035, `${p.id}: the dark one is a colour, not grey (C ${d.c.toFixed(3)})`);
    assert.ok(l.c >= 0.04, `${p.id}: the light one is a colour, not grey (C ${l.c.toFixed(3)})`);
  }
});

test('rainbow: sorted round the colour wheel (red -> orange -> yellow -> green -> cyan -> blue -> violet -> pink)', () => {
  const hues = OP2_PALETTES.filter((p) => !isCross(p.label) && !NEUTRAL.has(p.id)).map((p) => ({ id: p.id, h: hexToOklch(p.bgLight).h }));
  // unwrap from the first (red): each next hue is further round the wheel, never back
  let prev = hues[0].h;
  let total = 0;
  for (const x of hues.slice(1)) {
    const step = (x.h - prev + 360) % 360;
    assert.ok(step < 90 || step > 345, `${x.id} follows on the wheel (+${step.toFixed(0)}°)`);
    total += step > 345 ? step - 360 : step;
    prev = x.h;
  }
  assert.ok(total > 300, `the set goes all the way round (${total.toFixed(0)}°)`);
  // neutrals and the cross-hue pairs come after the wheel, Ink Navy & Parchment Cream last
  const firstOther = OP2_PALETTES.findIndex((p) => isCross(p.label) || NEUTRAL.has(p.id));
  assert.ok(OP2_PALETTES.slice(firstOther).every((p) => isCross(p.label) || NEUTRAL.has(p.id)));
  assert.equal(OP2_PALETTES[OP2_PALETTES.length - 1].id, 'ink-parchment');
});

test('rainbow: every pair is readable (>= 4.5:1) and no two combos are perceptually close (CIEDE2000 and OKLab)', () => {
  for (const p of OP2_PALETTES) assert.ok(op2Contrast(p.bgDark, p.bgLight) >= 4.5, `${p.id} ${op2Contrast(p.bgDark, p.bgLight).toFixed(2)}:1`);
  let minDe = Infinity;
  let minOk = Infinity;
  for (let i = 0; i < OP2_PALETTES.length; i++) {
    for (let j = i + 1; j < OP2_PALETTES.length; j++) {
      const a = OP2_PALETTES[i];
      const b = OP2_PALETTES[j];
      const de = op2PaletteDistance(a, b);
      const ok = Math.sqrt(0.5 * oklabDistance(a.bgDark, b.bgDark) ** 2 + 0.5 * oklabDistance(a.bgLight, b.bgLight) ** 2);
      minDe = Math.min(minDe, de);
      minOk = Math.min(minOk, ok);
      assert.ok(de >= OP2_PALETTE_MIN_DE, `${a.id} ~ ${b.id}: CIEDE2000 ${de.toFixed(1)} < ${OP2_PALETTE_MIN_DE}`);
      assert.ok(ok >= OP2_PALETTE_MIN_OKLAB, `${a.id} ~ ${b.id}: OKLab ${ok.toFixed(1)} < ${OP2_PALETTE_MIN_OKLAB}`);
    }
  }
  assert.ok(OP2_PALETTE_MIN_DE >= 7.5 && OP2_PALETTE_MIN_OKLAB >= 5, 'the thresholds are real ("clearly different", the old set allowed 4)');
});

test('oklch helpers round-trip and gamut-map without changing the hue', () => {
  for (const h of ['#00314D', '#A6D8FA', '#FF5C53', '#0B0B0B', '#F5F5F5', '#40F5EC']) {
    assert.ok(oklabDistance(oklchToHex(hexToOklch(h)), h) < 0.6, h);
  }
  const wild = oklchToHex({ l: 0.7, c: 0.5, h: 145 });
  assert.match(wild, /^#[0-9A-F]{6}$/);
  assert.ok(hueDiff(hexToOklch(wild).h, 145) < 4, 'too much chroma: same hue, less chroma');
});

// ---- intensity --------------------------------------------------------------------------------------

const S = (o: Record<string, unknown>) => ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION, ...o } } as never);

test('intensity: defaults are the combo as designed, on every combo', () => {
  const d = ourplaylist2Settings(null);
  for (const k of ['darkSat', 'darkBright', 'lightSat', 'lightBright'] as const) assert.equal(d[k], 100, k);
  assert.equal(d.hueShift, 0);
  for (const p of OP2_PALETTES) assert.deepEqual(op2Colors(S({ palette: p.id })), { bgDark: p.bgDark, bgLight: p.bgLight }, p.id);
});

test('intensity: saturation, brightness and hue shift act on the dark and the light colour separately, on every combo and Custom', () => {
  const vi = byId('violet');
  const desat = op2Colors(S({ palette: 'violet', lightSat: 0 }));
  assert.equal(desat.bgDark, vi.bgDark, 'the dark one untouched');
  assert.ok(hexToOklch(desat.bgLight).c < 0.01, 'light saturation 0 % = grey');
  const vivid = op2Colors(S({ palette: 'plum', lightSat: 200 }));
  assert.ok(hexToOklch(vivid.bgLight).c > hexToOklch(byId('plum').bgLight).c + 0.03, 'light saturation 200 % = more vivid');
  // every combo gets visibly more vivid at 160 %, even pastels at the edge of sRGB (black & white has no hue)
  for (const p of OP2_PALETTES) {
    const o = hexToOklch(p.bgLight);
    if (o.c < 0.02) continue;
    // already as vivid as sRGB allows near this lightness (vivid orange, lime ...): nothing to add
    const room = Math.max(...[-0.09, -0.06, -0.03, 0, 0.03, 0.06, 0.09].map((d) => oklchMaxChroma(o.l + d, o.h)));
    if (room < o.c * 1.15) continue;
    const up = op2Colors(S({ palette: p.id, lightSat: 160 }));
    assert.ok(hexToOklch(up.bgLight).c > hexToOklch(p.bgLight).c * 1.1 || hexToOklch(up.bgLight).c > hexToOklch(p.bgLight).c + 0.012, `${p.id}: light 160 % is more vivid (${hexToOklch(p.bgLight).c.toFixed(3)} -> ${hexToOklch(up.bgLight).c.toFixed(3)})`);
  }
  const darker = op2Colors(S({ palette: 'pink', darkBright: 50 }));
  assert.ok(hexToOklch(darker.bgDark).l < hexToOklch(byId('pink').bgDark).l - 0.1, 'dark brightness 50 % = darker');
  assert.equal(op2Colors(S({ palette: 'pink', lightBright: 200 })).bgLight, '#FFFFFF', 'light brightness 200 % = white');
  const deep = op2Colors(S({ palette: 'plum', darkSat: 200 }));
  assert.ok(hexToOklch(deep.bgDark).c > hexToOklch(byId('plum').bgDark).c + 0.02, 'dark saturation 200 % = richer dark');
  const turned = op2Colors(S({ palette: 'red', hueShift: 180 }));
  assert.ok(hueDiff(hexToOklch(turned.bgLight).h, hexToOklch(byId('red').bgLight).h + 180) < 8, 'hue shift turns both colours');
  assert.ok(hueDiff(hexToOklch(turned.bgDark).h, hexToOklch(byId('red').bgDark).h + 180) < 8);
  // Custom too
  const own = op2Colors(S({ palette: 'custom', bgDark: '#102030', bgLight: '#F0E0C0', lightBright: 120, darkSat: 150 }));
  assert.notDeepEqual(own, { bgDark: '#102030', bgLight: '#F0E0C0' });
  assert.equal(op2AdjustColor('#102030'), '#102030');
});

test('intensity: settings are saved (sanitised, clamped) and survive a save/load round trip', () => {
  const s = S({ palette: 'teal', darkSat: 150, darkBright: 80, lightSat: 120, lightBright: 110, hueShift: -30 });
  const again = ourplaylist2Settings({ ourplaylist2: JSON.parse(JSON.stringify(s)) } as never);
  for (const k of ['darkSat', 'darkBright', 'lightSat', 'lightBright', 'hueShift'] as const) assert.equal(again[k], s[k], k);
  const wild = S({ darkSat: 999, lightBright: -5, hueShift: 400, lightSat: 'x' });
  assert.equal(wild.darkSat, 200);
  assert.equal(wild.lightBright, 0);
  assert.equal(wild.hueShift, 180);
  assert.equal(wild.lightSat, 100);
  // an old save (v10) gets the neutral intensity
  const old = ourplaylist2Settings({ ourplaylist2: { v: 10, palette: 'ink-parchment' } } as never);
  assert.equal(old.darkSat, 100);
  assert.equal(old.hueShift, 0);
});

test('intensity: contrast never drops under 3:1 - the colours are nudged apart and the panel is told', () => {
  for (const p of OP2_PALETTES) {
    for (const o of [{ lightBright: 0 }, { darkBright: 200 }, { lightBright: 20, darkBright: 180 }, { lightSat: 0, darkSat: 0, lightBright: 40 }]) {
      const info = op2ColorInfo(S({ palette: p.id, ...o }));
      assert.ok(info.contrast >= OP2_MIN_ADJUSTED_CONTRAST - 1e-9, `${p.id} ${JSON.stringify(o)}: ${info.contrast.toFixed(2)}:1`);
      assert.ok(hexToOklch(info.colors.bgDark).l < hexToOklch(info.colors.bgLight).l, `${p.id} ${JSON.stringify(o)}: the dark colour stays the darker one`);
      if (info.rawContrast < OP2_MIN_ADJUSTED_CONTRAST) assert.equal(info.clamped, true);
    }
  }
  const ok = op2ColorInfo(S({ palette: 'violet', lightSat: 150 }));
  assert.equal(ok.clamped, false);
  assert.deepEqual(ok.base, { bgDark: byId('violet').bgDark, bgLight: byId('violet').bgLight });
});

/** Records the background fill of one rendered frame. */
function frameBg(style: LyricStyleConfig, t: number): string {
  let first = '';
  const props: Record<string | symbol, unknown> = { fillStyle: '#000', font: '10px sans-serif', globalAlpha: 1 };
  const api: Record<string, unknown> = {
    fillRect: () => {
      if (!first) first = String(props.fillStyle).toUpperCase();
    },
    measureText: (s: string) => ({ width: s.length * 5, actualBoundingBoxAscent: 7, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: s.length * 5 }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    createPattern: () => ({ setTransform: () => undefined }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h }),
  };
  const ctx = new Proxy({}, { get: (_t, k) => (k in api ? api[k as string] : k in props ? props[k] : () => undefined), set: (_t, k, v) => ((props[k] = v), true), has: () => true });
  renderOurplaylist2Frame({ ctx: ctx as never, width: 360, height: 640, timeSec: t, lyrics: SONG, style, durationSec: DUR } as never);
  return first;
}

test('intensity: the renderer (preview + export draw through it) paints the adjusted colours', () => {
  const o = { v: OP2_VERSION, palette: 'violet', darkBright: 70, lightSat: 140, hueShift: 10 };
  const style = { ...presetDefaults('ourplaylist-v2'), ourplaylist2: o } as LyricStyleConfig;
  const want = op2Colors(S(o));
  const seen = new Set<string>();
  for (let t = 0.5; t < 9; t += 0.25) seen.add(frameBg(style, t));
  assert.deepEqual([...seen].sort(), [want.bgDark, want.bgLight].sort());
});

// ---- flashing ---------------------------------------------------------------------------------------

const mk = (id: string, text: string, t0: number, step = 0.32): LyricLine => {
  const ws = text.split(' ');
  return { id, text, start: t0, end: t0 + ws.length * step, words: ws.map((w, k) => ({ text: w, start: t0 + k * step, end: t0 + (k + 1) * step - 0.02 })) } as LyricLine;
};
// the user's recording: "big", "big dog make you scream", "be", "place to", "pitbull (terrier)"...
const SONG: LyricLine[] = [
  mk('a', 'big dog make you scream', 0.4, 0.2),
  mk('b', 'be', 1.6),
  mk('c', 'big dog in a place', 2.2, 0.15),
  mk('d', 'place to', 3.4, 0.25),
  mk('e', 'big dog make you scream', 4.2, 0.12),
  mk('f', 'pitbull terrier', 5.4, 0.3),
  mk('g', 'big dog make you scream', 6.6, 0.1),
  mk('h', 'to', 7.8),
];
const DUR = 10;

/** Background tone at 60 fps (what the preview shows), and the transitions between them. */
function transitions(s: Ourplaylist2Settings): number[] {
  const plan = buildOp2Plan(SONG, s, DUR);
  const out: number[] = [];
  let prev = '';
  for (let f = 0; f < DUR * 60; f++) {
    const t = f / 60;
    const tone = op2ToneAt(plan, t, s.startDark, s.blackOn && op2StrobeSwapped(plan, t, s));
    if (prev && tone !== prev) out.push(t);
    prev = tone;
  }
  return out;
}
const maxPerSecond = (ts: number[]) => ts.reduce((m, t) => Math.max(m, ts.filter((x) => x >= t && x < t + 1).length), 0);

test('flashing: Per screen (the v11-v14 default, still selectable) swaps once per screen, in step with normal / BIG (never per word or syllable)', () => {
  const s = S({ invertMode: 'screen', flipOnWords: false });
  assert.equal(s.flipOnWords, false);
  assert.equal(s.idleFlipSec, 0);
  assert.equal(s.blackOn, false);
  const plan = buildOp2Plan(SONG, s, DUR);
  assert.deepEqual(plan.flips, plan.lines.map((l) => l.start), 'one swap, as each screen starts');
  for (const l of plan.lines) {
    const mid = (l.start + l.end) / 2;
    assert.equal(op2LineAt(plan, mid)?.index, l.index);
    assert.equal(op2ToneAt(plan, mid, false), l.big ? 'dark' : 'light', `screen ${l.index} (${l.big ? 'BIG' : 'normal'})`);
  }
  const tr = transitions(s);
  assert.ok(tr.length <= plan.lines.length, `${tr.length} luminance flips for ${plan.lines.length} screens`);
});

test('flashing: the old v10 defaults strobed ~20 times a second and go off; v16 the strobe goes up to 15 / s, frame-exact, never two flips on one frame', () => {
  // what the user's recording showed: swap strobe at 10 / s for 600 ms on every new line + swaps on every word
  const v10 = ourplaylist2Settings({ ourplaylist2: { v: 10, flipOnWords: true, idleFlipSec: 0.55, blackOn: true, blackRate: 10 } } as never);
  assert.equal(v10.blackOn, false, 'the old default strobe goes off');
  // (v11 turned its per-word swaps off; v15 moved every once-per-screen save to Smart: one
  // inversion per reveal step, never closer than OP2_MIN_REVEAL_GAP, the strobe still off)
  assert.equal(v10.invertMode, 'smart', 'v15: inverts on every step');
  // every flashing option at its fastest, one at a time and all together
  // (2026-12-23: with "Swap colours on every word / syllable" switched on, every reveal step swaps,
  // checked below and in op2FinisherInvert.test.ts; the strobe stays capped)
  const fastest: Array<Record<string, unknown>> = [
    // (the strobe on top of Per screen; the step inversions are checked below)
    { invertMode: 'screen', flipOnWords: false, blackOn: true, blackRate: 30, blackWhere: 'continuous' },
    { invertMode: 'screen', flipOnWords: false, blackOn: true, blackRate: 30, blackWhere: 'both', blackMs: 3000 },
  ];
  for (const o of fastest) {
    const s = S(o);
    assert.ok(s.blackRate <= OP2_STROBE_RATE_MAX);
    const tr = transitions(s);
    // v16 (the user: "make the max like 15/s"): a 30 / s request runs at 15 / s = 30 flips a second at most,
    // on the 30 fps preview grid each inverted / clear phase is a whole frame (never shorter)
    const n = maxPerSecond(tr);
    assert.ok(n <= 30 + 1, `${JSON.stringify(o)}: ${n} flips in a second`);
    for (let i = 1; i < tr.length; i++) assert.ok(tr[i] - tr[i - 1] >= 1 / 30 - 1 / 60 - 1e-9, `${JSON.stringify(o)}: flips ${tr[i - 1].toFixed(3)} -> ${tr[i].toFixed(3)}`);
  }
  // switched on, the strobe really flashes (gently): extra inversions between the screen swaps
  const on = S({ invertMode: 'screen', flipOnWords: false, blackOn: true });
  const plan = buildOp2Plan(SONG, on, DUR);
  assert.ok(transitions(on).length > plan.lines.length, 'the strobe adds flashes when switched on');
  // per-word swaps (opt-in): one swap on every reveal step, each on screen 2+ frames; beat swaps
  // keep 1/6 s from everything
  const wp = buildOp2Plan(SONG, S({ flipOnWords: true, idleFlipSec: 0.05 }), DUR);
  const words = wp.flips;
  for (let i = 1; i < words.length; i++) assert.ok(words[i] - words[i - 1] >= OP2_MIN_REVEAL_GAP - 1e-9, `swaps ${words[i - 1].toFixed(3)} -> ${words[i].toFixed(3)}`);
  const stepTimes = wp.lines.flatMap((l) => l.steps.map((x) => x.t));
  for (const t of stepTimes) assert.ok(words.some((f) => Math.abs(f - t) < 1e-9), `a swap on the step at ${t.toFixed(3)}`);
  for (const f of words) if (!stepTimes.some((t) => Math.abs(f - t) < 1e-9)) assert.ok(stepTimes.every((t) => Math.abs(f - t) >= 1 / 6 - 1e-9), `beat swap ${f.toFixed(3)} near a step`);
  assert.ok(1 / OP2_DIP_PERIOD <= 3 + 1e-9, 'the flicker dips at most 3 times a second');
  assert.equal(S({ flicker: 300 }).flicker, 100, 'and at most the reference depth');
});
