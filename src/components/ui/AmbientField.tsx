import React from 'react';
import { AMBIENT_EVENT, getAmbientPref } from '../../utils/ambientField';
import { exportQueue } from '../../utils/exportQueue/browserQueue';
import { isActiveStatus } from '../../utils/exportQueue/queueModel';
import { IceTunnel } from './IceEffects';

export interface AmbientFieldProps {
  /** Stop moving (the video is playing, or anything else needs the frame budget). */
  paused?: boolean;
  /** Draw it fainter (e.g. behind the studio, where the video is the subject). */
  dim?: boolean;
  /**
   * Draw the WebGL line tunnel (default on). The studio turns it off: it was only ever a paused,
   * dimmed frame there, but it kept a full-screen WebGL canvas and its compositor layer alive
   * under the stage. On a tablet that pushed Chrome past its GPU memory budget while the video
   * played, and Chrome dropped tiles of the stage, time readout and top bar (they flashed to the
   * background). The aurora gradients behind it stay.
   */
  tunnel?: boolean;
}

/** True while any export renders (subscribed directly to the queue: no re-render per progress tick). */
function useExporting(): boolean {
  const [exporting, setExporting] = React.useState(false);
  React.useEffect(() => {
    try {
      const q = exportQueue();
      const check = () => setExporting(q.manager.getState().jobs.some((j) => isActiveStatus(j.status)));
      const unsub = q.manager.subscribe(check);
      check();
      return unsub;
    } catch {
      return undefined; // no export queue in this context
    }
  }, []);
  return exporting;
}

/**
 * The immersive 3D background behind every screen: the React Bits line-spiral tunnel in the
 * theme's ice blue (it replaced the old rolling wave of points, Dec 2026).
 *
 * It moves only when nothing else needs the device: it stops while the video plays, while an
 * export renders, while the tab is hidden, and holds still with reduced motion or data saver
 * (IceTunnel handles those). It can be turned off in Settings (then nothing is drawn at all).
 */
export const AmbientField: React.FC<AmbientFieldProps> = ({ paused = false, dim = false, tunnel = true }) => {
  const [enabled, setEnabled] = React.useState<boolean>(() => getAmbientPref());
  const exporting = useExporting();

  React.useEffect(() => {
    const onPref = () => setEnabled(getAmbientPref());
    window.addEventListener(AMBIENT_EVENT, onPref);
    window.addEventListener('storage', onPref);
    return () => {
      window.removeEventListener(AMBIENT_EVENT, onPref);
      window.removeEventListener('storage', onPref);
    };
  }, []);

  if (!enabled) return null;
  return (
    <div className="ambient-field ambient-spiral" data-dim={dim ? 'true' : 'false'} aria-hidden="true" data-testid="ambient-field">
      <div className="ambient-aurora ambient-aurora--a" />
      <div className="ambient-aurora ambient-aurora--b" />
      {tunnel && <IceTunnel paused={paused || exporting} opacity={1} fade={0.5} interactive={false} />}
    </div>
  );
};
