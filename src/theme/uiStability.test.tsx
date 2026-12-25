// Guards for the "no flicker, no jumping" pass (Dec 2026, Star's tablet / phone recording):
// calm motion on touch screens and embedded previews, no screen swings there, no sensor listener
// inside a frame, the studio without the WebGL tunnel, a fixed-size preview canvas, and the CSS
// that keeps still things still.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { decideCalm, getMotionPref, MOTION_PREF_KEY } from '../utils/motionPref';

const root = path.resolve(import.meta.dirname, '..', '..');
const read = (...p: string[]) => fs.readFileSync(path.join(root, ...p), 'utf8');

test('calm motion: on for touch screens and embeds by default, the setting and the device win', () => {
  const env = (o: Partial<{ reducedMotion: boolean; touch: boolean; embedded: boolean }>) => ({ reducedMotion: false, touch: false, embedded: false, ...o });
  assert.equal(decideCalm('auto', env({})), false, 'computer: full motion');
  assert.equal(decideCalm('auto', env({ touch: true })), true, 'phone / tablet: calm');
  assert.equal(decideCalm('auto', env({ embedded: true })), true, 'AI Studio preview: calm');
  assert.equal(decideCalm('full', env({ touch: true, embedded: true })), false, 'Reduce motion: Off');
  assert.equal(decideCalm('reduce', env({})), true, 'Reduce motion: On');
  assert.equal(decideCalm('full', env({ reducedMotion: true })), true, 'the device asking for reduced motion always wins');
});

test('motion setting: unknown stored values read as auto', () => {
  const store = new Map<string, string>();
  const g = globalThis as unknown as { localStorage?: Storage };
  const prev = g.localStorage;
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } as Storage;
  try {
    assert.equal(getMotionPref(), 'auto');
    store.set(MOTION_PREF_KEY, 'reduce');
    assert.equal(getMotionPref(), 'reduce');
    store.set(MOTION_PREF_KEY, 'wobble');
    assert.equal(getMotionPref(), 'auto');
  } finally {
    g.localStorage = prev;
  }
});

test('screen swings: skipped under calm motion (no double exposure on phones / tablets / embeds)', () => {
  const src = read('src', 'utils', 'viewTransition.ts');
  assert.match(src, /if \(isCalmMotion\(\)\) return false;/);
  const app = read('src', 'App.tsx');
  assert.match(app, /vt && canViewTransition\(\) && root\.getAttribute\('data-theme'\)/, 'the theme cross-fade follows the same rule');
});

test('phone tilt: not listened to inside a cross-origin frame or with calm motion', () => {
  const src = read('src', 'utils', 'parallax.ts');
  assert.match(src, /allowsFeature\('accelerometer'\)/);
  assert.match(src, /if \(isCalmMotion\(\)\) return false;/);
  assert.match(src, /if \(listeningOrientation\) window\.addEventListener\('deviceorientation'/);
});

test('calm CSS: decorations stop, blur goes, functional spinners keep moving, the intro is left alone', () => {
  const css = read('src', 'styles', 'calm.css');
  assert.match(css, /html\[data-motion="calm"\] body :not\(#cadence-intro, #cadence-intro \*\)[\s\S]*?animation: none !important;/);
  assert.match(css, /backdrop-filter: none !important;/);
  for (const keep of ['.animate-spin', '.ui-skeleton::after', '.progress-ring[data-state="spin"]', 'Batch progress']) assert.ok(css.includes(keep), `${keep} keeps moving`);
  assert.match(read('src', 'main.tsx'), /import '\.\/styles\/calm\.css';[\s\S]*installMotionMode\(\);/, 'loaded and applied at start-up');
  // nothing in calm.css may touch the video renderer's canvas
  assert.doesNotMatch(css, /lyric-preview-canvas|canvasRenderer/);
});

test('studio: no WebGL tunnel behind the stage (GPU memory), the aurora stays', async () => {
  const { AmbientField } = await import('../components/ui/AmbientField');
  const studio = renderToStaticMarkup(<AmbientField paused dim tunnel={false} />);
  assert.match(studio, /ambient-aurora--a/);
  assert.doesNotMatch(studio, /ice-tunnel/);
  const elsewhere = renderToStaticMarkup(<AmbientField />);
  assert.match(elsewhere, /ice-tunnel/);
  assert.match(read('src', 'App.tsx'), /tunnel=\{!\(user && section === 'studio'\)\}/);
});

test('preview canvas: one on-screen size; smaller governor frames are scaled onto it (no black flash)', () => {
  const src = read('src', 'components', 'PreviewCanvas.tsx');
  assert.match(src, /if \(canvas\.width !== shownW \|\| canvas\.height !== shownH\)/);
  assert.doesNotMatch(src, /[^.]canvas\.width = targetW/, 'the on-screen canvas is never resized to the governor size');
  assert.match(src, /ctx\.drawImage\(drawCtx\.canvas, 0, 0, shownW, shownH\)/);
});

test('motion blur on the GPU: a lost context keeps the sharp frame instead of a black one', () => {
  const src = read('src', 'utils', 'motionBlurGl.ts');
  assert.match(src, /if \(gl\.isContextLost\(\)\) \{\s*st\.lost = true;\s*return null;/);
});

test('no late nudges: Preview / Hide share one width, the mono face is preloaded, the studio shows a steady placeholder while projects load', () => {
  const polish = read('src', 'styles', 'polish.css');
  assert.match(polish, /\.preview-toggle \{[^}]*min-width: 6\.75rem;/);
  assert.match(read('index.html'), /<link rel="preload" href="\/fonts\/ui\/GeistMono-VF-latin\.woff2" as="font"/);
  const app = read('src', 'App.tsx');
  assert.match(app, /section === 'studio' && !activeProject && syncState === 'saving' && \(/);
  assert.match(app, /data-testid="studio-loading"/);
});
