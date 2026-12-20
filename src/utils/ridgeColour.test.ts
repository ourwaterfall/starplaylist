import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FRACTAL_RIDGES_DEFAULTS,
  contrastRatio,
  normalizeFractalRidges,
  ridgeEdgeStrength,
  ridgeLineMode,
  ridgeLinePixel,
  ridgesAreLines,
  type FractalRidgesSettings,
} from './fractalRidges.ts';
import { ILHAM_RIDGES, RIRI_V2_RIDGES, ilhamFxSettings, ridgeDefaultsFor } from './ilhamFx.ts';

type RGB = [number, number, number];
const WHITE: RGB = [1, 1, 1];
const BLUE: RGB = [0x2f / 255, 0x7b / 255, 1];

/** The ridges composited over a solid letter (straight alpha, 'normal' paint) on a 720p grid. */
function render(s: FractalRidgesSettings, letter: RGB, t = 1.3): number[] {
  const out: number[] = [];
  const mode = ridgeLineMode(s) as 1 | 2;
  for (let y = 250; y < 470; y += 3) {
    for (let x = 400; x < 880; x += 3) {
      const [r, g, b, a] = ridgeLinePixel(x, y, 720, t, s, letter, mode);
      out.push(letter[0] + (r - letter[0]) * a, letter[1] + (g - letter[1]) * a, letter[2] + (b - letter[2]) * a);
    }
  }
  return out;
}
const diff = (a: number[], b: number[]) => a.reduce((p, v, i) => p + Math.abs(v - b[i]), 0) / a.length;
const withColour = (c: string): FractalRidgesSettings => ({ ...ILHAM_RIDGES, lineColor: c });
/** Pixels that differ from the bare letter colour (where a line is). */
function linePixels(px: number[], letter: RGB): RGB[] {
  const out: RGB[] = [];
  for (let i = 0; i < px.length; i += 3) {
    const p: RGB = [px[i], px[i + 1], px[i + 2]];
    if (Math.abs(p[0] - letter[0]) + Math.abs(p[1] - letter[1]) + Math.abs(p[2] - letter[2]) > 0.25) out.push(p);
  }
  return out;
}

test('ridge colour: Auto is the default on ilham v1, v1 glow and v2; riri v2 keeps its field', () => {
  for (const id of ['ilham-v1', 'ilham-v1-glow', 'ilham-v2'] as const) {
    assert.equal(ilhamFxSettings({ animationStyle: id, ilhamFx: undefined }).fractal.lineColor, 'auto');
    assert.equal(ridgeDefaultsFor(id).lineColor, 'auto', `${id} Reset goes back to Auto`);
  }
  assert.equal(RIRI_V2_RIDGES.lineColor, '');
  assert.equal(ridgeLineMode(RIRI_V2_RIDGES), 0);
  assert.equal(ridgeLineMode(ILHAM_RIDGES), 1);
  assert.equal(ridgeLineMode(withColour('#FF0000')), 2);
  assert.equal(ridgeLineMode(withColour('#FF0000'), false), 0, 'no text layer → field');
  // older saves without a lineColor key still read as Auto (spread over the style defaults)
  const { lineColor: _l, ...old } = ILHAM_RIDGES;
  void _l;
  assert.equal(ilhamFxSettings({ animationStyle: 'ilham-v2', ilhamFx: { hud: 60, fractal: { ...old, width: 2 } } as never }).fractal.lineColor, 'auto');
});

test('ridge colour: saved per style, normalised (hex upper-cased, junk → default), Reset clears it', () => {
  assert.equal(normalizeFractalRidges({ ...ILHAM_RIDGES, lineColor: '#ff3b30' }).lineColor, '#FF3B30');
  assert.equal(normalizeFractalRidges({ ...ILHAM_RIDGES, lineColor: 'red' }).lineColor, FRACTAL_RIDGES_DEFAULTS.lineColor);
  assert.equal(normalizeFractalRidges({ ...ILHAM_RIDGES, lineColor: 'auto' }).lineColor, 'auto');
  const v1 = ilhamFxSettings({ animationStyle: 'ilham-v1', ilhamFx: { fractal: withColour('#FFFFFF') } as never }).fractal;
  const v2 = ilhamFxSettings({ animationStyle: 'ilham-v2', ilhamFx: { hud: 60, fractal: withColour('#0000FF') } as never }).fractal;
  assert.equal(v1.lineColor, '#FFFFFF');
  assert.equal(v2.lineColor, '#0000FF');
  assert.ok(ridgesAreLines(v1) && ridgesAreLines(v2));
});

test('ridge colour changes the output pixels: Auto, white, black, red, blue all differ on white and coloured text', () => {
  for (const letter of [WHITE, BLUE]) {
    const outs = ['auto', '#FFFFFF', '#000000', '#FF0000', '#0000FF'].map((c) => render(withColour(c), letter));
    for (let i = 0; i < outs.length; i++) {
      for (let j = i + 1; j < outs.length; j++) {
        // auto ≈ black on white letters (both dark lines) but still not identical
        assert.ok(diff(outs[i], outs[j]) > 0.002, `colours ${i} vs ${j} on ${letter} differ (${diff(outs[i], outs[j]).toFixed(4)})`);
      }
    }
  }
});

test('the chosen colour is what the lines show (red lines are red, blue are blue, black are black)', () => {
  const red = linePixels(render(withColour('#FF0000'), WHITE), WHITE);
  assert.ok(red.length > 200, 'red lines present');
  const core = red.filter((p) => p[1] < 0.25);
  assert.ok(core.length > 100, `many line pixels fully red (${core.length} of ${red.length})`);
  for (const p of core) assert.ok(p[0] > 0.9 && p[2] < 0.3, `red ${p}`);
  const blue = linePixels(render(withColour('#0000FF'), WHITE), WHITE).filter((p) => p[0] < 0.25);
  assert.ok(blue.length > 100 && blue.every((p) => p[2] > 0.9));
  const black = linePixels(render(withColour('#000000'), WHITE), WHITE).filter((p) => p[0] < 0.2);
  assert.ok(black.length > 100 && black.every((p) => p[0] === p[1] && p[1] === p[2]));
  // white lines on blue letters are white
  const wOnBlue = linePixels(render(withColour('#FFFFFF'), BLUE), BLUE).filter((p) => p[0] > 0.9);
  assert.ok(wOnBlue.length > 100 && wOnBlue.every((p) => p[1] > 0.9 && p[2] > 0.9));
});

test('white ridges stay visible on white text (thin dark edge), black on black (light edge); no edge where colour already reads', () => {
  const w = render(withColour('#FFFFFF'), WHITE);
  const dark = linePixels(w, WHITE).filter((p) => p[0] < 0.5);
  assert.ok(dark.length > 100, `white-on-white lines outlined: ${dark.length} dark edge px`);
  const b = render(withColour('#000000'), [0, 0, 0]);
  assert.ok(linePixels(b, [0, 0, 0]).filter((p) => p[0] > 0.5).length > 100, 'black-on-black lines get a light edge');
  assert.equal(ridgeEdgeStrength([1, 0, 0], WHITE), 0, 'red on white: no edge');
  assert.equal(ridgeEdgeStrength([1, 1, 1], BLUE), 0, 'white on blue: no edge');
  assert.equal(ridgeEdgeStrength([1, 1, 1], WHITE), 1);
  // red lines on white keep pure red (no dark rim pixels)
  const red = linePixels(render(withColour('#FF0000'), WHITE), WHITE);
  assert.ok(red.every((p) => p[0] > 0.9), 'red lines have no dark edge');
  assert.ok(contrastRatio([1, 0, 0], WHITE) > 3);
});

test('blend modes change the composite of coloured lines (normal vs difference vs screen on blue text)', () => {
  const s = withColour('#FF0000');
  const mode = ridgeLineMode(s) as 1 | 2;
  const blends: Record<string, (b: number, l: number) => number> = {
    normal: (_b, l) => l,
    difference: (b, l) => Math.abs(b - l),
    screen: (b, l) => 1 - (1 - b) * (1 - l),
  };
  const res: Record<string, number[]> = {};
  for (const [name, f] of Object.entries(blends)) {
    const out: number[] = [];
    for (let y = 250; y < 470; y += 4) {
      for (let x = 400; x < 880; x += 4) {
        const p = ridgeLinePixel(x, y, 720, 1.3, s, BLUE, mode);
        for (let c = 0; c < 3; c++) out.push(BLUE[c] + (f(BLUE[c], p[c]) - BLUE[c]) * p[3]);
      }
    }
    res[name] = out;
  }
  assert.ok(diff(res.normal, res.difference) > 0.002);
  assert.ok(diff(res.normal, res.screen) > 0.002);
  assert.ok(diff(res.difference, res.screen) > 0.002);
});
