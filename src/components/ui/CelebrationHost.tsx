import React from 'react';
import { batchQueue } from '../../utils/batchImport/browserBatch';
import { celebrate, setCelebrateGuard } from '../../utils/celebrate';
import { PENDING_STATUSES } from '../../utils/batchImport/queueModel';
import { exportQueue } from '../../utils/exportQueue/browserQueue';
import { isActiveStatus } from '../../utils/exportQueue/queueModel';

/**
 * Mounted once at the app root. Fires the small ice burst when a video export finishes, or when
 * the last song of a batch finishes syncing. Reads the queues' own events: it changes nothing.
 */
export const CelebrationHost: React.FC = () => {
  React.useEffect(() => {
    const offs: Array<() => void> = [];
    try {
      const q = exportQueue();
      setCelebrateGuard(() => q.manager.getState().jobs.some((j) => isActiveStatus(j.status)));
      const seen = new Set(q.manager.getState().jobs.filter((j) => j.status === 'done').map((j) => j.id));
      offs.push(
        q.manager.subscribe(() => {
          let fresh = false;
          for (const j of q.manager.getState().jobs) {
            if (j.status === 'done' && !seen.has(j.id)) {
              seen.add(j.id);
              fresh = true;
            }
          }
          // after the render is over, so the burst never competes with it
          if (fresh) window.setTimeout(() => celebrate({ y: window.innerHeight * 0.3 }), 120);
        })
      );
    } catch {
      /* no export queue in this context */
    }
    try {
      const b = batchQueue();
      let wasBusy = b.getState().items.some((i) => PENDING_STATUSES.includes(i.status));
      offs.push(
        b.subscribe((s) => {
          const busy = s.items.some((i) => PENDING_STATUSES.includes(i.status));
          if (wasBusy && !busy && s.items.some((i) => i.status === 'done')) celebrate();
          wasBusy = busy;
        })
      );
    } catch {
      /* no batch queue in this context */
    }
    return () => {
      offs.forEach((f) => f());
      setCelebrateGuard(() => false);
    };
  }, []);
  return null;
};
