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
import { ML_PATTERNS } from '../utils/movingLineFx';
import { SettingsHost } from './styleControls';
import { presetDefaults } from '../utils/styleSettings';
import { ELECTRIC_BORDER_DEFAULTS, ELECTRIC_DEFAULTS, FIRE_DEFAULTS, FLUID_GLASS_DEFAULTS, LIGHTNING_DEFAULTS, METALLIC_DEFAULTS, STAR_BORDER_DEFAULTS } from '../utils/op2EdgeFx';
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
  // the trigger settings (animation, reacts) show under a Speed-ups & bursts switch that is on
  const html = render({ v: 21, starBorder: { on: true, bursts: true, targets: ['text', 'corners'] }, electric: { on: true, bursts: true, targets: ['watermark', 'symbol'] } });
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

// ---- 2026-12-27: Speed-ups & bursts, and the React Bits Electric border / Fluid glass / Lightning / Metallic paint ----

const NEW_ROWS = ['electricBorder', 'fluidGlass', 'lightning', 'metallic'] as const;

test('the four React Bits effects are effect rows after Fire (preview, switch, gear), off for a new project', () => {
  const at = OP2_EFFECT_ORDER.indexOf('fire');
  assert.deepEqual(OP2_EFFECT_ORDER.slice(at + 1, at + 5), [...NEW_ROWS]);
  const html = render(presetDefaults('ourplaylist-v2').ourplaylist2 as Record<string, unknown>);
  for (const id of NEW_ROWS) {
    const row = rowOf(html, id);
    assert.ok(row.includes(`data-testid="op2-fx-toggle-${id}"`) && /role="switch"/.test(row), `${id} switch`);
    assert.ok(row.includes(`data-testid="op2-fx-gear-${id}"`), `${id} gear`);
    assert.ok(row.includes(`data-testid="op2-fx-preview-${id}"`), `${id} preview`);
    assert.match(row, /data-on="0"/);
  }
  for (const label of ['Electric border', 'Fluid glass', 'Lightning', 'Metallic paint']) assert.ok(html.includes(label), label);
  const on = render({ v: 21, electricBorder: { on: true }, fluidGlass: { on: true }, lightning: { on: true }, metallic: { on: true } });
  for (const id of NEW_ROWS) assert.match(rowOf(on, id), /data-on="1"/);
});

test('Speed-ups & bursts: a clear switch near the top of each effect, off by default; trigger settings only when it is on', () => {
  const ids = ['op2-sb-bursts', 'op2-el-bursts', 'op2-eb-bursts', 'op2-fg-bursts', 'op2-lt-bursts', 'op2-mp-bursts'];
  const html = render({ v: 21, starBorder: { on: true }, electric: { on: true }, electricBorder: { on: true }, fluidGlass: { on: true }, lightning: { on: true }, metallic: { on: true } });
  for (const id of ids) {
    const sw = new RegExp(`<button[^>]*role="switch"[^>]*aria-checked="(true|false)"[^>]*data-testid="${id}"`).exec(html);
    assert.ok(sw, id);
    assert.equal(sw![1], 'false', `${id} off by default`);
  }
  assert.ok(html.includes('Speed-ups &amp; bursts'));
  assert.ok(html.includes('Off: steady, constant motion only'));
  // near the top: right after the Apply to picker (before the first slider of the effect)
  for (const [targets, bursts] of [['op2-sb-targets', 'op2-sb-bursts'], ['op2-eb-targets', 'op2-eb-bursts'], ['op2-lt-targets', 'op2-lt-bursts']]) {
    const a = html.indexOf(`data-testid="${targets}"`);
    const b = html.indexOf(`data-testid="${bursts}"`);
    assert.ok(a > 0 && b > a && b - a < 4000, `${bursts} near the top`);
  }
  // the trigger settings hide while it is off, and come back when it is on
  assert.ok(!html.includes('aria-label="Star border animation"') && !html.includes('aria-label="Electric reacts"') && !html.includes('aria-label="Lightning trigger"'));
  const on = render({ v: 21, starBorder: { on: true, bursts: true }, electric: { on: true, bursts: true }, lightning: { on: true, bursts: true }, electricBorder: { on: true, bursts: true } });
  for (const l of ['Star border animation', 'Electric reacts', 'Lightning trigger', 'Electric border trigger']) assert.ok(on.includes(`aria-label="${l}"`), l);
  assert.match(on, /aria-checked="true"[^>]*data-testid="op2-sb-bursts"/);
});

test('the new effects: Apply to (4 elements), essentials, colour mode, a closed Advanced group; every setting has a control that writes it', () => {
  const html = render({ v: 21, electricBorder: { on: true, targets: ['watermark', 'corners'] }, fluidGlass: { on: true }, lightning: { on: true }, metallic: { on: true, targets: ['symbol'] } });
  for (const t of ['text', 'watermark', 'symbol', 'corners']) {
    const chip = new RegExp(`<button[^>]*aria-pressed="(true|false)"[^>]*data-testid="op2-eb-targets-${t}"`).exec(html);
    assert.ok(chip, t);
    assert.equal(chip![1], t === 'watermark' || t === 'corners' ? 'true' : 'false');
    assert.ok(new RegExp(`data-testid="op2-mp-targets-${t}"`).test(html));
  }
  for (const id of ['op2-eb-advanced', 'op2-fg-advanced', 'op2-lt-advanced', 'op2-mp-advanced']) assert.match(html, new RegExp(`data-testid="${id}"[\\s\\S]*?aria-expanded="false"`));
  for (const l of ['Electric border colour', 'Glass colour', 'Lightning colour', 'Metal colour', 'Glass shape', 'Refraction', 'Bolts', 'Density', 'Chaos', 'Electric border preview quality', 'Fluid glass preview quality', 'Lightning preview quality', 'Metallic paint preview quality']) assert.ok(html.includes(`aria-label="${l}"`) || html.includes(`>${l}<`), l);
  for (const shape of ['Its own shape', 'Lens', 'Blob', 'Cube', 'Pill', 'Torus', 'Prism', 'Diamond']) assert.ok(html.includes(`>${shape}<`), shape);
  const src = readFileSync(new URL('./Op2EdgeFxControls.tsx', import.meta.url), 'utf8') + readFileSync(new URL('./Ourplaylist2Panel.tsx', import.meta.url), 'utf8');
  const writes = (k: string) => new RegExp(`set\\(\\{ ${k}[ ,}:]|\\b${k}: [^,}]+ \\}\\)|\\.\\.\\.s\\.(electricBorder|fluidGlass|lightning|metallic), ${k}:`).test(src);
  const missing = [
    ...Object.keys(ELECTRIC_BORDER_DEFAULTS).map((k) => `electricBorder.${k}`),
    ...Object.keys(FLUID_GLASS_DEFAULTS).map((k) => `fluidGlass.${k}`),
    ...Object.keys(LIGHTNING_DEFAULTS).map((k) => `lightning.${k}`),
    ...Object.keys(METALLIC_DEFAULTS).map((k) => `metallic.${k}`),
    'starBorder.bursts',
    'electric.bursts',
  ].filter((k) => !writes(k.split('.')[1]));
  assert.deepEqual(missing, []);
});

// ---- 2026-12-28: Moving line ----

test('Moving line: an effect row after Metallic paint (preview, switch, gear), off for a new project; settings with material, pattern, Shuffle, colour mode and Advanced', () => {
  const at = OP2_EFFECT_ORDER.indexOf('metallic');
  assert.equal(OP2_EFFECT_ORDER[at + 1], 'movingLine');
  const html = render(presetDefaults('ourplaylist-v2').ourplaylist2 as Record<string, unknown>);
  const row = rowOf(html, 'movingLine');
  assert.ok(row.includes('data-testid="op2-fx-toggle-movingLine"') && /role="switch"/.test(row));
  assert.ok(row.includes('data-testid="op2-fx-gear-movingLine"'));
  assert.ok(row.includes('data-testid="op2-fx-preview-movingLine"'));
  assert.match(row, /data-on="0"/);
  const on = render({ v: 21, movingLine: { on: true, material: 'star', pattern: 'spiral' } });
  assert.match(rowOf(on, 'movingLine'), /data-on="1"/);
  for (const m of ['plain', 'glow', 'star']) assert.ok(on.includes(`data-testid="op2-ml-material-${m}"`), m);
  for (const m of ['forcefield', 'fluid']) assert.equal(on.includes(`data-testid="op2-ml-material-${m}"`), false, `${m} removed`);
  assert.match(on, /aria-checked="true"[^>]*data-testid="op2-ml-material-star"/);
  assert.ok(on.includes('Star line'));
  // the picker lists every pattern (28+)
  assert.ok(ML_PATTERNS.length >= 28);
  for (const p of ['random', ...ML_PATTERNS]) assert.ok(on.includes(`data-testid="op2-ml-pattern-${p}"`), p);
  assert.match(on, /aria-checked="true"[^>]*data-testid="op2-ml-pattern-spiral"/);
  assert.ok(on.includes('data-testid="op2-ml-shuffle"'));
  assert.ok(on.includes('data-testid="op2-ml-advanced"'));
  for (const l of ['Line thickness', 'Line length', 'Line speed', 'Line glow', 'Smoothness', 'Line opacity']) assert.ok(on.includes(l), l);
  for (const l of ['Line layer', 'Comes on by', 'Leaves by', 'Line colour', 'A new line']) assert.ok(on.includes(`aria-label="${l}"`), l);
  // Over everything is the default layer
  assert.ok(on.includes('Over everything'));
});
