import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { blackIceCssVars, ice, surfaces, text } from './tokens';
import { THEMES, DEFAULT_PREFERENCES } from '../data/presets';
import { projectField, waveHeight } from '../utils/ambientField';
import { tiltFor } from '../utils/tilt';

const root = path.resolve(import.meta.dirname, '..', '..');
const css = fs.readFileSync(path.join(root, 'src', 'index.css'), 'utf8');

function blackIceBlock(): string {
  const start = css.indexOf(':root,\n[data-theme="obsidian"] {');
  assert.ok(start >= 0, 'Black Ice block present in index.css');
  return css.slice(start, css.indexOf('}', start));
}

test('index.css Black Ice variables match src/theme/tokens.ts', () => {
  const block = blackIceBlock();
  for (const [name, value] of Object.entries(blackIceCssVars)) {
    const m = block.match(new RegExp(`${name}:\\s*([^;]+);`));
    assert.ok(m, `${name} declared`);
    assert.equal(m![1].trim().toLowerCase(), value.toLowerCase(), name);
  }
});

test('default theme is Black Ice: true black and light blue, id unchanged for saved prefs / rules', () => {
  assert.equal(DEFAULT_PREFERENCES.theme, 'obsidian');
  const t = THEMES[0];
  assert.equal(t.id, 'obsidian');
  assert.equal(t.label, 'Black Ice');
  assert.deepEqual(t.swatches, [surfaces.canvas, surfaces.surface, ice.sky]);
  // only Black Ice's black glass is left: every theme is dark, lit in its own colour
  assert.ok(THEMES.length >= 30);
  assert.ok(THEMES.every((x) => x.isDark && x.swatches[0] === '#000000'));
});

function lum(hex: string): number {
  const n = hex.replace('#', '');
  const c = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

test('text and accent colours pass WCAG AA on every Black Ice surface', () => {
  for (const bg of [surfaces.canvas, surfaces.base, surfaces.surface, surfaces.raised, surfaces.input]) {
    assert.ok(contrast(text.primary, bg) >= 7, `primary on ${bg}`);
    assert.ok(contrast(text.secondary, bg) >= 4.5, `secondary on ${bg}`);
    assert.ok(contrast(text.muted, bg) >= 4.5, `muted on ${bg}`);
    assert.ok(contrast(ice.sky, bg) >= 4.5, `accent on ${bg}`);
  }
  // dark ink on the light-blue button fills
  for (const fill of [ice.ice, ice.sky, ice.electric]) assert.ok(contrast(ice.ink, fill) >= 4.5, `ink on ${fill}`);
});

test('interface fonts are registered under their own names (a video style can never pick them up)', () => {
  for (const fam of ['Cadence UI Sans', 'Cadence UI Mono', 'Cadence UI Display']) {
    assert.match(css, new RegExp(`font-family: '${fam}';`));
  }
  for (const f of ['Geist-VF-latin.woff2', 'GeistMono-VF-latin.woff2', 'InstrumentSerif-Regular-latin.woff2', 'InstrumentSerif-Italic-latin.woff2']) {
    assert.ok(fs.existsSync(path.join(root, 'public', 'fonts', 'ui', f)), f);
  }
});

test('the video renderers never read the interface theme', () => {
  const dir = path.join(root, 'src', 'utils');
  const renderers = fs.readdirSync(dir).filter((f) => /(Renderer|canvasSymbols|Style)\.ts$/.test(f));
  assert.ok(renderers.length > 3);
  for (const f of renderers) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.doesNotMatch(src, /theme\/tokens|ambientField|--accent|getComputedStyle\(document\.documentElement/, f);
  }
});

test('reduced motion stops animation and the 3D tilt', () => {
  const i = css.indexOf('@media (prefers-reduced-motion: reduce)');
  assert.ok(i >= 0);
  const block = css.slice(i, i + 600);
  assert.match(block, /animation-duration: 0\.01ms/);
  assert.match(block, /\[data-tilt\]/);
});

test('ambient field: bounded wave, projected on screen, far rows drawn first', () => {
  for (let k = 0; k < 400; k++) {
    const h = waveHeight((k % 20) - 10, (k % 13) * 0.7, k * 0.37);
    assert.ok(Math.abs(h) <= 0.56, `wave ${h}`);
  }
  const size = { width: 390, height: 844 };
  const pts = projectField(size, { cols: 30, rows: 16, rgb: '0,0,0' }, 3.2);
  assert.equal(pts.length, 30 * 16);
  assert.ok(pts[0].near < pts[pts.length - 1].near, 'far row first');
  for (const p of pts) {
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
    assert.ok(p.y > size.height * 0.4, 'below the horizon');
  }
  // reuses the scratch array (no allocation per frame)
  const again = projectField(size, { cols: 30, rows: 16, rgb: '0,0,0' }, 3.3, pts);
  assert.equal(again, pts);
});

test('tilt: centre is flat, corners lean at most 5 degrees', () => {
  const r = { left: 0, top: 0, width: 200, height: 100 };
  const c = tiltFor(r, 100, 50);
  assert.equal(Math.abs(c.rx) + Math.abs(c.ry), 0);
  const tl = tiltFor(r, 0, 0);
  assert.equal(tl.rx, 5);
  assert.equal(tl.ry, -5);
  const out = tiltFor(r, -500, 900);
  assert.ok(Math.abs(out.rx) <= 5 && Math.abs(out.ry) <= 5);
});
