/**
 * Free cloud AI clients for the AI tab (2026-12-24). No key, no setup, no cost for the user:
 *
 * - Gemini: the app's own key, through the server (/api/agent-models, /api/agent-chat,
 *   /api/agent-image), signed-in users only.
 * - Pollinations Classic: called from the BROWSER so its limit (1 reply / 45 s per network) is the
 *   user's own, not shared by everyone on the server's IP. text.pollinations.ai/openai (OpenAI
 *   shape), image.pollinations.ai/prompt/... (JPEG). Both send CORS headers (checked 2026-12-24).
 * - AI Horde: community GPUs, anonymous key "0000000000", async submit + poll, from the browser.
 *
 * Everything network-facing takes an injected fetch / sleep so it is tested without a network
 * (cloudProviders.test.ts).
 */
import { parseHordeModels, POLLINATIONS_LIMITS, type CloudModel, type ModelKind } from './cloudCatalog';
import { ProviderError, ProviderLimitError, parseRetryAfter, retryAfterFromText, trimMessages, type ChatMessage } from './cloudFallback';

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface NetDeps {
  fetch: Fetch;
  sleep: (ms: number) => Promise<void>;
  signal?: AbortSignal;
  now?: () => number;
}

export const POLLINATIONS_TEXT_URL = 'https://text.pollinations.ai/openai';
export const POLLINATIONS_IMAGE_BASE = 'https://image.pollinations.ai/prompt/';
export const HORDE_BASE = 'https://aihorde.net/api/v2';
export const HORDE_ANON_KEY = '0000000000';
export const HORDE_CLIENT_AGENT = 'ourstarplaylist:1.0:ourstarplaylist@gmail.com';

/** Char budgets per provider (prompt incl. the tool list). Pollinations' documented limit is 16,000. */
export const PROMPT_BUDGET: Record<'gemini' | 'pollinations' | 'horde', number> = {
  gemini: 60_000,
  pollinations: POLLINATIONS_LIMITS.promptChars - 600,
  horde: 9_000,
};

async function readJson(r: Response): Promise<Record<string, unknown> | null> {
  try {
    return (await r.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function errText(j: Record<string, unknown> | null, fallback: string): string {
  const e = j?.error;
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string') return String((e as { message: string }).message);
  if (typeof j?.message === 'string') return j.message;
  return fallback;
}

/* ------------------------------------------------------------------ Gemini (server) --------- */

export interface GeminiCatalog {
  text: CloudModel[];
  image: CloudModel[];
  defaultText: string;
  defaultImage: string;
}

export async function geminiModels(d: NetDeps, authHeaders: () => Promise<Record<string, string>>): Promise<GeminiCatalog> {
  const r = await d.fetch('/api/agent-models', { headers: { Accept: 'application/json', ...(await authHeaders()) }, signal: d.signal });
  const j = await readJson(r);
  if (!r.ok) throw new ProviderError('gemini', errText(j, `Gemini model list failed (HTTP ${r.status})`), r.status, r.status === 401 || r.status === 503);
  return {
    text: Array.isArray(j?.text) ? (j!.text as CloudModel[]) : [],
    image: Array.isArray(j?.image) ? (j!.image as CloudModel[]) : [],
    defaultText: String(j?.defaultText || ''),
    defaultImage: String(j?.defaultImage || ''),
  };
}

export async function geminiChat(
  messages: ChatMessage[],
  o: { model: string; temperature: number; maxTokens: number },
  d: NetDeps,
  authHeaders: () => Promise<Record<string, string>>
): Promise<string> {
  const r = await d.fetch('/api/agent-chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ messages: trimMessages(messages, PROMPT_BUDGET.gemini), model: o.model, temperature: o.temperature, maxTokens: o.maxTokens }),
    signal: d.signal,
  });
  const j = await readJson(r);
  if (r.status === 429) {
    const sec = Number(j?.retryAfterSec) || parseRetryAfter(r.headers.get('retry-after'), 60);
    throw new ProviderLimitError('gemini', errText(j, 'Gemini free quota reached'), sec, 429);
  }
  if (r.status === 401) throw new ProviderError('gemini', 'Sign in to use the app’s Gemini.', 401, true);
  if (r.status === 503 && /key/i.test(errText(j, ''))) throw new ProviderError('gemini', errText(j, 'No Gemini key on the server'), 503, true);
  if (!r.ok || typeof j?.text !== 'string') throw new ProviderError('gemini', errText(j, `Gemini failed (HTTP ${r.status})`), r.status);
  return j.text as string;
}

export async function geminiImage(prompt: string, size: { width: number; height: number }, d: NetDeps, authHeaders: () => Promise<Record<string, string>>): Promise<Blob> {
  const r = await d.fetch('/api/agent-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ prompt: prompt.slice(0, 1500), width: size.width, height: size.height }),
    signal: d.signal,
  });
  const j = await readJson(r);
  if (r.status === 429) throw new ProviderLimitError('gemini', errText(j, 'Gemini image quota reached'), Number(j?.retryAfterSec) || parseRetryAfter(r.headers.get('retry-after'), 300), 429);
  if (!r.ok || typeof j?.data !== 'string') throw new ProviderError('gemini', errText(j, `Gemini image failed (HTTP ${r.status})`), r.status, r.status === 401 || r.status === 404 || r.status === 503);
  const bin = atob(j.data as string);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: String(j.mime || 'image/png') });
}

/* ------------------------------------------------------------------ Pollinations ------------ */

function pollinationsLimit(r: Response, j: Record<string, unknown> | null, fallbackSec: number): ProviderLimitError {
  const msg = errText(j, r.status === 503 ? 'Pollinations is busy' : 'Pollinations free limit reached');
  const sec = r.headers.get('retry-after') ? parseRetryAfter(r.headers.get('retry-after'), fallbackSec) : retryAfterFromText(msg) ?? fallbackSec;
  return new ProviderLimitError('pollinations', msg, sec, r.status);
}

export async function pollinationsChat(messages: ChatMessage[], o: { temperature?: number }, d: NetDeps): Promise<string> {
  const r = await d.fetch(POLLINATIONS_TEXT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'openai-fast', messages: trimMessages(messages, PROMPT_BUDGET.pollinations), temperature: o.temperature, private: true }),
    signal: d.signal,
  });
  if (r.status === 402 || r.status === 429 || r.status === 503) throw pollinationsLimit(r, await readJson(r), r.status === 503 ? 20 : POLLINATIONS_LIMITS.textEverySec);
  const j = await readJson(r);
  if (!r.ok) throw new ProviderError('pollinations', errText(j, `Pollinations failed (HTTP ${r.status})`), r.status);
  const choices = j?.choices as Array<{ message?: { content?: unknown } }> | undefined;
  const text = choices?.[0]?.message?.content;
  if (typeof text !== 'string') throw new ProviderError('pollinations', 'Pollinations sent an empty reply', r.status);
  return text;
}

/** Fits a size into Pollinations' 768 px limit, keeping the shape (multiples of 8). */
export function clampImageSize(width: number, height: number, max = POLLINATIONS_LIMITS.imageMaxPx): { width: number; height: number } {
  const w = Math.max(64, Number(width) || 768);
  const h = Math.max(64, Number(height) || 768);
  const k = Math.min(1, max / Math.max(w, h));
  const r8 = (n: number) => Math.max(64, Math.floor((n * k) / 8) * 8);
  return { width: r8(w), height: r8(h) };
}

export function pollinationsImageUrl(prompt: string, size: { width: number; height: number }, seed: number, model = 'sana'): string {
  const s = clampImageSize(size.width, size.height);
  const p = encodeURIComponent(prompt.replace(/\s+/g, ' ').trim().slice(0, 600));
  return `${POLLINATIONS_IMAGE_BASE}${p}?width=${s.width}&height=${s.height}&nologo=true&private=true&safe=true&model=${encodeURIComponent(model)}&seed=${Math.abs(Math.floor(seed)) % 1_000_000_000}`;
}

export async function pollinationsImage(prompt: string, size: { width: number; height: number }, d: NetDeps, seed = Math.floor(Math.random() * 1e9)): Promise<Blob> {
  const r = await d.fetch(pollinationsImageUrl(prompt, size, seed), { signal: d.signal });
  if (r.status === 402 || r.status === 429 || r.status === 503) throw pollinationsLimit(r, await readJson(r), r.status === 503 ? 20 : POLLINATIONS_LIMITS.imageEverySec);
  const type = (r.headers.get('content-type') || '').toLowerCase();
  if (!r.ok || !type.startsWith('image/')) throw new ProviderError('pollinations', errText(await readJson(r), `Pollinations image failed (HTTP ${r.status})`), r.status);
  return r.blob();
}

/* ------------------------------------------------------------------ AI Horde ---------------- */

const hordeHeaders = (json = false): Record<string, string> => ({
  apikey: HORDE_ANON_KEY,
  'Client-Agent': HORDE_CLIENT_AGENT,
  Accept: 'application/json',
  ...(json ? { 'Content-Type': 'application/json' } : {}),
});

export async function hordeModels(kind: ModelKind, d: NetDeps): Promise<CloudModel[]> {
  const r = await d.fetch(`${HORDE_BASE}/status/models?type=${kind}`, { headers: hordeHeaders(), signal: d.signal });
  if (!r.ok) throw new ProviderError('horde', `AI Horde model list failed (HTTP ${r.status})`, r.status);
  return parseHordeModels(await r.json(), kind);
}

/** A chat as one plain completion prompt (Horde workers take raw text). */
export function hordePrompt(messages: ChatMessage[]): string {
  const parts = trimMessages(messages, PROMPT_BUDGET.horde).map((m) => `${m.role === 'system' ? 'System' : m.role === 'user' ? 'User' : 'Assistant'}: ${m.content.trim()}`);
  return `${parts.join('\n\n')}\n\nAssistant:`;
}

export interface HordeProgress {
  queuePosition: number;
  waitSec: number;
  processing: boolean;
}

async function hordeSubmit(path: string, body: unknown, d: NetDeps): Promise<string> {
  const r = await d.fetch(`${HORDE_BASE}${path}`, { method: 'POST', headers: hordeHeaders(true), body: JSON.stringify(body), signal: d.signal });
  const j = await readJson(r);
  if (r.status === 429 || r.status === 503) throw new ProviderLimitError('horde', errText(j, 'AI Horde is busy'), parseRetryAfter(r.headers.get('retry-after'), 30), r.status);
  if (!r.ok || typeof j?.id !== 'string') throw new ProviderError('horde', errText(j, `AI Horde refused the request (HTTP ${r.status})`), r.status);
  return j.id as string;
}

async function hordePoll(
  statusPath: string,
  d: NetDeps,
  o: { everyMs: number; maxMs: number; onProgress?: (p: HordeProgress) => void; cancelPath: string; isStopped?: () => boolean }
): Promise<Record<string, unknown>> {
  const now = d.now || (() => Date.now());
  const start = now();
  for (;;) {
    if (o.isStopped?.()) {
      void d.fetch(`${HORDE_BASE}${o.cancelPath}`, { method: 'DELETE', headers: hordeHeaders() }).catch(() => undefined);
      throw new Error('Stopped');
    }
    const r = await d.fetch(`${HORDE_BASE}${statusPath}`, { headers: hordeHeaders(), signal: d.signal });
    const j = await readJson(r);
    if (r.status === 429) {
      await d.sleep(parseRetryAfter(r.headers.get('retry-after'), 5) * 1000);
      continue;
    }
    if (!r.ok || !j) throw new ProviderError('horde', errText(j, `AI Horde status failed (HTTP ${r.status})`), r.status);
    if (j.faulted) throw new ProviderError('horde', 'AI Horde: the worker failed this request');
    if (j.is_possible === false) throw new ProviderError('horde', 'AI Horde: no worker can serve this model right now');
    if (j.done) return j;
    o.onProgress?.({ queuePosition: Number(j.queue_position) || 0, waitSec: Number(j.wait_time) || 0, processing: Number(j.processing) > 0 });
    if (now() - start > o.maxMs) {
      void d.fetch(`${HORDE_BASE}${o.cancelPath}`, { method: 'DELETE', headers: hordeHeaders() }).catch(() => undefined);
      throw new ProviderLimitError('horde', `AI Horde queue is long (about ${Math.round((Number(j.wait_time) || 60) / 60)} min)`, Math.min(600, Math.max(30, Number(j.wait_time) || 60)), 503);
    }
    await d.sleep(o.everyMs);
  }
}

export async function hordeChat(
  messages: ChatMessage[],
  o: { model?: string; maxTokens: number; temperature: number; onProgress?: (p: HordeProgress) => void; isStopped?: () => boolean; maxWaitMs?: number },
  d: NetDeps
): Promise<string> {
  const id = await hordeSubmit(
    '/generate/text/async',
    {
      prompt: hordePrompt(messages),
      params: { max_length: Math.min(512, Math.max(64, o.maxTokens)), max_context_length: 4096, temperature: Math.max(0.05, o.temperature), n: 1, stop_sequence: ['\nUser:', '\nSystem:'] },
      ...(o.model ? { models: [o.model] } : {}),
    },
    d
  );
  const j = await hordePoll(`/generate/text/status/${id}`, d, { everyMs: 2500, maxMs: o.maxWaitMs ?? 150_000, onProgress: o.onProgress, cancelPath: `/generate/text/status/${id}`, isStopped: o.isStopped });
  const gens = j.generations as Array<{ text?: unknown }> | undefined;
  const text = String(gens?.[0]?.text ?? '').replace(/\n(User|System):[\s\S]*$/, '').trim();
  if (!text) throw new ProviderError('horde', 'AI Horde sent an empty reply');
  return text;
}

export async function hordeImage(
  prompt: string,
  o: { models?: string[]; width?: number; height?: number; onProgress?: (p: HordeProgress) => void; isStopped?: () => boolean; maxWaitMs?: number },
  d: NetDeps
): Promise<Blob> {
  const s = clampImageSize(o.width || 512, o.height || 512, 512);
  const id = await hordeSubmit(
    '/generate/async',
    { prompt: prompt.slice(0, 900), params: { width: s.width, height: s.height, steps: 20, n: 1 }, ...(o.models?.length ? { models: o.models } : {}), r2: true, nsfw: false, censor_nsfw: true, shared: false },
    d
  );
  await hordePoll(`/generate/check/${id}`, d, { everyMs: 5000, maxMs: o.maxWaitMs ?? 240_000, onProgress: o.onProgress, cancelPath: `/generate/status/${id}`, isStopped: o.isStopped });
  const r = await d.fetch(`${HORDE_BASE}/generate/status/${id}`, { headers: hordeHeaders(), signal: d.signal });
  const j = await readJson(r);
  const url = (j?.generations as Array<{ img?: unknown; censored?: unknown }> | undefined)?.[0]?.img;
  if (typeof url !== 'string' || !/^https:/.test(url)) throw new ProviderError('horde', 'AI Horde finished without a picture');
  const img = await d.fetch(url, { signal: d.signal });
  if (!img.ok) throw new ProviderError('horde', `Could not download the AI Horde picture (HTTP ${img.status})`, img.status);
  return img.blob();
}
