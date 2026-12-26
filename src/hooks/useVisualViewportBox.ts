import { useEffect, useState, type CSSProperties } from 'react';

/**
 * Style for a `position: fixed` overlay so it covers exactly the visible viewport
 * (window.visualViewport): it shrinks when the on-screen keyboard opens or the browser
 * chrome takes space, so a bottom sheet's footer stays on screen. Returns undefined
 * (keep `inset-0`) where visualViewport is missing or while closed.
 */
export function useVisualViewportBox(active: boolean): CSSProperties | undefined {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);

  useEffect(() => {
    if (!active || typeof window === 'undefined' || !window.visualViewport) {
      setBox(null);
      return;
    }
    const vv = window.visualViewport;
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const height = Math.round(vv.height);
        const top = Math.round(vv.offsetTop);
        setBox((prev) => (prev && prev.height === height && prev.top === top ? prev : { top, height }));
      });
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      cancelAnimationFrame(raf);
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [active]);

  if (!box || box.height <= 0) return undefined;
  return { top: box.top, height: box.height, bottom: 'auto' };
}
