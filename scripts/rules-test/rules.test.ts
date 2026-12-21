/**
 * Emulator check of the preset-save fix: the app's real payloads (built by the same sanitizers the
 * app uses) against
 *   - the rules most likely live in Firebase (the last version deployed from AI Studio, 40588c6),
 *     passed as OLD_RULES=path, and
 *   - the repo's firestore.rules.
 * Run: npm i && npm test   (OLD_RULES=/path/to/old.rules npm test to include the old rules)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { ANIMATION_STYLES } from '../../src/data/presets';
import { presetDefaults } from '../../src/utils/styleSettings';
import { sanitizePreferencesForCloud, sanitizeStylePresetForCloud } from '../../src/utils/lyrics';
import { toCompatEnvelope } from '../../src/utils/presetCloud';
import type { LyricAnimationStyle, LyricStyleConfig, UserPreferences } from '../../src/types/studio';

const here = path.dirname(fileURLToPath(import.meta.url));
const NEW_RULES = fs.readFileSync(path.resolve(here, '../../firestore.rules'), 'utf8');
const OLD_RULES = process.env.OLD_RULES ? fs.readFileSync(process.env.OLD_RULES, 'utf8') : null;

function busyStyle(id: LyricAnimationStyle): LyricStyleConfig {
  const union: Record<string, unknown> = {};
  for (const s of ANIMATION_STYLES) Object.assign(union, presetDefaults(s.id as LyricAnimationStyle));
  return { ...(union as unknown as LyricStyleConfig), ...presetDefaults(id), animationStyle: id };
}

const prefs = (style: LyricStyleConfig): UserPreferences => ({
  ownerId: 'u1',
  theme: 'obsidian',
  defaultAspectRatio: '16:9',
  defaultTimingOffsetMs: 0,
  autoSaveEnabled: true,
  defaultExportResolution: '1080p',
  defaultExportFps: 30,
  defaultStyle: style,
  updatedAt: 0,
});

async function run(label: string, rules: string, expectOld: boolean) {
  const env = await initializeTestEnvironment({
    projectId: `demo-starplaylist-${label}`,
    firestore: { rules, host: '127.0.0.1', port: 8085 },
  });
  const me = env.authenticatedContext('u1', { email: 'me@example.com', email_verified: true }).firestore();
  const other = env.authenticatedContext('u2', { email: 'o@example.com', email_verified: true }).firestore();
  const ts = { createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
  const rows: string[] = [];
  const check = async (name: string, p: Promise<unknown>, allowed: boolean) => {
    if (allowed) await assertSucceeds(p);
    else await assertFails(p);
    rows.push(`  ${allowed ? 'ALLOWED' : 'DENIED '}  ${name}`);
  };

  for (const s of ANIMATION_STYLES) {
    const id = s.id as LyricAnimationStyle;
    const clean = sanitizeStylePresetForCloud({ id: `p_${id}`, name: `My ${id}`, styleId: id, aspectRatio: '9:16', style: busyStyle(id) }, 'u1');
    const oldKnows = ['kinetic-flip', 'editorial', 'boxed-narrow', 'ilham-v1', 'riri-v1'].includes(id);
    await check(
      `account path, real styleId ${id}`,
      setDoc(doc(me, 'users', 'u1', 'stylePresets', `p_${id}`), { ...clean, ...ts }),
      expectOld ? oldKnows : true
    );
    const env2 = toCompatEnvelope({ ...clean, id: `c_${id}` });
    await check(`account path, compat envelope ${id}`, setDoc(doc(me, 'users', 'u1', 'stylePresets', `c_${id}`), { ...env2, ...ts }), true);
    if (!expectOld) {
      await check(`shared collection ${id}`, setDoc(doc(me, 'stylePresets', `s_${id}`), { ...clean, id: `s_${id}`, ...ts }), true);
    }
  }
  const clean = sanitizeStylePresetForCloud({ id: 'x1', name: 'Mine', styleId: 'kenn-v1', aspectRatio: '9:16', style: busyStyle('kenn-v1') }, 'u1');
  await check('another account writing my preset', setDoc(doc(other, 'users', 'u1', 'stylePresets', 'x1'), { ...clean, ...ts }), false);
  await check('compat envelope written by another account', setDoc(doc(other, 'users', 'u1', 'stylePresets', 'x2'), { ...toCompatEnvelope({ ...clean, id: 'x2' }), ...ts }), false);

  // preferences: the old client sent every key (87 for a style built up across styles)
  const busy = busyStyle('riri-v3') as unknown as Record<string, unknown>;
  const untrimmed = { ...sanitizePreferencesForCloud(prefs(busyStyle('riri-v3')), 'u1'), defaultStyle: busy };
  await check(`preferences, untrimmed defaultStyle (${Object.keys(busy).length} keys, old client)`, setDoc(doc(me, 'users', 'u1', 'preferences', 'default'), { ...untrimmed, updatedAt: serverTimestamp() }), !expectOld);
  await env.clearFirestore();
  const trimmed = sanitizePreferencesForCloud(prefs(busyStyle('riri-v3')), 'u1');
  await check(`preferences, fixed client (${Object.keys(trimmed.defaultStyle).length} keys)`, setDoc(doc(me, 'users', 'u1', 'preferences', 'default'), { ...trimmed, updatedAt: serverTimestamp() }), true);

  console.log(`\n${label}:\n${rows.join('\n')}`);
  await env.cleanup();
}

if (OLD_RULES) await run('deployed-rules-40588c6', OLD_RULES, true);
await run('repo-rules', NEW_RULES, false);
assert.ok(true);
console.log('\nrules emulator checks passed');
