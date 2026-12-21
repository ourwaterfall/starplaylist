/**
 * StarDB: starplaylist's save layer. Presets, community presets and preferences go to the app's
 * own Postgres database through the server (stardb/presetApi.ts); projects and audio still go to
 * Firestore. Every save has
 *  - retries for passing failures,
 *  - an on-device outbox that keeps anything not yet saved and keeps trying until it lands,
 *  - a copy of every song's audio on the device (audioStore), and
 *  - persistent browser storage so the device copy is not cleared to free space.
 */
import { Outbox, localStorageOutbox } from './outbox';

export { withRetry, isTransientError } from './retry';
export type { OutboxJob, OutboxKind } from './outbox';

export const starOutbox = new Outbox(localStorageOutbox());

/** Ask the browser to keep this app's stored data (audio copies, outbox) instead of evicting it. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    const sm = (globalThis.navigator as Navigator | undefined)?.storage;
    if (!sm?.persist) return false;
    if (sm.persisted && (await sm.persisted())) return true;
    return await sm.persist();
  } catch {
    return false;
  }
}
