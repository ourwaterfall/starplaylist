/**
 * Community preset library on Supabase (free tier), over plain fetch (no SDK).
 *
 *  - Reading: anyone, with the project's publishable key (public by design; row level security
 *    decides what it may do).
 *  - Uploading / updating / removing: each browser gets its own Supabase guest (anonymous) user the
 *    first time it uploads; the table only lets a user change rows whose owner is their own id.
 *  - Setup: run supabase/community_presets.sql in the Supabase SQL editor, turn on anonymous
 *    sign-ins, and fill in src/config/supabase.ts (or VITE_SUPABASE_URL / VITE_SUPABASE_KEY).
 */
import type { CommunityPreset, SavedStylePreset } from './types/studio';
import { communityRowForUpload, rowToCommunityPreset, type CommunityPresetRow } from './utils/communityPresets';
import { SUPABASE_KEY as CFG_KEY, SUPABASE_URL as CFG_URL } from './config/supabase';

const ENV = (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};
const URL_BASE = String(ENV.VITE_SUPABASE_URL || CFG_URL || '').trim().replace(/\/+$/, '');
const KEY = String(ENV.VITE_SUPABASE_KEY || CFG_KEY || '').trim();
const TABLE = 'community_presets';
const LIMIT = 500;
const SESSION_KEY = 'starplaylist.supabase.session.v1';

export function communityConfigured(): boolean {
  return /^https:\/\/[^/]+$/.test(URL_BASE) && KEY.length > 20;
}

export class CommunityError extends Error {
  constructor(
    message: string,
    public kind: 'not-configured' | 'not-set-up' | 'paused' | 'auth' | 'denied' | 'network' | 'other' = 'other'
  ) {
    super(message);
  }
}

/** Plain-language message for a failure (shown in the app). */
export function communityErrorMessage(err: unknown): string {
  if (err instanceof CommunityError) {
    switch (err.kind) {
      case 'not-configured':
        return 'Community presets are not connected yet (Supabase keys missing).';
      case 'not-set-up':
        return 'The community presets table is missing in Supabase (run the setup SQL).';
      case 'paused':
        return 'The community library is asleep (Supabase project paused). Try again in a minute.';
      case 'auth':
        return 'Could not sign in to the community library (turn on anonymous sign-ins in Supabase).';
      case 'denied':
        return 'Only the person who uploaded this preset can change it.';
      case 'network':
        return 'Could not reach the community library. Check your connection.';
      default:
        return err.message || 'Something went wrong with community presets.';
    }
  }
  return err instanceof Error && err.message ? err.message : 'Something went wrong with community presets.';
}

async function call(path: string, init: RequestInit & { token?: string } = {}): Promise<Response> {
  if (!communityConfigured()) throw new CommunityError('not configured', 'not-configured');
  const headers = new Headers(init.headers);
  headers.set('apikey', KEY);
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  let res: Response;
  try {
    res = await fetch(`${URL_BASE}${path}`, { ...init, headers });
  } catch {
    throw new CommunityError('network', 'network');
  }
  if (res.ok) return res;
  let detail = '';
  try {
    detail = await res.text();
  } catch {
    /* ignore */
  }
  if (res.status === 404 && /community_presets|relation|schema cache/i.test(detail)) throw new CommunityError(detail, 'not-set-up');
  if (/PGRST205|PGRST106|does not exist/i.test(detail)) throw new CommunityError(detail, 'not-set-up');
  if (res.status === 540 || res.status === 503 || /paused/i.test(detail)) throw new CommunityError(detail, 'paused');
  if (res.status === 401 || res.status === 403 || /row-level security|42501/i.test(detail)) {
    throw new CommunityError(detail || 'denied', path.startsWith('/auth/') ? 'auth' : 'denied');
  }
  if (res.status === 422 && path.startsWith('/auth/')) throw new CommunityError(detail, 'auth');
  throw new CommunityError(detail || `HTTP ${res.status}`, 'other');
}

// ---- guest session ----------------------------------------------------------------------------

interface Session {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user_id: string;
}

function readSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    const s = raw ? (JSON.parse(raw) as Session) : null;
    return s && s.access_token && s.refresh_token && s.user_id ? s : null;
  } catch {
    return null;
  }
}

function storeSession(json: Record<string, unknown>): Session {
  const user = (json.user || {}) as { id?: string };
  const expiresIn = Number(json.expires_in) || 3600;
  const s: Session = {
    access_token: String(json.access_token || ''),
    refresh_token: String(json.refresh_token || ''),
    expires_at: Number(json.expires_at) || Math.floor(Date.now() / 1000) + expiresIn,
    user_id: String(user.id || ''),
  };
  if (!s.access_token || !s.user_id) throw new CommunityError('no session', 'auth');
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  } catch {
    /* private mode: the session lives for this page only */
  }
  memSession = s;
  return s;
}

let memSession: Session | null = null;
let pending: Promise<Session> | null = null;

/** The community user id of this browser, if it already has one (no network). */
export function communityUserId(): string | null {
  return (memSession || readSession())?.user_id || null;
}

async function session(): Promise<Session> {
  if (pending) return pending;
  pending = (async () => {
    const cur = memSession || readSession();
    const now = Math.floor(Date.now() / 1000);
    if (cur && cur.expires_at - 60 > now) return (memSession = cur);
    if (cur) {
      try {
        const res = await call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: cur.refresh_token }) });
        return storeSession(await res.json());
      } catch (err) {
        if (err instanceof CommunityError && (err.kind === 'network' || err.kind === 'paused')) throw err;
        // refresh token gone: fall through to a new guest user
      }
    }
    const res = await call('/auth/v1/signup', { method: 'POST', body: JSON.stringify({ data: {} }) });
    return storeSession(await res.json());
  })();
  try {
    return await pending;
  } finally {
    pending = null;
  }
}

// ---- library ----------------------------------------------------------------------------------

export async function fetchCommunityPresets(): Promise<CommunityPreset[]> {
  const res = await call(`/rest/v1/${TABLE}?select=*&order=updated_at.desc&limit=${LIMIT}`);
  const rows = (await res.json()) as CommunityPresetRow[];
  return (Array.isArray(rows) ? rows : []).map(rowToCommunityPreset).filter((p): p is CommunityPreset => p !== null);
}

/**
 * Keeps the library fresh: loads now, then every `everyMs` while the page is visible and again when
 * it comes back to the front. Returns the stop function.
 */
export function listenCommunityPresets(onUpdate: (list: CommunityPreset[]) => void, onError: (err: unknown) => void, everyMs = 45000): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const tick = async () => {
    if (stopped) return;
    try {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') onUpdate(await fetchCommunityPresets());
    } catch (err) {
      if (!stopped) onError(err);
    }
    if (!stopped) timer = setTimeout(tick, everyMs);
  };
  const onVisible = () => {
    if (document.visibilityState === 'visible') {
      if (timer) clearTimeout(timer);
      void tick();
    }
  };
  if (!communityConfigured()) {
    onError(new CommunityError('not configured', 'not-configured'));
    return () => undefined;
  }
  void tick();
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
  };
}

/** Upload (or update) one of your saved presets. Returns the entry as saved. */
export async function publishCommunityPreset(
  source: Pick<SavedStylePreset, 'id' | 'name' | 'styleId' | 'aspectRatio' | 'style'>,
  extra: { ownerName?: string; description?: string }
): Promise<CommunityPreset> {
  const s = await session();
  const row = communityRowForUpload(source, s.user_id, extra, new Date().toISOString());
  const res = await call(`/rest/v1/${TABLE}?on_conflict=owner,source_id`, {
    method: 'POST',
    token: s.access_token,
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify(row),
  });
  const out = (await res.json()) as CommunityPresetRow[];
  const saved = rowToCommunityPreset(Array.isArray(out) ? out[0] : (out as unknown as CommunityPresetRow));
  if (!saved) throw new CommunityError('The upload came back empty.', 'other');
  return saved;
}

export async function deleteCommunityPreset(id: string): Promise<void> {
  const s = await session();
  const res = await call(`/rest/v1/${TABLE}?id=eq.${encodeURIComponent(id)}&owner=eq.${encodeURIComponent(s.user_id)}`, {
    method: 'DELETE',
    token: s.access_token,
    headers: { Prefer: 'return=representation' },
  });
  const gone = (await res.json()) as unknown[];
  if (Array.isArray(gone) && gone.length === 0) throw new CommunityError('denied', 'denied');
}
