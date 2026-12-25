/**
 * Optional API keys a user enters in Settings → API keys (Groq, Replicate, Genius), stored on the
 * server in Postgres (Neon), encrypted (AES-256-GCM), and never sent back to the browser — the
 * client only ever sees a masked preview like "gsk_…9fQ2". An environment variable with the same
 * purpose (GROQ_API_KEY, REPLICATE_API_TOKEN, GENIUS_ACCESS_TOKEN) always wins.
 */
import crypto from 'crypto';
import express from 'express';
import type { Queryable } from './presetDb.ts';
import { API_KEY_ENV, type ApiKeyProvider } from '../utils/songProviders.ts';

export const API_KEY_PROVIDERS: ApiKeyProvider[] = ['groq', 'replicate', 'genius', 'openrouter', 'sambanova', 'deepgram', 'assemblyai', 'elevenlabs', 'cohere', 'huggingface', 'gpuserver'];

const SCHEMA = `CREATE TABLE IF NOT EXISTS user_api_keys (
  owner_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  secret TEXT NOT NULL,
  preview TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, provider)
)`;

/** "gsk_abcd…wxyz" style preview: enough to recognise, never enough to use. */
export function maskKey(key: string): string {
  const k = String(key || '').trim();
  // the GPU server value is "https://host… token": show the host, never the token
  const server = /^https?:\/\/([^/\s]+)\S*(?:\s+(\S+))?$/i.exec(k);
  if (server) return `${server[1]}${server[2] ? ' · token …' + server[2].slice(-4) : ''}`;
  if (k.length <= 8) return '••••';
  return `${k.slice(0, 4)}…${k.slice(-4)}`;
}

function encKey(): Buffer {
  const secret = process.env.API_KEY_ENCRYPTION_SECRET || process.env.DATABASE_URL || 'starplaylist-local';
  return crypto.createHash('sha256').update(`starplaylist-api-keys:${secret}`).digest();
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${body.toString('base64')}`;
}

export function decryptSecret(stored: string): string | null {
  try {
    const [v, iv, tag, body] = stored.split(':');
    if (v !== 'v1') return null;
    const d = crypto.createDecipheriv('aes-256-gcm', encKey(), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(body, 'base64')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

const KEY_SHAPE: Record<ApiKeyProvider, RegExp> = {
  groq: /^[A-Za-z0-9_\-]{20,200}$/,
  replicate: /^[A-Za-z0-9_\-]{20,200}$/,
  genius: /^[A-Za-z0-9_\-]{20,200}$/,
  openrouter: /^[A-Za-z0-9_\-]{20,200}$/,
  sambanova: /^[A-Za-z0-9_\-]{20,200}$/,
  deepgram: /^[A-Za-z0-9_\-]{20,200}$/,
  assemblyai: /^[A-Za-z0-9_\-]{20,200}$/,
  elevenlabs: /^[A-Za-z0-9_\-]{20,200}$/,
  cohere: /^[A-Za-z0-9_\-]{20,200}$/,
  huggingface: /^hf_[A-Za-z0-9]{20,200}$/,
  // "https://<app>.modal.run <token>" (http only for a local test server)
  gpuserver: /^(https:\/\/[A-Za-z0-9.\-]+(:\d+)?(\/[\w.\-/]*)?|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/[\w.\-/]*)?)(\s+[A-Za-z0-9_\-.~+=]{8,300})?$/,
};

export function createApiKeyStore(db: Queryable | null) {
  let ready: Promise<void> | null = null;
  const ensure = () => {
    if (!db) return Promise.reject(Object.assign(new Error('Saving keys needs the database (DATABASE_URL). You can set the key as an environment secret instead.'), { status: 503 }));
    if (!ready) ready = db.query(SCHEMA).then(() => undefined, (e) => ((ready = null), Promise.reject(e)));
    return ready;
  };
  const memo = new Map<string, { at: number; value: string | null }>();

  async function userKey(uid: string, provider: ApiKeyProvider): Promise<string | null> {
    if (!db || !uid) return null;
    const k = `${uid}:${provider}`;
    const hit = memo.get(k);
    if (hit && Date.now() - hit.at < 60_000) return hit.value;
    await ensure();
    const r = await db.query('SELECT secret FROM user_api_keys WHERE owner_id = $1 AND provider = $2', [uid, provider]);
    const value = r.rows[0] ? decryptSecret(String(r.rows[0].secret)) : null;
    memo.set(k, { at: Date.now(), value });
    return value;
  }

  return {
    /** env first, then the user's saved key. */
    async resolve(provider: ApiKeyProvider, uid?: string | null): Promise<string | undefined> {
      const env = String(process.env[API_KEY_ENV[provider]] || '').trim();
      if (env) return env;
      if (!uid) return undefined;
      return (await userKey(uid, provider).catch(() => null)) || undefined;
    },
    async status(uid?: string | null): Promise<Record<ApiKeyProvider, { available: boolean; source: 'env' | 'saved' | null; preview?: string }>> {
      const out = {} as Record<ApiKeyProvider, { available: boolean; source: 'env' | 'saved' | null; preview?: string }>;
      let rows: Record<string, unknown>[] = [];
      if (db && uid) {
        try {
          await ensure();
          rows = (await db.query('SELECT provider, preview FROM user_api_keys WHERE owner_id = $1', [uid])).rows;
        } catch {
          rows = [];
        }
      }
      for (const p of API_KEY_PROVIDERS) {
        const env = Boolean(String(process.env[API_KEY_ENV[p]] || '').trim());
        const saved = rows.find((r) => r.provider === p);
        out[p] = env ? { available: true, source: 'env' } : saved ? { available: true, source: 'saved', preview: String(saved.preview) } : { available: false, source: null };
      }
      return out;
    },
    async save(uid: string, provider: ApiKeyProvider, key: string) {
      const k = String(key || '').trim();
      if (!KEY_SHAPE[provider].test(k)) throw Object.assign(new Error('That does not look like a valid key.'), { status: 400 });
      await ensure();
      await db!.query(
        `INSERT INTO user_api_keys (owner_id, provider, secret, preview) VALUES ($1, $2, $3, $4)
         ON CONFLICT (owner_id, provider) DO UPDATE SET secret = EXCLUDED.secret, preview = EXCLUDED.preview, updated_at = now()`,
        [uid, provider, encryptSecret(k), maskKey(k)]
      );
      memo.delete(`${uid}:${provider}`);
    },
    async remove(uid: string, provider: ApiKeyProvider) {
      await ensure();
      await db!.query('DELETE FROM user_api_keys WHERE owner_id = $1 AND provider = $2', [uid, provider]);
      memo.delete(`${uid}:${provider}`);
    },
  };
}

export type ApiKeyStore = ReturnType<typeof createApiKeyStore>;

export function createApiKeyRoutes(store: ApiKeyStore, verifyUser: (req: express.Request) => Promise<{ uid: string }>, optionalUser: (req: express.Request) => Promise<string | null>) {
  const router = express.Router();
  const isProvider = (p: unknown): p is ApiKeyProvider => typeof p === 'string' && (API_KEY_PROVIDERS as string[]).includes(p);
  const fail = (res: express.Response, e: unknown) => {
    const s = (e as { status?: number }).status;
    res.status(typeof s === 'number' && s >= 400 && s < 600 ? s : 500).json({ error: e instanceof Error ? e.message : 'Could not update the key.' });
  };
  // masked status only; works signed out too (env keys)
  router.get('/api/api-keys', async (req, res) => {
    try {
      res.json({ keys: await store.status(await optionalUser(req)) });
    } catch (e) {
      fail(res, e);
    }
  });
  router.put('/api/api-keys/:provider', express.json({ limit: '8kb' }), async (req, res) => {
    try {
      const user = await verifyUser(req);
      if (!isProvider(req.params.provider)) return res.status(400).json({ error: 'Unknown key.' });
      await store.save(user.uid, req.params.provider, String((req.body as { key?: unknown })?.key || ''));
      res.json({ keys: await store.status(user.uid) });
    } catch (e) {
      fail(res, e);
    }
  });
  router.delete('/api/api-keys/:provider', async (req, res) => {
    try {
      const user = await verifyUser(req);
      if (!isProvider(req.params.provider)) return res.status(400).json({ error: 'Unknown key.' });
      await store.remove(user.uid, req.params.provider);
      res.json({ keys: await store.status(user.uid) });
    } catch (e) {
      fail(res, e);
    }
  });
  return router;
}
