import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { IceButton, IceCard, IceTunnel } from './ui/IceEffects';
import { creatorId } from './SettingsView';

test('React Bits effects render in the app (blue glass button, steel card, tunnel holder)', () => {
  const btn = renderToStaticMarkup(<IceButton ariaLabel="Go">Go</IceButton>);
  assert.match(btn, /specular-button/);
  assert.match(btn, /ice-button--solid/);
  assert.match(btn, /aria-label="Go"/);
  const card = renderToStaticMarkup(<IceCard name="Star" role="star@example.com" idValue="CDN 0000 0000 0000" />);
  assert.match(card, /reflective-card/);
  assert.match(card, />Star</);
  assert.doesNotMatch(card, /#22c55e/, 'no green status dot: the dot is the theme blue');
  assert.match(renderToStaticMarkup(<IceTunnel />), /ice-tunnel/);
});

test('creator ID: stable, short, readable', () => {
  assert.equal(creatorId('abc123XYZ'), creatorId('abc123XYZ'));
  assert.notEqual(creatorId('abc123XYZ'), creatorId('abc123XYQ'));
  assert.match(creatorId('abc123XYZ'), /^CDN [0-9A-F]{4} [0-9A-F]{4} [0-9A-Z]{4}$/);
});
