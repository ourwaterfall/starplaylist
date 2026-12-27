/**
 * Fast, low-quota fallback Gemini model for lyrics transcription / generation / sync.
 *
 * The server's lyrics pipeline uses its configured model first (`gemini-helium` for identify /
 * search / alignment / word sync, `gemini-3.5-transcribe` on v1beta for the optional verbatim
 * draft pass). When a primary model is unavailable (model not found, 429 quota / rate limit,
 * 500/503 overloaded, or timed out), the same request is retried immediately on Gemini 3.5 Flash
 * Lite so the user still gets fast, accurate lyrics instead of hanging past proxy timeouts.
 *
 * Gemini 3.5 Flash Lite supports audio, structured JSON schemas, streaming, and
 * `thinking_level` (`minimal` | `low` | `medium` | `high`), and typically responds in ~1–3 s.
 */
export const LYRICS_FALLBACK_MODEL = 'gemini-3.5-flash-lite';

/**
 * Last-resort model: Gemini 3.8 Flash. It is tried only after every configured model (and the
 * 3.5 Flash Lite fallback) has used its usual attempts and failed because the model could not
 * serve the request (404 / not found, 429 / quota / RESOURCE_EXHAUSTED, 500-504 / UNAVAILABLE,
 * timeouts). Auth and bad-request errors still fail straight away (see isModelUnavailableError).
 * It never receives `thinking_level: 'minimal'` or a `thinking_budget` (see generationConfigFor).
 */
export const LYRICS_LAST_RESORT_MODEL = 'gemini-3.8-flash';

/** Thinking levels supported by both primary and fallback lyrics models. */
export const FALLBACK_THINKING_LEVELS = ['low', 'medium', 'high'] as const;

/**
 * The models a lyrics call tries, in order: configured models first, then Gemini 3.5 Flash Lite,
 * then Gemini 3.8 Flash as the last resort.
 * Set `includeFallback = false` for specialized endpoints (such as `gemini-3.5-transcribe` on
 * `v1beta`) where callers fall straight back to the next pipeline stage instead.
 */
export function buildModelChain(...configured: Array<string | null | undefined>): string[] {
  const chain: string[] = [];
  for (const m of configured) {
    const id = String(m || '').trim();
    if (id && !chain.includes(id)) chain.push(id);
  }
  if (!chain.includes(LYRICS_FALLBACK_MODEL)) chain.push(LYRICS_FALLBACK_MODEL);
  if (!chain.includes(LYRICS_LAST_RESORT_MODEL)) chain.push(LYRICS_LAST_RESORT_MODEL);
  return chain;
}

/** True for the last-resort model (Gemini 3.8 Flash). */
export function isLastResortModel(model: string): boolean {
  return String(model || '').trim() === LYRICS_LAST_RESORT_MODEL;
}

/** The chain without the last-resort model (the models that get their usual retries). */
export function usualModels(chain: string[]): string[] {
  return chain.filter((m) => !isLastResortModel(m));
}

/**
 * The generation config to send to `model`. For Gemini 3.8 Flash, `thinking_budget` /
 * `thinkingBudget` are dropped and a `minimal` thinking level is raised to `low`; every other
 * model gets the config unchanged.
 */
export function generationConfigFor<T extends Record<string, unknown> | undefined>(model: string, cfg: T): T {
  if (!cfg || !isLastResortModel(model)) return cfg;
  const out: Record<string, unknown> = { ...cfg };
  delete out.thinking_budget;
  delete out.thinkingBudget;
  for (const key of ['thinking_level', 'thinkingLevel'] as const) {
    if (typeof out[key] === 'string' && String(out[key]).toLowerCase() === 'minimal') out[key] = 'low';
  }
  const tc = out.thinkingConfig ?? out.thinking_config;
  if (tc && typeof tc === 'object') {
    const t: Record<string, unknown> = { ...(tc as Record<string, unknown>) };
    delete t.thinking_budget;
    delete t.thinkingBudget;
    for (const key of ['thinking_level', 'thinkingLevel'] as const) {
      if (typeof t[key] === 'string' && String(t[key]).toLowerCase() === 'minimal') t[key] = 'low';
    }
    if ('thinkingConfig' in out) out.thinkingConfig = t;
    else out.thinking_config = t;
  }
  return out as T;
}

function errorText(err: unknown): string {
  if (err instanceof Error) {
    const extra = (err as { status?: unknown; code?: unknown }).status ?? (err as { code?: unknown }).code;
    return `${extra ?? ''} ${err.message}`;
  }
  if (err && typeof err === 'object') {
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err);
}

/**
 * True when the error means "this model can't serve the request right now" (so another model
 * may), false for problems a different model won't fix (bad API key, permission, bad input).
 */
export function isModelUnavailableError(err: unknown): boolean {
  const msg = errorText(err);
  if (/API_KEY_INVALID|invalid api key|PERMISSION_DENIED|PAYMENT_REQUIRED|prepayment credits|credits? (?:are )?(?:depleted|exhausted)|insufficient credits?|\b401\b|\b402\b|\b403\b/i.test(msg)) return false;
  return /\b(404|408|429|500|502|503|504)\b|NOT_FOUND|not found|is not supported|RESOURCE_EXHAUSTED|quota|rate limit|UNAVAILABLE|overloaded|INTERNAL|DEADLINE_EXCEEDED|timed? ?out|timeout|aborted|ECONNRESET|socket hang up|fetch failed|temporar/i.test(
    msg
  );
}

/**
 * Optimal thinking level for forced-alignment word sync on each model.
 * - `gemini-helium`: `'medium'` balances precision with speed (~5-8s) and avoids both `'high'`
 *   timeouts (45s+ on 60s chunks) and `'low'` stalls.
 * - `gemini-3.5-flash-lite`: `'low'` finishes in ~2-3s with strong timing accuracy.
 */
export function wordSyncThinkingLevel(model: string, mode: 'chunk' | 'closeup' = 'chunk'): 'low' | 'medium' {
  const id = String(model || '').trim().toLowerCase();
  if (id.includes('flash-lite')) return 'low';
  if (id.includes('helium')) return 'medium';
  return mode === 'closeup' ? 'low' : 'medium';
}

/**
 * Per-model attempt timeout (ms) for word sync so a slow primary model aborts cleanly while
 * leaving enough budget for the fast fallback model to succeed inside the same chunk.
 */
export function wordSyncAttemptTimeoutMs(model: string, mode: 'chunk' | 'closeup' = 'chunk'): number {
  const id = String(model || '').trim().toLowerCase();
  if (mode === 'closeup') {
    if (id.includes('flash-lite')) return 10_000;
    if (id.includes('helium')) return 14_000;
    return 12_000;
  }
  if (id.includes('flash-lite')) return 16_000;
  if (id.includes('helium')) return 24_000;
  return 20_000;
}

/**
 * Moves any temporarily cooling-down models to the end of `chain` so subsequent chunks go
 * straight to a healthy model instead of repeating timeouts.
 */
export function prioritizeAvailableModels(
  chain: readonly string[],
  isCoolingDown: (model: string) => boolean
): string[] {
  const ready: string[] = [];
  const cooling: string[] = [];
  for (const m of chain) {
    if (isCoolingDown(m)) cooling.push(m);
    else ready.push(m);
  }
  return [...ready, ...cooling];
}

/**
 * Run `run(model)` on each model of the chain until one succeeds. Moves on only when the error
 * says the model is unavailable or timed out; any other error is thrown straight away.
 */
export async function withModelFallback<T>(
  chain: string[],
  run: (model: string) => Promise<T>,
  label = 'Gemini call',
  log: (msg: string) => void = (m) => console.log(m),
  opts?: { signal?: AbortSignal; onUnavailable?: (model: string, err: unknown) => void }
): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < chain.length; i++) {
    if (opts?.signal?.aborted) {
      throw opts.signal.reason ?? new Error(`${label} aborted`);
    }
    const model = chain[i];
    try {
      return await run(model);
    } catch (err) {
      lastErr = err;
      if (opts?.signal?.aborted) throw err;
      const next = chain[i + 1];
      if (!next || !isModelUnavailableError(err)) throw err;
      opts?.onUnavailable?.(model, err);
      log(`${label}: ${model} unavailable (${errorText(err).trim().slice(0, 140)}), falling back to ${next}`);
    }
  }
  throw lastErr;
}
