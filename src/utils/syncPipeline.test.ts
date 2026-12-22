import test from 'node:test';
import assert from 'node:assert/strict';
import { finalizeSyncedLines } from './syncPipeline.ts';
import { sanitizeSyncSettings, DEFAULT_SYNC_SETTINGS } from './syncSettings.ts';

test('finalizeSyncedLines: repairs ms output, anchors on LRCLIB, applies reveal lead, keeps ids', () => {
  const raw = [
    { text: 'i got all i need', start: 2900, end: 4000, words: [] },
    { text: 'when i got you and i', start: 4600, end: 6000, words: [] },
  ];
  const lrc = '[00:47.30] I got all I need\n[00:49.10] when I got you and I\n[00:52.00] next';
  const res = finalizeSyncedLines({
    rawLines: raw,
    durationSec: 20,
    lrclib: { syncedLyrics: lrc },
    revealLeadMs: 40,
    lrcToleranceSec: 0,
    previousLines: [{ id: 'keep1', text: 'i got all i need' }, { id: 'keep2', text: 'other' }],
  });
  assert.equal(res.report.unitScale, 0.001);
  // the LRC's third line falls inside the 20 s clip, so the reconciler adds it (no audio to say otherwise)
  assert.equal(res.report.lrcAnchoredLines, 3);
  assert.equal(res.report.reconcile?.linesAdded, 1);
  assert.equal(res.lines[0].id, 'keep1');
  assert.notEqual(res.lines[1].id, 'keep2');
  // Line gap follows LRC (1.8 s); lead shifts both lines 40 ms earlier.
  const gap = res.lines[1].start - res.lines[0].start;
  assert.ok(Math.abs(gap - 1.8) < 0.02, `gap ${gap}`);
  assert.equal(res.lines[0].words.length, 5);
});

test('finalizeSyncedLines: without LRCLIB it still returns clean lines', () => {
  const res = finalizeSyncedLines({ rawLines: [{ text: 'hello world', start: 1, end: 2 }], durationSec: 5 });
  assert.equal(res.report.lrcAnchoredLines, 0);
  assert.deepEqual(res.lines[0].words.map((w) => w.text), ['hello', 'world']);
});

test('sanitizeSyncSettings clamps and defaults', () => {
  assert.deepEqual(sanitizeSyncSettings(null), DEFAULT_SYNC_SETTINGS);
  // v3: every sync runs at maximum quality, whatever an older save said
  assert.deepEqual(sanitizeSyncSettings({ quality: 'fast', revealLeadMs: 999, audioSnap: 'yes' }), { quality: 'precise', revealLeadMs: 150, audioSnap: false, holdMaxSec: 5, holdThroughEnd: true, syncEffort: 'powerful', deepSyncOnImport: true });
  assert.equal(sanitizeSyncSettings({ revealLeadMs: -5 }).revealLeadMs, 0);
});
