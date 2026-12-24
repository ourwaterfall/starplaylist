import test from 'node:test';
import assert from 'node:assert/strict';
import { inverseStylePatch, matchStyle, summarizeStyle, toColor, validateStylePatch } from './styleTools.ts';
import type { LyricStyleConfig } from '../../types/studio';

const style = {
  animationStyle: 'riri-v1', fontFamily: 'Coolvetica', fontSize: 60, fontWeight: 700, textAlign: 'center', textCase: 'lower', activeColor: '#FFFFFF',
  glowIntensity: 10, blurInactive: false, watermarkText: '', ririV1: { glow: 20, tint: 'none', spin: true },
} as unknown as LyricStyleConfig;
const defaults = { ...style, shadowStrength: 0 } as unknown as LyricStyleConfig;

test('valid changes are coerced and clamped; unknown keys and wrong types are rejected', () => {
  const r = validateStylePatch(style, defaults, { fontsize: '200', activeColor: 'red', blurInactive: 'on', textCase: 'UPPER', fontWeight: 650, nope: 1, animationStyle: 'x', 'ririV1.glow': 55, 'ririV1.bogus': 1, ririV1: 3, shadowStrength: 40 });
  assert.equal(r.patch.fontSize, 110);
  assert.equal(r.patch.activeColor, '#FF3B30');
  assert.equal(r.patch.blurInactive, true);
  assert.equal(r.patch.textCase, 'upper');
  assert.equal(r.patch.shadowStrength, 40);
  assert.deepEqual((r.patch as Record<string, unknown>).ririV1, { glow: 55, tint: 'none', spin: true });
  const rejected = r.rejected.map((x) => x.key).sort();
  assert.deepEqual(rejected, ['animationStyle', 'fontWeight', 'nope', 'ririV1', 'ririV1.bogus']);
  assert.ok(r.changes.some((c) => c.key === 'ririV1.glow' && c.from === 20 && c.to === 55));
});

test('no-op changes are dropped; inverse patch restores', () => {
  const r = validateStylePatch(style, defaults, { fontSize: 60, glowIntensity: 30 });
  assert.deepEqual(Object.keys(r.patch), ['glowIntensity']);
  assert.deepEqual(inverseStylePatch(style, r.patch), { glowIntensity: 10 });
});

test('colours and styles by name', () => {
  assert.equal(toColor('ff00aa'), '#FF00AA');
  assert.equal(toColor('rgb(1,2,3)'), 'rgb(1,2,3)');
  assert.equal(toColor('blurple-ish'), null);
  const styles = [{ id: 'riri-v1', label: 'riri v1' }, { id: 'kinetic-flip', label: 'Primo v2' }];
  assert.equal(matchStyle(styles, 'Primo V2')?.id, 'kinetic-flip');
  assert.equal(matchStyle(styles, 'riri')?.id, 'riri-v1');
  assert.equal(matchStyle(styles, 'zzz'), null);
});

test('summary is compact and lists groups by their names', () => {
  const s = summarizeStyle(style);
  assert.equal(s.fontSize, 60);
  assert.equal(s.ririV1, '{glow, tint, spin}');
  assert.deepEqual(summarizeStyle(style, ['ririV1']), { ririV1: { glow: 20, tint: 'none', spin: true } });
});
