/**
 * One way to make a part's lyrics (2026-12-25): an ordered list of listeners ("providers") tried in
 * turn until one answers. Every failure is classified (transcribeFailure.ts) and kept, so the song's
 * final message names the real cause (depleted Gemini credits, a rate limit, no vocals) instead of
 * whichever backup failed last.
 *
 * The import pipeline builds its list (the server - Gemini plus the server's own key backups - then
 * on-device Whisper) and calls `runTranscribeChain`; a different provider chain (e.g. free
 * providers first) only has to change that list.
 *
 * The Gemini gate: depleted credits or a missing / refused key will not fix themselves within a
 * batch, so after the first such answer the Gemini-only steps (instant sync, ...) are skipped for a
 * while instead of failing the same way for every song. A manual Retry clears it.
 */
import { classifyFailure, rootCause, TranscriptionFailure, type FailureInfo } from './transcribeFailure';

export interface TranscribeProvider<R> {
  /** 'gemini' (the server), 'on-device', ... (kept on each failure as its source). */
  id: string;
  /** Skipped (not a failure) when this says no: no key, not supported on this device, ... */
  available?: () => boolean;
  run: () => Promise<R>;
}

export interface ChainOptions<R> {
  signal?: AbortSignal;
  /** Every failure as it happens (the pipeline keeps them for the song's final message). */
  onFailure?: (info: FailureInfo) => void;
  /** An answer that is no good (e.g. no words) counts as that provider failing with this error. */
  check?: (result: R) => Error | null;
}

export class ChainFailure extends TranscriptionFailure {
  readonly failures: FailureInfo[];
  constructor(failures: FailureInfo[]) {
    super(rootCause(failures) ?? { reason: 'unknown', message: 'No listener could make the lyrics.', transient: false });
    this.failures = failures;
  }
}

export async function runTranscribeChain<R>(providers: ReadonlyArray<TranscribeProvider<R>>, opts: ChainOptions<R> = {}): Promise<R> {
  const failures: FailureInfo[] = [];
  for (const p of providers) {
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (p.available && !p.available()) continue;
    try {
      const out = await p.run();
      const bad = opts.check?.(out) ?? null;
      if (bad) throw bad;
      return out;
    } catch (err) {
      if (opts.signal?.aborted) throw err;
      const info = classifyFailure(err, p.id);
      failures.push(info);
      noteProviderFailure(info);
      opts.onFailure?.(info);
    }
  }
  throw new ChainFailure(failures);
}

// ------------------------------------------------------------------ Gemini gate

/** How long Gemini-only steps are skipped after depleted credits / a missing or refused key. */
export const GEMINI_GATE_MS = 10 * 60_000;
let gate: { until: number; info: FailureInfo } | null = null;

export function noteProviderFailure(info: FailureInfo, now = Date.now()): void {
  if (info.source && info.source !== 'gemini' && info.source !== 'instant-sync') return;
  if (info.reason === 'billing' || info.reason === 'no_key' || info.reason === 'bad_key' || info.reason === 'permission') {
    gate = { until: now + GEMINI_GATE_MS, info };
  }
}

/** The reason Gemini is skipped right now, or null. */
export function geminiGate(now = Date.now()): FailureInfo | null {
  if (gate && gate.until > now) return gate.info;
  gate = null;
  return null;
}

export function resetGeminiGate(): void {
  gate = null;
}
