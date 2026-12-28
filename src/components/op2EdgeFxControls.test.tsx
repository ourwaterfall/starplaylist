/**
 * ourplaylist v2 Style tab: the Star border and Electric rows (2026-12-27): each is an effect row with
 * a preview, an on / off switch and a gear; its settings open with an "Apply to" multi-select (Text,
 * Watermark, Bottom symbol, Corner symbols), the essentials and a closed Advanced group; every one of
 * the effects' settings has a control.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { OP2_EFFECT_ORDER, Ourplaylist2Panel } from './Ourplaylist2Panel';
import { SettingsHost } from './styleControls';
import { presetDefaults } from '../utils/styleSettings';
import { ELECTRIC_DEFAULTS, FIRE_DEFAULTS, STAR_BORDER_DEFAULTS } from '../utils/op2EdgeFx';
import type { LyricStyleConfig } from '../types/studio';

const render = (op2: Record<string, unknown>) =>
  renderToStaticMarkup(
    <SettingsHost scope="ourplaylist-v2">
      <Ourplaylist2Panel style={{ ...presetDefaults('ourplaylist-v2'), animationStyle: 'ourplaylist-v2', ourplaylist2: op2 } as unknown as LyricStyleConfig} onUpdateStyle={() => undefined} aspectRatio="9:16" />
    </SettingsHost>
  );
const rowOf = (html: string, id: string) => new RegExp(`data-testid="op2-fx-row-${id}"[\\s\\S]*?(?=data-testid="op2-fx-row-|$)`).exec(html)?.[0] ?? '';

test('Star border and Electric are effect rows (preview, switch, gear), off for a new project', () => {
  assert.ok(OP2_EFFECT_ORDER.includes('starBorder') && OP2_EFFECT_ORDER.includes('electric'));
  const html = render(presetDefaults('ourplaylist-v2').ourplaylist2 as Record<string, unknown>);
  for (const id of ['starBorder', 'electric']) {
    const row = rowOf(html, id);
    assert.ok(row.includes(`data-testid="op2-fx-toggle-${id}"`) && /role="switch"/.test(row), `${id} switch`);
    assert.ok(row.includes(`data-testid="op2-fx-gear-${id}"`), `${id} gear`);
    assert.ok(row.includes(`data-testid="op2-fx-preview-${id}"`), `${id} preview`);
    assert.match(row, /data-on="0"/);
  }
  const on = render({ v: 21, starBorder: { on: true }, electric: { on: true } });
  assert.match(rowOf(on, 'starBorder'), /data-on="1"/);
  assert.match(rowOf(on, 'electric'), /data-on="1"/);
});

test('settings: Apply to (4 elements, any mix), essentials, a closed Advanced group', () => {
  const html = render({ v: 21, starBorder: { on: true, targets: ['text', 'corners'] }, electric: { on: true, targets: ['watermark', 'symbol'] } });
  for (const [id, picked] of [['op2-sb-targets', ['text', 'corners']], ['op2-el-targets', ['watermark', 'symbol']]] as const) {
    for (const t of ['text', 'watermark', 'symbol', 'corners']) {
      const chip = new RegExp(`<button[^>]*aria-pressed="(true|false)"[^>]*data-testid="${id}-${t}"`).exec(html);
      assert.ok(chip, `${id} ${t}`);
      assert.equal(chip![1], (picked as readonly string[]).includes(t) ? 'true' : 'false', `${id} ${t} pressed`);
    }
  }
  for (const label of ['Text', 'Watermark', 'Bottom symbol', 'Corner symbols']) assert.ok(html.includes(label), label);
  assert.match(html, /data-testid="op2-sb-advanced"[\s\S]*?aria-expanded="false"/);
  assert.match(html, /data-testid="op2-el-advanced"[\s\S]*?aria-expanded="false"/);
  for (const l of ['Lap time', 'Trail length', 'Stars', 'Star glow', 'Star colour', 'Electric intensity', 'Electric glow', 'Electric speed', 'Strands', 'Electric colour', 'Bend', 'Crackle', 'Arcs', 'Flicker', 'Inside fill', 'Star border animation', 'Electric reacts']) assert.ok(html.includes(`aria-label="${l}"`) || html.includes(`>${l}<`), l);
});

test('every Star border / Electric setting has a control that writes it', () => {
  const src = readFileSync(new URL('./Op2EdgeFxControls.tsx', import.meta.url), 'utf8') + readFileSync(new URL('./Ourplaylist2Panel.tsx', import.meta.url), 'utf8');
  const writes = (k: string) => new RegExp(`set\\(\\{ ${k}[ ,}:]|\\b${k}: [^,}]+ \\}\\)|\\.\\.\\.s\\.(starBorder|electric|fire), ${k}:`).test(src);
  const missing = [...Object.keys(STAR_BORDER_DEFAULTS).map((k) => `starBorder.${k}`), ...Object.keys(ELECTRIC_DEFAULTS).map((k) => `electric.${k}`), ...Object.keys(FIRE_DEFAULTS).map((k) => `fire.${k}`)].filter((k) => !writes(k.split('.')[1]));
  assert.deepEqual(missing, []);
});

test('Colour: Match invert colours (default) / Custom colours / Custom, inverted with screen; pickers only for custom; no Theme', () => {
  const html = render({ v: 21, starBorder: { on: true }, electric: { on: true } });
  for (const l of ['Match invert colours', 'Custom colours', 'Custom, inverted with screen']) assert.ok(html.includes(l), l);
  assert.ok(!html.includes('Own star colour') && !html.includes('Core colour') && !html.includes('Glow colour'), 'no pickers in match mode');
  assert.ok(!/aria-label="(Star border|Electric) theme"/.test(html), 'Theme setting removed');
  const custom = render({ v: 21, starBorder: { on: true, colors: 'custom' }, electric: { on: true, colors: 'customInvert' } });
  for (const l of ['Own star colour', 'Core colour', 'Glow colour']) assert.ok(custom.includes(l), l);
});

test('Fire is an effect row (preview, switch, gear), off by default; settings: Apply to, source props, Colour, Distance, Advanced', () => {
  assert.ok(OP2_EFFECT_ORDER.includes('fire'));
  const off = rowOf(render(presetDefaults('ourplaylist-v2').ourplaylist2 as Record<string, unknown>), 'fire');
  assert.ok(off.includes('data-testid="op2-fx-toggle-fire"') && off.includes('data-testid="op2-fx-gear-fire"') && off.includes('data-testid="op2-fx-preview-fire"'));
  assert.match(off, /data-on="0"/);
  const html = render({ v: 21, fire: { on: true, targets: ['text', 'symbol'] } });
  assert.match(rowOf(html, 'fire'), /data-on="1"/);
  for (const t of ['text', 'watermark', 'symbol', 'corners']) assert.ok(html.includes(`data-testid="op2-fire-targets-${t}"`), t);
  for (const l of ['Fire intensity', 'Flame height', 'Distortion', 'Fire speed', 'Fire colour', 'Fire distance', 'Tip', 'Body', 'Core']) assert.ok(html.includes(`aria-label="${l}"`) || html.includes(`>${l}<`), l);
  assert.match(html, /data-testid="op2-fire-advanced"[\s\S]*?aria-expanded="false"/);
});

test('Distance is a main setting (not hidden in Advanced) on Star border, Electric and Fire', () => {
  const html = render({ v: 21, starBorder: { on: true }, electric: { on: true }, fire: { on: true } });
  for (const [label, adv] of [['Star border distance', 'op2-sb-advanced'], ['Electric distance', 'op2-el-advanced'], ['Fire distance', 'op2-fire-advanced']]) {
    const i = html.indexOf(label);
    assert.ok(i > 0, label);
    const advAt = html.indexOf(`data-testid="${adv}"`);
    assert.ok(advAt < 0 || i < advAt, `${label} before Advanced`);
  }
});
