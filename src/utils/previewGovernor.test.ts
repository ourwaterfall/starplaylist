import test from 'node:test';
import assert from 'node:assert/strict';
import { MIN_SCALE, SWITCH_SCALE, governorAfterFrame, governorOnStyle, governorWantsSharperStill, initialGovernor } from './previewGovernor';

function run(state: ReturnType<typeof initialGovernor>, cost: number, frames: number, startMs: number, playing = true, stepMs = 33) {
  let s = state;
  let t = startMs;
  for (let i = 0; i < frames; i++) {
    t += stepMs;
    s = governorAfterFrame(s, cost, t, playing);
  }
  return { s, t };
}

test('a fast device never leaves full size', () => {
  const { s } = run(initialGovernor('kinetic-flip'), 6, 200, 0);
  assert.equal(s.scale, 1);
});

test('slow frames step the scale down, never below the minimum', () => {
  const { s } = run(initialGovernor('ilham-v1-glow'), 120, 400, 0);
  assert.equal(s.scale, MIN_SCALE);
});

test('a single slow frame while paused does not shrink the preview', () => {
  const s = governorAfterFrame(initialGovernor('kenn-v1'), 500, 10_000, false);
  assert.equal(s.scale, 1);
});

test('a style switch starts small, cheap styles climb back to full in two quick steps', () => {
  let { s, t } = run(initialGovernor('kinetic-flip'), 5, 30, 0);
  s = governorOnStyle(s, 'editorial', t);
  assert.equal(s.scale, SWITCH_SCALE);
  const switchedAt = t;
  ({ s, t } = run(s, 5, 25, t));
  assert.equal(s.scale, 1);
  assert.ok(t - switchedAt <= 825);
});

test('switching back to a style starts at its remembered scale', () => {
  let { s, t } = run(initialGovernor('kinetic-flip'), 5, 20, 0);
  s = governorOnStyle(s, 'ilham-v1-glow', t);
  ({ s, t } = run(s, 150, 200, t));
  const heavy = s.scale;
  assert.ok(heavy < SWITCH_SCALE);
  s = governorOnStyle(s, 'kinetic-flip', t);
  assert.equal(s.scale, 1);
  s = governorOnStyle(s, 'ilham-v1-glow', t + 10);
  assert.equal(s.scale, heavy);
});

test('paused below full size asks for a sharper still only when frames are affordable', () => {
  const s = { ...initialGovernor('x'), scale: 0.6, costs: [50], lastStepAt: 0 };
  assert.equal(governorWantsSharperStill(s, 1000), true);
  assert.equal(governorWantsSharperStill({ ...s, costs: [900] }, 1000), false);
  assert.equal(governorWantsSharperStill({ ...s, scale: 1 }, 1000), false);
});
