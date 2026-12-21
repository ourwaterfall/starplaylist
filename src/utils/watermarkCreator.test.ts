import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMATION_STYLES } from '../data/presets';
import { FAMILY_CREATORS, STYLE_FAMILIES, familyCreator } from '../data/styleLibrary';
import type { CommunityPreset } from '../types/studio';
import { communityStyleWithCreator, communityToSavedPreset, sanitizeCommunityPresetForCloud } from './communityPresets';
import { evxSettings } from './evxStyle';
import { kennSettings, kennWatermarkOn } from './kennStyle';
import { natlusSettings } from './natlusStyle';
import { ourplaylist2Settings } from './ourplaylist2Style';
import { primoLayout, primoSettings } from './primoStyle';
import { riri3Settings } from './riri3Style';
import { normalizeProjectStyles, presetDefaults } from './styleSettings';
import { thunder1Layout, thunder1Settings } from './thunder1Style';
import { thunder2Settings } from './thunder2Style';
import {
  creatorHandle,
  ownerHandle,
  resolveWatermarkText,
  sharedWatermarkText,
  withResolvedWatermark,
} from './watermarkCreator';

test('every style has a creator handle, from its family', () => {
  for (const p of ANIMATION_STYLES) {
    const h = familyCreator(p.id);
    assert.ok(h.startsWith('@'), `${p.id} has no creator handle`);
  }
  for (const f of STYLE_FAMILIES) assert.equal(f.creator, FAMILY_CREATORS[f.id]);
  assert.equal(familyCreator('evxlyrics-v1'), '@evxlyrics');
  assert.equal(familyCreator('natlusmd-v1'), '@natlusmd');
  assert.equal(familyCreator('kenn-v1'), '@Ken lyrics');
  assert.equal(familyCreator('kinetic-flip'), '@primo');
  assert.equal(familyCreator('primo-v1'), '@primo');
  assert.equal(familyCreator('thunderclouds-v2'), '@thunderclouds');
  assert.equal(familyCreator('ourplaylist-v1'), '@ourplaylist');
  assert.equal(familyCreator('ilham-v2'), '@ilham');
  assert.equal(familyCreator('riri-v3'), '@riri');
});

test('blank -> creator, typed -> typed (trimmed), community owner beats the family creator', () => {
  const evx = { animationStyle: 'evxlyrics-v1' as const };
  for (const blank of ['', '   ', undefined, null]) assert.equal(resolveWatermarkText(blank, evx), '@evxlyrics');
  assert.equal(resolveWatermarkText('  @me  ', evx), '@me');
  const fromOwner = { animationStyle: 'evxlyrics-v1' as const, watermarkCreator: '@juju' };
  assert.equal(creatorHandle(fromOwner), '@juju');
  assert.equal(resolveWatermarkText('', fromOwner), '@juju');
  assert.equal(resolveWatermarkText('@mine', fromOwner), '@mine', 'typed text still wins');
  assert.equal(creatorHandle({ animationStyle: 'riri-v1', watermarkCreator: '   ' }), '@riri');
});

test('owner handle from a display name', () => {
  assert.equal(ownerHandle('Juju'), '@juju');
  assert.equal(ownerHandle('Juju Smith'), '@jujusmith');
  assert.equal(ownerHandle('@Night.Drive_'), '@night.drive');
  assert.equal(ownerHandle('Zoë!'), '@zoe');
  assert.equal(ownerHandle(''), '');
  assert.equal(ownerHandle('  !!  '), '');
  assert.equal(ownerHandle(undefined), '');
});

test('shared watermark (classic / ilham / riri v1 / v2 / ourplaylist v1): blank draws the creator, Off hides it', () => {
  for (const id of ['kinetic-flip', 'editorial', 'boxed-narrow', 'ilham-v1', 'ilham-v1-glow', 'ilham-v2', 'riri-v1', 'riri-v2', 'ourplaylist-v1'] as const) {
    const d = presetDefaults(id);
    assert.equal(d.watermarkText, '', `${id}: the text box stays blank by default`);
    assert.notEqual(d.watermarkMode, 'off', `${id}: watermark on by default`);
    assert.equal(sharedWatermarkText(d), familyCreator(id));
    assert.equal(sharedWatermarkText({ ...d, watermarkText: '@typed' }), '@typed');
    assert.equal(sharedWatermarkText({ ...d, watermarkMode: 'off' }), '', `${id}: Show watermark off`);
  }
});

test('own-panel styles: blank draws the creator, typed wins, Show watermark off hides it', () => {
  const cases = [
    ['evxlyrics-v1', (s: ReturnType<typeof presetDefaults>) => evxSettings(s), 'evx'],
    ['natlusmd-v1', (s: ReturnType<typeof presetDefaults>) => natlusSettings(s), 'natlus'],
    ['primo-v1', (s: ReturnType<typeof presetDefaults>) => primoSettings(s), 'primo'],
    ['thunderclouds-v1', (s: ReturnType<typeof presetDefaults>) => thunder1Settings(s), 'thunder1'],
    ['thunderclouds-v2', (s: ReturnType<typeof presetDefaults>) => thunder2Settings(s), 'thunder2'],
    ['riri-v3', (s: ReturnType<typeof presetDefaults>) => riri3Settings(s), 'riri3'],
    ['ourplaylist-v2', (s: ReturnType<typeof presetDefaults>) => ourplaylist2Settings(s), 'ourplaylist2'],
  ] as const;
  for (const [id, read, key] of cases) {
    const d = presetDefaults(id);
    const s = read(d) as { wmText: string; wmShow: boolean };
    assert.equal(s.wmText, '', `${id}: box blank by default`);
    assert.equal(s.wmShow, true, `${id}: shown by default`);
    assert.equal(withResolvedWatermark(s, d).wmText, familyCreator(id), `${id}: draws the creator`);
    const typed = read({ ...d, [key]: { ...(d as unknown as Record<string, object>)[key], wmText: '@me' } }) as typeof s;
    assert.equal(typed.wmText, '@me', `${id}: typed text kept through the settings parser (saved like any setting)`);
    assert.equal(withResolvedWatermark(typed, d).wmText, '@me');
    const hidden = read({ ...d, [key]: { ...(d as unknown as Record<string, object>)[key], wmShow: false } }) as typeof s;
    assert.equal(hidden.wmShow, false, `${id}: Show watermark off is saved`);
    assert.equal(withResolvedWatermark(hidden, d).wmText, '', `${id}: hidden draws nothing`);
  }
  // kenn: its existing Watermark shows: Off
  const k = presetDefaults('kenn-v1');
  const ks = withResolvedWatermark(kennSettings(k), k);
  assert.equal(ks.wmText, '@Ken lyrics');
  assert.equal(kennWatermarkOn(withResolvedWatermark(kennSettings({ kenn: { wmMode: 'off' } }), k), null), false);
});

test('CD styles lay out with the creator handle under the case (preview == export use the same resolved settings)', () => {
  const p = presetDefaults('primo-v1');
  const blankRaw = primoLayout(1080, 1350, primoSettings(p));
  const resolved = primoLayout(1080, 1350, withResolvedWatermark(primoSettings(p), p));
  const typed = primoLayout(1080, 1350, primoSettings({ primo: { ...primoSettings(p), wmText: '@x' } }));
  assert.deepEqual(resolved, typed, 'the creator handle gets the same room as a typed one');
  assert.ok(blankRaw);
  const t = presetDefaults('thunderclouds-v1');
  assert.deepEqual(
    thunder1Layout(1080, 1350, withResolvedWatermark(thunder1Settings(t), t)),
    thunder1Layout(1080, 1350, thunder1Settings({ thunder1: { ...thunder1Settings(t), wmText: '@x' } }))
  );
});

test('old saves that stored an empty watermark read as unset (creator handle)', () => {
  const proj = normalizeProjectStyles({ style: { ...presetDefaults('ilham-v1'), watermarkText: '' }, styleSettings: {} });
  assert.equal(sharedWatermarkText(proj.style), '@ilham');
  const evx = { ...presetDefaults('evxlyrics-v1'), evx: { wmText: '' } };
  assert.equal(withResolvedWatermark(evxSettings(evx), evx).wmText, '@evxlyrics');
});

test('community presets: the uploader becomes the creator; a copy keeps them; uploads stay within the key cap', () => {
  const cp: CommunityPreset = {
    id: 'cp_x',
    ownerId: 'uidA',
    ownerName: 'Juju Smith',
    name: 'Night',
    styleId: 'evxlyrics-v1',
    aspectRatio: '16:9',
    style: { ...presetDefaults('evxlyrics-v1') },
    createdAt: 1,
    updatedAt: 1,
  };
  const used = communityStyleWithCreator(cp);
  assert.equal(used.watermarkCreator, '@jujusmith');
  assert.equal(withResolvedWatermark(evxSettings(used), used).wmText, '@jujusmith');
  // a typed handle on the preset still wins
  const typed = communityStyleWithCreator({ ...cp, style: { ...cp.style, evx: { wmText: '@typed' } } });
  assert.equal(withResolvedWatermark(evxSettings(typed), typed).wmText, '@typed');
  // no usable owner name: family creator
  const anon = communityStyleWithCreator({ ...cp, ownerName: undefined });
  assert.equal(anon.watermarkCreator, undefined);
  assert.equal(withResolvedWatermark(evxSettings(anon), anon).wmText, '@evxlyrics');
  // Save a copy keeps the uploader as creator
  const copy = communityToSavedPreset(cp, 'uidB', 'Someone Else', 2);
  assert.equal(copy.style.watermarkCreator, '@jujusmith');
  // shared watermark styles too
  const riri = communityStyleWithCreator({ ...cp, styleId: 'riri-v1', style: presetDefaults('riri-v1') });
  assert.equal(sharedWatermarkText(riri), '@jujusmith');
  // the Firestore style map stays within 80 keys with the creator on it, for every style
  for (const p of ANIMATION_STYLES) {
    const style = communityStyleWithCreator({ ...cp, styleId: p.id, style: presetDefaults(p.id) });
    const up = sanitizeCommunityPresetForCloud({ id: 'p1', name: 'x', styleId: p.id, aspectRatio: '16:9', style }, 'uidA', { ownerName: 'Juju' });
    assert.ok(Object.keys(up.style).length <= 80, `${p.id}: ${Object.keys(up.style).length} keys`);
    assert.equal(up.style.watermarkCreator, '@jujusmith', `${p.id}: creator survives the cloud cleanup`);
  }
});
