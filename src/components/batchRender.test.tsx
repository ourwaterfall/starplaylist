import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BatchUploadView } from './batch/BatchUploadView';
import { RecentHistorySection } from './RecentHistorySection';
import { ImportModal } from './ImportModal';
import { batchQueue } from '../utils/batchImport/browserBatch';
import { createDemoProject, DEFAULT_STYLE_CONFIG } from '../data/presets';

const noop = () => undefined;

test('batch view: multi-file picker, every item with its status, controls and style', async () => {
  const q = batchQueue();
  await q.add(
    [new File([new Uint8Array(4)], 'one.mp3', { type: 'audio/mpeg' }), new File([new Uint8Array(4)], 'two.mp4', { type: 'video/mp4' })],
    { syncEffort: 'fastest', styleId: 'riri-v1' }
  );
  const html = renderToStaticMarkup(
    <BatchUploadView
      projects={[]}
      defaultSyncEffort="fastest"
      onOpenProject={noop}
      onApplyStyles={noop}
      onCopySettings={noop}
      onExportProjects={noop}
      onPublishBundle={noop}
    />
  );
  assert.match(html, /Batch (<em>)?uploads/);
  assert.match(html, /<input[^>]*type="file"[^>]*multiple=""/);
  assert.match(html, /one\.mp3/);
  assert.match(html, /two\.mp4/);
  assert.match(html, /Video → audio/);
  assert.equal((html.match(/data-status="queued"/g) || []).length, 2, 'nothing starts before the app attaches');
  for (const label of ['Pause all', 'Resume all', 'Retry failed', 'Cancel all', 'Clear finished', 'Select all']) assert.ok(html.includes(label), label);
  assert.match(html, /<option value="riri-v1" selected="">riri v1<\/option>/);
  for (const it of q.getState().items) q.remove(it.id);
});

test('recent / history section and the import window', () => {
  const now = Date.now();
  const fresh = { ...createDemoProject('u'), id: 'p1', title: 'Fresh', sourceType: 'audio' as const, createdAt: now - 3_600_000, updatedAt: now };
  const old = { ...createDemoProject('u'), id: 'p2', title: 'Old', sourceType: 'audio' as const, createdAt: now - 30 * 86_400_000, updatedAt: now };
  const html = renderToStaticMarkup(
    <RecentHistorySection
      projects={[fresh, old]}
      activeProjectId="p1"
      storedMediaIds={new Set()}
      publishingProjectId={null}
      nowMs={now}
      onOpenProject={noop}
      onDuplicateProject={noop}
      onDeleteProject={noop}
      onPublishProjectToPublic={noop}
      onPublishBundle={noop}
      onImportBundle={noop}
      onNewImport={noop}
      onOpenBatch={noop}
    />
  );
  assert.match(html, /Recent · 7 days \(1\)/);
  assert.match(html, /History \(1\)/);
  assert.match(html, /Fresh/);
  assert.doesNotMatch(html, />Old</, 'older projects are under History, not Recent');
  assert.match(html, /Publish audio \+ timing of Fresh/);
  assert.match(html, /Import audio \+ timing/);

  const modal = renderToStaticMarkup(
    <ImportModal open onClose={noop} defaultStyle={DEFAULT_STYLE_CONFIG} defaultAspectRatio="16:9" defaultTimingOffsetMs={0} ownerId="u" onProjectCreated={async () => undefined} onBatchFiles={noop} />
  );
  assert.match(modal, /<input[^>]*type="file"[^>]*multiple=""/);
  assert.match(modal, /Pick up to 50 at once/);
});
