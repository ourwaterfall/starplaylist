/**
 * Text size alternator row (2026-12-29), server-rendered: ourplaylist v2 lists it as an effect row
 * (switch, gear, preview), off by default, its gear shows Big size and a closed Advanced group with the
 * rest of the settings; switched on in the save, the row shows on.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { OP2_EFFECT_ORDER, Ourplaylist2Panel } from './Ourplaylist2Panel';
import { SizeAltControls } from './SizeAltControls';
import { SettingsHost } from './styleControls';
import { presetDefaults } from '../utils/styleSettings';
import { SIZE_ALT_CTLS, sizeAltSettings } from '../utils/sizeAlternator';
import type { LyricStyleConfig } from '../types/studio';

const render = (op2: Record<string, unknown>) =>
  renderToStaticMarkup(
    <SettingsHost scope="ourplaylist-v2">
      <Ourplaylist2Panel style={{ ...presetDefaults('ourplaylist-v2'), animationStyle: 'ourplaylist-v2', ourplaylist2: op2 } as unknown as LyricStyleConfig} onUpdateStyle={() => undefined} aspectRatio="9:16" />
    </SettingsHost>
  );
const rowOf = (html: string, id: string) => new RegExp(`data-testid="op2-fx-row-${id}"[\\s\\S]*?(?=data-testid="op2-fx-row-|$)`).exec(html)?.[0] ?? '';

test('ourplaylist v2: Text size alternator row, off by default, gear with Big size + closed Advanced', () => {
  assert.ok(OP2_EFFECT_ORDER.includes('sizeAlt'));
  const base = presetDefaults('ourplaylist-v2').ourplaylist2 as Record<string, unknown>;
  const row = rowOf(render(base), 'sizeAlt');
  assert.match(row, /Text size alternator/);
  assert.match(row, /data-on="0"/);
  assert.ok(row.includes('data-testid="op2-fx-toggle-sizeAlt"') && row.includes('data-testid="op2-fx-gear-sizeAlt"') && row.includes('data-testid="op2-fx-preview-sizeAlt"'));
  assert.match(row, /data-testid="op2-sizealt-advanced"/);
  for (const c of SIZE_ALT_CTLS) assert.ok(row.includes(c.label), c.label);
  assert.match(rowOf(render({ ...base, sizeAlt: { on: true } }), 'sizeAlt'), /data-on="1"/);
});

test('SizeAltControls: Advanced closed at first, reset button inside it', () => {
  const html = renderToStaticMarkup(<SizeAltControls value={sizeAltSettings({ on: true })} onChange={() => undefined} />);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /Reset Text size alternator settings/);
  assert.match(html, /Big size/);
  // Apply to: Normal words / Big words, outside Advanced, Normal words picked by default
  assert.match(html, /Apply to/);
  assert.match(html, /Normal words/);
  assert.match(html, /Big words/);
  assert.ok(html.indexOf('Apply to') < html.indexOf('op2-sizealt-advanced'));
});
