/**
 * HTTP routes for user lyric projects and shared public songs, backed by the same Postgres
 * database (DATABASE_URL) as presets and preferences. Zero Firestore usage.
 *
 * The caller is identified by their Google sign-in token (verified server-side via Firebase Auth
 * verifyIdToken, which requires no IAM role or Firestore database).
 *
 * Kept free of non-erasable TypeScript (no enums / parameter properties) so `node server.ts`
 * can run it with plain type stripping.
 */
import express from 'express';
import type { Queryable } from './presetDb.ts';

export interface VerifiedProjectUser {
  uid: string;
  name?: string;
}

export interface ProjectRouteOptions {
  db: Queryable | null;
  verifyUser: (req: express.Request) => Promise<VerifiedProjectUser>;
  log?: (msg: string) => void;
}

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export const PROJECT_MIGRATIONS: string[] = [
  `CREATE TABLE IF NOT EXISTS user_projects (
    id text PRIMARY KEY,
    owner_id text NOT NULL,
    data jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz
  )`,
  `CREATE INDEX IF NOT EXISTS user_projects_owner_idx ON user_projects (owner_id)`,
  `CREATE TABLE IF NOT EXISTS public_songs (
    id text PRIMARY KEY,
    created_by text NOT NULL,
    data jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz
  )`,
  `CREATE INDEX IF NOT EXISTS public_songs_updated_idx ON public_songs (updated_at DESC)`,
];

function ms(v: unknown): number {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v) {
    const n = Date.parse(v);
    return Number.isFinite(n) ? n : 0;
  }
  return Date.now();
}

function asObj(v: unknown): Record<string, unknown> {
  if (typeof v === 'string') {
    try {
      const parsed = JSON.parse(v) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function statusOf(e: unknown): number {
  const s = (e as { status?: number } | null)?.status;
  return typeof s === 'number' && s >= 400 && s < 600 ? s : 0;
}

export function createProjectRoutes(opts: ProjectRouteOptions) {
  const log = opts.log ?? ((m: string) => console.error(m));
  const router = express.Router();
  const largeJson = express.json({ limit: '6mb' });
  let ready = false;
  let migrating: Promise<void> | null = null;

  function ensureReady(): Promise<void> {
    if (!opts.db) {
      return Promise.reject(
        Object.assign(new Error('Project database is not configured yet.'), { status: 503 })
      );
    }
    if (ready) return Promise.resolve();
    if (!migrating) {
      migrating = (async () => {
        for (const sql of PROJECT_MIGRATIONS) await opts.db!.query(sql);
        ready = true;
      })().catch((e) => {
        migrating = null;
        const msg = e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200);
        log(`[db] project migrations failed: ${msg}`);
        throw Object.assign(new Error('Database temporarily unreachable.'), { status: 503 });
      });
    }
    return migrating;
  }

  function fail(res: express.Response, e: unknown, fallback: string) {
    const s = statusOf(e);
    if (!s) log(`[db] ${fallback}: ${e instanceof Error ? e.message : String(e)}`);
    res.status(s || 503).json({ error: s ? (e as Error).message : fallback });
  }

  // ---- Private user projects ----
  router.get('/api/projects', async (req, res) => {
    try {
      const user = await opts.verifyUser(req);
      await ensureReady();
      const out = await opts.db!.query(
        `SELECT id, owner_id, data, created_at, updated_at
         FROM user_projects
         WHERE owner_id = $1 AND deleted_at IS NULL
         ORDER BY updated_at DESC
         LIMIT 100`,
        [user.uid]
      );
      const projects = out.rows.map((r) => {
        const data = asObj(r.data);
        return {
          ...data,
          id: String(r.id),
          ownerId: String(r.owner_id),
          createdAt: ms(r.created_at),
          updatedAt: ms(r.updated_at),
        };
      });
      res.json({ projects });
    } catch (e) {
      fail(res, e, 'Could not load projects');
    }
  });

  router.put('/api/projects/:id', largeJson, async (req, res) => {
    try {
      const user = await opts.verifyUser(req);
      const id = String(req.params.id || '').trim();
      if (!SAFE_ID_RE.test(id)) return res.status(400).json({ error: 'Invalid project id.' });
      const body = asObj(req.body);
      if (Object.keys(body).length === 0) return res.status(400).json({ error: 'Empty project payload.' });
      await ensureReady();

      const existing = await opts.db!.query(
        `SELECT owner_id FROM user_projects WHERE id = $1 LIMIT 1`,
        [id]
      );
      if (existing.rows.length > 0 && String(existing.rows[0].owner_id) !== user.uid) {
        return res.status(403).json({ error: 'You do not own this project.' });
      }

      const payload = { ...body, id, ownerId: user.uid };
      const saved = await opts.db!.query(
        `INSERT INTO user_projects (id, owner_id, data, created_at, updated_at, deleted_at)
         VALUES ($1, $2, $3::jsonb, now(), now(), NULL)
         ON CONFLICT (id) DO UPDATE SET
           data = EXCLUDED.data,
           updated_at = now(),
           deleted_at = NULL
         WHERE user_projects.owner_id = $2
         RETURNING id, updated_at`,
        [id, user.uid, JSON.stringify(payload)]
      );
      if (saved.rows.length === 0) {
        return res.status(403).json({ error: 'You do not own this project.' });
      }
      res.json({ ok: true, id, updatedAt: ms(saved.rows[0].updated_at) });
    } catch (e) {
      fail(res, e, 'Could not save project');
    }
  });

  router.delete('/api/projects/:id', async (req, res) => {
    try {
      const user = await opts.verifyUser(req);
      const id = String(req.params.id || '').trim();
      if (!SAFE_ID_RE.test(id)) return res.status(400).json({ error: 'Invalid project id.' });
      await ensureReady();
      await opts.db!.query(
        `UPDATE user_projects
         SET deleted_at = now(), updated_at = now()
         WHERE id = $1 AND owner_id = $2`,
        [id, user.uid]
      );
      res.json({ ok: true });
    } catch (e) {
      fail(res, e, 'Could not delete project');
    }
  });

  // ---- Shared public songs ----
  router.get('/api/public-songs', async (_req, res) => {
    try {
      await ensureReady();
      const out = await opts.db!.query(
        `SELECT id, created_by, data, created_at, updated_at
         FROM public_songs
         WHERE deleted_at IS NULL
         ORDER BY updated_at DESC
         LIMIT 100`
      );
      const songs = out.rows.map((r) => {
        const data = asObj(r.data);
        return {
          ...data,
          id: String(r.id),
          visibility: 'public',
          createdBy: String(r.created_by),
          createdAt: ms(r.created_at),
          updatedAt: ms(r.updated_at),
        };
      });
      res.json({ songs });
    } catch (e) {
      fail(res, e, 'Could not load public songs');
    }
  });

  router.put('/api/public-songs/:id', largeJson, async (req, res) => {
    try {
      const user = await opts.verifyUser(req);
      const id = String(req.params.id || '').trim();
      if (!SAFE_ID_RE.test(id)) return res.status(400).json({ error: 'Invalid song id.' });
      const body = asObj(req.body);
      if (Object.keys(body).length === 0) return res.status(400).json({ error: 'Empty song payload.' });
      await ensureReady();

      const existing = await opts.db!.query(
        `SELECT created_by FROM public_songs WHERE id = $1 LIMIT 1`,
        [id]
      );
      if (existing.rows.length > 0 && String(existing.rows[0].created_by) !== user.uid) {
        return res.status(403).json({ error: 'This public song is managed by its original uploader.' });
      }

      const payload = { ...body, id, visibility: 'public', createdBy: user.uid };
      const saved = await opts.db!.query(
        `INSERT INTO public_songs (id, created_by, data, created_at, updated_at, deleted_at)
         VALUES ($1, $2, $3::jsonb, now(), now(), NULL)
         ON CONFLICT (id) DO UPDATE SET
           data = EXCLUDED.data,
           updated_at = now(),
           deleted_at = NULL
         WHERE public_songs.created_by = $2
         RETURNING id, updated_at`,
        [id, user.uid, JSON.stringify(payload)]
      );
      if (saved.rows.length === 0) {
        return res.status(403).json({ error: 'This public song is managed by its original uploader.' });
      }
      res.json({ ok: true, id, updatedAt: ms(saved.rows[0].updated_at) });
    } catch (e) {
      fail(res, e, 'Could not publish public song');
    }
  });

  router.delete('/api/public-songs/:id', async (req, res) => {
    try {
      const user = await opts.verifyUser(req);
      const id = String(req.params.id || '').trim();
      if (!SAFE_ID_RE.test(id)) return res.status(400).json({ error: 'Invalid song id.' });
      await ensureReady();
      await opts.db!.query(
        `UPDATE public_songs
         SET deleted_at = now(), updated_at = now()
         WHERE id = $1 AND created_by = $2`,
        [id, user.uid]
      );
      res.json({ ok: true });
    } catch (e) {
      fail(res, e, 'Could not delete public song');
    }
  });

  return { router, ensureReady };
}
