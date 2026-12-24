import test from 'node:test';
import assert from 'node:assert/strict';
import { canShareFiles, downloadBlobInPage, downloadCountsAsSaved, downloadUrlInPage, isEmbeddedFrame } from './exportQueue/saveSupport';
import fs from 'node:fs';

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

/** A tiny document: records the anchors clicked (and whether they were in the page when clicked). */
function fakeDoc(withDownloadAttr = true) {
  const clicks: Array<{ href: string; download: string; target: string; attached: boolean }> = [];
  const kids = new Set<unknown>();
  const doc = {
    body: { appendChild: (el: unknown) => (kids.add(el), el) },
    createElement: () => {
      const a: Record<string, unknown> = { href: '', target: '', rel: '', style: {} };
      if (withDownloadAttr) a.download = '';
      a.click = () => clicks.push({ href: String(a.href), download: String(a.download ?? ''), target: String(a.target), attached: kids.has(a) });
      a.remove = () => kids.delete(a);
      return a;
    },
  };
  return { doc: doc as unknown as Document, clicks, kids };
}

test('finished video downloads in the same page: <a download> click, attached, no target, removed after', () => {
  const { doc, clicks, kids } = fakeDoc();
  const ok = downloadBlobInPage(new Blob(['x'], { type: 'video/mp4' }), 'song.mp4', doc);
  assert.equal(ok, true);
  assert.equal(clicks.length, 1);
  assert.equal(clicks[0].download, 'song.mp4');
  assert.equal(clicks[0].target, '');
  assert.ok(clicks[0].href.startsWith('blob:'));
  assert.ok(clicks[0].attached);
  assert.equal(kids.size, 0);
  // the https link too: same page
  const l = fakeDoc();
  downloadUrlInPage('https://x.test/api/export-files/abc', 'song.mp4', l.doc);
  assert.deepEqual(l.clicks.map((c) => [c.download, c.target]), [['song.mp4', '']]);
  // a browser without the download attribute: false (the bar offers Save / Share instead)
  assert.equal(downloadBlobInPage(new Blob(['x']), 'a.mp4', fakeDoc(false).doc), false);
  assert.equal(downloadBlobInPage(new Blob(['x']), 'a.mp4', undefined), false);
});

test('share sheet detection (Web Share Level 2) never throws', () => {
  const f = new File(['x'], 'a.mp4', { type: 'video/mp4' });
  assert.equal(canShareFiles(f, undefined), false);
  assert.equal(canShareFiles(f, { share: async () => undefined, canShare: () => true } as never), true);
  assert.equal(canShareFiles(f, { share: async () => undefined, canShare: () => { throw new Error('x'); } } as never), false);
});

test('export code never opens a new tab or window', () => {
  for (const f of ['src/utils/exportQueue/browserQueue.ts', 'src/components/exportQueue/ExportJobCard.tsx', 'src/components/exportQueue/ExportQueueHost.tsx', 'src/components/ExportView.tsx', 'src/utils/videoExport.ts']) {
    const src = fs.readFileSync(new URL('../../' + f, import.meta.url), 'utf8');
    assert.ok(!/window\.open\(/.test(src), `${f} calls window.open`);
    assert.ok(!/target=["']_blank/.test(src), `${f} has target=_blank`);
  }
});
