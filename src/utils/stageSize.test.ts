import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOCK_DEFAULT, DOCK_MAX, DOCK_MIN, DOCK_PRESETS, PIP_DEFAULT, PIP_MAX, PIP_MIN, PIP_PRESETS, clampDock, clampPip, dockAfterDrag, dockVars, nearestPreset, pipAfterPinch } from './stageSize';

test('phone preview size: defaults keep the old look (40 % / 46 % of the height, 58 % wide floating)', () => {
  assert.equal(DOCK_DEFAULT, 100);
  assert.deepEqual(dockVars(DOCK_DEFAULT), { h: '40dvh', tall: '46dvh', w: '1' });
  assert.equal(PIP_DEFAULT, 58);
  assert.equal(PIP_PRESETS.M, PIP_DEFAULT);
  assert.equal(DOCK_PRESETS.M, DOCK_DEFAULT);
});

test('phone preview size: smaller sizes also narrow a wide video; bigger ones only grow its height', () => {
  assert.deepEqual(dockVars(60), { h: '24dvh', tall: '27.6dvh', w: '0.6' });
  assert.deepEqual(dockVars(145), { h: '58dvh', tall: '66.7dvh', w: '1' });
  assert.equal(dockVars(1000).h, dockVars(DOCK_MAX).h);
  assert.ok(parseFloat(dockVars(DOCK_MAX).tall) <= 80);
});

test('phone preview size: drag, pinch and stored values are clamped', () => {
  assert.equal(clampDock(5), DOCK_MIN);
  assert.equal(clampDock(999), DOCK_MAX);
  assert.equal(clampDock(Number.NaN), DOCK_DEFAULT);
  assert.equal(clampPip(1), PIP_MIN);
  assert.equal(clampPip(500), PIP_MAX);
  assert.equal(clampPip(Number.NaN), PIP_DEFAULT);
  // dragging down 40 % of an 800 px screen (= the default box height) doubles it, up halves it (clamped)
  assert.equal(dockAfterDrag(100, 320, 800), 160);
  assert.equal(dockAfterDrag(100, -160, 800), 50);
  assert.equal(dockAfterDrag(100, 0, 0), 100);
  // pinch: twice as far apart = twice as wide
  assert.equal(pipAfterPinch(40, 100, 200), 80);
  assert.equal(pipAfterPinch(58, 100, 10), PIP_MIN);
  assert.equal(pipAfterPinch(58, 0, 10), 58);
});

test('phone preview size: the nearest preset shows as picked', () => {
  assert.equal(nearestPreset(PIP_PRESETS, 60), 'M');
  assert.equal(nearestPreset(PIP_PRESETS, 95), 'XL');
  assert.equal(nearestPreset(DOCK_PRESETS, 70), 'S');
});
