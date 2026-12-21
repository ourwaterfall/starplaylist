import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricAnimationStyle } from '../types/studio';
import { ANIMATION_STYLES } from '../data/presets';
import { presetDefaults } from './styleSettings';
import { effectsFor, readPath, setEffect, writePath } from './styleEffects';
import { allEffectPairs, effectSettingsFor, NO_SETTINGS, settingPatch, sliderBounds, visibleEffectSettings } from './effectSettings';
import { sanitizeProjectForCloud } from './lyrics';

const ids = ANIMATION_STYLES.map((p) => p.id as LyricAnimationStyle);

test('every effect switch either reveals settings or is listed as having none', () => {
  for (const id of ids) {
    for (const e of effectsFor(id)) {
      const list = effectSettingsFor(id, e.id);
      const key = `${id}:${e.id}`;
      if (NO_SETTINGS.has(key)) assert.equal(list.length, 0, `${key} is listed as having no settings`);
      else assert.ok(list.length > 0, `${key} reveals its settings`);
    }
  }
  // every NO_SETTINGS entry is a real switch
  const real = new Set(allEffectPairs().map((p) => `${p.styleId}:${p.effect.id}`));
  for (const k of NO_SETTINGS) assert.ok(real.has(k), `${k} is a real switch`);
});

test('every revealed setting reads an existing value of the right kind in the reference look', () => {
  for (const { styleId, effect } of allEffectPairs()) {
    const d = presetDefaults(styleId);
    const on = setEffect(d, effect, true, new Map());
    const seen = new Set<string>();
    for (const s of effectSettingsFor(styleId, effect.id)) {
      const where = `${styleId}/${effect.id}/${s.path}`;
      assert.ok(!seen.has(s.path), `${where} listed once`);
      seen.add(s.path);
      const v = readPath(on, s.path);
      if (s.kind === 'slider') {
        assert.equal(typeof v, 'number', `${where} is a number`);
        assert.ok(s.min < s.max, `${where} range`);
        const b = sliderBounds(effect, s);
        assert.ok(b.min <= b.max, `${where} bounds`);
      } else if (s.kind === 'toggle') {
        assert.ok(v === undefined || typeof v === 'boolean', `${where} is a boolean (${typeof v})`);
      } else if (s.kind === 'color') {
        assert.ok(typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v), `${where} is a hex colour (${String(v)})`);
      } else if (s.kind === 'seg') {
        assert.ok(s.options.length >= 2, `${where} has choices`);
        // the reference value is one of the choices, or the effect's own "off" value
        const part = effect.parts.find((p) => p.path === s.path);
        const ok = s.options.some(([o]) => o === v) || (part && part.off === v);
        assert.ok(ok, `${where}: reference value ${JSON.stringify(v)} is a choice`);
      }
    }
  }
});

test('a slider that drives the switch never reaches its off value', () => {
  for (const { styleId, effect } of allEffectPairs()) {
    for (const s of effectSettingsFor(styleId, effect.id)) {
      if (s.kind !== 'slider') continue;
      const part = effect.parts.find((p) => p.path === s.path);
      if (part && typeof part.off === 'number' && s.min >= part.off) assert.ok(sliderBounds(effect, s).min > part.off, `${styleId}/${effect.id}/${s.path}`);
    }
  }
});

test('settingPatch writes only the one top-level field, nested objects whole, and the value sticks', () => {
  for (const { styleId, effect } of allEffectPairs()) {
    const d = setEffect(presetDefaults(styleId), effect, true, new Map());
    for (const s of effectSettingsFor(styleId, effect.id)) {
      const cur = readPath(d, s.path);
      let next: unknown = cur;
      if (s.kind === 'slider') next = s.max;
      else if (s.kind === 'toggle') next = !cur;
      else if (s.kind === 'color') next = '#123456';
      else if (s.kind === 'seg') next = s.options[s.options.length - 1][0];
      const patch = settingPatch(d, s.path, next);
      assert.deepEqual(Object.keys(patch), [s.path.split('.')[0]], `${styleId}/${s.path} one field`);
      const after = { ...d, ...patch };
      assert.equal(JSON.stringify(readPath(after, s.path)), JSON.stringify(next), `${styleId}/${s.path} reads back`);
      assert.deepEqual(after, writePath(d, s.path, next));
    }
  }
});

test('revealed settings save through the normal cloud path (no new keys)', () => {
  const style = presetDefaults('primo-v1');
  const patched = { ...style, ...settingPatch(style, 'primo.camSpeed', 150) };
  const keysBefore = Object.keys(style).sort();
  const keysAfter = Object.keys(patched).sort();
  assert.deepEqual(keysAfter, keysBefore);
  const project = { id: 'p', title: 't', lines: [], style: patched, styles: { 'primo-v1': patched } } as never;
  assert.doesNotThrow(() => sanitizeProjectForCloud(project, 'u'));
});

test('conditional settings appear only when their choice is made', () => {
  const style = setEffect(presetDefaults('kinetic-flip'), effectsFor('kinetic-flip').find((e) => e.id === 'watermark')!, true, new Map());
  const wm = effectsFor('kinetic-flip').find((e) => e.id === 'watermark')!;
  const always = visibleEffectSettings({ ...style, watermarkMode: 'always' }, wm).map((s) => s.path);
  const every = visibleEffectSettings({ ...style, watermarkMode: 'every' }, wm).map((s) => s.path);
  assert.ok(!always.includes('watermarkEveryLines'));
  assert.ok(every.includes('watermarkEveryLines'));
  const dgEffect = effectsFor('kinetic-flip').find((e) => e.id === 'deepGlow')!;
  const custom = writePath(style, 'deepGlow.colorMode', 'custom');
  assert.ok(!visibleEffectSettings(style, dgEffect).some((s) => s.path === 'deepGlow.glowColor'));
  assert.ok(visibleEffectSettings(custom, dgEffect).some((s) => s.path === 'deepGlow.glowColor'));
});
