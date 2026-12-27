/**
 * The browser side of the preset database: every saved preset, community upload and preference
 * goes through the app's own server (/api/presets, /api/community-presets, /api/preferences), which
 * keeps them in Postgres. No Firestore and no Firestore rules are involved.
 *
 * Errors are shaped for the StarDB outbox (stardb/retry.ts isTransientError):
 *  - offline, timeouts, 5xx and 503 "database not set up / waking up" are passing failures: the
 *    save stays on the device and is tried again until it lands;
 *  - 401 (sign-in lapsed) stays queued until the user is signed in again;
 *  - 403 (someone else's preset) and 400/413 (bad or too large) are real refusals.
 */
import type { CommunityPreset, SavedStylePreset, UserPreferences } from '../types/studio';
import { guardedFetch } from '../utils/rateGuard';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface PresetApiOptions {
  /** The signed-in user's Google (Firebase) ID token; throws when nobody is signed in. */
  getToken: () => Promise<string>;
  fetchFn?: FetchLike;
  timeoutMs?: number;
}

export type PresetBody = Pick<SavedStylePreset, 'id' | 'name' | 'styleId' | 'aspectRatio' | 'style'> & {
  ownerName?: string;
  updatedAt?: number;
};

export type CommunityBody = Pick<CommunityPreset, 'id' | 'name' | 'styleId' | 'aspectRatio' | 'style'> & {
  ownerName?: string;
  description?: string;
  sourcePresetId?: string;
};

export class PresetApiError extends Error {
  code: string;
  status: number;
  constructor(message: string, status: number, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function errorCodeForStatus(status: number): string {
  if (status === 401) return 'unauthenticated';
  if (status === 403) return 'permission-denied';
  if (status === 400 || status === 413) return 'invalid-argument';
  return 'unavailable';
}

function isSavedPreset(p: unknown): p is SavedStylePreset {
  const x = p as Record<string, unknown> | null;
  return Boolean(x && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.styleId === 'string' && x.style && typeof x.style === 'object');
}

export function createPresetApi(opts: PresetApiOptions) {
  const fetchFn: FetchLike = opts.fetchFn ?? ((i, init) => guardedFetch(i, init));
  const timeoutMs = opts.timeoutMs ?? 15_000;

  async function request(method: string, path: string, body?: unknown, auth = true): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = {};
    if (auth) headers.Authorization = `Bearer ${await opts.getToken()}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(timeoutMs) : undefined;
    const resp = await fetchFn(path, {
      method,
      cache: 'no-store',
      headers,
      ...(signal ? { signal } : {}),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!resp.ok) {
      const msg = typeof json.error === 'string' && json.error ? json.error : `The server answered ${resp.status}.`;
      throw new PresetApiError(msg, resp.status, errorCodeForStatus(resp.status));
    }
    return json;
  }

  return {
    /** This account's saved presets (never anyone else's). */
    async listPresets(): Promise<SavedStylePreset[]> {
      const j = await request('GET', '/api/presets');
      const list = Array.isArray(j.presets) ? j.presets.filter(isSavedPreset) : [];
      return list.map((p) => ({ ...p, source: 'cloud' as const })).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    },
    /** Create or update one preset. Resolves once it is in the database. */
    async savePreset(p: PresetBody): Promise<SavedStylePreset | null> {
      const j = await request('POST', '/api/presets', {
        id: p.id,
        name: p.name,
        styleId: p.styleId,
        aspectRatio: p.aspectRatio,
        style: p.style,
        ...(p.ownerName ? { ownerName: p.ownerName } : {}),
        ...(p.updatedAt ? { updatedAt: p.updatedAt } : {}),
      });
      return isSavedPreset(j.preset) ? { ...j.preset, source: 'cloud' } : null;
    },
    async deletePreset(id: string): Promise<void> {
      await request('DELETE', `/api/presets/${encodeURIComponent(id)}`);
    },
    /** Everybody's community uploads. Needs no sign-in. */
    async listCommunity(): Promise<CommunityPreset[]> {
      const j = await request('GET', '/api/community-presets', undefined, false);
      return Array.isArray(j.presets) ? (j.presets.filter(isSavedPreset) as unknown as CommunityPreset[]) : [];
    },
    async publishCommunity(body: CommunityBody): Promise<CommunityPreset> {
      const j = await request('POST', '/api/community-presets', body);
      if (!isSavedPreset(j.preset)) throw new PresetApiError('The server did not confirm the upload.', 502, 'unavailable');
      return j.preset as unknown as CommunityPreset;
    },
    async deleteCommunity(id: string): Promise<void> {
      await request('DELETE', `/api/community-presets/${encodeURIComponent(id)}`);
    },
    async loadPreferences(): Promise<UserPreferences | null> {
      const j = await request('GET', '/api/preferences');
      return (j.preferences as UserPreferences | null) ?? null;
    },
    async savePreferences(prefs: UserPreferences): Promise<void> {
      await request('PUT', '/api/preferences', { preferences: prefs });
    },
  };
}

export type PresetApi = ReturnType<typeof createPresetApi>;
