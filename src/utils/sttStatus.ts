/**
 * Live status for the Models list (browser): which keys the server has, the Gemini rotation, the
 * models the Cloudflare Worker serves (nova-3 shows up once the Worker is redeployed), and the
 * sources that hit a limit / failed during this visit.
 */
import { API_KEY_ENV, type ApiKeyProvider } from './songProviders.ts';
import type { StatusContext } from './sttProviders.ts';
import { DEFAULT_STT_WORKER_URL, STT_PROXY_ROUTE, workerFetch } from './sttLadder.ts';
import { guardedFetch } from './rateGuard.ts';

export interface SttStatusSnapshot {
  ctx: StatusContext;
  gemini: { available: boolean; source?: string; models: Array<{ model: string; status: 'ready' | 'limit'; until?: number }> } | null;
}

const coolUntil: Record<string, number> = {};
const busy = new Set<string>();

/** Called by the ensemble: a source hit its limit until `until` (ms). */
export function noteSourceLimit(id: string, until: number): void {
  coolUntil[id] = Math.max(coolUntil[id] || 0, until);
}
export function noteSourceBusy(id: string, isBusy: boolean): void {
  if (isBusy) busy.add(id);
  else busy.delete(id);
}
export function runtimeStatus(): Pick<StatusContext, 'coolUntil' | 'busy'> {
  return { coolUntil: { ...coolUntil }, busy: new Set(busy) };
}

/** Server keys (provider names or env names) → the env names the registry uses. */
export function keysToEnvNames(keys: Record<string, boolean> | null | undefined): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(keys || {})) {
    const env = (API_KEY_ENV as Record<string, string>)[k as ApiKeyProvider] || k;
    out[env] = Boolean(v) || Boolean(out[env]);
  }
  return out;
}

/** Worker health through the same-origin proxy in a page (no CORS), the Worker itself elsewhere. */
const defaultStatusWorkerUrl = () => (typeof location !== 'undefined' && location.origin && location.origin !== 'null' ? STT_PROXY_ROUTE : DEFAULT_STT_WORKER_URL);

export async function loadSttStatus(fetchFn: typeof fetch = guardedFetch, workerUrl = defaultStatusWorkerUrl()): Promise<SttStatusSnapshot> {
  const workerGet = workerFetch((u, i) => fetchFn(u, i), DEFAULT_STT_WORKER_URL);
  const [server, worker] = await Promise.all([
    fetchFn('/api/stt/status', { headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null) as Promise<{ keys?: Record<string, boolean>; gemini?: SttStatusSnapshot['gemini'] } | null>,
    workerUrl
      ? (workerGet(workerUrl, { method: 'GET' })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null) as Promise<{ models?: string[] } | null>)
      : Promise.resolve(null),
  ]);
  const extraCool: Record<string, number> = {};
  const g = server?.gemini;
  if (g?.models?.length && g.models.every((m) => m.status === 'limit')) extraCool.gemini = Math.min(...g.models.map((m) => m.until || Date.now() + 60_000));
  const rt = runtimeStatus();
  const local = typeof navigator !== 'undefined' && ('gpu' in navigator || typeof WebAssembly !== 'undefined');
  return {
    ctx: { keys: keysToEnvNames(server?.keys), workerModels: worker?.models || null, localOk: local, coolUntil: { ...rt.coolUntil, ...extraCool }, busy: rt.busy, missing: server && g && !g.available ? new Set(['gemini', 'gemini-id']) : undefined },
    gemini: server?.gemini || null,
  };
}
