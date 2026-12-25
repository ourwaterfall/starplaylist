import React from 'react';
import { crystal } from '../../theme/tokens';
import { AMBIENT_EVENT, getAmbientPref } from '../../utils/ambientField';
import { createCrystalRenderer, parseColor, type CrystalColors, type CrystalRenderer, type CrystalVariant } from '../../utils/crystal3d';
import { exportQueue } from '../../utils/exportQueue/browserQueue';
import { isActiveStatus } from '../../utils/exportQueue/queueModel';
import { isCalmMotion, onMotionChange } from '../../utils/motionPref';
import { followParallax, subscribeParallax } from '../../utils/parallax';
import { StarGlyph } from './StarGlyph';

export interface CrystalSceneProps {
  variant?: CrystalVariant;
  /** hold still (e.g. something else needs the frame budget) */
  paused?: boolean;
  className?: string;
}

function readColors(): CrystalColors {
  const cs = getComputedStyle(document.documentElement);
  return {
    ice: parseColor(cs.getPropertyValue('--accent-hover'), [0.75, 0.9, 1]),
    sky: parseColor(cs.getPropertyValue('--accent'), [0.49, 0.78, 1]),
    deep: parseColor(cs.getPropertyValue('--accent-deep'), [0.12, 0.5, 0.82]),
  };
}

/**
 * The 3D ice star constellation (WebGL). Loaded lazily (its own small chunk) through `Crystal`.
 *
 * Interactive: drag to smoothly orbit/spin the 3D star constellation with inertial glide, or tap
 * for a crisp celebratory spin. Respects frame budget rules (pauses off-screen, hidden tab,
 * exporting, reduced motion, or data saver) and paces software WebGL renderers cleanly.
 */
const CrystalScene: React.FC<CrystalSceneProps> = ({ variant = 'hero', paused = false, className = '' }) => {
  const wrapRef = React.useRef<HTMLDivElement | null>(null);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const [failed, setFailed] = React.useState(false);
  const pausedRef = React.useRef(paused);
  pausedRef.current = paused;
  const wakeRef = React.useRef<() => void>(() => undefined);

  React.useEffect(() => wakeRef.current(), [paused]);

  // layout effect: the first still frame is drawn before the screen paints, so a freshly opened
  // screen never shows an empty canvas for a frame
  React.useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return undefined;
    const renderer: CrystalRenderer | null = createCrystalRenderer(canvas, variant, readColors());
    if (!renderer) {
      setFailed(true);
      return undefined;
    }
    const reduceMq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const saveData = !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    let motionOn = getAmbientPref();
    // calm motion (phones / tablets / embedded previews by default): a still star that only moves
    // while it is dragged or spinning down from a tap
    let calm = isCalmMotion();
    let onScreen = true;
    let exporting = false;
    let raf = 0;
    let softTimer = 0;
    let last = 0;
    let t = 2.2; // a pleasing first still frame
    let frameMs = renderer.isSoftware ? 1000 / 24 : 1000 / 60;
    let slow = 0;
    let boost = 0;
    let boostVel = 0;
    let pitch = 0;
    let dragging = false;
    let moved = false;
    let dragX = 0;
    let dragY = 0;
    const tilt = { x: 0, y: 0 };

    const draw = () => renderer.render({ t, tiltX: tilt.x, tiltY: tilt.y, spinBoost: boost, pitchBoost: pitch });
    const resize = () => {
      const r = wrap.getBoundingClientRect();
      const cap = renderer.isSoftware ? 1 : window.innerWidth < 1024 ? crystal.maxDprPhone : crystal.maxDprDesktop;
      let dpr = Math.min(window.devicePixelRatio || 1, cap);
      // never more than ~0.6 MP of fragments
      const px = r.width * r.height * dpr * dpr;
      if (px > crystal.maxPixels) dpr *= Math.sqrt(crystal.maxPixels / px);
      renderer.resize(r.width, r.height, dpr);
      draw();
    };
    const interacting = () => dragging || Math.abs(boostVel) > 0.05 || Math.abs(pitch) > 0.01;
    const running = () =>
      motionOn &&
      (!calm || interacting()) &&
      !reduceMq?.matches &&
      !saveData &&
      onScreen &&
      !pausedRef.current &&
      !exporting &&
      document.visibilityState === 'visible';

    const scheduleNext = () => {
      if (!running()) return;
      if (renderer.isSoftware) {
        softTimer = window.setTimeout(() => {
          softTimer = 0;
          if (running()) raf = requestAnimationFrame(loop);
        }, 42);
      } else {
        raf = requestAnimationFrame(loop);
      }
    };

    const loop = (now: number) => {
      raf = 0;
      if (!running()) return;
      const elapsed = last ? now - last : frameMs;
      if (elapsed >= frameMs - 2) {
        const dt = Math.min(0.1, elapsed / 1000);
        last = now;
        t += dt;
        followParallax(tilt, dt);
        if (!dragging) {
          boostVel *= Math.exp(-dt * 2.2);
          boost += boostVel * dt;
          pitch *= Math.exp(-dt * 3.5);
        }
        draw();
        if (!renderer.isSoftware && frameMs < 20) {
          slow = elapsed > 24 ? slow + 1 : Math.max(0, slow - 1);
          if (slow > 45) frameMs = 1000 / 30;
        }
      }
      scheduleNext();
    };
    const wake = () => {
      if (!raf && !softTimer && running()) {
        last = 0;
        raf = requestAnimationFrame(loop);
      }
    };
    wakeRef.current = wake;

    const io = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver((entries) => {
          onScreen = entries.some((e) => e.isIntersecting);
          wake();
        })
      : null;
    io?.observe(wrap);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(wrap);

    let unsubQueue: (() => void) | undefined;
    try {
      const q = exportQueue();
      const check = () => {
        const next = q.manager.getState().jobs.some((j) => isActiveStatus(j.status));
        if (next !== exporting) {
          exporting = next;
          wake();
        }
      };
      unsubQueue = q.manager.subscribe(check);
      check();
    } catch {
      /* no export queue here */
    }

    const unsubTilt = subscribeParallax();
    const unsubMotion = onMotionChange(() => {
      calm = isCalmMotion();
      wake();
    });
    const onPref = () => {
      motionOn = getAmbientPref();
      wake();
    };
    const mo = new MutationObserver(() => {
      renderer.setColors(readColors());
      draw();
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const onLost = (e: Event) => {
      e.preventDefault();
      setFailed(true);
    };
    canvas.addEventListener('webglcontextlost', onLost);

    // Drag to spin smoothly in 3D, or quick tap for a burst spin
    const onDown = (e: PointerEvent) => {
      dragging = true;
      moved = false;
      dragX = e.clientX;
      dragY = e.clientY;
      try { wrap.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      wake();
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - dragX;
      const dy = e.clientY - dragY;
      if (Math.hypot(dx, dy) > 4) moved = true;
      dragX = e.clientX;
      dragY = e.clientY;
      boost += dx * 0.018;
      boostVel = dx * 0.22;
      pitch = Math.max(-0.45, Math.min(0.45, pitch + dy * 0.008));
      draw();
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      if (!moved) boostVel += 7.4;
      wake();
    };
    wrap.addEventListener('pointerdown', onDown);
    wrap.addEventListener('pointermove', onMove);
    wrap.addEventListener('pointerup', onUp);
    wrap.addEventListener('pointercancel', onUp);

    resize();
    wake();
    document.addEventListener('visibilitychange', wake);
    window.addEventListener(AMBIENT_EVENT, onPref);
    reduceMq?.addEventListener?.('change', wake);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      if (softTimer) clearTimeout(softTimer);
      wakeRef.current = () => undefined;
      io?.disconnect();
      ro?.disconnect();
      mo.disconnect();
      unsubQueue?.();
      unsubTilt();
      unsubMotion();
      canvas.removeEventListener('webglcontextlost', onLost);
      wrap.removeEventListener('pointerdown', onDown);
      wrap.removeEventListener('pointermove', onMove);
      wrap.removeEventListener('pointerup', onUp);
      wrap.removeEventListener('pointercancel', onUp);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener(AMBIENT_EVENT, onPref);
      reduceMq?.removeEventListener?.('change', wake);
      renderer.dispose();
    };
  }, [variant]);

  return (
    <div ref={wrapRef} className={`crystal-scene ${className}`} data-variant={variant} data-testid="crystal-scene" aria-hidden="true">
      <span className="crystal-halo" />
      {failed ? <StarGlyph className="crystal-fallback" /> : <canvas ref={canvasRef} className="crystal-canvas" />}
    </div>
  );
};

export default CrystalScene;
