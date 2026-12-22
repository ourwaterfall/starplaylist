/**
 * Download links for finished videos: chunked upload, finish, download with the right headers,
 * range requests, sign-in when configured, expiry.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { LINK_TTL_MS, createExportFileRoutes, safeExportName, safeExportType } from './exportFiles.ts';

let server: Server;
let base = '';
let now = Date.now();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xf-test-'));
const routes = createExportFileRoutes({
  dir,
  now: () => now,
  verifyUser: async (req) => {
    if (req.headers.authorization !== 'Bearer ok') throw Object.assign(new Error('Sign in first.'), { status: 401 });
  },
});

before(async () => {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(routes.router);
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const auth = { Authorization: 'Bearer ok' };

async function upload(bytes: Buffer, name = 'my song 9x16.mp4', type = 'video/mp4', chunk = 5): Promise<string> {
  const start = await fetch(`${base}/api/export-file`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ name, type, size: bytes.length }) });
  assert.equal(start.status, 201);
  const { id } = (await start.json()) as { id: string };
  for (let i = 0, off = 0; off < bytes.length; i++, off += chunk) {
    const r = await fetch(`${base}/api/export-file/${id}/chunk?index=${i}`, { method: 'PUT', headers: { ...auth, 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(bytes.subarray(off, off + chunk)) });
    assert.equal(r.status, 200, await r.text());
  }
  const fin = await fetch(`${base}/api/export-file/${id}/finish`, { method: 'POST', headers: auth });
  assert.equal(fin.status, 200);
  return ((await fin.json()) as { url: string }).url;
}

test('upload in pieces, then the link downloads the exact file as an attachment', async () => {
  const bytes = Buffer.from('0123456789abcdefghijKLMNOPQRSTUVWXYZ');
  const url = await upload(bytes);
  assert.match(url, /^\/api\/export-file\/xf_[a-f0-9]{32}\/my-song-9x16\.mp4$/);
  const r = await fetch(base + url);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'video/mp4');
  assert.match(r.headers.get('content-disposition') ?? '', /^attachment; filename="my-song-9x16\.mp4"/);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), bytes);
  const play = await fetch(base + url + '?play=1');
  assert.match(play.headers.get('content-disposition') ?? '', /^inline/);
  const part = await fetch(base + url, { headers: { Range: 'bytes=10-19' } });
  assert.equal(part.status, 206);
  assert.equal(Buffer.from(await part.arrayBuffer()).toString(), 'abcdefghij');
});

test('pieces must come in order; a repeated last piece is accepted once; incomplete uploads have no link', async () => {
  const start = await fetch(`${base}/api/export-file`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'a.webm', type: 'video/webm', size: 10 }) });
  const { id } = (await start.json()) as { id: string };
  const put = (i: number, b: string) => fetch(`${base}/api/export-file/${id}/chunk?index=${i}`, { method: 'PUT', headers: auth, body: b });
  assert.equal((await put(1, 'xxxxx')).status, 409);
  assert.equal((await put(0, 'aaaaa')).status, 200);
  assert.equal((await put(0, 'aaaaa')).status, 200, 'a retried piece is not stored twice');
  const early = await fetch(`${base}/api/export-file/${id}/finish`, { method: 'POST', headers: auth });
  assert.equal(early.status, 409);
  assert.equal((await put(1, 'bbbbb')).status, 200);
  const fin = await fetch(`${base}/api/export-file/${id}/finish`, { method: 'POST', headers: auth });
  const { url } = (await fin.json()) as { url: string };
  assert.equal(await (await fetch(base + url)).text(), 'aaaaabbbbb');
});

test('uploads need a sign-in; unknown or expired links answer 404', async () => {
  const r = await fetch(`${base}/api/export-file`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'a.mp4', size: 3 }) });
  assert.equal(r.status, 401);
  assert.equal((await fetch(`${base}/api/export-file/xf_${'0'.repeat(32)}/a.mp4`)).status, 404);
  assert.equal((await fetch(`${base}/api/export-file/../../etc/passwd`)).status, 404);
  const url = await upload(Buffer.from('hello'));
  now += LINK_TTL_MS + 1000;
  // the sweep deletes files older than the link lifetime (by modification time)
  for (const f of fs.readdirSync(dir)) fs.utimesSync(path.join(dir, f), new Date(now - LINK_TTL_MS - 5000), new Date(now - LINK_TTL_MS - 5000));
  await routes.sweep();
  assert.equal((await fetch(base + url)).status, 404);
});

test('names and types are cleaned', () => {
  assert.equal(safeExportName('../../x y?.mp4'), 'x-y-.mp4');
  assert.equal(safeExportName('clip'), 'clip.mp4');
  assert.equal(safeExportType('video/webm;codecs=vp9,opus'), 'video/webm');
  assert.equal(safeExportType('text/html'), 'video/mp4');
});
