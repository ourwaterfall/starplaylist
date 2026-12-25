import test from 'node:test';
import assert from 'node:assert/strict';
import { WORD_FX_DEFAULTS, anyWordFx, wordDrips, wordExtendCopies, wordExtendEnvelope, wordFxApplies, wordFxFrom, wordPopScale } from './wordFx';
import { OP2_DEFAULTS, ourplaylist2Settings } from './ourplaylist2Style';
import { effectsFor } from './styleEffects';
import { effectSettingsFor } from './effectSettings';

test('the three word effects are off by default and old ourplaylist v2 saves load unchanged', () => {
  assert.equal(anyWordFx(WORD_FX_DEFAULTS), false);
  const old = ourplaylist2Settings({ ourplaylist2: { v: 18, palette: 'cherry' } as never });
  assert.equal(old.wxOn, false);
  assert.equal(old.wpOn, false);
  assert.equal(old.ldOn, false);
  assert.equal(old.palette, 'cherry');
  for (const k of Object.keys(WORD_FX_DEFAULTS)) assert.ok(k in OP2_DEFAULTS, k);
  const j = wordFxFrom({ wxOpacity: 900, wxDirection: 'up', wpColor: 'red', ldAmount: -3, wxOn: 'yes' });
  assert.equal(j.wxOpacity, 100);
  assert.equal(j.wxDirection, 'left');
  assert.equal(j.wpColor, WORD_FX_DEFAULTS.wpColor);
  assert.equal(j.ldAmount, 5);
  assert.equal(j.wxOn, false);
  assert.equal(WORD_FX_DEFAULTS.wxOpacity, 50);
  assert.equal(WORD_FX_DEFAULTS.wxDirection, 'left');
});

test('triggers', () => {
  assert.ok(wordFxApplies('long', { big: false, start: 1, end: 2 }, 0.55));
  assert.ok(!wordFxApplies('long', { big: true, start: 1, end: 1.2 }, 0.55));
  assert.ok(wordFxApplies('big', { big: true, start: 1, end: 1.1 }, 0.55));
  assert.ok(!wordFxApplies('big', { big: false, start: 1, end: 3 }, 0.55));
  assert.ok(wordFxApplies('all', { big: false, start: 1, end: 1.01 }, 0.55));
});

test('Word Extend glides smoothly: copies never jump and the loop is invisible', () => {
  const s = WORD_FX_DEFAULTS;
  let prevEnv = 0;
  for (let t = 1; t < 3.5; t += 1 / 60) {
    const e = wordExtendEnvelope(s, 1, 2.5, t);
    assert.ok(Math.abs(e.alpha - prevEnv) < 0.12, `envelope jumps at ${t}`);
    prevEnv = e.alpha;
  }
  // a copy wrapping from the tail back to the word is invisible on both sides of the wrap
  for (let t = 1; t < 4; t += 1 / 120) {
    for (const c of wordExtendCopies(s, 1, t)) if (c.f > 0.97 || c.f < 0.01) assert.ok(c.a < 0.03, `visible wrap at ${t}`);
  }
  const still = wordExtendCopies({ ...s, wxSpeed: 0 }, 1, 2);
  assert.equal(still.length, s.wxCount);
});

test('Word Pop starts and ends at rest, pops up in between, continuous', () => {
  const s = { ...WORD_FX_DEFAULTS, wpOn: true };
  const w = { big: true, start: 2, end: 3 };
  assert.equal(wordPopScale(s, w, 1.9), 1);
  assert.equal(wordPopScale(s, w, 4), 1);
  let peak = 1;
  let prev = 1;
  for (let t = 2; t < 3; t += 1 / 120) {
    const k = wordPopScale(s, w, t);
    assert.ok(Math.abs(k - prev) < 0.05, `pop jumps at ${t}`);
    prev = k;
    peak = Math.max(peak, k);
  }
  assert.ok(peak > 1.1 && peak < 1.25, `peak ${peak}`);
  assert.equal(wordPopScale({ ...s, wpOn: false }, w, 2.1), 1);
});

test('Liquid Drops pick real letter columns, seeded per word', () => {
  const cols = [0.1, 0.4, 0.7, 0.9].map((at) => ({ at, width: 0.2, below: 0 }));
  const a = wordDrips({ id: '3:1' }, cols, WORD_FX_DEFAULTS);
  const b = wordDrips({ id: '3:1' }, cols, WORD_FX_DEFAULTS);
  assert.deepEqual(a, b);
  assert.equal(a.length, 2);
  assert.equal(wordDrips({ id: 'x' }, [], WORD_FX_DEFAULTS).length, 0);
});

test('each word effect is a switch in ourplaylist v2 with its settings beneath', () => {
  const ids = effectsFor('ourplaylist-v2').map((e) => e.id);
  for (const id of ['wordExtend', 'wordPop', 'liquidDrops']) {
    assert.ok(ids.includes(id), id);
    assert.ok(effectSettingsFor('ourplaylist-v2', id).length >= 5, `${id} settings`);
  }
});
