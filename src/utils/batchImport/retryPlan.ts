/**
 * What a queue item's next try does differently (2026-12-25). The 3 tries used to repeat the exact
 * same request, so a song that failed once failed 3/3 the same way. Each later try now changes
 * strategy: a lighter sync effort (Ultra Max -> Powerful -> Normal: fewer AI calls, shorter
 * requests), and after a rate limit (or on the last try) one part at a time instead of side by side.
 * Pure (tested).
 */
import type { SyncEffort } from '../syncSettings';
import type { FailureReason } from '../transcribeFailure';

export interface RetryStrategy {
  syncEffort: SyncEffort;
  /** Parts transcribed at once (undefined: the device's default). */
  partsAtOnce?: number;
  /** Shown on the item while this try runs (null on a first try). */
  label: string | null;
}

const LOWER: Record<SyncEffort, SyncEffort> = { max: 'powerful', powerful: 'fastest', fastest: 'fastest' };
const NAMES: Record<SyncEffort, string> = { max: 'Ultra Max', powerful: 'Powerful', fastest: 'Normal' };

export function retryStrategy(chosen: SyncEffort, attempt: number, lastReason?: FailureReason | null): RetryStrategy {
  if (attempt <= 1) return { syncEffort: chosen, label: null };
  const effort = attempt === 2 ? LOWER[chosen] : 'fastest';
  const oneAtATime = lastReason === 'rate_limit' || attempt >= 3;
  const parts: string[] = [];
  if (effort !== chosen) parts.push(`${NAMES[effort]} sync`);
  if (oneAtATime) parts.push('one part at a time');
  return {
    syncEffort: effort,
    ...(oneAtATime ? { partsAtOnce: 1 } : {}),
    label: `Try ${attempt}: ${parts.length ? parts.join(', ') : 'trying again'}`,
  };
}
