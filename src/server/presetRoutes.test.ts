/**
 * Server routes for presets / community presets / preferences against a database.
 *
 * Uses a real Postgres when TEST_DATABASE_URL is set (each run gets its own throwaway schema),
 * otherwise an in-memory Postgres (pg-mem), so the suite runs anywhere.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import pg from 'pg';
import { newDb } from 'pg-mem';
import { migrate, type Queryable } from './presetDb.ts';
import { createPresetRoutes } from './presetRoutes.ts';

let db: Queryable;
let pool: pg.Pool | null = null;
let schema = '';
let server: Server;
let base = '';
let offServer: Server;
let offBase = '';

/** Test auth: "Bearer user:<uid>" is that user; anything else is refused like a bad Google token. */
async function verifyUser(req: express.Request) {
  const m = /^Bearer user:([a-z0-9]+)$/.exec(String(req.headers.authorization || ''));
  if (!m) throw Object.assign(new Error('Authentication required.'), { status: 401 });
  return { uid: m[1], name: `Name ${m[1]}` };
}

function listen(app: express.Express): Promise<{ server: Server; base: string }> {
  return new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve({ server: s, base: `http://127.0.0.1:${(s.address() as AddressInfo).port}` }));
  });
}

before(async () => {
  const url = process.env.TEST_DATABASE_URL;
  if (url) {
    schema = `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${schema}`);
    await admin.end();
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` });
    db = pool;
  } else {
    // pg-mem flags a repeated CREATE TABLE IF NOT EXISTS as "unread AST" (it is a no-op in Postgres)
    const mem = newDb({ noAstCoverageCheck: true });
    const { Pool } = mem.adapters.createPg();
    pool = new Pool() as pg.Pool;
    db = pool;
  }
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(createPresetRoutes({ db, verifyUser, log: () => undefined }).router);
  ({ server, base } = await listen(app));

  const off = express();
  off.use(express.json());
  const offRoutes = createPresetRoutes({ db: null, verifyUser, log: () => undefined });
  off.use(offRoutes.router);
  off.get('/api/health', (_q, r) => r.json({ db: offRoutes.status() }));
  ({ server: offServer, base: offBase } = await listen(off));
});

after(async () => {
  server?.close();
  offServer?.close();
  if (pool && schema) await pool.query(`DROP SCHEMA ${schema} CASCADE`).catch(() => undefined);
  await pool?.end().catch(() => undefined);
});

async function call(method: string, path: string, uid: string | null, body?: unknown, root = base) {
  const r = await fetch(`${root}${path}`, {
    method,
    headers: {
      ...(uid ? { Authorization: `Bearer user:${uid}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, any> };
}

const preset = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: `Preset ${id}`,
  styleId: 'kinetic-flip',
  aspectRatio: '9:16',
  style: { animationStyle: 'kinetic-flip', fontSize: 64, nested: { a: [1, 2, 3] } },
  updatedAt: 1000,
  ...extra,
});

test('without DATABASE_URL every route answers 503 with a clear message, and health says so', async () => {
  const r = await call('GET', '/api/community-presets', null, undefined, offBase);
  assert.equal(r.status, 503);
  assert.match(r.json.error, /DATABASE_URL/);
  const p = await call('POST', '/api/presets', 'alice', preset('p1'), offBase);
  assert.equal(p.status, 503);
  const h = await call('GET', '/api/health', null, undefined, offBase);
  assert.deepEqual(h.json.db, { configured: false, ready: false });
});

test('migrations can run again safely', async () => {
  await migrate(db);
  await migrate(db);
});

test('a saved preset belongs to its Google account only', async () => {
  assert.equal((await call('POST', '/api/presets', null, preset('p_a1'))).status, 401);
  const saved = await call('POST', '/api/presets', 'alice', preset('p_a1'));
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.equal(saved.json.applied, true);

  const mine = await call('GET', '/api/presets', 'alice');
  assert.equal(mine.status, 200);
  assert.equal(mine.json.presets.length, 1);
  const p = mine.json.presets[0];
  assert.equal(p.id, 'p_a1');
  assert.equal(p.ownerId, 'alice');
  assert.equal(p.aspectRatio, '9:16');
  assert.deepEqual(p.style.nested, { a: [1, 2, 3] });
  assert.equal(p.updatedAt, 1000);

  assert.equal((await call('GET', '/api/presets', 'bob')).json.presets.length, 0, 'bob cannot see it');
  assert.equal((await call('POST', '/api/presets', 'bob', preset('p_a1', { name: 'hijack' }))).status, 403);
  assert.equal((await call('DELETE', '/api/presets/p_a1', 'bob')).status, 403);
  assert.equal((await call('GET', '/api/presets', 'alice')).json.presets[0].name, 'Preset p_a1');
  assert.equal((await call('GET', '/api/presets', null)).status, 401);
});

test('bad presets are refused with 400', async () => {
  assert.equal((await call('POST', '/api/presets', 'alice', { id: 'x' })).status, 400);
  assert.equal((await call('POST', '/api/presets', 'alice', preset('bad id!'))).status, 400);
  assert.equal((await call('POST', '/api/presets', 'alice', preset('p_b', { style: [1] }))).status, 400);
});

test('every version is kept; an older save never overwrites a newer one', async () => {
  await call('POST', '/api/presets', 'alice', preset('p_v', { name: 'v1', updatedAt: 1000 }));
  await call('POST', '/api/presets', 'alice', preset('p_v', { name: 'v2', updatedAt: 2000 }));
  const stale = await call('POST', '/api/presets', 'alice', preset('p_v', { name: 'old device', updatedAt: 1500 }));
  assert.equal(stale.status, 200);
  assert.equal(stale.json.applied, false);
  const list = (await call('GET', '/api/presets', 'alice')).json.presets as Array<{ id: string; name: string }>;
  assert.equal(list.find((x) => x.id === 'p_v')?.name, 'v2');
  const hist = await db.query("SELECT action, snapshot FROM preset_history WHERE table_name = 'user_presets' AND row_id = 'p_v' ORDER BY history_id");
  assert.deepEqual(hist.rows.map((r) => r.action), ['save', 'save', 'stale-save']);
  const names = hist.rows.map((r) => (typeof r.snapshot === 'string' ? JSON.parse(r.snapshot) : r.snapshot).name);
  assert.deepEqual(names, ['v1', 'v2', 'old device']);
});

test('delete hides a preset but never removes the row or its history', async () => {
  await call('POST', '/api/presets', 'alice', preset('p_d', { updatedAt: Date.now() - 60_000 }));
  const del = await call('DELETE', '/api/presets/p_d', 'alice');
  assert.equal(del.status, 200);
  const list = (await call('GET', '/api/presets', 'alice')).json.presets as Array<{ id: string }>;
  assert.ok(!list.some((x) => x.id === 'p_d'));
  const row = await db.query("SELECT deleted_at FROM user_presets WHERE id = 'p_d'");
  assert.equal(row.rows.length, 1);
  assert.ok(row.rows[0].deleted_at, 'soft deleted');
  const hist = await db.query("SELECT action FROM preset_history WHERE row_id = 'p_d' ORDER BY history_id");
  assert.deepEqual(hist.rows.map((r) => r.action), ['save', 'delete']);
  // a late retry of an older save does not bring it back ...
  await call('POST', '/api/presets', 'alice', preset('p_d', { updatedAt: Date.now() - 30_000 }));
  assert.ok(!((await call('GET', '/api/presets', 'alice')).json.presets as Array<{ id: string }>).some((x) => x.id === 'p_d'));
  // ... but saving it again on purpose does
  await call('POST', '/api/presets', 'alice', preset('p_d', { updatedAt: Date.now() + 1000 }));
  assert.ok(((await call('GET', '/api/presets', 'alice')).json.presets as Array<{ id: string }>).some((x) => x.id === 'p_d'));
  // deleting something that does not exist is fine
  assert.equal((await call('DELETE', '/api/presets/never_saved', 'alice')).status, 200);
});

test('an older Firestore compat-envelope preset keeps its real style', async () => {
  await call('POST', '/api/presets', 'alice', preset('p_env', { styleId: 'kinetic-flip', style: { animationStyle: 'riri-v3' } }));
  const p = ((await call('GET', '/api/presets', 'alice')).json.presets as Array<{ id: string; styleId: string }>).find((x) => x.id === 'p_env');
  assert.equal(p?.styleId, 'riri-v3');
});

test('community uploads show for everybody (signed in or not); only the uploader can change or remove them', async () => {
  const body = {
    id: 'cp_alice_p_a1',
    name: 'Shared look',
    styleId: 'editorial',
    aspectRatio: '16:9',
    style: { animationStyle: 'editorial', glow: 3 },
    ownerName: 'Alice',
    description: 'my   favourite',
    sourcePresetId: 'p_a1',
  };
  assert.equal((await call('POST', '/api/community-presets', null, body)).status, 401);
  const up = await call('POST', '/api/community-presets', 'alice', body);
  assert.equal(up.status, 200, JSON.stringify(up.json));
  assert.equal(up.json.preset.description, 'my favourite');

  const anon = await call('GET', '/api/community-presets', null);
  assert.equal(anon.status, 200);
  const entry = (anon.json.presets as Array<Record<string, unknown>>).find((x) => x.id === 'cp_alice_p_a1');
  assert.ok(entry, 'visible with no sign-in');
  assert.equal(entry?.ownerId, 'alice');
  assert.equal(entry?.ownerName, 'Alice');
  assert.equal(entry?.sourcePresetId, 'p_a1');
  assert.equal((entry?.style as Record<string, unknown>).glow, 3);

  assert.equal((await call('POST', '/api/community-presets', 'bob', { ...body, name: 'mine now' })).status, 403);
  assert.equal((await call('DELETE', '/api/community-presets/cp_alice_p_a1', 'bob')).status, 403);
  assert.equal((await call('DELETE', '/api/community-presets/cp_alice_p_a1', null)).status, 401);

  // re-upload updates the same entry
  await call('POST', '/api/community-presets', 'alice', { ...body, name: 'Shared look v2' });
  const again = (await call('GET', '/api/community-presets', 'bob')).json.presets as Array<{ id: string; name: string }>;
  assert.equal(again.filter((x) => x.id === 'cp_alice_p_a1').length, 1);
  assert.equal(again.find((x) => x.id === 'cp_alice_p_a1')?.name, 'Shared look v2');

  assert.equal((await call('DELETE', '/api/community-presets/cp_alice_p_a1', 'alice')).status, 200);
  await new Promise((r) => setTimeout(r, 10));
  const gone = (await call('GET', '/api/community-presets', null)).json.presets as Array<{ id: string }>;
  assert.ok(!gone.some((x) => x.id === 'cp_alice_p_a1'));
  const row = await db.query("SELECT deleted_at FROM community_presets WHERE id = 'cp_alice_p_a1'");
  assert.ok(row.rows[0]?.deleted_at, 'kept in the database, only hidden');
});

test('preferences round-trip per account', async () => {
  assert.equal((await call('GET', '/api/preferences', 'carol')).json.preferences, null);
  const put = await call('PUT', '/api/preferences', 'carol', { preferences: { theme: 'obsidian', defaultStyle: { fontSize: 40 }, updatedAt: 5 } });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  const got = (await call('GET', '/api/preferences', 'carol')).json.preferences;
  assert.equal(got.theme, 'obsidian');
  assert.equal(got.ownerId, 'carol');
  assert.equal(got.defaultStyle.fontSize, 40);
  assert.equal((await call('GET', '/api/preferences', 'dave')).json.preferences, null);
  assert.equal((await call('PUT', '/api/preferences', 'carol', { preferences: [1] })).status, 400);
});
