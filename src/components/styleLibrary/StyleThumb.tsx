import React, { useState } from 'react';
import type { AspectRatio, LyricAnimationStyle } from '../../types/studio';
import { styleThumbUrl } from '../../data/styleThumbs';

interface StyleThumbProps {
  styleId: LyricAnimationStyle;
  aspectRatio: AspectRatio;
  label: string;
  swatchBg: string;
  swatchFg: string;
  /** First cards on screen: load right away instead of lazily. */
  eager?: boolean;
}

const ASPECT: Record<string, number> = { '16:9': 16 / 9, '4:3': 4 / 3, '1:1': 1, '9:16': 9 / 16 };

/**
 * A style's pre-rendered thumbnail (public/style-thumbs/<id>.webp) fitted in its box, letterboxed
 * on black like the live preview. A plain lazily decoded <img>: no canvas, no renderer, no work on
 * the main thread while the library scrolls. A style without a thumbnail yet shows its swatch.
 */
export const StyleThumb: React.FC<StyleThumbProps> = React.memo(({ styleId, aspectRatio, label, swatchBg, swatchFg, eager = false }) => {
  const [failed, setFailed] = useState(false);
  const ratio = ASPECT[aspectRatio] ?? 16 / 9;
  // the box is 16:9: wide styles fill its width, square / tall ones its height
  const fit = ratio >= 16 / 9 ? { width: '100%', height: 'auto' } : { height: '100%', width: 'auto' };
  if (failed) {
    return (
      <span
        className="absolute inset-0 flex items-center justify-center"
        style={{ background: `linear-gradient(135deg, ${swatchBg} 55%, ${swatchFg} 160%)` }}
        aria-hidden="true"
      >
        <span className="text-[22px] font-bold tracking-tight" style={{ color: swatchFg }}>
          {label}
        </span>
      </span>
    );
  }
  return (
    <span className="absolute inset-0 flex items-center justify-center overflow-hidden" aria-hidden="true">
      <img
        src={styleThumbUrl(styleId)}
        alt=""
        draggable={false}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        // eslint-disable-next-line react/no-unknown-property
        fetchPriority={eager ? 'high' : 'low'}
        onError={() => setFailed(true)}
        className="block max-w-full max-h-full select-none"
        style={{ ...fit, aspectRatio: String(ratio) }}
      />
    </span>
  );
});
StyleThumb.displayName = 'StyleThumb';

/** Warm the browser cache with the first few thumbnails sequentially while the Style tab sits idle. */
export function prefetchStyleThumbs(ids: string[]): () => void {
  if (typeof window === 'undefined' || ids.length === 0) return () => undefined;
  let cancelled = false;
  let nextTimer = 0;
  const loadAt = (idx: number) => {
    if (cancelled || idx >= ids.length) return;
    const img = new Image();
    img.decoding = 'async';
    const advance = () => {
      if (cancelled || idx + 1 >= ids.length) return;
      nextTimer = window.setTimeout(() => loadAt(idx + 1), 120);
    };
    img.onload = advance;
    img.onerror = advance;
    img.src = styleThumbUrl(ids[idx]);
  };
  const run = () => loadAt(0);
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
  if (w.requestIdleCallback) {
    const h = w.requestIdleCallback(run, { timeout: 3000 });
    return () => {
      cancelled = true;
      w.cancelIdleCallback?.(h);
      if (nextTimer) window.clearTimeout(nextTimer);
    };
  }
  const t = window.setTimeout(run, 1200);
  return () => {
    cancelled = true;
    window.clearTimeout(t);
    if (nextTimer) window.clearTimeout(nextTimer);
  };
}
