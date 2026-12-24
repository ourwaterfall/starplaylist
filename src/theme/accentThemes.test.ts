import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ACCENT_THEMES, LEGACY_THEME_MAP, THEME_IDS, contrastRatio, normalizeThemeId, themePalette } from './accentThemes';
import { blackIceCssVars, surfaces } from './tokens';
import { sanitizePreferencesForCloud } from '../utils/lyrics';
import { DEFAULT_PREFERENCES } from '../data/presets';

const root = path.resolve(import.meta.dirname, '..', '..');

test('every colour of the rainbow plus unusual ones, unique ids and names', () => {
  assert.ok(ACCENT_THEMES.length >= 30);
  assert.equal(new Set(THEME_IDS).size, THEME_IDS.length);
  assert.equal(new Set(ACCENT_THEMES.map((t) => t.label)).size, ACCENT_THEMES.length);
  for (const id of ['ruby', 'ember', 'amber', 'citrine', 'lime', 'emerald', 'teal', 'cyan', 'cobalt', 'indigo', 'violet', 'magenta', 'rose']) {
    assert.ok((THEME_IDS as readonly string[]).includes(id), id);
  }
  assert.ok(ACCENT_THEMES.some((t) => 'second' in t && t.second), 'two-colour themes');
  for (const t of ACCENT_THEMES) assert.match(t.id, /^[a-z][a-z0-9-]{1,23}$/, 'ids fit the database rule');
});

test('every theme reads as well as Black Ice: accent on every surface, dark ink on every fill', () => {
  for (const t of ACCENT_THEMES) {
    const p = themePalette(t);
    for (const bg of [surfaces.canvas, surfaces.base, surfaces.surface, surfaces.raised]) {
      assert.ok(contrastRatio(p.accent, bg) >= 4.5, `${t.id} accent on ${bg}`);
      assert.ok(contrastRatio(p.hover, bg) >= 4.5, `${t.id} hover on ${bg}`);
    }
    for (const fill of [p.accent, p.hover, p.strong]) assert.ok(contrastRatio(p.ink, fill) >= 4.5, `${t.id} ink on ${fill}`);
  }
});

test('Black Ice keeps its exact hand-tuned values', () => {
  // the theme table and index.css's Black Ice block agree on every value the table sets
  const v = themePalette(ACCENT_THEMES[0]).vars;
  const css = fs.readFileSync(path.join(root, 'src', 'index.css'), 'utf8');
  const start = css.indexOf(':root,\n[data-theme="obsidian"] {');
  const block = css.slice(start, css.indexOf('}', start));
  const norm = (x: string) => x.replace(/\s/g, '').toLowerCase();
  for (const [k, val] of Object.entries(v)) {
    if (k === '--accent-2') continue;
    const m = block.match(new RegExp(`${k}:\\s*([^;]+);`));
    assert.ok(m, `${k} in the Black Ice block`);
    assert.equal(norm(val), norm(m![1]), k);
  }
  assert.equal(norm(v['--accent']), norm(blackIceCssVars['--accent']));
});

test('removed themes move to the nearest one; junk falls back to Black Ice', () => {
  assert.equal(normalizeThemeId('midnight'), 'cyan');
  assert.equal(normalizeThemeId('paper'), 'obsidian');
  assert.equal(normalizeThemeId('amber'), 'amber');
  assert.equal(normalizeThemeId('aurora'), 'aurora');
  assert.equal(normalizeThemeId('nope'), 'obsidian');
  assert.equal(normalizeThemeId(undefined), 'obsidian');
  for (const to of Object.values(LEGACY_THEME_MAP)) assert.ok((THEME_IDS as readonly string[]).includes(to));
});

test('the new theme ids survive a save to the cloud', () => {
  const out = sanitizePreferencesForCloud({ ...DEFAULT_PREFERENCES, theme: 'vapor' }, 'u1');
  assert.equal(out.theme, 'vapor');
  assert.equal(sanitizePreferencesForCloud({ ...DEFAULT_PREFERENCES, theme: 'paper' as never }, 'u1').theme, 'obsidian');
});

test('only Black Ice is left in the stylesheet; other themes are built from the table', () => {
  const css = fs.readFileSync(path.join(root, 'src', 'index.css'), 'utf8');
  for (const gone of ['paper', 'midnight']) assert.doesNotMatch(css, new RegExp(`data-theme="${gone}"`));
  const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  assert.doesNotMatch(rules, /data\.theme in \[/);
});
