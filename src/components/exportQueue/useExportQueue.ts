import { useSyncExternalStore } from 'react';
import { exportQueue } from '../../utils/exportQueue/browserQueue';
import type { QueueState } from '../../utils/exportQueue/queueModel';
import type { QueueUiState } from '../../utils/exportQueue/browserQueue';

/** Live queue state (jobs + progress). */
export function useQueueState(): QueueState {
  const q = exportQueue();
  return useSyncExternalStore(
    (fn) => q.manager.subscribe(fn),
    () => q.manager.getState(),
    () => q.manager.getState()
  );
}

/** Panel open / toasts / settings. */
export function useQueueUi(): QueueUiState {
  const q = exportQueue();
  return useSyncExternalStore(
    (fn) => q.subscribeUi(fn),
    () => q.getUi(),
    () => q.getUi()
  );
}
