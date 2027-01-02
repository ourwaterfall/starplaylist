/**
 * ourplaylist v2 Style tab, server-rendered (2026-12-26): every effect (the v20 Line sweep, Text
 * spacing, Font changer (Random font until v22), Fade in text and the older ones) is a row of the shared EffectPicker with its
 * own preview thumbnail, on / off switch and gear; no settings sheet is open at first; new projects
 * show Line sweep + Text spacing on, an old save shows them off.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { OP2_EFFECT_ORDER, Ourplaylist2Panel } from './Ourplaylist2Panel';
import { SettingsHost } from './styleControls';
import { presetDefaults } from '../utils/styleSettings';
import { OP2_ELEGANT_FONTS } from '../utils/op2TextFx';
import type { LyricStyleConfig } from '../types/studio';

const render = (op2: Record<string, unknown>) =>
  renderToStaticMarkup(
    <SettingsHost scope="ourplaylist-v2">
      <Ourplaylist2Panel style={{ ...presetDefaults('ourplaylist-v2'), animationStyle: 'ourplaylist-v2', ourplaylist2: op2 } as unknown as LyricStyleConfig} onUpdateStyle={() => undefined} aspectRatio="9:16" />
    </SettingsHost>
  );
const rowOf = (html: string, id: string) => new RegExp(`data-testid="op2-fx-row-${id}"[\\s\\S]*?(?=data-testid="op2-fx-row-|$)`).exec(html)?.[0] ?? '';

test('every effect row: a preview thumbnail, a switch and a gear, all separate buttons; none open at first', () => {
  const html = render(presetDefaults('ourplaylist-v2').ourplaylist2 as Record<string, unknown>);
  assert.deepEqual(OP2_EFFECT_ORDER.slice(0, 4), ['sweep', 'spacing', 'font', 'fade']);
  assert.equal(new Set(OP2_EFFECT_ORDER).size, OP2_EFFECT_ORDER.length);
  for (const id of OP2_EFFECT_ORDER) {
    const row = rowOf(html, id);
    assert.ok(row.includes(`data-testid="op2-fx-toggle-${id}"`) && /role="switch"/.test(row), `${id} switch`);
    assert.ok(row.includes(`data-testid="op2-fx-gear-${id}"`) && /aria-expanded="false"/.test(row), `${id} gear`);
    assert.ok(row.includes(`data-testid="op2-fx-preview-${id}"`), `${id} preview`);
    // settings stay mounted (hidden) so settings search finds them
    assert.match(row, new RegExp(`data-testid="op2-fx-settings-${id}"[^>]*hidden=""|hidden=""[^>]*data-testid="op2-fx-settings-${id}"`), `${id} settings hidden`);
  }
  // the old one-section-per-effect layout is gone
  for (const old of ['op2-liq2"', 'op2-strobe"', 'op2-script"', 'op2-star"']) assert.ok(!html.includes(`data-testid="${old}`), old);
});

test('new project: Line sweep and Text spacing on; an old save: off (keeps its look)', () => {
  const fresh = render(presetDefaults('ourplaylist-v2').ourplaylist2 as Record<string, unknown>);
  assert.match(rowOf(fresh, 'sweep'), /data-on="1"/);
  assert.match(rowOf(fresh, 'spacing'), /data-on="1"/);
  assert.match(rowOf(fresh, 'font'), /data-on="0"/);
  assert.match(rowOf(fresh, 'fade'), /data-on="0"/);
  const old = render({ v: 19 });
  assert.match(rowOf(old, 'sweep'), /data-on="0"/);
  assert.match(rowOf(old, 'spacing'), /data-on="0"/);
});

test('settings: essentials + a closed Advanced group; Font changer (v22) lists the shared 19 faces (Primo v2) as checkboxes', () => {
  // 2026-12-31 old ids migrate onto the shared list (italianno → Mickten, playfair stays)
  const html = render({ v: 20, fontRandOn: true, fontRandList: ['italianno', 'playfair'] });
  for (const id of ['sweep', 'spacing', 'font', 'fade']) assert.ok(html.includes(`data-testid="op2-${id}-advanced"`), `${id} advanced`);
  // v23: the sweep's target and every-N are the shared pattern picker (Applies to / Pattern)
  assert.ok(html.includes('data-testid="op2-sweep-pattern-kind"') && html.includes('aria-label="Sweep pattern: pattern"'));
  // the searchable list of the one shared 19 faces grouped Sans / Serif / Script / Display / Mono, a count, Select all / None, Only this
  const list = /data-testid="op2-font-list"[\s\S]*?Pick from the selected faces/.exec(html)?.[0] ?? '';
  assert.ok(html.includes('aria-label="Search fonts"'));
  assert.ok(/data-testid="op2-font-count"[^>]*>2<!-- --> selected/.test(html) || html.includes('>2 selected<'), 'count');
  for (const g of ['Sans', 'Serif', 'Script', 'Display', 'Mono']) assert.ok(list.includes(`<span>${g}</span>`), g);
  assert.equal((list.match(/>Only this</g) ?? []).length, OP2_ELEGANT_FONTS.length);
  for (const f of OP2_ELEGANT_FONTS) assert.ok(list.includes(`aria-label="${f.label}"`), f.label);
  assert.equal((list.match(/type="checkbox"/g) ?? []).length, OP2_ELEGANT_FONTS.length);
  assert.equal((list.match(/checked=""/g) ?? []).length, 2);
  for (const label of ['Mickten', 'Berkshire Swash', 'Coolvetica Rg']) assert.ok(list.includes(`aria-label="${label}"`), label);
});

test('v22: the row is called Font changer (not Random font); letter case is a dropdown for normal lines, big words and the changed faces', () => {
  const html = render({ v: 22, fontRandOn: true });
  const row = rowOf(html, 'font');
  assert.ok(row.includes('Font changer'), 'renamed row');
  assert.ok(!row.includes('Random font'), 'the old name is gone');
  // three independent letter-case dropdowns
  for (const [id, label] of [
    ['op2-line-case', 'Normal words letter case'],
    ['op2-big-case', 'Big words letter case'],
    ['op2-font-case', 'Letter case (these faces)'],
  ]) {
    assert.ok(row.includes(`data-testid="${id}"`) || html.includes(`data-testid="${id}"`), id);
    assert.ok(html.includes(`aria-label="${label}"`), label);
  }
  const opts = (id: string) => new RegExp(`data-testid="${id}"[\\s\\S]*?</select>`).exec(html)?.[0] ?? '';
  for (const l of ['ALL UPPERCASE', 'all lowercase', 'Title Case', 'Sentence case', 'As typed']) {
    assert.ok(opts('op2-line-case').includes(`>${l}</option>`), `normal: ${l}`);
    assert.ok(opts('op2-big-case').includes(`>${l}</option>`), `big: ${l}`);
  }
  // the changed faces write one word, so Title Case is labelled First letter capital there
  for (const l of ['ALL UPPERCASE', 'all lowercase', 'First letter capital', 'Sentence case', 'As typed']) {
    assert.ok(opts('op2-font-case').includes(`>${l}</option>`), `changed faces: ${l}`);
  }
  assert.ok(opts('op2-font-case').includes('>Same as big words</option>'));
  assert.ok(opts('op2-big-case').includes('>Same as normal lines</option>'));
  // the old Big words in CAPITALS switch is gone (its value now lives in the case dropdown)
  assert.ok(!row.includes('Big words in CAPITALS'));
  // the font picker now offers Two faces
  assert.ok(html.includes('>Two faces</button>'));
});

test('v22 Two faces: Face A / Face B dropdowns (Mickten, Coolvetica Rg by default), Starts with, instead of the list', () => {
  const html = render({ v: 22, fontRandOn: true, fontRandPick: 'alternate' });
  const alt = /data-testid="op2-font-alt"[\s\S]*?Two faces/.exec(html)?.[0] ?? '';
  assert.ok(html.includes('data-testid="op2-font-alt"'));
  assert.ok(!html.includes('data-testid="op2-font-list"'), 'the face list is hidden while Two faces is picked');
  assert.ok(html.includes('aria-label="Face A"') && html.includes('aria-label="Face B"'));
  assert.ok(html.includes('data-testid="op2-font-alt-a"') && html.includes('data-testid="op2-font-alt-b"'));
  for (const label of ['Mickten', 'Berkshire Swash', 'Coolvetica Rg']) assert.ok(alt.includes(`>${label}</option>`), label);
  // the default faces: Face A Mickten, Face B Coolvetica Rg
  assert.match(html, /data-testid="op2-font-alt-a"[^>]*>(?:(?!<\/select>)[\s\S])*?<option value="mickten" selected=""/);
  assert.match(html, /data-testid="op2-font-alt-b"[^>]*>(?:(?!<\/select>)[\s\S])*?<option value="coolvetica" selected=""/);
  assert.ok(html.includes('aria-label="Starts with"') && html.includes('>Face A</button>') && html.includes('>Face B</button>'));
  // v22b: each face has its own letter case dropdown; defaults Face A First letter capital, Face B all lowercase
  assert.ok(html.includes('aria-label="Face A letter case"') && html.includes('aria-label="Face B letter case"'));
  assert.ok(html.includes('data-testid="op2-font-alt-a-case"') && html.includes('data-testid="op2-font-alt-b-case"'));
  for (const l of ['First letter capital', 'ALL UPPERCASE', 'all lowercase', 'As typed', 'Same as “Letter case (these faces)”']) {
    assert.ok(alt.includes(`>${l}</option>`), `face case: ${l}`);
  }
  assert.match(html, /data-testid="op2-font-alt-a-case"[^>]*>(?:(?!<\/select>)[\s\S])*?<option value="title" selected=""/);
  assert.match(html, /data-testid="op2-font-alt-b-case"[^>]*>(?:(?!<\/select>)[\s\S])*?<option value="lower" selected=""/);
  // both faces can be changed on their own
  const cased = render({ v: 22, fontRandOn: true, fontRandPick: 'alternate', fontRandAltACase: 'upper', fontRandAltBCase: 'title' });
  assert.match(cased, /data-testid="op2-font-alt-a-case"[^>]*>(?:(?!<\/select>)[\s\S])*?<option value="upper" selected=""/);
  assert.match(cased, /data-testid="op2-font-alt-b-case"[^>]*>(?:(?!<\/select>)[\s\S])*?<option value="title" selected=""/);
  // a saved custom pair shows as chosen
  const custom = render({ v: 22, fontRandOn: true, fontRandPick: 'alternate', fontRandAltA: 'bebas-neue', fontRandAltB: 'berkshireswash', fontRandAltStart: 'b' });
  assert.match(custom, /data-testid="op2-font-alt-a"[^>]*>(?:(?!<\/select>)[\s\S])*?<option value="bebas-neue" selected=""/);
  assert.match(custom, /data-testid="op2-font-alt-b"[^>]*>(?:(?!<\/select>)[\s\S])*?<option value="berkshireswash" selected=""/);
  assert.match(custom, /aria-label="Starts with"[\s\S]*?<button[^>]*aria-checked="true"[^>]*>Face B<\/button>/);
});

test('v22c Two faces: every big word alternates, so Use on / Every Nth big word are hidden (kept for Random and In turn)', () => {
  const alt = render({ v: 22, fontRandOn: true, fontRandPick: 'alternate' });
  assert.ok(!alt.includes('aria-label="Use on"'), 'no Use on picker in Two faces');
  assert.ok(!alt.includes('Every Nth big word'), 'no Every N slider in Two faces');
  assert.ok(alt.includes('the “Use on” / “Every N” choices apply to Random and In turn'), 'note explains every big word alternates');
  for (const pick of ['random', 'cycle'] as const) {
    const other = render({ v: 22, fontRandOn: true, fontRandPick: pick });
    assert.ok(other.includes('aria-label="Use on"'), `Use on shown for ${pick}`);
    assert.ok(!other.includes('data-testid="op2-font-alt"'), `alt block hidden for ${pick}`);
  }
});

test('v22d Two faces: Face A size and Face B size sliders beside each face (60 - 140 %, 100 % by default); the shared Font size is for Random / In turn', () => {
  const alt = render({ v: 22, fontRandOn: true, fontRandPick: 'alternate' });
  const block = /data-testid="op2-font-alt"[\s\S]*?Two faces/.exec(alt)?.[0] ?? '';
  for (const label of ['Face A size', 'Face B size']) {
    assert.ok(block.includes(`aria-label="${label}"`), `${label} slider in the Two faces block`);
  }
  // both default to 100 %, range 60 - 140 %, step 5 %
  for (const label of ['Face A size', 'Face B size']) {
    const slider = new RegExp(`<input[^>]*aria-label="${label}"[^>]*>`).exec(block)?.[0] ?? '';
    assert.ok(/min="60"/.test(slider) && /max="140"/.test(slider) && /step="5"/.test(slider), `${label} range: ${slider}`);
    assert.ok(/value="100"/.test(slider), `${label} default: ${slider}`);
  }
  // each face's own size: a saved pair shows as chosen
  const sized = render({ v: 22, fontRandOn: true, fontRandPick: 'alternate', fontRandAltASize: 130, fontRandAltBSize: 70 });
  assert.match(sized, /<input[^>]*aria-label="Face A size"[^>]*value="130"/);
  assert.match(sized, /<input[^>]*aria-label="Face B size"[^>]*value="70"/);
  // the shared Font size slider (Advanced) is hidden in Two faces, and shown for Random / In turn
  assert.ok(!alt.includes('aria-label="Font size"'), 'shared Font size hidden in Two faces');
  for (const pick of ['random', 'cycle'] as const) {
    const other = render({ v: 22, fontRandOn: true, fontRandPick: pick });
    assert.ok(other.includes('aria-label="Font size"'), `shared Font size shown for ${pick}`);
    assert.ok(!other.includes('aria-label="Face A size"') && !other.includes('aria-label="Face B size"'), `face sizes hidden for ${pick}`);
  }
});

test('v23: the four reference-video effects are rows of their own (Ghost big word, Circle iris, Big-word zoom burst, Band backdrop) with a pattern picker each, all off by default', () => {
  const html = render({ v: 22 });
  assert.deepEqual(OP2_EFFECT_ORDER.slice(3, 8), ['fade', 'ghost', 'iris', 'zoom', 'band']);
  for (const [id, label] of [
    ['ghost', 'Ghost big word'],
    ['iris', 'Circle iris'],
    ['zoom', 'Big-word zoom burst'],
    ['band', 'Band backdrop'],
  ]) {
    const row = rowOf(html, id);
    assert.ok(row.includes(label), `${id} label`);
    assert.match(row, /data-on="0"/, `${id} off by default`);
    assert.ok(row.includes(`data-testid="op2-${id}-pattern"`), `${id} pattern picker`);
  }
  // the pattern picker: Applies to (Normal words / Big words / Both) + Pattern (Every / First / Last / Every Nth / Picked)
  const sweep = rowOf(html, 'sweep');
  const kind = /data-testid="op2-sweep-pattern-kind"[\s\S]*?<\/select>/.exec(sweep)?.[0] ?? '';
  for (const l of ['Normal words', 'Big words', 'Both']) assert.ok(kind.includes(`>${l}</option>`), `sweep applies to: ${l}`);
  const pick = /data-testid="op2-sweep-pattern-pick"[\s\S]*?<\/select>/.exec(sweep)?.[0] ?? '';
  for (const l of ['Every word', 'First word', 'Last word', 'Every Nth word', 'Picked words']) assert.ok(pick.includes(`>${l}</option>`), `sweep pattern: ${l}`);
  // line-level effects count lines of the song, not words
  const fade = rowOf(html, 'fade');
  const fadePick = /data-testid="op2-fade-pattern-pick"[\s\S]*?<\/select>/.exec(fade)?.[0] ?? '';
  for (const l of ['Every line', 'First line', 'Last line', 'Every Nth line', 'Picked lines']) assert.ok(fadePick.includes(`>${l}</option>`), `fade pattern: ${l}`);
  // the picked list box appears when Picked is chosen and reads the saved numbers
  const picked = render({ v: 22, ghostOn: true, ghostPattern: { kind: 'normal', pick: 'picked', every: 2, picked: [1, 3, 4, 5] } });
  const g = rowOf(picked, 'ghost');
  assert.ok(g.includes('data-testid="op2-ghost-pattern-list"'), 'picked list box');
  assert.ok(g.includes('value="1, 3-5"'), 'the list reads 1, 3-5');
  // zoom bursts only ever take big words: no Applies to dropdown; spacing takes both
  const zoom = rowOf(html, 'zoom');
  assert.ok(zoom.includes('data-testid="op2-zoom-pattern-pick"') && !zoom.includes('data-testid="op2-zoom-pattern-kind"'), 'zoom: big words only');
  const spacing = rowOf(html, 'spacing');
  assert.ok(spacing.includes('data-testid="op2-spacing-pattern-kind"') && spacing.includes('data-testid="op2-spacing-pattern-pick"'), 'spacing: both');
  // ghost only ever takes normal words: no Applies to dropdown
  const ghost = rowOf(html, 'ghost');
  assert.ok(ghost.includes('data-testid="op2-ghost-pattern-pick"') && !ghost.includes('data-testid="op2-ghost-pattern-kind"'), 'ghost: normal words only');
});
