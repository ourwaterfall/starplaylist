/**
 * rain lyrics v1 Style tab, server-rendered: every effect row has its own switch and its own gear (two
 * separate buttons) and a preview thumbnail button; the old "Adjust an effect" dropdown is gone; the
 * background swap and watermark style are pickers with previews too; no settings sheet is open at first.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RainLyricsV1Panel } from './RainLyricsV1Panel';
import { SettingsHost } from './styleControls';
import { presetDefaults } from '../utils/styleSettings';
import { RAIN_EFFECTS } from '../utils/rainLyricsV1Style';
import type { LyricStyleConfig } from '../types/studio';

const style = { ...presetDefaults('rain-lyrics-v1' as never), animationStyle: 'rain-lyrics-v1' } as unknown as LyricStyleConfig;
const html = renderToStaticMarkup(
  <SettingsHost scope="rain-lyrics-v1">
    <RainLyricsV1Panel style={style} onUpdateStyle={() => undefined} aspectRatio="9:16" />
  </SettingsHost>
);

test('each effect row: a switch, a gear and a preview, all separate buttons', () => {
  for (const e of RAIN_EFFECTS) {
    const row = new RegExp(`data-testid="rain-mix-row-${e}"[\\s\\S]*?(?=data-testid="rain-mix-row-|$)`).exec(html)?.[0] ?? '';
    assert.ok(row.includes(`data-testid="rain-mix-toggle-${e}"`) && /role="switch"/.test(row), `${e} switch`);
    assert.ok(row.includes(`data-testid="rain-mix-gear-${e}"`) && /aria-expanded="false"/.test(row), `${e} gear`);
    assert.ok(row.includes(`data-testid="rain-mix-preview-${e}"`), `${e} preview`);
  }
});

test('no settings open at first, no "Adjust an effect" dropdown', () => {
  assert.ok(!html.includes('Adjust an effect'));
  assert.ok(!html.includes('data-testid="rain-mix-settings-'));
});

test('background swap and watermark style are pickers with previews', () => {
  for (const m of ['word', 'line', 'off']) assert.ok(html.includes(`data-testid="rain-swap-preview-${m}"`), m);
  for (const m of ['v1', 'v2', 'v3']) {
    assert.ok(html.includes(`data-testid="rain-wm-preview-${m}"`), m);
    assert.ok(html.includes(`data-testid="rain-wm-gear-${m}"`), m);
  }
  // the picked watermark style's settings stay mounted (hidden) so settings search still finds them
  assert.match(html, /data-testid="rain-wm-settings-v1"[^>]*hidden=""|hidden=""[^>]*data-testid="rain-wm-settings-v1"/);
});
