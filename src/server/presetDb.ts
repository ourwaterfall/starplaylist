/**
 * Cadence database: saved presets, community presets and preferences in Postgres (Neon free tier
 * in production, any Postgres in tests). Server only; the browser never talks to the database.
 *
 * Nothing is ever hard-deleted:
 *  - "delete" sets deleted_at, the row stays,
 *  - every save and every delete also writes the full row into preset_history, so any earlier
 *    version of any preset or preference can be restored by hand with one SQL query.
 *
 * Kept free of non-erasable TypeScript (no enums / parameter properties) so `node server.ts`
 * can run it with plain type stripping.
 */
import pg from 'pg';

/** What the store needs from a database: a pg Pool (or a pg-mem / test double shaped like one). */
export interface SqlRunner {
  query: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
}
export interface Queryable extends SqlRunner {
  connect?: () => Promise<SqlRunner & { release: () => void }>;
}

export const PRESET_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
export const COMMUNITY_ID_RE = /^[a-zA-Z0-9_-]{4,128}$/;
export const STYLE_ID_RE = /^[a-z0-9-]{2,40}$/;
export const ASPECT_RATIOS = ['16:9', '4:3', '9:16', '1:1'];
export const MAX_STYLE_JSON = 900_000;

/** Idempotent schema: safe to run on every start. */
export const MIGRATIONS: string[] = [
  `CREATE TABLE IF NOT EXISTS user_presets (
    id text PRIMARY KEY,
    owner_id text NOT NULL,
    owner_name text NOT NULL DEFAULT '',
    name text NOT NULL,
    style_id text NOT NULL,
    aspect_ratio text NOT NULL DEFAULT '16:9',
    style jsonb NOT NULL,
    client_updated_at bigint,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz
  )`,
  `CREATE INDEX IF NOT EXISTS user_presets_owner_idx ON user_presets (owner_id)`,
  `CREATE TABLE IF NOT EXISTS community_presets (
    id text PRIMARY KEY,
    owner_id text NOT NULL,
    owner_name text NOT NULL DEFAULT '',
    name text NOT NULL,
    description text NOT NULL DEFAULT '',
    source_preset_id text NOT NULL DEFAULT '',
    style_id text NOT NULL,
    aspect_ratio text NOT NULL DEFAULT '16:9',
    style jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz
  )`,
  `CREATE INDEX IF NOT EXISTS community_presets_owner_idx ON community_presets (owner_id)`,
  `CREATE TABLE IF NOT EXISTS user_preferences (
    owner_id text PRIMARY KEY,
    prefs jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS preset_history (
    history_id bigserial PRIMARY KEY,
    table_name text NOT NULL,
    row_id text NOT NULL,
    owner_id text NOT NULL,
    action text NOT NULL,
    snapshot jsonb NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS preset_history_row_idx ON preset_history (table_name, row_id)`,
];

export async function migrate(db: Queryable): Promise<void> {
  for (const sql of MIGRATIONS) await db.query(sql);
}

export function isLocalDatabaseUrl(url: string): boolean {
  return /@(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//.test(url) || /host=\/|host=localhost/.test(url);
}

/** A pool for DATABASE_URL (TLS for anything that is not on this machine). */
export function createPool(url: string): pg.Pool {
  const hasSslMode = /[?&]sslmode=/.test(url);
  const pool = new pg.Pool({
    connectionString: url,
    ...(hasSslMode || isLocalDatabaseUrl(url) ? {} : { ssl: true }),
    max: 5,
    idleTimeoutMillis: 30_000,
    // Neon's free tier sleeps when idle; the first connection can take a few seconds to wake it
    connectionTimeoutMillis: 15_000,
  });
  // an idle connection closed by the database must never take the server down
  pool.on('error', (err) => console.error('[db] idle connection error (kept running):', err.message));
  return pool;
}

/** Errors with an HTTP status for the route handler. */
export function httpError(status: number, message: string): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

type Row = Record<string, unknown>;

function ms(v: unknown): number {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v) {
    const n = Date.parse(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function asStyle(v: unknown): Record<string, unknown> {
  if (typeof v === 'string') {
    try {
      return JSON.parse(v) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return (v as Record<string, unknown>) || {};
}

export function presetFromRow(r: Row) {
  const clientUpdated = Number(r.client_updated_at) || 0;
  return {
    id: String(r.id),
    ownerId: String(r.owner_id),
    ...(r.owner_name ? { ownerName: String(r.owner_name) } : {}),
    name: String(r.name),
    styleId: String(r.style_id),
    aspectRatio: String(r.aspect_ratio),
    style: asStyle(r.style),
    createdAt: ms(r.created_at),
    updatedAt: clientUpdated || ms(r.updated_at),
  };
}

export function communityFromRow(r: Row) {
  return {
    id: String(r.id),
    ownerId: String(r.owner_id),
    ...(r.owner_name ? { ownerName: String(r.owner_name) } : {}),
    name: String(r.name),
    ...(r.description ? { description: String(r.description) } : {}),
    ...(r.source_preset_id ? { sourcePresetId: String(r.source_preset_id) } : {}),
    styleId: String(r.style_id),
    aspectRatio: String(r.aspect_ratio),
    style: asStyle(r.style),
    createdAt: ms(r.created_at),
    updatedAt: ms(r.updated_at),
  };
}

export interface CleanPreset {
  id: string;
  name: string;
  styleId: string;
  aspectRatio: string;
  style: Record<string, unknown>;
  ownerName: string;
  clientUpdatedAt: number | null;
}

/** Validates a preset body from the browser (throws a 400/413). */
export function cleanPresetBody(b: Record<string, unknown>, idRe: RegExp): CleanPreset {
  const id = String(b.id || '');
  const name = String(b.name || '').trim().slice(0, 80);
  const rawStyleId = String(b.styleId || '');
  const style = b.style;
  if (!idRe.test(id) || !name || !STYLE_ID_RE.test(rawStyleId) || !style || typeof style !== 'object' || Array.isArray(style)) {
    throw httpError(400, 'That preset could not be read.');
  }
  // a compat-envelope preset (older Firestore save) keeps its real style in style.animationStyle
  const anim = (style as Record<string, unknown>).animationStyle;
  const styleId = typeof anim === 'string' && STYLE_ID_RE.test(anim) ? anim : rawStyleId;
  if (JSON.stringify(style).length > MAX_STYLE_JSON) throw httpError(413, 'This preset is too large to save.');
  const cu = Number(b.updatedAt);
  return {
    id,
    name,
    styleId,
    aspectRatio: ASPECT_RATIOS.includes(String(b.aspectRatio)) ? String(b.aspectRatio) : '16:9',
    style: style as Record<string, unknown>,
    ownerName: String(b.ownerName || '').trim().slice(0, 80),
    clientUpdatedAt: Number.isFinite(cu) && cu > 0 ? Math.round(cu) : null,
  };
}

async function inTransaction<T>(db: Queryable, fn: (c: SqlRunner) => Promise<T>): Promise<T> {
  if (!db.connect) return fn(db);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

async function recordHistory(c: SqlRunner, table: string, rowId: string, ownerId: string, action: string, snapshot: unknown) {
  await c.query(
    'INSERT INTO preset_history (table_name, row_id, owner_id, action, snapshot) VALUES ($1, $2, $3, $4, $5::jsonb)',
    [table, rowId, ownerId, action, JSON.stringify(snapshot)]
  );
}

// ---- user presets ----------------------------------------------------------------------------

export async function listUserPresets(db: Queryable, ownerId: string) {
  const r = await db.query(
    'SELECT * FROM user_presets WHERE owner_id = $1 AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1000',
    [ownerId]
  );
  return r.rows.map(presetFromRow);
}

/**
 * Create or update one preset (owner only). A save older than what is stored (an old device
 * catching up) does not overwrite the newer copy, and a save older than a delete does not bring
 * the preset back; both are still kept in the history.
 */
export async function saveUserPreset(db: Queryable, ownerId: string, ownerName: string, p: CleanPreset) {
  return inTransaction(db, async (c) => {
    const cur = (await c.query('SELECT * FROM user_presets WHERE id = $1 FOR UPDATE', [p.id])).rows[0] as Row | undefined;
    if (cur && cur.owner_id !== ownerId) throw httpError(403, 'Only the account that saved this preset can change it.');
    const name = p.ownerName || ownerName;
    if (cur) {
      const storedClient = Number(cur.client_updated_at) || 0;
      const deletedAt = cur.deleted_at ? ms(cur.deleted_at) : 0;
      const stale =
        p.clientUpdatedAt !== null &&
        ((storedClient && p.clientUpdatedAt < storedClient) || (deletedAt && p.clientUpdatedAt <= deletedAt));
      if (stale) {
        await recordHistory(c, 'user_presets', p.id, ownerId, 'stale-save', { ...p, ownerId });
        return { preset: presetFromRow(cur), deleted: Boolean(cur.deleted_at), applied: false };
      }
    }
    const r = await c.query(
      `INSERT INTO user_presets (id, owner_id, owner_name, name, style_id, aspect_ratio, style, client_updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
       ON CONFLICT (id) DO UPDATE SET owner_name = EXCLUDED.owner_name, name = EXCLUDED.name,
         style_id = EXCLUDED.style_id, aspect_ratio = EXCLUDED.aspect_ratio, style = EXCLUDED.style,
         client_updated_at = EXCLUDED.client_updated_at, updated_at = now(), deleted_at = NULL
       RETURNING *`,
      [p.id, ownerId, name, p.name, p.styleId, p.aspectRatio, JSON.stringify(p.style), p.clientUpdatedAt]
    );
    const row = r.rows[0] as Row;
    await recordHistory(c, 'user_presets', p.id, ownerId, 'save', row);
    return { preset: presetFromRow(row), deleted: false, applied: true };
  });
}

/** Soft delete (owner only); the row and its history stay. */
export async function deleteUserPreset(db: Queryable, ownerId: string, id: string) {
  return inTransaction(db, async (c) => {
    const cur = (await c.query('SELECT * FROM user_presets WHERE id = $1 FOR UPDATE', [id])).rows[0] as Row | undefined;
    if (!cur) return false;
    if (cur.owner_id !== ownerId) throw httpError(403, 'Only the account that saved this preset can remove it.');
    if (cur.deleted_at) return true;
    const r = await c.query('UPDATE user_presets SET deleted_at = now() WHERE id = $1 RETURNING *', [id]);
    await recordHistory(c, 'user_presets', id, ownerId, 'delete', r.rows[0]);
    return true;
  });
}

// ---- community presets -----------------------------------------------------------------------

export async function listCommunityPresets(db: Queryable) {
  const r = await db.query('SELECT * FROM community_presets WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 2000');
  return r.rows.map(communityFromRow);
}

export async function saveCommunityPreset(
  db: Queryable,
  ownerId: string,
  ownerName: string,
  b: Record<string, unknown>
) {
  const p = cleanPresetBody(b, COMMUNITY_ID_RE);
  const description = String(b.description || '').replace(/\s+/g, ' ').trim().slice(0, 140);
  const sourcePresetId = String(b.sourcePresetId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  return inTransaction(db, async (c) => {
    const cur = (await c.query('SELECT owner_id FROM community_presets WHERE id = $1 FOR UPDATE', [p.id])).rows[0] as Row | undefined;
    if (cur && cur.owner_id !== ownerId) throw httpError(403, 'Only the account that uploaded this preset can change it.');
    const r = await c.query(
      `INSERT INTO community_presets (id, owner_id, owner_name, name, description, source_preset_id, style_id, aspect_ratio, style)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
       ON CONFLICT (id) DO UPDATE SET owner_name = EXCLUDED.owner_name, name = EXCLUDED.name,
         description = EXCLUDED.description, source_preset_id = EXCLUDED.source_preset_id,
         style_id = EXCLUDED.style_id, aspect_ratio = EXCLUDED.aspect_ratio, style = EXCLUDED.style,
         updated_at = now(), deleted_at = NULL
       RETURNING *`,
      [p.id, ownerId, p.ownerName || ownerName, p.name, description, sourcePresetId, p.styleId, p.aspectRatio, JSON.stringify(p.style)]
    );
    const row = r.rows[0] as Row;
    await recordHistory(c, 'community_presets', p.id, ownerId, 'save', row);
    return communityFromRow(row);
  });
}

export async function deleteCommunityPreset(db: Queryable, ownerId: string, id: string) {
  return inTransaction(db, async (c) => {
    const cur = (await c.query('SELECT * FROM community_presets WHERE id = $1 FOR UPDATE', [id])).rows[0] as Row | undefined;
    if (!cur) return false;
    if (cur.owner_id !== ownerId) throw httpError(403, 'Only the account that uploaded this preset can remove it.');
    if (cur.deleted_at) return true;
    const r = await c.query('UPDATE community_presets SET deleted_at = now() WHERE id = $1 RETURNING *', [id]);
    await recordHistory(c, 'community_presets', id, ownerId, 'delete', r.rows[0]);
    return true;
  });
}

// ---- preferences -----------------------------------------------------------------------------

export async function loadPreferences(db: Queryable, ownerId: string) {
  const r = await db.query('SELECT prefs, updated_at FROM user_preferences WHERE owner_id = $1', [ownerId]);
  const row = r.rows[0] as Row | undefined;
  if (!row) return null;
  return { ...asStyle(row.prefs), ownerId, updatedAt: Number(asStyle(row.prefs).updatedAt) || ms(row.updated_at) };
}

export async function savePreferences(db: Queryable, ownerId: string, prefs: Record<string, unknown>) {
  if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) throw httpError(400, 'Those preferences could not be read.');
  const json = JSON.stringify({ ...prefs, ownerId });
  if (json.length > MAX_STYLE_JSON) throw httpError(413, 'Preferences are too large to save.');
  return inTransaction(db, async (c) => {
    const r = await c.query(
      `INSERT INTO user_preferences (owner_id, prefs) VALUES ($1, $2::jsonb)
       ON CONFLICT (owner_id) DO UPDATE SET prefs = EXCLUDED.prefs, updated_at = now()
       RETURNING *`,
      [ownerId, json]
    );
    await recordHistory(c, 'user_preferences', ownerId, ownerId, 'save', r.rows[0]);
    return true;
  });
}
