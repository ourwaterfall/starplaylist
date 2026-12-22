import React from 'react';
import { ambient } from '../../theme/tokens';
import { AMBIENT_EVENT, drawField, getAmbientPref, type ProjectedPoint } from '../../utils/ambientField';
import { exportQueue } from '../../utils/exportQueue/browserQueue';
import { isActiveStatus } from '../../utils/exportQueue/queueModel';

export interface AmbientFieldProps {
  /** Stop moving (the video is playing, or anything else needs the frame budget). */
  paused?: boolean;
  /** Draw it fainter (e.g. behind the studio, where the video is the subject). */
  dim?: boolean;
}

function readRgb(): string {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--field-rgb').trim();
    return v || '124, 200, 255';
  } catch {
    return '124, 200, 255';
  }
}

/**
 * The immersive 3D background: a slowly rolling field of light-blue points behind every screen.
 *
 * It moves only when nothing else needs the device: it stops while the video plays, while an
 * export renders, while the tab is hidden, and stays still (one drawn frame) with reduced motion or
 * data saver. It can be turned off in Settings (then nothing is drawn at all).
 */
export const AmbientField: React.FC<AmbientFieldProps> = ({ paused = false, dim = false }) => {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const [enabled, setEnabled] = React.useState<boolean>(() => getAmbientPref());
  const pausedRef = React.useRef(paused);
  pausedRef.current = paused;
  const wakeRef = React.useRef<() => void>(() => undefined);

  React.useEffect(() => {
    const onPref = () => setEnabled(getAmbientPref());
    window.addEventListener(AMBIENT_EVENT, onPref);
    window.addEventListener('storage', onPref);
    return () => {
      window.removeEventListener(AMBIENT_EVENT, onPref);
      window.removeEventListener('storage', onPref);
    };
  }, []);

  React.useEffect(() => {
    wakeRef.current();
  }, [paused]);

  React.useEffect(() => {
    if (!enabled) return undefined;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { alpha: true });
    if (!canvas || !ctx) return undefined;

    const reduceMq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const saveData = !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    const phone = window.matchMedia?.('(max-width: 1023.98px)').matches ?? false;
    const opts = {
      cols: phone ? ambient.colsPhone : ambient.colsDesktop,
      rows: phone ? ambient.rowsPhone : ambient.rowsDesktop,
      rgb: readRgb(),
    };
    const scratch: ProjectedPoint[] = [];
    let size = { width: 1, height: 1 };
    let raf = 0;
    let last = 0;
    let t = 7; // start mid-motion so the first still frame already has shape
    let exporting = false;
    const frameMs = 1000 / ambient.fpsCap;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, ambient.maxDpr);
      const w = window.innerWidth;
      const h = window.innerHeight;
      size = { width: w, height: h };
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawField(ctx, size, opts, t, scratch);
    };

    const still = () => !!reduceMq?.matches || saveData;
    const shouldRun = () => !still() && !pausedRef.current && !exporting && document.visibilityState === 'visible';

    const loop = (now: number) => {
      raf = 0;
      if (!shouldRun()) return;
      if (now - last >= frameMs) {
        const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
        last = now;
        t += dt;
        drawField(ctx, size, opts, t, scratch);
      }
      raf = requestAnimationFrame(loop);
    };
    const wake = () => {
      if (!raf && shouldRun()) {
        last = 0;
        raf = requestAnimationFrame(loop);
      }
    };
    wakeRef.current = wake;

    // pause while any export renders (subscribed directly: no React re-render per progress tick)
    let unsubQueue: (() => void) | undefined;
    try {
      const q = exportQueue();
      const check = () => {
        const next = q.manager.getState().jobs.some((j) => isActiveStatus(j.status));
        if (next !== exporting) {
          exporting = next;
          if (!next) wake();
        }
      };
      unsubQueue = q.manager.subscribe(check);
      check();
    } catch {
      /* no export queue in this context */
    }

    // theme changes recolour the field
    const mo = new MutationObserver(() => {
      opts.rgb = readRgb();
      drawField(ctx, size, opts, t, scratch);
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    resize();
    wake();
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', wake);
    reduceMq?.addEventListener?.('change', wake);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      wakeRef.current = () => undefined;
      unsubQueue?.();
      mo.disconnect();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', wake);
      reduceMq?.removeEventListener?.('change', wake);
    };
  }, [enabled]);

  if (!enabled) return null;
  return <canvas ref={canvasRef} className="ambient-field" data-dim={dim ? 'true' : 'false'} aria-hidden="true" data-testid="ambient-field" />;
};
