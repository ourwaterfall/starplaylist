/**
 * Unit tests for the 3D star constellation intro, mini-star orbits, software-WebGL detection,
 * spatial glass specular calculation, and HTML intro markup invariants.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  INTRO_MINI_STARS,
  introEntranceScale,
  introMainStarPose,
  introMiniStarPose,
  isSoftwareWebGLRenderer,
} from './intro3d';
import { computeSpecularPercent } from './spatialPolish';
import { sceneObjects } from './crystal3d';

test('3D intro constellation: 8 smaller orbiting 3D stars at distinct non-zero orbits', () => {
  assert.equal(INTRO_MINI_STARS.length, 8);
  for (const s of INTRO_MINI_STARS) {
    assert.ok(s.orbit > 1.2 && s.orbit < 2.5, `orbit radius ${s.orbit} frames central star cleanly`);
    assert.ok(s.scale > 0.1 && s.scale < 0.35, `mini star scale ${s.scale} stays smaller than hero star`);
    assert.notEqual(s.speed, 0);
  }
});

test('3D intro entrance: smooth ease-out-back scale and continuous hero + mini star poses', () => {
  assert.ok(introEntranceScale(0) < 0.1);
  assert.ok(introEntranceScale(0.6) > 0.9);
  assert.equal(introEntranceScale(1.0), 1);

  const p0 = introMainStarPose(0);
  const p1 = introMainStarPose(1.5);
  assert.ok(p1.scale > p0.scale);
  assert.ok(Math.abs(p1.ry) < 0.45, 'settled main star faces viewer cleanly');

  const m0 = introMiniStarPose(INTRO_MINI_STARS[0], 0.05, 0);
  const m1 = introMiniStarPose(INTRO_MINI_STARS[0], 1.2, 0);
  assert.ok(m1.scale > m0.scale, 'mini stars bloom into orbit');
  assert.ok(Math.hypot(m1.x, m1.y, m1.z) > 0.8);
});

test('software WebGL detection flags SwiftShader/llvmpipe and ignores real GPUs', () => {
  assert.equal(isSoftwareWebGLRenderer('Google SwiftShader'), true);
  assert.equal(isSoftwareWebGLRenderer('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))'), true);
  assert.equal(isSoftwareWebGLRenderer('llvmpipe (LLVM 15.0.7, 256 bits)'), true);
  assert.equal(isSoftwareWebGLRenderer('Apple M3 Pro'), false);
  assert.equal(isSoftwareWebGLRenderer('ANGLE (NVIDIA GeForce RTX 4080)'), false);
  assert.equal(isSoftwareWebGLRenderer(null), false);
});

test('spatial glass specular percent clamps cleanly to 0..100', () => {
  const rect = { left: 100, top: 200, width: 400, height: 200 };
  assert.deepEqual(computeSpecularPercent(300, 300, rect), { x: 50, y: 50 });
  assert.deepEqual(computeSpecularPercent(0, 0, rect), { x: 0, y: 0 });
  assert.deepEqual(computeSpecularPercent(999, 999, rect), { x: 100, y: 100 });
});

test('crystal3d scenes orbit genuine 3D miniStar solids around the central star', () => {
  const hero = sceneObjects('hero');
  const badge = sceneObjects('badge');
  assert.equal(hero[0].mesh, 'star');
  assert.ok(hero.filter((o) => o.mesh === 'miniStar').length >= 6, 'hero has rich 3D miniStar constellation');
  assert.ok(badge.filter((o) => o.mesh === 'miniStar').length >= 3, 'badge has orbiting 3D miniStars');
});

test('index.html intro replaces the old 4-point star with the 3D faceted 5-point star constellation', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /class="ci-star"/, 'old 4-point SVG star class removed');
  assert.doesNotMatch(html, /M50 4 C53 36 64 47 96 50/, 'old 4-point star path removed');
  assert.ok(html.includes('id="ci-canvas"'), 'inline WebGL 3D canvas present');
  assert.ok(html.includes('ci-constellation'), '3D constellation stage present');
  assert.ok(html.includes('buildGem(5,'), '5-point beveled 3D gem star geometry built inline');
  assert.ok(html.includes('ci-star-fallback'), '5-point 3D-shaded SVG fallback present');
});
