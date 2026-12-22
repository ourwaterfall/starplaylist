/**
 * HTTP routes for presets, community presets and preferences, backed only by Postgres
 * (src/server/presetDb.ts). The caller is identified by their Google sign-in (Firebase ID token,
 * verified on the server); a user can only read, change or remove their own presets and uploads.
 * The community list is public: anyone can read it, signed in or not.
 */
import express from 'express';
import {
  COMMUNITY_ID_RE,
  PRESET_ID_RE,
  cleanPresetBody,
  deleteCommunityPreset,
  deleteUserPreset,
  listCommunityPresets,
  listUserPresets,
  loadPreferences,
  migrate,
  saveCommunityPreset,
  savePreferences,
  saveUserPreset,
  type Queryable,
} from './presetDb.ts';

export interface VerifiedUser {
  uid: string;
  name?: string;
}

export interface PresetRouteOptions {
  /** null when DATABASE_URL is not set: every route answers 503 with a clear message. */
  db: Queryable | null;
  verifyUser: (req: express.Request) => Promise<VerifiedUser>;
  log?: (msg: string) => void;
}

export interface DbStatus {
  configured: boolean;
  ready: boolean;
  error?: string;
}

const NOT_CONFIGURED =
  'The preset database is not set up yet: add the DATABASE_URL secret (a free Neon Postgres connection string) in AI Studio and redeploy.';

function statusOf(e: unknown): number {
  const s = (e as { status?: number } | null)?.status;
  return typeof s === 'number' && s >= 400 && s < 600 ? s : 0;
}

export function createPresetRoutes(opts: PresetRouteOptions) {
  const log = opts.log ?? ((m: string) => console.error(m));
  const router = express.Router();
  const status: DbStatus = { configured: Boolean(opts.db), ready: false };
  let migrating: Promise<void> | null = null;

  if (!opts.db) log(`[db] DATABASE_URL is not set. ${NOT_CONFIGURED}`);

  /** Runs the migrations once (retried on the next request if the database was unreachable). */
  function ensureReady(): Promise<void> {
    if (!opts.db) return Promise.reject(Object.assign(new Error(NOT_CONFIGURED), { status: 503 }));
    if (status.ready) return Promise.resolve();
    if (!migrating) {
      migrating = migrate(opts.db)
        .then(() => {
          status.ready = true;
          delete status.error;
        })
        .catch((e) => {
          status.error = e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200);
          log(`[db] could not prepare the database: ${status.error}`);
          migrating = null;
          throw Object.assign(new Error('The preset database could not be reached right now. It retries automatically.'), { status: 503 });
        });
    }
    return migrating;
  }

  function fail(res: express.Response, e: unknown, fallback: string) {
    const s = statusOf(e);
    if (!s) log(`[db] ${fallback}: ${e instanceof Error ? e.message : String(e)}`);
    // an unexpected database error is a passing failure (503): the browser keeps the save and retries
    res.status(s || 503).json({ error: s ? (e as Error).message : `${fallback}. It retries automatically.` });
  }

  const db = () => opts.db as Queryable;

  // ---- private presets (owner only)
  router.get('/api/presets', async (req, res) => {
    try {
      const user = await opts.verifyUser(req);
      await ensureReady();
      res.json({ presets: await listUserPresets(db(), user.uid) });
    } catch (e) {
      fail(res, e, 'Could not read presets');
    }
  });

  router.post('/api/presets', async (req, res) => {
    try {
      const user = await opts.verifyUser(req);
      const p = cleanPresetBody((req.body || {}) as Record<string, unknown>, PRESET_ID_RE);
      await ensureReady();
      const out = await saveUserPreset(db(), user.uid, String(user.name || '').slice(0, 80), p);
      res.json({ ok: true, id: p.id, ...out });
    } catch (e) {
      fail(res, e, 'Could not save the preset');
    }
  });

  router.delete('/api/presets/:id', async (req, res) => {
    try {
      const user = await opts.verifyUser(req);
      const id = String(req.params.id || '');
      if (!PRESET_ID_RE.test(id)) return res.status(400).json({ error: 'Bad id.' });
      await ensureReady();
      await deleteUserPreset(db(), user.uid, id);
      res.json({ ok: true });
    } catch (e) {
      fail(res, e, 'Could not remove the preset');
    }
  });

  // ---- community presets (public list; owner-only writes)
  let communityCache: { at: number; list: unknown[] } | null = null;

  router.get('/api/community-presets', async (_req, res) => {
    try {
      await ensureReady();
      if (communityCache && Date.now() - communityCache.at < 3000) return res.json({ presets: communityCache.list });
      const list = await listCommunityPresets(db());
      communityCache = { at: Date.now(), list };
      res.json({ presets: list });
    } catch (e) {
      fail(res, e, 'Could not read the community library');
    }
  });

  router.post('/api/community-presets', async (req, res) => {
    try {
      const user = await opts.verifyUser(req);
      await ensureReady();
      const preset = await saveCommunityPreset(db(), user.uid, String(user.name || '').slice(0, 80), (req.body || {}) as Record<string, unknown>);
      communityCache = null;
      res.json({ preset });
    } catch (e) {
      fail(res, e, 'Could not upload the preset');
    }
  });

  router.delete('/api/community-presets/:id', async (req, res) => {
    try {
      const user = await opts.verifyUser(req);
      const id = String(req.params.id || '');
      if (!COMMUNITY_ID_RE.test(id)) return res.status(400).json({ error: 'Bad id.' });
      await ensureReady();
      await deleteCommunityPreset(db(), user.uid, id);
      communityCache = null;
      res.json({ ok: true });
    } catch (e) {
      fail(res, e, 'Could not remove the preset');
    }
  });

  // ---- preferences (owner only; default style for new projects, theme, export defaults)
  router.get('/api/preferences', async (req, res) => {
    try {
      const user = await opts.verifyUser(req);
      await ensureReady();
      res.json({ preferences: await loadPreferences(db(), user.uid) });
    } catch (e) {
      fail(res, e, 'Could not read preferences');
    }
  });

  router.put('/api/preferences', async (req, res) => {
    try {
      const user = await opts.verifyUser(req);
      const prefs = (req.body as { preferences?: unknown } | undefined)?.preferences;
      await ensureReady();
      await savePreferences(db(), user.uid, prefs as Record<string, unknown>);
      res.json({ ok: true });
    } catch (e) {
      fail(res, e, 'Could not save preferences');
    }
  });

  return {
    router,
    /** For /api/health: is DATABASE_URL set, and has the schema been prepared. */
    status: (): DbStatus => ({ ...status }),
    ensureReady,
  };
}
