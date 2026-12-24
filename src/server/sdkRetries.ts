/**
 * The Interactions API of @google/genai runs on its own request layer that ignores
 * httpOptions.retryOptions and retries every 408 / 429 / 5xx up to 4 more times (30 s of backoff).
 * Measured Dec 2026 against a fake Gemini answering 429: ONE /api/transcribe made 25 requests and
 * took 33 s, spending the user's quota 5x and stalling past the app's own model fallback. With this
 * our fallback chain and the client's retries are the only retries.
 */
import type { GoogleGenAI } from '@google/genai';

export function disableInteractionsSdkRetries(client: GoogleGenAI): void {
  const inter = client.interactions as unknown as { create: (params: unknown, options?: Record<string, unknown>) => unknown };
  const original = inter.create.bind(inter);
  inter.create = (params: unknown, options?: Record<string, unknown>) => original(params, { maxRetries: 0, ...(options || {}) });
}
