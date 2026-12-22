/**
 * "Show all settings" / "Choose settings" (Style tab): what shows, and that the choice is remembered.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PICKER_STORAGE_KEY,
  checklistGroups,
  clearPicked,
  isSectionShown,
  isSettingShown,
  pickedCount,
  pickedFor,
  readPickerPrefs,
  setShowAll,
  settingKey,
  togglePicked,
  visibleKeys,
  wholeSectionKey,
  writePickerPrefs,
  type PickItem,
} from './settingsPicker';

function memStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => void m.set(k, v),
    raw: m,
  };
}

let seq = 0;
function item(sectionId: string, label: string, parent: string | null = null, order = 100): PickItem {
  return { key: settingKey(sectionId, label), sectionId, sectionTitle: sectionId.split(':')[1], sectionOrder: order, label, parent, seq: seq++ };
}
function whole(sectionId: string, order = 100): PickItem {
  return { key: wholeSectionKey(sectionId), sectionId, sectionTitle: sectionId.split(':')[1], sectionOrder: order, label: '*', parent: null, seq: seq++, whole: true };
}

// a small Style tab: a switch with settings under it, plain settings, two sections
const STROBE = 'effects:Strobe';
const SYM = 'effects:Bottom symbol';
const COL = 'colours:Colours & palette';
const sw = item(STROBE, 'Strobe', null, 6024);
const speed = item(STROBE, 'Speed', sw.key, 6024);
const burst = item(STROBE, 'Burst length', sw.key, 6024);
const symSw = item(SYM, 'Show the bottom symbol', null, 6030);
const size = item(SYM, 'Size', symSw.key, 6030);
const glow = item(SYM, 'Glow', symSw.key, 6030);
const palette = item(COL, 'ourplaylist v2 palette', null, 4050);
const ITEMS = [sw, speed, burst, whole(STROBE, 6024), symSw, size, glow, whole(SYM, 6030), palette, whole(COL, 4050)];

test('picker: first time it shows every setting (nothing disappears unexpectedly)', () => {
  const p = readPickerPrefs(memStore());
  assert.equal(p.showAll, true);
  assert.deepEqual(p.picked, {});
  // broken / odd saves fall back to show-all too
  for (const raw of ['not json', 'null', '[]', '{"showAll":"no","picked":5}']) {
    const q = readPickerPrefs(memStore({ [PICKER_STORAGE_KEY]: raw }));
    assert.equal(q.showAll, true, raw);
    assert.deepEqual(q.picked, {}, raw);
  }
  // no storage at all (private mode): still show-all, writing does not throw
  assert.equal(readPickerPrefs(null).showAll, true);
  writePickerPrefs({ showAll: false, picked: {} }, null);
  const throwing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  assert.equal(readPickerPrefs(throwing).showAll, true);
  writePickerPrefs({ showAll: false, picked: {} }, throwing);
  // with show-all on, every setting shows whatever is picked
  assert.equal(isSettingShown(glow.key, true, new Set()), true);
  assert.equal(isSectionShown(SYM, true, ITEMS, new Set(), new Set()), true);
});

test('picker: the switch and the picks are remembered (every project), one list per video style', () => {
  const store = memStore();
  let p = readPickerPrefs(store);
  p = setShowAll(p, false);
  p = togglePicked(p, 'ourplaylist-v2', palette.key);
  p = togglePicked(p, 'ourplaylist-v2', size.key);
  p = togglePicked(p, 'kenn-v1', 'text:Text & font::Line size');
  writePickerPrefs(p, store);
  const back = readPickerPrefs(store);
  assert.equal(back.showAll, false);
  assert.deepEqual([...pickedFor(back, 'ourplaylist-v2')].sort(), [palette.key, size.key].sort());
  assert.deepEqual([...pickedFor(back, 'kenn-v1')], ['text:Text & font::Line size']);
  assert.deepEqual([...pickedFor(back, 'primo-v1')], []);
  // untick, explicit on / off, duplicates, clear
  let q = togglePicked(back, 'ourplaylist-v2', size.key);
  assert.deepEqual([...pickedFor(q, 'ourplaylist-v2')], [palette.key]);
  q = togglePicked(q, 'ourplaylist-v2', palette.key, true);
  assert.deepEqual([...pickedFor(q, 'ourplaylist-v2')], [palette.key]);
  q = togglePicked(q, 'ourplaylist-v2', palette.key, false);
  assert.deepEqual([...pickedFor(q, 'ourplaylist-v2')], []);
  q = clearPicked(back, 'ourplaylist-v2');
  assert.deepEqual([...pickedFor(q, 'ourplaylist-v2')], []);
  assert.deepEqual([...pickedFor(q, 'kenn-v1')], ['text:Text & font::Line size'], 'other styles keep their picks');
  // the original is never changed in place
  assert.equal(pickedFor(back, 'ourplaylist-v2').size, 2);
  const dup = readPickerPrefs(memStore({ [PICKER_STORAGE_KEY]: JSON.stringify({ showAll: false, picked: { a: ['x', 'x', 3, ''] } }) }));
  assert.deepEqual(dup.picked.a, ['x']);
});

test('picker: off = only the picked settings, plus the switch each one sits under', () => {
  const picked = new Set([size.key, palette.key]);
  const vis = visibleKeys(ITEMS, picked);
  assert.ok(vis.has(size.key));
  assert.ok(vis.has(palette.key));
  assert.ok(vis.has(symSw.key), 'the bottom-symbol switch shows so Size is reachable');
  assert.ok(!vis.has(glow.key), 'Glow was not picked: hidden (its value still applies)');
  assert.ok(!vis.has(sw.key) && !vis.has(speed.key) && !vis.has(burst.key));
  assert.equal(isSettingShown(glow.key, false, vis), false);
  assert.equal(isSettingShown(size.key, false, vis), true);
  assert.equal(isSectionShown(SYM, false, ITEMS, vis, picked), true);
  assert.equal(isSectionShown(COL, false, ITEMS, vis, picked), true);
  assert.equal(isSectionShown(STROBE, false, ITEMS, vis, picked), false, 'nothing picked in Strobe: the section hides');
  // picking only the switch shows the switch, not everything under it
  const onlySwitch = visibleKeys(ITEMS, new Set([sw.key]));
  assert.ok(onlySwitch.has(sw.key) && !onlySwitch.has(speed.key));
  // nothing picked: nothing shows
  assert.equal(visibleKeys(ITEMS, new Set()).size, 0);
  assert.equal(isSectionShown(COL, false, ITEMS, new Set(), new Set()), false);
});

test('picker: a section picked whole shows all of it', () => {
  const picked = new Set([wholeSectionKey(STROBE)]);
  const vis = visibleKeys(ITEMS, picked);
  for (const it of [sw, speed, burst]) assert.ok(vis.has(it.key), it.label);
  assert.ok(!vis.has(size.key));
  assert.equal(isSectionShown(STROBE, false, ITEMS, vis, picked), true);
  assert.equal(isSectionShown(SYM, false, ITEMS, vis, picked), false);
});

test('picker: before a section has listed its settings (first draw) a pick in it still shows it', () => {
  const picked = new Set([settingKey(SYM, 'Size')]);
  assert.equal(isSectionShown(SYM, false, [], new Set(), picked), true);
  assert.equal(isSectionShown(STROBE, false, [], new Set(), picked), false);
  // once listed, a pick of a setting that is not drawn right now does not keep an empty section
  const gone = new Set([settingKey(STROBE, 'Intensity')]);
  assert.equal(isSectionShown(STROBE, false, ITEMS, visibleKeys(ITEMS, gone), gone), false);
});

test('picker: the checklist is grouped by section in the tab order, settings in the panel order', () => {
  const groups = checklistGroups(ITEMS);
  assert.deepEqual(groups.map((g) => g.title), ['Colours & palette', 'Strobe', 'Bottom symbol']);
  assert.deepEqual(groups[1].items.map((i) => i.label), ['Strobe', 'Speed', 'Burst length']);
  assert.ok(groups.every((g) => g.items.every((i) => !i.whole)), '"Whole section" is its own tick, not a setting');
  // a section with only custom content (no shared controls) is still listed, to be picked whole
  const presets = checklistGroups([whole('presets:Saved style presets', 120)]);
  assert.equal(presets.length, 1);
  assert.equal(presets[0].items.length, 0);
  // a label drawn twice in one section is listed once
  assert.equal(checklistGroups([palette, { ...palette, seq: 999 }])[0].items.length, 1);
  assert.equal(pickedCount(ITEMS, new Set([size.key, wholeSectionKey(STROBE), 'gone::x'])), 2);
});
