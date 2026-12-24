/**
 * Spatial glass specular cursor tracking (interface only — never touches video renderers).
 *
 * Updates --gx / --gy percentage coordinates on glass cards, dialogs, and theme tiles so a soft
 * directional rim sheen and interior light bloom follow the pointer smoothly on fine-pointer
 * devices. Automatically dormant on touch devices and when prefers-reduced-motion is set.
 */

const SELECTOR = '.ui-card, .ui-dialog, .theme-tile, .auth-card, .stage-plinth, [data-tilt]';

export function computeSpecularPercent(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number }
): { x: number; y: number } {
  const x = rect.width > 0 ? Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100)) : 50;
  const y = rect.height > 0 ? Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100)) : 0;
  return { x, y };
}

export function installSpatialGlow(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => undefined;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return () => undefined;
  if (!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return () => undefined;

  let active: HTMLElement | null = null;
  let pendingX = 0;
  let pendingY = 0;
  let raf = 0;

  const flush = () => {
    raf = 0;
    if (!active) return;
    const rect = active.getBoundingClientRect();
    const { x, y } = computeSpecularPercent(pendingX, pendingY, rect);
    active.style.setProperty('--gx', `${x.toFixed(1)}%`);
    active.style.setProperty('--gy', `${y.toFixed(1)}%`);
  };

  const onMove = (ev: PointerEvent) => {
    const target = (ev.target as HTMLElement | null)?.closest?.(SELECTOR) as HTMLElement | null;
    if (active && active !== target) {
      active.removeAttribute('data-lit');
    }
    active = target;
    if (!active) return;
    active.setAttribute('data-lit', 'true');
    pendingX = ev.clientX;
    pendingY = ev.clientY;
    if (!raf) raf = requestAnimationFrame(flush);
  };

  const onLeave = () => {
    if (active) {
      active.removeAttribute('data-lit');
      active = null;
    }
  };

  document.addEventListener('pointermove', onMove, { passive: true });
  document.addEventListener('pointerleave', onLeave, { passive: true });

  return () => {
    if (raf) cancelAnimationFrame(raf);
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerleave', onLeave);
    if (active) active.removeAttribute('data-lit');
  };
}
