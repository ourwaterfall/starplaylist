import test from 'node:test';
import assert from 'node:assert/strict';
import { downloadCountsAsSaved, isEmbeddedFrame } from './exportQueue/saveSupport';

test('embedded detection: own tab, iframe, and a cross-origin parent that throws', () => {
  const w = {} as { self: unknown; top: unknown };
  w.self = w;
  w.top = w;
  assert.equal(isEmbeddedFrame(w), false);
  assert.equal(isEmbeddedFrame({ self: {}, top: {} }), true);
  const throwing = {
    self: {},
    get top(): unknown {
      throw new Error('SecurityError');
    },
  };
  assert.equal(isEmbeddedFrame(throwing), true);
  assert.equal(isEmbeddedFrame(undefined), false);
});

test('a download click only counts as saved outside an embedding frame', () => {
  assert.equal(downloadCountsAsSaved({ embedded: true }), false);
  assert.equal(downloadCountsAsSaved({ embedded: false }), true);
});

import { autoSavePlan, downloadFile, downloadUrl, type DownloadEnv } from './exportQueue/saveSupport';
import { readFileSync } from 'node:fs';

function fakeEnv() {
  const log: string[] = [];
  const anchors: Array<{ href: string; download: string; rel: string; target?: string; style: { display: string }; clicked: number }> = [];
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const env: DownloadEnv = {
    createObjectURL: () => {
      log.push('url');
      return 'blob:fake/1';
    },
    revokeObjectURL: (u) => log.push(`revoke ${u}`),
    createAnchor: () => {
      const a = { href: '', download: '', rel: '', style: { display: '' }, clicked: 0, click() { a.clicked++; log.push('click'); } };
      anchors.push(a);
      return a;
    },
    append: () => log.push('append'),
    remove: () => log.push('remove'),
    later: (fn, ms) => void timers.push({ fn, ms }),
  };
  return { env, log, anchors, timers };
}

test('auto save plan: download in page; inside a frame the Save bar stays and nothing is marked saved', () => {
  assert.deepEqual(autoSavePlan({ embedded: false, autoDownload: true, visible: true }), { download: true, showBar: false, markSaved: true });
  assert.deepEqual(autoSavePlan({ embedded: true, autoDownload: true, visible: true }), { download: true, showBar: true, markSaved: false });
  // hidden tab: no download fired in the background, the bar waits for the user
  assert.deepEqual(autoSavePlan({ embedded: false, autoDownload: true, visible: false }), { download: false, showBar: true, markSaved: false });
  // auto download off: nothing fires; the bar shows inside a frame
  assert.deepEqual(autoSavePlan({ embedded: true, autoDownload: false, visible: true }), { download: false, showBar: true, markSaved: false });
  assert.deepEqual(autoSavePlan({ embedded: false, autoDownload: false, visible: true }), { download: false, showBar: false, markSaved: false });
});

test('downloadFile: one hidden <a download> on a blob URL, clicked in this page, no target, revoked later', () => {
  const { env, log, anchors, timers } = fakeEnv();
  const ok = downloadFile(new Blob(['x'], { type: 'video/mp4' }), 'song.mp4', env);
  assert.equal(ok, true);
  assert.equal(anchors.length, 1);
  const a = anchors[0];
  assert.equal(a.href, 'blob:fake/1');
  assert.equal(a.download, 'song.mp4');
  assert.equal(a.target, undefined, 'no target: never a new tab');
  assert.equal(a.style.display, 'none');
  assert.equal(a.clicked, 1);
  assert.deepEqual(log, ['url', 'append', 'click', 'remove']);
  // the URL is not revoked right away (a slow phone may still be reading it)
  assert.equal(timers.length, 1);
  assert.ok(timers[0].ms >= 60_000);
  timers[0].fn();
  assert.equal(log[log.length - 1], 'revoke blob:fake/1');
});

test('downloadUrl: same-page anchor with download attribute; no env -> false (never falls back to a window)', () => {
  const { env, anchors } = fakeEnv();
  assert.equal(downloadUrl('https://x.test/v.mp4', 'v.mp4', env), true);
  assert.equal(anchors[0].download, 'v.mp4');
  assert.equal(anchors[0].target, undefined);
  assert.equal(downloadFile(new Blob(['x']), 'a.mp4', null), false);
  assert.equal(downloadUrl('https://x.test/v.mp4', 'v.mp4', null), false);
});

test('export save path never opens a window or a new tab', () => {
  for (const f of ['exportQueue/saveSupport.ts', 'exportQueue/browserQueue.ts', '../components/exportQueue/ExportJobCard.tsx', '../components/exportQueue/ExportQueueHost.tsx', '../components/ExportView.tsx']) {
    const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8')
      .split('\n')
      .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
      .join('\n');
    assert.ok(!/window\.open\s*\(/.test(src), `${f} calls window.open`);
    assert.ok(!/_blank/.test(src), `${f} uses target _blank`);
  }
});
