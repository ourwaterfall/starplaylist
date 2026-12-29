/**
 * Big word font pickers (2026-12-29), server-rendered: each option's name is drawn in its own face (a
 * tile, not a native <select>, which can not show option fonts on Android), the chosen one is checked,
 * the personal-use faces carry a note. Primo v2 (style font first and chosen by default), ourplaylist v2
 * (Bebas Neue chosen by default) and the FacePicker tiles of ezret v1 / rincvz v1 / rain lyrics v1.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PrimoBigFontControl } from './PrimoBigFontControl';
import { Ourplaylist2Panel } from './Ourplaylist2Panel';
import { FacePicker } from './FacePicker';
import { SettingsHost } from './styleControls';
import { presetDefaults } from '../utils/styleSettings';
import { DISPLAY_BIG_FONTS } from '../utils/bigWordDisplayFonts';
import { EZRET_BIG_FONTS } from '../utils/ezretV1Style';
import type { LyricStyleConfig } from '../types/studio';

const checkedTile = (html: string) => /role="radio" aria-checked="true" aria-label="([^"]+)"/.exec(html)?.[1];

test('Primo v2: Big word font tiles, style font first and chosen, each name in its own face', () => {
  const style = { ...presetDefaults('kinetic-flip'), animationStyle: 'kinetic-flip' } as LyricStyleConfig;
  const html = renderToStaticMarkup(<PrimoBigFontControl style={style} onUpdateStyle={() => undefined} />);
  assert.match(html, /role="radiogroup"/);
  assert.match(html, /Big word font/);
  assert.equal(checkedTile(html), 'Coolvetica (style font)');
  assert.ok(html.indexOf('Coolvetica (style font)') < html.indexOf('Bebas Neue'));
  for (const f of DISPLAY_BIG_FONTS) {
    assert.ok(html.includes(`font-family:&quot;${f.family}&quot;`), f.family);
    assert.ok(html.includes(`aria-label="${f.label}"`), f.label);
  }
  assert.ok((html.match(/>personal</g) ?? []).length >= DISPLAY_BIG_FONTS.length);
  assert.ok(!html.includes('<select'), 'no native select');
  const chosen = renderToStaticMarkup(<PrimoBigFontControl style={{ ...style, bigWordFont: 'marathon' }} onUpdateStyle={() => undefined} />);
  assert.equal(checkedTile(chosen), 'Marathon');
});

test('ourplaylist v2 panel: Big word font tiles with the new faces, Bebas Neue chosen by default', () => {
  const html = renderToStaticMarkup(
    <SettingsHost scope="ourplaylist-v2">
      <Ourplaylist2Panel style={{ ...presetDefaults('ourplaylist-v2'), animationStyle: 'ourplaylist-v2' } as unknown as LyricStyleConfig} onUpdateStyle={() => undefined} aspectRatio="9:16" />
    </SettingsHost>
  );
  const i = html.indexOf('id="op2-big-font"');
  assert.ok(i > 0, 'picker rendered');
  const grid = html.slice(i, html.indexOf('</div>', i));
  assert.equal(checkedTile(grid), 'Bebas Neue');
  for (const f of DISPLAY_BIG_FONTS) assert.ok(grid.includes(`aria-label="${f.label}"`) && grid.includes(`font-family:&quot;${f.family}&quot;`), f.label);
});

test('FacePicker tiles (ezret v1 giant word font): names in their faces, uploaded fonts too', () => {
  const html = renderToStaticMarkup(
    <FacePicker tiles id="x" label="Giant word font" value="might" options={EZRET_BIG_FONTS} userFonts={[{ id: 'u1', label: 'Mine', family: 'Mine Fam' } as never]} onChange={() => undefined} />
  );
  assert.equal(checkedTile(html), 'Might');
  assert.ok(html.includes('font-family:&quot;OPB Might&quot;'));
  assert.ok(html.includes('aria-label="Mine (uploaded)"'));
  assert.ok(!html.includes('<select'));
  const plain = renderToStaticMarkup(<FacePicker id="y" label="Font" value="oswald" options={EZRET_BIG_FONTS} userFonts={[]} onChange={() => undefined} />);
  assert.ok(plain.includes('<select'), 'other FacePickers unchanged');
});
