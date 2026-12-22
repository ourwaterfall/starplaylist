import { useSyncExternalStore } from 'react';
import { batchQueue } from '../../utils/batchImport/browserBatch';
import type { BatchState } from '../../utils/batchImport/batchQueue';

const subscribe = (fn: () => void) => batchQueue().subscribe(fn);
const read = () => batchQueue().getState();

/** The batch upload queue's state (re-renders on every change). */
export function useBatchState(): BatchState {
  return useSyncExternalStore(subscribe, read, read);
}
