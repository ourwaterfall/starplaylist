/**
 * Soft 3D tilt for cards marked `data-tilt` (style thumbnails, project cards, theme cards): while a
 * mouse moves over one, it leans a few degrees toward the pointer and a pale light follows it.
 * One delegated listener for the whole app; touch screens get a CSS press-in instead, and
 * reduced motion turns it off. UI only; no app state.
 */
const MAX_DEG = 5;

export function tiltFor(rect: { left: number; top: number; width: number; height: number }, x: number, y: number) {
  const px = Math.min(1, Math.max(0, (x - rect.left) / Math.max(1, rect.width)));
  const py = Math.min(1, Math.max(0, (y - rect.top) / Math.max(1, rect.height)));
  return {
    rx: (0.5 - py) * 2 * MAX_DEG,
    ry: (px - 0.5) * 2 * MAX_DEG,
    mx: px * 100,
    my: py * 100,
  };
}

export function installTilt(doc: Document = document): () => void {
  const win = doc.defaultView;
  if (!win?.matchMedia) return () => undefined;
  const fine = win.matchMedia('(hover: hover) and (pointer: fine)');
  const reduce = win.matchMedia('(prefers-reduced-motion: reduce)');
  let current: HTMLElement | null = null;
  let frame = 0;
  let lastEvent: PointerEvent | null = null;

  const reset = (el: HTMLElement | null) => {
    if (!el) return;
    el.style.removeProperty('--rx');
    el.style.removeProperty('--ry');
    el.removeAttribute('data-tilting');
  };

  const apply = () => {
    frame = 0;
    const e = lastEvent;
    if (!e || !current) return;
    const r = current.getBoundingClientRect();
    const t = tiltFor(r, e.clientX, e.clientY);
    current.style.setProperty('--rx', `${t.rx.toFixed(2)}deg`);
    current.style.setProperty('--ry', `${t.ry.toFixed(2)}deg`);
    current.style.setProperty('--mx', `${t.mx.toFixed(1)}%`);
    current.style.setProperty('--my', `${t.my.toFixed(1)}%`);
    current.setAttribute('data-tilting', 'true');
  };

  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || !fine.matches || reduce.matches) return;
    const el = (e.target as Element | null)?.closest?.('[data-tilt]') as HTMLElement | null;
    if (el !== current) {
      reset(current);
      current = el;
    }
    if (!current) return;
    lastEvent = e;
    if (!frame) frame = win.requestAnimationFrame(apply);
  };
  const onLeave = (e: PointerEvent) => {
    if (!current) return;
    const to = e.relatedTarget as Node | null;
    if (to && current.contains(to)) return;
    if ((e.target as Element | null)?.closest?.('[data-tilt]') !== current) return;
    reset(current);
    current = null;
  };

  doc.addEventListener('pointermove', onMove, { passive: true });
  doc.addEventListener('pointerout', onLeave, { passive: true });
  return () => {
    doc.removeEventListener('pointermove', onMove);
    doc.removeEventListener('pointerout', onLeave);
    if (frame) win.cancelAnimationFrame(frame);
    reset(current);
  };
}
