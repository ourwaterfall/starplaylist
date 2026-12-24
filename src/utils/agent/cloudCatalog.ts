/**
 * The AI tab's model catalog (2026-12-24, the user: "don't do local models; use models from the web
 * that are completely free, no setup needed, no cost"). Three free cloud providers, read live:
 *
 *   gemini        the app's own Gemini key on the server (/api/agent-models lists what it offers)
 *   pollinations  Pollinations Classic, anonymous, called from the browser (per user IP)
 *   horde         AI Horde, anonymous community GPUs (apikey 0000000000), slower queues
 *
 * Pure (tested in cloudCatalog.test.ts). The server imports the Gemini ranking from here too.
 */

export type ProviderId = 'gemini' | 'pollinations' | 'horde';
export type ModelKind = 'text' | 'image';

export interface CloudModel {
  /** Provider's own model id (Gemini without the "models/" prefix). */
  id: string;
  provider: ProviderId;
  kind: ModelKind;
  label: string;
  /** "fast" / "medium" / "slow (queue)" */
  speed: string;
  /** The real free limits, one short line. */
  limits: string;
  note?: string;
  /** AI Horde: workers serving it right now, jobs queued, estimated wait (s). */
  workers?: number;
  queued?: number;
  etaSec?: number;
}

export const PROVIDER_LABEL: Record<ProviderId, string> = { gemini: 'Gemini (app)', pollinations: 'Pollinations', horde: 'AI Horde' };
export const DEFAULT_ORDER: ProviderId[] = ['gemini', 'pollinations', 'horde'];

export const POLLINATIONS_LIMITS = {
  /** Measured 2026-12-24: a second reply inside 45 s answers 402 FREE_LIMIT with Retry-After: 45. */
  textEverySec: 45,
  imageEverySec: 45,
  /** Prompt limit incl. the tool list (documented). */
  promptChars: 16_000,
  imageMaxPx: 768,
};

export const POLLINATIONS_TEXT_MODEL: CloudModel = {
  id: 'openai-fast',
  provider: 'pollinations',
  kind: 'text',
  label: 'openai-fast',
  speed: 'fast (~3-5 s)',
  limits: '1 reply / 45 s per network, ~100 a day, 16k-char prompt',
  note: 'No key. Pollinations routes it to a small fast model.',
};
export const POLLINATIONS_IMAGE_MODEL: CloudModel = {
  id: 'sana',
  provider: 'pollinations',
  kind: 'image',
  label: 'sana',
  speed: 'fast (~5 s)',
  limits: '1 picture / 45 s, up to 768×768',
  note: 'No key.',
};

/* ------------------------------------------------------------------ Gemini ------------------ */

export interface GeminiModelInfo {
  name?: string;
  displayName?: string;
  supportedActions?: string[];
  inputTokenLimit?: number;
  outputTokenLimit?: number;
}

/** Models no chat/tool turn should use (audio-only, embeddings, live, robotics, TTS...). */
const NOT_CHAT = /(embed|aqa|tts|audio|live|robotics|computer-use|imagen|veo|lyria|transcribe|learnlm|nano|banana|-image)/i;

function geminiVersion(id: string): number {
  const m = /gemini-(\d+(?:\.\d+)?)/i.exec(id);
  return m ? Number(m[1]) : 0;
}

/**
 * Ranks the server's generateContent models for the chat default: the newest stable Flash-Lite
 * first (fastest, the largest free daily quota), then the newest Flash; previews / experiments /
 * Pro / Gemma after them. Gemini 1.x is dropped (retired).
 */
export function rankGeminiTextModels(models: readonly GeminiModelInfo[]): CloudModel[] {
  const out: Array<CloudModel & { score: number }> = [];
  const seen = new Set<string>();
  for (const m of models) {
    const id = String(m.name || '').replace(/^models\//, '').trim();
    if (!id || seen.has(id)) continue;
    const actions = m.supportedActions || [];
    if (!actions.includes('generateContent')) continue;
    if (NOT_CHAT.test(id)) continue;
    const isGemma = /^gemma/i.test(id);
    if (!isGemma && !/^gemini/i.test(id)) continue;
    const v = geminiVersion(id);
    if (!isGemma && v > 0 && v < 2) continue;
    seen.add(id);
    const lite = /flash-lite/i.test(id);
    const flash = /flash/i.test(id) && !lite;
    const pro = /pro/i.test(id);
    const unstable = /preview|exp/i.test(id);
    let score = v * 10;
    if (lite) score += 300;
    else if (flash) score += 200;
    else if (pro) score += 50;
    if (isGemma) score = 20;
    if (unstable) score -= 150;
    out.push({
      id,
      provider: 'gemini',
      kind: 'text',
      label: m.displayName || id,
      speed: lite ? 'fastest' : flash ? 'fast' : isGemma ? 'medium' : pro ? 'slower' : 'fast',
      limits: lite ? 'free tier, largest daily quota' : pro ? 'free tier, small daily quota' : 'free tier daily quota',
      note: unstable ? 'preview' : isGemma ? 'open model' : undefined,
      score,
    });
  }
  out.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return out.map(({ score: _s, ...m }) => m);
}

/** Gemini models that draw pictures through generateContent (e.g. gemini-*-flash-image). */
export function geminiImageModels(models: readonly GeminiModelInfo[]): CloudModel[] {
  const out: CloudModel[] = [];
  for (const m of models) {
    const id = String(m.name || '').replace(/^models\//, '').trim();
    if (!id || !/^gemini/i.test(id) || !/image/i.test(id) || /tts|audio|live/i.test(id)) continue;
    if (!(m.supportedActions || []).includes('generateContent')) continue;
    if (out.some((x) => x.id === id)) continue;
    out.push({ id, provider: 'gemini', kind: 'image', label: m.displayName || id, speed: 'fast', limits: 'free tier quota is small or none; falls back to Pollinations', note: /preview/i.test(id) ? 'preview' : undefined });
  }
  // stable before preview, newest first
  out.sort((a, b) => Number(/preview/i.test(a.id)) - Number(/preview/i.test(b.id)) || geminiVersion(b.id) - geminiVersion(a.id));
  return out;
}

/* ------------------------------------------------------------------ AI Horde ---------------- */

export interface HordeStatusModel {
  name?: string;
  count?: number;
  queued?: number;
  jobs?: number;
  eta?: number;
  performance?: number;
  type?: string;
}

/** /api/v2/status/models?type=text|image → catalog rows, the busiest-served first. */
export function parseHordeModels(json: unknown, kind: ModelKind): CloudModel[] {
  if (!Array.isArray(json)) return [];
  const byName = new Map<string, CloudModel>();
  for (const raw of json as HordeStatusModel[]) {
    const name = String(raw?.name || '').trim();
    const count = Number(raw?.count) || 0;
    if (!name || count <= 0) continue;
    const eta = Math.max(0, Number(raw?.eta) || 0);
    const prev = byName.get(name);
    if (prev) {
      // the same model listed twice (e.g. a stray leading space): add the workers up
      prev.workers = (prev.workers || 0) + count;
      continue;
    }
    byName.set(name, {
      id: name,
      provider: 'horde',
      kind,
      label: name.includes('/') ? name.split('/').slice(1).join('/') : name,
      speed: eta <= 20 ? 'medium (queue)' : eta <= 120 ? 'slow (queue)' : 'very slow (long queue)',
      limits: kind === 'text' ? 'no key; anonymous requests wait behind kudos users' : 'no key; anonymous queue, often minutes; 512×512',
      workers: count,
      queued: Math.round(Number(raw?.queued) || 0),
      etaSec: eta,
    });
  }
  return [...byName.values()].sort((a, b) => (b.workers || 0) - (a.workers || 0) || (a.etaSec || 0) - (b.etaSec || 0) || a.id.localeCompare(b.id));
}

/** Roleplay / uncensored finetunes: kept in the list, never picked by default. */
const RP_HINT = /(lumimaid|heretic|abliterat|uncensor|drummer|skyfall|erp|rp-|-rp\b|nsfw|mythomax|fimbul|stheno|cydonia|magnum|euryale)/i;
const INSTRUCT_HINT = /(instruct|-it\b|-it-|chat|qwen|llama-3|gemma|mistral|phi)/i;

/** The Horde text model the agent uses when the user picked none: an instruct model with a short queue. */
export function pickHordeTextModel(models: readonly CloudModel[]): CloudModel | null {
  const ok = models.filter((m) => m.kind === 'text' && (m.workers || 0) > 0);
  const score = (m: CloudModel) => (RP_HINT.test(m.id) ? -100 : 0) + (INSTRUCT_HINT.test(m.id) ? 30 : 0) - Math.min(60, (m.etaSec || 0) / 2) + Math.min(10, (m.workers || 0) * 2);
  return [...ok].sort((a, b) => score(b) - score(a))[0] || null;
}

/** The Horde image models with workers, shortest wait first (the Horde picks any when none is named). */
export function pickHordeImageModels(models: readonly CloudModel[], max = 3): string[] {
  return models
    .filter((m) => m.kind === 'image' && (m.workers || 0) > 0 && !/nsfw|hentai|pony/i.test(m.id))
    .sort((a, b) => (a.etaSec || 0) - (b.etaSec || 0))
    .slice(0, max)
    .map((m) => m.id);
}
