import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COMPAT_ENVELOPE_STYLE_ID,
  isRefusalError,
  localPresetsToUpload,
  overlayPendingPresets,
  resolvePresetStyleId,
  saveThroughFirstAcceptingPath,
  toCompatEnvelope,
} from './presetCloud';
import { ANIMATION_STYLES } from '../data/presets';
import { presetDefaults } from './styleSettings';
import { CLOUD_STYLE_MAX_KEYS, sanitizePreferencesForCloud, sanitizeStylePresetForCloud } from './lyrics';
import type { LyricAnimationStyle, LyricStyleConfig, SavedStylePreset, UserPreferences } from '../types/studio';

const here = path.dirname(fileURLToPath(import.meta.url));
const RULES = fs.readFileSync(path.resolve(here, '../../firestore.rules'), 'utf8');

/** The styles the first deployed preset rules (commit 40588c6) accepted. */
const OLDEST_DEPLOYED_STYLE_IDS = ['kinetic-flip', 'editorial', 'boxed-narrow', 'ilham-v1', 'riri-v1'];
const PRESET_KEYS = ['id', 'ownerId', 'name', 'styleId', 'aspectRatio', 'style', 'createdAt', 'updatedAt'];

/** Mirror of isValidStylePreset in firestore.rules, for a given style check and key cap. */
function presetPassesRules(
  data: Record<string, unknown>,
  uid: string,
  presetId: string,
  styleIdOk: (id: string) => boolean,
  maxStyleKeys: number
): boolean {
  const keys = Object.keys(data);
  const style = data.style as Record<string, unknown>;
  return (
    PRESET_KEYS.every((k) => keys.includes(k)) &&
    keys.every((k) => PRESET_KEYS.includes(k)) &&
    data.id === presetId &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(String(data.id)) &&
    data.ownerId === uid &&
    typeof data.name === 'string' &&
    data.name.length >= 1 &&
    data.name.length <= 80 &&
    typeof data.styleId === 'string' &&
    styleIdOk(data.styleId) &&
    ['16:9', '4:3', '9:16', '1:1'].includes(String(data.aspectRatio)) &&
    !!style &&
    typeof style === 'object' &&
    !Array.isArray(style) &&
    Object.keys(style).length <= maxStyleKeys
  );
}

/** isValidStyleId from firestore.rules: its size bounds and its pattern. */
function rulesStyleCheck(): { test: (id: string) => boolean } {
  const m = /function isValidStyleId\(id\)\s*\{[^}]*id\.size\(\) >= (\d+) && id\.size\(\) <= (\d+) && id\.matches\('([^']+)'\)/.exec(RULES);
  assert.ok(m, 'firestore.rules defines isValidStyleId with size bounds and a pattern');
  const [min, max, re] = [Number(m[1]), Number(m[2]), new RegExp(m[3].replace(/\\\\/g, '\\'))];
  return { test: (id: string) => id.length >= min && id.length <= max && re.test(id) };
}

function rulesStyleMapCap(): number {
  const m = /function isValidStyleMap\(style\)\s*\{[^}]*style\.size\(\) <= (\d+)/.exec(RULES);
  assert.ok(m, 'firestore.rules defines isValidStyleMap with a key cap');
  return Number(m[1]);
}

const withTimestamps = <T extends object>(p: T) => ({ ...p, createdAt: 'ts', updatedAt: 'ts' });

/** A style the user really built up: their active style plus every other style's nested settings. */
function busyStyle(id: LyricAnimationStyle): LyricStyleConfig {
  const union: Record<string, unknown> = {};
  for (const s of ANIMATION_STYLES) Object.assign(union, presetDefaults(s.id));
  return { ...(union as unknown as LyricStyleConfig), ...presetDefaults(id), animationStyle: id };
}

test('root cause: a preset on a newer style is refused by the deployed (older) rules on the account path', () => {
  const payload = withTimestamps(
    sanitizeStylePresetForCloud({ id: 'preset_1', name: 'Mine', styleId: 'kenn-v1', aspectRatio: '9:16', style: presetDefaults('kenn-v1') }, 'u1')
  );
  assert.equal(presetPassesRules(payload, 'u1', 'preset_1', (s) => OLDEST_DEPLOYED_STYLE_IDS.includes(s), 80), false);
});

test('every style saves through the compat envelope under the oldest deployed rules, and loads back on its own style', () => {
  for (const s of ANIMATION_STYLES) {
    const id = s.id as LyricAnimationStyle;
    const clean = sanitizeStylePresetForCloud({ id: 'preset_1', name: 'Mine', styleId: id, aspectRatio: '9:16', style: busyStyle(id) }, 'u1');
    const env = withTimestamps(toCompatEnvelope(clean));
    assert.equal(env.styleId, COMPAT_ENVELOPE_STYLE_ID);
    assert.ok(presetPassesRules(env, 'u1', 'preset_1', (x) => OLDEST_DEPLOYED_STYLE_IDS.includes(x), 80), `${id} envelope accepted`);
    assert.equal(resolvePresetStyleId(env), id, `${id} read back as itself`);
  }
});

test('the repo rules accept every style the app has (no hard-coded style list left to go stale)', () => {
  assert.equal(/styleId in \[/.test(RULES), false, 'no styleId allowlist in firestore.rules');
  const pattern = rulesStyleCheck();
  const cap = rulesStyleMapCap();
  assert.ok(cap >= 80);
  for (const s of ANIMATION_STYLES) {
    const id = s.id as LyricAnimationStyle;
    assert.ok(pattern.test(id), `${id} matches isValidStyleId`);
    const payload = withTimestamps(
      sanitizeStylePresetForCloud({ id: 'preset_1', name: 'Mine', styleId: id, aspectRatio: '16:9', style: busyStyle(id) }, 'u1')
    );
    assert.ok(presetPassesRules(payload, 'u1', 'preset_1', (x) => pattern.test(x), cap), `${id} preset accepted`);
    // another account can never write it
    assert.equal(presetPassesRules(payload, 'u2', 'preset_1', (x) => pattern.test(x), cap), false);
  }
  assert.equal(pattern.test('Bad Style!'), false);
  assert.equal(pattern.test('x'.repeat(41)), false);
});

test('preferences: a default style built up from several styles fits the 80-key cap every deployed rules version has', () => {
  const prefs: UserPreferences = {
    ownerId: 'u1',
    theme: 'obsidian',
    defaultAspectRatio: '16:9',
    defaultTimingOffsetMs: 0,
    autoSaveEnabled: true,
    defaultExportResolution: '1080p',
    defaultExportFps: 30,
    defaultStyle: busyStyle('riri-v3'),
    updatedAt: 0,
  };
  assert.ok(Object.keys(prefs.defaultStyle).length > 80, 'the input is over the cap (this is what was refused)');
  const out = sanitizePreferencesForCloud(prefs, 'u1');
  assert.ok(Object.keys(out.defaultStyle).length <= CLOUD_STYLE_MAX_KEYS);
  assert.equal((out.defaultStyle as Record<string, unknown>).animationStyle, 'riri-v3');
});

test('preferences and presets: nested undefined values are left out (Firestore refuses the whole write otherwise)', () => {
  const style = { ...presetDefaults('riri-v1'), riri: { ...(presetDefaults('riri-v1').riri || {}), ghost: undefined } } as unknown as LyricStyleConfig;
  const prefs = sanitizePreferencesForCloud(
    {
      ownerId: 'u1',
      theme: 'obsidian',
      defaultAspectRatio: '16:9',
      defaultTimingOffsetMs: Number.NaN,
      autoSaveEnabled: true,
      defaultExportResolution: '1080p',
      defaultExportFps: 30,
      defaultStyle: style,
      updatedAt: 0,
    },
    'u1'
  );
  const hasUndefined = (v: unknown): boolean =>
    v === undefined || (!!v && typeof v === 'object' && Object.values(v as Record<string, unknown>).some(hasUndefined));
  assert.equal(hasUndefined(prefs), false);
  assert.equal(prefs.defaultTimingOffsetMs, 0);
  const preset = sanitizeStylePresetForCloud({ id: 'p', name: 'n', styleId: 'riri-v1', aspectRatio: '16:9', style }, 'u1');
  assert.equal(hasUndefined(preset), false);
});

test('save paths: a refusing path moves on to the next; the first that accepts wins', async () => {
  const tried: string[] = [];
  const deny = (name: string) => async () => {
    tried.push(name);
    throw new Error(JSON.stringify({ error: 'Missing or insufficient permissions.' }));
  };
  const target = await saveThroughFirstAcceptingPath([
    { name: 'shared', target: 'shared', run: deny('shared') },
    { name: 'account', target: 'legacy', run: deny('account') },
    { name: 'compat', target: 'legacy', run: async () => void tried.push('compat') },
    { name: 'server', target: 'legacy', run: async () => void tried.push('server') },
  ]);
  assert.equal(target, 'legacy');
  assert.deepEqual(tried, ['shared', 'account', 'compat']);
});

test('save paths: every path refusing is one permission-denied error naming each reason (never a silent drop)', async () => {
  await assert.rejects(
    saveThroughFirstAcceptingPath([
      { name: 'shared', target: 'shared', run: async () => Promise.reject(new Error('Missing or insufficient permissions.')) },
      { name: 'server', target: 'legacy', run: async () => Promise.reject(Object.assign(new Error('not configured (status 503)'), { code: 'failed-precondition' })) },
    ]),
    (err: Error & { code?: string }) => {
      assert.equal(err.code, 'permission-denied');
      assert.match(err.message, /shared: Missing/);
      assert.match(err.message, /server: not configured/);
      assert.ok(isRefusalError(err));
      return true;
    }
  );
});

test('save paths: offline and owner errors stop at once (the outbox retries; another owner is never overwritten)', async () => {
  let later = false;
  await assert.rejects(
    saveThroughFirstAcceptingPath([
      { name: 'shared', target: 'shared', run: async () => Promise.reject(Object.assign(new Error('Failed to fetch'), { code: 'unavailable' })) },
      { name: 'account', target: 'legacy', run: async () => void (later = true) },
    ]),
    /Failed to fetch/
  );
  assert.equal(later, false);
  await assert.rejects(
    saveThroughFirstAcceptingPath([
      { name: 'shared', target: 'shared', run: async () => Promise.reject(new Error('Only the account that saved this preset can change it.')) },
      { name: 'account', target: 'legacy', run: async () => void (later = true) },
    ]),
    /Only the account/
  );
  assert.equal(later, false);
});

const mk = (id: string, updatedAt: number, ownerId = 'u1'): SavedStylePreset => ({
  id,
  ownerId,
  name: id,
  styleId: 'kinetic-flip',
  aspectRatio: '16:9',
  style: presetDefaults('kinetic-flip'),
  createdAt: updatedAt,
  updatedAt,
});

test('a save still waiting to upload stays in the list (marked local) and a newer one replaces the cloud copy', () => {
  const merged = overlayPendingPresets([{ ...mk('a', 5), source: 'shared' }, { ...mk('b', 9), source: 'legacy' }], [mk('a', 7), mk('c', 1), mk('b', 3)]);
  assert.deepEqual(merged.map((p) => `${p.id}:${p.source}`), ['b:legacy', 'a:local', 'c:local']);
});

test('presets only ever kept on this device are uploaded once (other accounts\' are not)', () => {
  const local = [mk('a', 1), mk('b', 1, 'local'), mk('c', 1, 'someone-else'), mk('d', 1)];
  assert.deepEqual(localPresetsToUpload(local, [mk('d', 1)], 'u1').map((p) => p.id), ['a', 'b']);
});
