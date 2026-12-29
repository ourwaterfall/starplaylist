import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMATION_STYLES, createDemoProject } from '../data/presets';
import { presetDefaults } from './styleSettings';
import { cleanStyleForCloudMap, sanitizeProjectForCloud } from './lyrics';
import {
  ALL_FRACTAL_WARP_PRESETS,
  findMatchingFractalWarpPresetId,
  matchesFractalWarpPreset,
  QUICK_FRACTAL_WARP_PRESETS,
} from './fractalWarpPresets';
import { computeFractalWarpDisplacement, FRACTAL_WARP_MAX_OCTAVES } from './fractalWarp';
import { DEEP_GLOW_DEFAULTS } from './deepGlow';

test('removes Mr.Ego and Primos presets and provides clean animated quick presets up to 9 octaves', () => {
  assert.equal(FRACTAL_WARP_MAX_OCTAVES, 9);
  assert.ok(QUICK_FRACTAL_WARP_PRESETS.length >= 4);

  const ids = ALL_FRACTAL_WARP_PRESETS.map((p) => p.id.toLowerCase());
  const labels = ALL_FRACTAL_WARP_PRESETS.map((p) => p.label.toLowerCase());
  assert.equal(ids.includes('mr-ego'), false);
  assert.equal(ids.includes('primos'), false);
  assert.equal(labels.some((l) => l.includes('mr.ego') || l.includes('mr ego') || l.includes('primo')), false);

  for (const preset of ALL_FRACTAL_WARP_PRESETS) {
    const p = preset.patch;
    assert.ok(p.fractalWarpOctaves >= 1 && p.fractalWarpOctaves <= 9);
    const params = {
      enabled: p.fractalWarpEnabled ?? true,
      posXEnabled: p.fractalWarpPosXEnabled,
      posYEnabled: p.fractalWarpPosYEnabled,
      parallaxXEnabled: p.fractalWarpParallaxXEnabled,
      parallaxYEnabled: p.fractalWarpParallaxYEnabled,
      posX: p.fractalWarpPosX ?? 0,
      posY: p.fractalWarpPosY ?? 0,
      posXSpeed: p.fractalWarpPosXSpeed,
      posYSpeed: p.fractalWarpPosYSpeed,
      parallaxX: p.fractalWarpParallaxX ?? 0,
      parallaxY: p.fractalWarpParallaxY ?? 0,
      parallaxXSpeed: p.fractalWarpParallaxXSpeed,
      parallaxYSpeed: p.fractalWarpParallaxYSpeed,
      magnitude: p.fractalWarpMagnitude ?? 15,
      detail: p.fractalWarpDetail ?? 100,
      lacunarity: p.fractalWarpLacunarity ?? 200,
      octaves: p.fractalWarpOctaves ?? 2,
      screenSpace: Boolean(p.fractalWarpScreenSpace),
    };
    const d0 = computeFractalWarpDisplacement(512, 360, params, {
      width: 960,
      height: 720,
      layerCenterX: 480,
      layerCenterY: 360,
      layerScale: 1,
      currentTimeSec: 0,
    });
    const d1 = computeFractalWarpDisplacement(512, 360, params, {
      width: 960,
      height: 720,
      layerCenterX: 480,
      layerCenterY: 360,
      layerScale: 1,
      currentTimeSec: 1.5,
    });
    assert.ok(Number.isFinite(d0.dx) && Number.isFinite(d0.dy));
    assert.ok(Math.hypot(d1.dx - d0.dx, d1.dy - d0.dy) > 0.2, `${preset.label} should animate smoothly over time`);
  }
});

test('matches quick warp presets and enforces <= 80 Firestore style keys WITH Deep Glow across all 5 styles', () => {
  const [firstPreset, secondPreset] = QUICK_FRACTAL_WARP_PRESETS;

  for (const styleDef of ANIMATION_STYLES) {
    const base = presetDefaults(styleDef.id);
    const withFirst = {
      ...base,
      ...firstPreset.patch,
      deepGlow: { ...DEEP_GLOW_DEFAULTS, enabled: true, colorMode: 'custom' as const, glowColor: '#38BDF8' },
    };
    assert.equal(matchesFractalWarpPreset(withFirst, firstPreset), true);
    assert.equal(matchesFractalWarpPreset(withFirst, secondPreset), false);
    assert.equal(findMatchingFractalWarpPresetId(withFirst), firstPreset.id);

    const cleaned = cleanStyleForCloudMap(withFirst);
    assert.ok(
      Object.keys(cleaned).length <= 79,
      `cleanStyleForCloudMap(${styleDef.id}) exceeded 79 keys (${Object.keys(cleaned).length})`
    );
    assert.ok(cleaned.deepGlow, `deepGlow must be preserved for ${styleDef.id}`);

    const proj = createDemoProject('uid_test');
    proj.style = { ...withFirst, fractalWarpOctaves: 9 };
    const cloud = sanitizeProjectForCloud(proj, 'uid_test');
    assert.ok(
      Object.keys(cloud.style).length <= 80,
      `sanitizeProjectForCloud(${styleDef.id}) exceeded 80 Firestore keys (${Object.keys(cloud.style).length})`
    );
    assert.equal(cloud.style.fractalWarpOctaves, 9);
    assert.ok(cloud.style.deepGlow, `sanitizeProjectForCloud(${styleDef.id}) dropped deepGlow`);
  }
});
test('ourplaylist v4 and ilham v3 presets enable the Fractal warp on the lyrics, tuned to the reference clips', () => {
  const v4 = presetDefaults('ourplaylist-v4') as unknown as Record<string, unknown>;
  assert.equal(v4.fractalWarpEnabled, true);
  assert.equal(v4.fractalWarpPosXEnabled, true);
  assert.equal(v4.fractalWarpPosYEnabled, false);
  assert.equal(v4.fractalWarpParallaxXEnabled, false);
  assert.equal(v4.fractalWarpParallaxYEnabled, false);
  assert.equal(v4.fractalWarpMagnitude, 7);
  assert.equal(v4.fractalWarpDetail, 100);
  assert.equal(v4.fractalWarpOctaves, 3);
  assert.equal(v4.fractalWarpPosXSpeed, 90);
  assert.equal(v4.fractalWarpLacunarity, 200);
  assert.equal(v4.fractalWarpScreenSpace, false);
  const il3 = presetDefaults('ilham-v3') as unknown as Record<string, unknown>;
  assert.equal(il3.fractalWarpEnabled, true);
  assert.equal(il3.fractalWarpPosXEnabled, true);
  assert.equal(il3.fractalWarpPosYEnabled, false);
  assert.equal(il3.fractalWarpParallaxXEnabled, false);
  assert.equal(il3.fractalWarpParallaxYEnabled, false);
  assert.equal(il3.fractalWarpMagnitude, 12);
  assert.equal(il3.fractalWarpDetail, 130);
  assert.equal(il3.fractalWarpOctaves, 3);
  assert.equal(il3.fractalWarpPosXSpeed, 170);
  assert.equal(il3.fractalWarpLacunarity, 200);
  assert.equal(il3.fractalWarpScreenSpace, false);
});
