import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SyncEffortPicker } from './SyncEffortPicker';
import {
  DEFAULT_SYNC_SETTINGS,
  estimateSyncSeconds,
  formatApproxDuration,
  powerfulExtraSeconds,
  sanitizeSyncSettings,
  saveSyncEffort,
  loadSyncSettings,
  syncEffortPatch,
  SYNC_POWERFUL_FACTOR,
} from '../utils/syncSettings';

test('sync effort: two modes, remembered, the old "Deep sync on import" box maps onto it', () => {
  assert.equal(DEFAULT_SYNC_SETTINGS.syncEffort, 'powerful');
  assert.equal(sanitizeSyncSettings({}).syncEffort, 'powerful');
  // an older save: box off = Fastest, on = Most powerful
  assert.deepEqual([sanitizeSyncSettings({ deepSyncOnImport: false }).syncEffort, sanitizeSyncSettings({ deepSyncOnImport: false }).deepSyncOnImport], ['fastest', false]);
  assert.equal(sanitizeSyncSettings({ deepSyncOnImport: true }).syncEffort, 'powerful');
  // the effort wins over the legacy flag, and keeps it in step (the import reads deepSyncOnImport)
  const f = sanitizeSyncSettings({ syncEffort: 'fastest', deepSyncOnImport: true });
  assert.deepEqual([f.syncEffort, f.deepSyncOnImport], ['fastest', false]);
  const p = sanitizeSyncSettings({ syncEffort: 'powerful', deepSyncOnImport: false });
  assert.deepEqual([p.syncEffort, p.deepSyncOnImport], ['powerful', true]);
  assert.equal(sanitizeSyncSettings({ syncEffort: 'turbo' }).syncEffort, 'powerful');
  assert.deepEqual(syncEffortPatch('fastest'), { syncEffort: 'fastest', deepSyncOnImport: false });
});

test('sync effort is persisted on this device (localStorage)', () => {
  const mem = new Map<string, string>();
  const g = globalThis as { localStorage?: unknown };
  const prev = g.localStorage;
  g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
  try {
    saveSyncEffort('fastest');
    assert.equal(loadSyncSettings().syncEffort, 'fastest');
    assert.equal(loadSyncSettings().deepSyncOnImport, false);
    saveSyncEffort('powerful');
    assert.equal(loadSyncSettings().syncEffort, 'powerful');
    assert.equal(loadSyncSettings().deepSyncOnImport, true);
  } finally {
    g.localStorage = prev;
  }
});

test('time estimate: Most powerful is about 3x the normal sync, extra time grows with the clip', () => {
  for (const d of [30, 180, 400]) {
    const fast = estimateSyncSeconds(d, 'fastest');
    const deep = estimateSyncSeconds(d, 'powerful');
    assert.ok(Math.abs(deep / fast - SYNC_POWERFUL_FACTOR) < 0.05, `${d}s: ${fast} vs ${deep}`);
    assert.equal(powerfulExtraSeconds(d), deep - fast);
  }
  assert.ok(powerfulExtraSeconds(300) > powerfulExtraSeconds(60));
  assert.equal(estimateSyncSeconds(Number.NaN, 'fastest'), estimateSyncSeconds(180, 'fastest'), 'unknown length: a typical song');
  assert.equal(formatApproxDuration(42), 'about 40 s');
  assert.equal(formatApproxDuration(120), 'about 2 min');
  assert.equal(formatApproxDuration(95), 'about 1 min 30 s');
});

test('picker: "Fastest (normal effort)" and "Most powerful (3x effort)", the chosen one checked, extra time shown', () => {
  const html = renderToStaticMarkup(<SyncEffortPicker value="powerful" onChange={() => undefined} durationSec={180} />);
  assert.ok(html.includes('Normal') && html.includes('(6 AI passes)'));
  assert.ok(html.includes('Powerful') && html.includes('(12 AI passes + close-up)') && html.includes('Ultra Max') && html.includes('(24 AI passes · 2 rounds)'));
  assert.match(html, /role="radio" aria-checked="true"[^>]*data-effort="powerful"/);
  assert.match(html, /role="radio" aria-checked="false"[^>]*data-effort="fastest"/);
  assert.ok(html.includes(`${formatApproxDuration(powerfulExtraSeconds(180))} more`), 'extra time for this clip');
  const unknown = renderToStaticMarkup(<SyncEffortPicker value="fastest" onChange={() => undefined} />);
  assert.ok(unknown.includes('about 2x as long'));
  assert.match(unknown, /aria-checked="true"[^>]*data-effort="fastest"/);
});

test('Ultra Max: a third effort, about 10x the normal sync, runs deep sync, and old saves keep their choice', async () => {
  const m = await import('../utils/syncSettings');
  assert.deepEqual([...m.SYNC_EFFORTS], ['fastest', 'powerful', 'max']);
  assert.equal(m.SYNC_EFFORT_LABELS.powerful.title, 'Powerful');
  assert.equal(m.SYNC_EFFORT_LABELS.max.title, 'Ultra Max');
  assert.equal(m.estimateSyncSeconds(180, 'max'), Math.round((15 + 180 * 0.35) * m.SYNC_NORMAL_FACTOR * m.SYNC_MAX_FACTOR));
  assert.ok(m.estimateSyncSeconds(180, 'max') > m.estimateSyncSeconds(180, 'powerful'));
  assert.deepEqual(m.syncEffortPatch('max'), { syncEffort: 'max', deepSyncOnImport: true });
  assert.equal(m.sanitizeSyncSettings({ syncEffort: 'max' }).syncEffort, 'max');
  assert.equal(m.sanitizeSyncSettings({ syncEffort: 'powerful' }).syncEffort, 'powerful');
  const q = await import('../utils/batchImport/batchQueue');
  assert.ok(q.MAX_TRY_MS.max > q.MAX_TRY_MS.powerful);
});
