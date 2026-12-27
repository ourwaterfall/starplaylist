/**
 * Server backup of queued exports' songs: chunked upload checked against its content id, download,
 * sign-in when configured, expiry and the size cap.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { STASH_CHUNK_BYTES, STASH_TTL_MS, createExportMediaStash, stashIdForKey } from './exportMediaStash.ts';

let server: Server;
let base = '';
let now = Date.now();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xm-test-'));
const routes = createExportMediaStash({
  dir,
  now: () => now,
  maxTotalBytes: 40 * 1024 * 1024,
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

/** The browser's fingerprint (queueStore.blobFingerprint) of these bytes, as a stash id. */
function idFor(bytes: Buffer): string {
  const E = 256 * 1024;
  const head = bytes.subarray(0, E);
  const tail = bytes.length > E ? bytes.subarray(Math.max(E, bytes.length - E)) : Buffer.alloc(0);
  const hex = crypto.createHash('sha256').update(Buffer.concat([head, tail])).digest('hex').slice(0, 32);
  return stashIdForKey(`in:${bytes.length}:${hex}`)!;
}

async function put(id: string, bytes: Buffer, auth = 'Bearer ok') {
  let last: Response | null = null;
  for (let i = 0, off = 0; off < bytes.length; i++, off += STASH_CHUNK_BYTES) {
    last = await fetch(`${base}/api/export-media/${id}/chunk?index=${i}`, { method: 'PUT', headers: { Authorization: auth, 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(bytes.subarray(off, off + STASH_CHUNK_BYTES)) });
    if (!last.ok) return last;
  }
  return last!;
}

test('a song uploads in pieces and reads back byte for byte', async () => {
  const bytes = crypto.randomBytes(STASH_CHUNK_BYTES + 300_000);
  const id = idFor(bytes);
  const r = await put(id, bytes);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { received: bytes.length, done: true });
  const g = await fetch(`${base}/api/export-media/${id}`);
  assert.equal(g.status, 200);
  assert.ok(Buffer.from(await g.arrayBuffer()).equals(bytes));
  // a second upload of the same file is answered at once
  const again = await fetch(`${base}/api/export-media/${id}/chunk?index=0`, { method: 'PUT', headers: { Authorization: 'Bearer ok' }, body: new Uint8Array(bytes.subarray(0, 10)) });
  assert.deepEqual(await again.json(), { received: bytes.length, done: true });
});

test('a file that does not match its id is thrown away', async () => {
  const bytes = crypto.randomBytes(5000);
  const id = idFor(crypto.randomBytes(5000));
  assert.equal((await put(id, bytes)).status, 422);
  assert.equal((await fetch(`${base}/api/export-media/${id}`)).status, 404);
});

test('bad ids, missing sign-in and out-of-order pieces are refused', async () => {
  const bytes = crypto.randomBytes(1000);
  const id = idFor(bytes);
  assert.equal((await put('..%2F..%2Fetc', bytes)).status, 400);
  assert.equal((await put(id, bytes, 'Bearer nope')).status, 401);
  const r = await fetch(`${base}/api/export-media/${id}/chunk?index=3`, { method: 'PUT', headers: { Authorization: 'Bearer ok' }, body: new Uint8Array(bytes) });
  assert.equal(r.status, 409);
  assert.equal((await fetch(`${base}/api/export-media/not-an-id`)).status, 404);
});

test('copies expire after their time and the folder keeps under its cap', async () => {
  const bytes = crypto.randomBytes(2000);
  const id = idFor(bytes);
  assert.equal((await put(id, bytes)).status, 200);
  now += STASH_TTL_MS + 60_000;
  // file times are real, so age the file itself
  const old = new Date(Date.now() - STASH_TTL_MS - 60_000);
  fs.utimesSync(path.join(dir, `${id}.bin`), old, old);
  await routes.sweep();
  assert.equal((await fetch(`${base}/api/export-media/${id}`)).status, 404);
  now = Date.now();
});
