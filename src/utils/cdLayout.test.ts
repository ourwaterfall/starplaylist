import test from 'node:test';
import assert from 'node:assert/strict';
import { cdFrameLayout } from './cdLayout';
import { PRIMO_CASE, PRIMO_CD_DESIGN, PRIMO_DEFAULTS, primoLayout, normalizePrimo } from './primoStyle';
import { THUNDER1_CASE, THUNDER1_CD_DESIGN, THUNDER1_DEFAULTS, thunder1Layout, normalizeThunder1 } from './thunder1Style';
import { cdImageIdOf, cdImageIdsIn, cdImagePatch, discPhotoIds, isCdImageStyle } from './cdImage';
import { presetDefaults, referencedPhotoIds } from './styleSettings';

const FRAMES: Array<[string, number, number]> = [
  ['16:9', 1920, 1080],
  ['4:3', 1440, 1080],
  ['1:1', 1080, 1080],
  ['4:5', 1080, 1350],
  ['9:16', 1080, 1920],
];

test('primo v1 CD: the case is about half the frame height (the reference) in 16:9, 4:3 and 1:1', () => {
  for (const [name, W, H] of FRAMES.slice(0, 3)) {
    const l = primoLayout(W, H);
    const caseH = PRIMO_CASE.h * l.caseK * l.s;
    assert.ok(Math.abs(caseH / H - PRIMO_DEFAULTS.cdSize / 100) < 0.005, `${name}: case ${((caseH / H) * 100).toFixed(1)} % of the frame height`);
  }
  // 16:9 is the measured reference exactly
  const r = primoLayout(1920, 1080);
  assert.equal(r.s, 1);
  assert.ok(Math.abs(r.caseK - 1) < 0.002 && Math.abs(r.caseDX) < 0.5 && Math.abs(r.caseDY) < 0.5);
  assert.ok(Math.abs(r.textDX) < 1e-9 && Math.abs(r.textDY) < 1e-9);
});

test('thunderclouds v1: the case is the measured share of the frame in 16:9, 4:3 and 1:1, 16:9 is the reference', () => {
  for (const [name, W, H] of FRAMES.slice(0, 3)) {
    const l = thunder1Layout(W, H);
    const caseH = THUNDER1_CASE.h * l.caseK * l.s;
    assert.ok(Math.abs(caseH / H - THUNDER1_DEFAULTS.cdSize / 100) < 0.005, `${name}: ${((caseH / H) * 100).toFixed(1)} %`);
  }
  const r = thunder1Layout(1920, 1080);
  assert.equal(r.s, 1);
  assert.ok(Math.abs(r.caseK - 1) < 0.002);
  assert.equal(r.textX, THUNDER1_DEFAULTS.textX);
  assert.equal(r.textY, THUNDER1_DEFAULTS.textY);
});

test('portrait (4:5, 9:16): case on top, lyrics below with room for three rows, everything inside the frame', () => {
  for (const d of [PRIMO_CD_DESIGN, THUNDER1_CD_DESIGN]) {
    for (const [name, W, H] of FRAMES.slice(3)) {
      for (const wm of [true, false]) {
        const f = cdFrameLayout(W, H, d, 0.52, wm);
        assert.ok(f.portrait, name);
        assert.ok(f.caseCy - f.caseH / 2 >= 0 && f.caseCx + f.caseW / 2 <= W && f.caseCx - f.caseW / 2 >= 0, `${name}: case inside`);
        // never tiny: at least 38 % of the frame height
        assert.ok(f.caseH / H > 0.38, `${name}: case ${((f.caseH / H) * 100).toFixed(1)} %`);
        const block = d.textBlockH * f.s;
        const caseBottom = f.caseCy + f.caseH / 2 + (wm ? d.wmBelow * (f.caseH / d.caseH) : 0);
        assert.ok(f.textCy - block / 2 >= caseBottom - 1, `${name}: lyrics clear of the case`);
        assert.ok(f.textCy + block / 2 <= H + 1, `${name}: lyrics inside the frame`);
        assert.ok(f.s * 155 > H * 0.045, `${name}: lyrics readable`);
      }
    }
  }
});

test('the CD size slider scales the case; old saves (caseSize at its floor) open at the reference size', () => {
  const small = primoLayout(1920, 1080, normalizePrimo({ cdSize: 30 }));
  assert.ok(Math.abs(PRIMO_CASE.h * small.caseK * small.s - 324) < 1);
  const old = primoLayout(1920, 1080, normalizePrimo({ caseSize: 50 }));
  assert.ok(Math.abs(old.caseK - 1) < 0.002);
  const oldT = thunder1Layout(1280, 720, normalizeThunder1({ caseSize: 50 }));
  assert.ok(Math.abs((THUNDER1_CASE.h * oldT.caseK * oldT.s) / 720 - 0.539) < 0.005);
});

test('CD image: own image first, then the first background photo; kept by referencedPhotoIds', () => {
  const st = presetDefaults('primo-v1');
  assert.ok(isCdImageStyle('primo-v1') && isCdImageStyle('thunderclouds-v1') && isCdImageStyle('riri-v1') && isCdImageStyle('sir-erok-v2') && !isCdImageStyle('evxlyrics-v1'));
  assert.deepEqual(discPhotoIds(st), []);
  const withBg = { ...st, backgroundPhotoIds: ['bg1', 'bg2'] };
  assert.deepEqual(discPhotoIds(withBg), ['bg1']);
  const own = { ...withBg, ...cdImagePatch(withBg, 'cd1') };
  assert.equal(cdImageIdOf(own), 'cd1');
  assert.deepEqual(discPhotoIds(own), ['cd1']);
  assert.deepEqual(cdImageIdsIn(own), ['cd1']);
  const project = { style: presetDefaults('kenn-v1'), styleSettings: { 'primo-v1': own } };
  assert.ok(referencedPhotoIds(project as never).has('cd1'));
  for (const id of ['thunderclouds-v1', 'riri-v1'] as const) {
    const s = presetDefaults(id);
    const p = { ...s, ...cdImagePatch(s, 'x9') };
    assert.equal(cdImageIdOf(p), 'x9', id);
  }
});
