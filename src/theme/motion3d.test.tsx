import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { crystal, springs } from './tokens';
import { buildStar, mat4Compose, mat4Identity, mat4Multiply, mat4Perspective, parseColor, sceneObjects } from '../utils/crystal3d';
import { burstParticles, celebrate, stepParticles } from '../utils/celebrate';
import { tiltFromOrientation, followParallax } from '../utils/parallax';
import { transitionDirection, withViewTransition, canViewTransition } from '../utils/viewTransition';
import { CoverArt, coverBars, coverLook, hashString } from '../components/ui/CoverArt';
import { ProgressRing } from '../components/ui/ProgressRing';
import { StarGlyph, starFacets } from '../components/ui/StarGlyph';
import { resamplePeaks } from '../components/WaveformTimeline';

const root = path.resolve(import.meta.dirname, '..', '..');
const motionCss = fs.readFileSync(path.join(root, 'src', 'styles', 'motion3d.css'), 'utf8');

test('3D star mesh: closed solid, unit normals pointing outward, one-hot barycentrics', () => {
  for (const [n, R, r, d] of [[5, 1, 0.46, 0.36], [4, 1, 0.2, 0.16], [6, 0.42, 0.42, 1]] as const) {
    const m = buildStar(n, R, r, d);
    assert.equal(m.count, n * 2 * 2 * 3, 'two faces per ring edge, three corners each');
    for (let t = 0; t < m.count / 3; t++) {
      const o = t * 9;
      const cx = (m.positions[o] + m.positions[o + 3] + m.positions[o + 6]) / 3;
      const cy = (m.positions[o + 1] + m.positions[o + 4] + m.positions[o + 7]) / 3;
      const cz = (m.positions[o + 2] + m.positions[o + 5] + m.positions[o + 8]) / 3;
      const nx = m.normals[o], ny = m.normals[o + 1], nz = m.normals[o + 2];
      assert.ok(Math.abs(Math.hypot(nx, ny, nz) - 1) < 1e-5, 'unit normal');
      assert.ok(nx * cx + ny * cy + nz * cz > 0, `face ${t} faces outward`);
      for (let k = 0; k < 3; k++) {
        const b = [m.bary[o + k * 3], m.bary[o + k * 3 + 1], m.bary[o + k * 3 + 2]];
        assert.deepEqual(b.filter((v) => v === 1).length, 1);
      }
    }
  }
});

test('3D maths: identity, perspective, composed transform', () => {
  const a = mat4Compose(1, 2, 3, 0.3, -0.7, 0.2, 2);
  assert.deepEqual(Array.from(mat4Multiply(mat4Identity(), a)), Array.from(a));
  const p = mat4Perspective(1, 2, 0.1, 10);
  assert.equal(p[11], -1);
  assert.ok(p[5] > p[0], 'aspect narrows x');
  const t = mat4Compose(4, 5, 6, 0, 0, 0, 1);
  assert.deepEqual([t[12], t[13], t[14], t[15]], [4, 5, 6, 1]);
});

test('3D scene: the star first, a few satellites, deterministic', () => {
  const hero = sceneObjects('hero');
  const badge = sceneObjects('badge');
  assert.equal(hero[0].mesh, 'star');
  assert.ok(hero.length > badge.length && badge.length >= 2);
  assert.deepEqual(sceneObjects('hero'), hero);
  assert.ok(crystal.maxDprPhone <= 2 && crystal.maxPixels <= 700_000, 'pixel budget stays capped');
});

test('colours parse from hex and rgb lists', () => {
  assert.deepEqual(parseColor('#ff0080', [0, 0, 0]).map((v) => Math.round(v * 255)), [255, 0, 128]);
  assert.deepEqual(parseColor('124, 200, 255', [0, 0, 0]).map((v) => Math.round(v * 255)), [124, 200, 255]);
  assert.deepEqual(parseColor('nonsense', [0.1, 0.2, 0.3]), [0.1, 0.2, 0.3]);
});

test('parallax: device tilt maps to -1..1 and eases toward its target', () => {
  const t = tiltFromOrientation(90, 200, 40);
  assert.deepEqual(t, { x: 1, y: 1 });
  assert.deepEqual(tiltFromOrientation(0, 40, 40), { x: 0, y: 0 });
  const cur = { x: 0, y: 0 };
  followParallax(cur, 0.016);
  assert.ok(Math.abs(cur.x) <= 1);
});

test('screen swing: direction follows the nav order; without View Transitions the change is immediate', () => {
  const order = ['studio', 'projects', 'batch', 'settings', 'export'] as const;
  assert.equal(transitionDirection(order, 'studio', 'export'), 'fwd');
  assert.equal(transitionDirection(order, 'export', 'projects'), 'back');
  assert.equal(canViewTransition(undefined), false);
  let ran = 0;
  withViewTransition(() => ran++, 'fwd');
  assert.equal(ran, 1);
});

test('celebration burst: deterministic particles that fall; never runs without a window', () => {
  const a = burstParticles(100, 200, 40, 7);
  assert.equal(a.length, 40);
  assert.deepEqual(burstParticles(100, 200, 40, 7), a);
  assert.ok(a.filter((p) => p.vy < 0).length > 30, 'mostly upward');
  const vy0 = a[0].vy;
  stepParticles(a, 0.5);
  assert.ok(a[0].vy > vy0, 'gravity pulls down');
  assert.equal(celebrate(), false);
});

test('cut-glass star glyph: ten facets, lit and shaded sides', () => {
  const f = starFacets();
  assert.equal(f.length, 10);
  assert.equal(f.filter((x) => x.lit).length, 5);
  assert.ok(f.every((x) => x.light >= 0 && x.light <= 1));
  const html = renderToStaticMarkup(<StarGlyph />);
  assert.equal((html.match(/<polygon/g) || []).length, 20);
});

test('generated cover art: stable per title, within the frame, waveform from peaks', () => {
  assert.equal(hashString('Midnight Rain'), hashString('Midnight Rain'));
  assert.notEqual(hashString('Midnight Rain'), hashString('Cruel Summer'));
  const l = coverLook('Midnight Rain');
  for (const v of [l.ax, l.ay, l.bx, l.by, l.sx, l.sy]) assert.ok(v >= 0 && v <= 100);
  assert.ok(l.star >= 60 && l.star <= 95);
  const bars = coverBars([0, 2, 4, 8, 4, 2, 0, 1], 4);
  assert.equal(bars.length, 4);
  assert.equal(Math.max(...bars), 1);
  assert.deepEqual(coverBars(undefined, 10), []);
  const html = renderToStaticMarkup(<CoverArt title="Midnight Rain" bg="#330704" fg="#F8DB9B" peaks={[1, 2, 3, 2, 1]} />);
  assert.match(html, /cover-art/);
  assert.match(html, /cover-art-wave/);
  assert.doesNotMatch(renderToStaticMarkup(<CoverArt size="thumb" title="x" peaks={[1, 2]} />), /cover-art-wave/);
});

test('progress ring: fills with progress, closes when done, spins when unknown', () => {
  const half = renderToStaticMarkup(<ProgressRing value={50} />);
  assert.match(half, /data-state="run"/);
  const c = 2 * Math.PI * 46;
  assert.match(half, new RegExp(`stroke-dashoffset="${(c / 2).toFixed(2)}"`));
  assert.match(renderToStaticMarkup(<ProgressRing done />), /data-state="done"[\s\S]*stroke-dashoffset="0.00"/);
  assert.match(renderToStaticMarkup(<ProgressRing />), /data-state="spin"/);
  assert.match(renderToStaticMarkup(<ProgressRing value={10} failed />), /data-state="failed"/);
});

test('timeline waveform: peaks resampled and normalised', () => {
  const r = resamplePeaks([0.1, 0.5, 0.2, 1, 0.3, 0.2], 3);
  assert.deepEqual(r.map((v) => +v.toFixed(2)), [0.5, 1, 0.3]);
  assert.deepEqual(resamplePeaks([], 5), []);
});

test('motion layer: springs defined once, reduced motion respected, view transitions scoped', () => {
  assert.ok(motionCss.includes(`--spring-snappy: ${springs.snappy};`), 'CSS spring matches tokens.ts');
  assert.ok(motionCss.includes(`--spring-soft: ${springs.soft};`), 'CSS spring matches tokens.ts');
  assert.match(motionCss, /@media \(prefers-reduced-motion: reduce\)/);
  // the page is only named while a change runs (a sheet inside it must still cover the top bar)
  assert.match(motionCss, /html\.vt-active \.app-topbar ~ main\.flex-1/);
  assert.doesNotMatch(motionCss.replace(/html\.vt-active[^{]*\{[^}]*\}/g, ''), /view-transition-name:\s*cadence-page/);
});

test('the video renderers never read the 3D / motion layer', () => {
  const dir = path.join(root, 'src', 'utils');
  const files = fs.readdirSync(dir).filter((f) => /(Renderer|canvasSymbols|Style|videoExport|canvasRenderer)\.ts$/.test(f));
  assert.ok(files.length > 3);
  for (const f of files) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    // imports only: the renderers have their own unrelated `parallax` style settings
    assert.doesNotMatch(src, /(from|import\()\s*['"][^'"]*\/(crystal3d|celebrate|parallax|motion3d|viewTransition|CoverArt|CrystalScene|CelebrationHost)['"]/, f);
  }
});

test('timeline waveform v2: whole-pixel bars, smooth up-sampling, robust normalising', async () => {
  const { layoutBars, waveHeights, shapeHeight, levelAt } = await import('../utils/waveBars');
  const lay = layoutBars(1000, 2.625);
  assert.ok(Number.isInteger(lay.barPx) && Number.isInteger(lay.pitchPx) && lay.barPx < lay.pitchPx);
  assert.ok(lay.offsetPx >= 0 && lay.offsetPx + lay.count * lay.pitchPx - (lay.pitchPx - lay.barPx) <= 1000);
  // up-sampling 3 peaks to 9 bars is smooth (no repeated steps) and hits the peaks
  const up = waveHeights([0, 1, 0], 9);
  assert.equal(up.length, 9);
  assert.ok(up[4] > 0.99 && up[0] === 0 && up[2] > up[1] && up[3] > up[2]);
  // one huge spike does not flatten the rest of the song
  const peaks = Array.from({ length: 180 }, (_, i) => (i === 90 ? 10 : 0.5));
  const h = waveHeights(peaks, 60);
  assert.ok(h[10] > 0.9, 'normal passages stay tall');
  assert.ok(h.every((v) => v >= 0 && v <= 1));
  assert.deepEqual(waveHeights(undefined, 10), []);
  assert.ok(shapeHeight(0) >= 0.1 && shapeHeight(1) === 1);
  assert.equal(levelAt([0, 1], 0.5), 0.5);
});

test('3D star turn: faces the viewer most of the cycle, one smooth full turn, continuous', async () => {
  const { starSpin, STAR_CYCLE } = await import('../utils/crystal3d');
  let facing = 0;
  const N = 1200;
  let prev = starSpin(0);
  for (let i = 1; i <= N; i++) {
    const t = (i / N) * STAR_CYCLE * 3;
    const a = starSpin(t);
    assert.ok(Math.abs(a - prev) < 0.35, 'no jumps');
    prev = a;
    if (Math.cos(a) > 0.7) facing++;
  }
  assert.ok(facing / N > 0.6, `faces front most of the time (${facing / N})`);
  assert.ok(Math.abs(starSpin(STAR_CYCLE) - starSpin(0) - Math.PI * 2) < 0.5, 'one full turn per cycle');
  assert.ok(Math.cos(starSpin(2.2)) > 0.8, 'the still first frame faces front');
});
