/**
 * The Style tab with "Show all settings" on (default) and off: server-rendered ourplaylist v2 panel.
 * Off with picks saved shows only the picked controls (and the switch they sit under); the hidden
 * ones are left out of the page but their values stay in the style.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Ourplaylist2Panel } from './Ourplaylist2Panel';
import { SettingsHost } from './styleControls';
import { PICKER_STORAGE_KEY } from '../utils/settingsPicker';
import { presetDefaults } from '../utils/styleSettings';
import type { LyricStyleConfig } from '../types/studio';

function withStorage<T>(init: Record<string, string>, fn: () => T): T {
  const m = new Map(Object.entries(init));
  const g = globalThis as { localStorage?: unknown };
  const had = g.localStorage;
  g.localStorage = { getItem: (k: string) => (m.has(k) ? m.get(k) : null), setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  try {
    return fn();
  } finally {
    g.localStorage = had;
  }
}

const style = { ...presetDefaults('ourplaylist-v2'), animationStyle: 'ourplaylist-v2', ourplaylist2: { ...(presetDefaults('ourplaylist-v2').ourplaylist2 as object), decoGlow: 0 } } as unknown as LyricStyleConfig;
const render = () =>
  renderToStaticMarkup(
    <SettingsHost scope="ourplaylist-v2">
      <Ourplaylist2Panel style={style} onUpdateStyle={() => undefined} />
    </SettingsHost>
  );
const has = (html: string, label: string) => html.includes(`aria-label="${label}"`);
/** Sections drawn without the hidden attribute. */
const shownSections = (html: string) => [...html.matchAll(/<section([^>]*)>/g)].filter((m) => !/\shidden=""/.test(m[1])).map((m) => /data-section="([^"]+)"/.exec(m[1])?.[1]?.replace(/&amp;/g, '&'));

test('Style tab: "Show all settings" is on the first time and every setting shows', () => {
  const html = withStorage({}, render);
  assert.match(html, /role="switch" aria-checked="true" aria-label="Show all settings"/);
  assert.match(html, />Choose settings</);
  for (const l of ['Line size', 'Word spacing', 'Glow', 'Speed', 'ourplaylist v2 palette', 'Strobe in the mix', 'Line sweep in the mix', 'How often (every N)']) assert.ok(has(html, l), l);
  assert.ok(!has(html, 'Fill style'), 'Fill style was retired in v13 (no longer shown)');
  assert.ok(!html.includes('data-pick-body'), 'no filtering');
  // 2026-12-26: every effect is a row of one Effects picker (thumbnail, switch, gear), so the panel is
  // five sections: colours, text, Effects, Texture & ending, watermark
  assert.deepEqual(shownSections(html).sort(), ['colours:Colours & palette', 'effects:Effects', 'effects:Texture & ending', 'text:Text & font', 'watermark:Watermark']);
});

test('Style tab: off, only the picked settings show (and the switch they sit under)', () => {
  const saved = JSON.stringify({
    showAll: false,
    picked: { 'ourplaylist-v2': ['text:Text & font::Line size', 'effects:Effects::Size', 'colours:Colours & palette::ourplaylist v2 palette'] },
  });
  const html = withStorage({ [PICKER_STORAGE_KEY]: saved }, render);
  assert.match(html, /role="switch" aria-checked="false" aria-label="Show all settings"/);
  for (const l of ['Line size', 'Size', 'ourplaylist v2 palette']) assert.ok(has(html, l), `${l} shows`);
  for (const l of ['Word spacing', 'Glow', 'Speed', 'Fill style', 'Line stays after', 'Hue shift (both)']) assert.ok(!has(html, l), `${l} is hidden`);
  assert.deepEqual(shownSections(html).sort(), ['colours:Colours & palette', 'effects:Effects', 'text:Text & font']);
  assert.match(html, /data-pick-body/);
  assert.match(html, /data-pick-show/);
  // another style's picks do not leak in
  const other = JSON.stringify({ showAll: false, picked: { 'kenn-v1': ['text:Text & font::Line size'] } });
  const html2 = withStorage({ [PICKER_STORAGE_KEY]: other }, render);
  assert.ok(!has(html2, 'Line size'));
  assert.match(html2, /data-testid="settings-picker-empty"/, 'nothing picked: a hint says how to pick');
});

test('Style tab: a section picked whole shows all of it, hints included', () => {
  const saved = JSON.stringify({ showAll: false, picked: { 'ourplaylist-v2': ['effects:Effects::*'] } });
  const html = withStorage({ [PICKER_STORAGE_KEY]: saved }, render);
  assert.deepEqual(shownSections(html), ['effects:Effects']);
  assert.ok(has(html, 'Strobe in the mix') && has(html, 'Speed'));
  const fxs = /<section[^>]*data-section="effects:Effects"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
  assert.ok(!fxs.includes('data-pick-body'), 'whole section: nothing filtered inside');
});
