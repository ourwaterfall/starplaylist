import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BRAND_STAR_SVG, IceElectricStar, IceStarButton, IceTechText, IceTunnel } from './ui/IceEffects';

const root = path.resolve(import.meta.dirname, '..', '..');

test('React Bits effects render in the app, in the theme blue', () => {
  const btn = renderToStaticMarkup(<IceStarButton ariaLabel="Go">Go</IceStarButton>);
  assert.match(btn, /star-border/);
  assert.match(btn, /ice-star-button--solid/);
  assert.match(btn, /aria-label="Go"/);
  assert.match(btn, /type="button"/);
  assert.doesNotMatch(btn, /#0c0c0f|#fafafa/i, 'no stock grey surface: the body is the theme blue');
  assert.match(renderToStaticMarkup(<IceElectricStar />), /ice-electric/);
  const word = renderToStaticMarkup(<IceTechText text="Cadence" />);
  assert.match(word, /aria-label="Cadence"/);
  assert.match(renderToStaticMarkup(<IceTunnel />), /ice-tunnel/);
});

test('electric star traces the brand star (a 10-point polygon), not the stock bolt', () => {
  const svg = decodeURIComponent(BRAND_STAR_SVG.split(',')[1]);
  const pts = /points="([^"]+)"/.exec(svg)?.[1].trim().split(' ') ?? [];
  assert.equal(pts.length, 10);
});

test('the old effects are gone and every new one is wired in once', () => {
  const dir = path.join(root, 'src', 'components', 'reactbits');
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.jsx')).sort(), ['ElectricLogo.jsx', 'LineSpiral.jsx', 'StarBorder.jsx', 'TechText.jsx']);
  const main = fs.readFileSync(path.join(root, 'src', 'main.tsx'), 'utf8');
  for (const n of ['ElectricLogo', 'LineSpiral', 'StarBorder', 'TechText']) assert.ok(main.includes(`reactbits/${n}.css`), n);
});

test('the 3D background is the line-spiral tunnel, not the old wave of points', () => {
  const src = fs.readFileSync(path.join(root, 'src', 'components', 'ui', 'AmbientField.tsx'), 'utf8');
  assert.match(src, /<IceTunnel/);
  assert.doesNotMatch(src, /drawField|getContext\('2d'/);
  const app = fs.readFileSync(path.join(root, 'src', 'App.tsx'), 'utf8');
  assert.equal((app.match(/<IceTunnel/g) ?? []).length, 0, 'one tunnel for the whole app (the background), no second WebGL copy per screen');
});
