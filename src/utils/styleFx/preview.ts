/**
 * "Preview in the player" for every style's effect picker: the running live preview (livePreview.ts)
 * carries a style patch (one effect forced), and the editor's live player lays it over a COPY of the
 * style for its few seconds. Nothing is saved; an export never applies it (renderLyricFrame only reads
 * it for the live player's own frames, `livePreview` set and not exporting).
 *
 * rain lyrics v1 keeps its own scope (rainPreview.ts); this scope is for the styles drawn with
 * components/StyleFxSection.tsx.
 */
import type { LyricStyleConfig } from '../../types/studio';
import { livePreviewFor, startLivePreview, stopLivePreview } from '../livePreview';

export const STYLE_FX_SCOPE = 'style-fx';

export interface StyleFxPreviewData {
  /** The style it is for (another style's frames ignore it). */
  styleId: string;
  patch: Partial<LyricStyleConfig>;
}

/** The style with a patch laid over it: top-level keys replaced, nested settings objects merged. */
export function mergeStylePatch(style: LyricStyleConfig, patch: Partial<LyricStyleConfig>): LyricStyleConfig {
  const out = { ...style } as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    const cur = out[k];
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && cur && typeof cur === 'object' && !Array.isArray(cur) ? { ...(cur as object), ...(v as object) } : v;
  }
  return out as unknown as LyricStyleConfig;
}

/** Does a frame draw the running preview? Only the live player's own frames, never an export. */
export const styleFxPreviewApplies = (o: { livePreview?: boolean; renderQuality?: string }) => Boolean(o.livePreview) && o.renderQuality !== 'export';

let cache: { token: number; src: LyricStyleConfig; out: LyricStyleConfig } | null = null;

/** The style a live-player frame draws: the running preview's patch over it, or the style itself. */
export function styleWithFxPreview(style: LyricStyleConfig, o: { livePreview?: boolean; renderQuality?: string }, now?: number): LyricStyleConfig {
  if (!styleFxPreviewApplies(o)) return style;
  const lp = livePreviewFor<StyleFxPreviewData>(STYLE_FX_SCOPE, now);
  if (!lp || lp.data.styleId !== style.animationStyle) {
    cache = null;
    return style;
  }
  // the same object every frame of one preview (renderers cache by style identity)
  if (cache && cache.token === lp.token && cache.src === style) return cache.out;
  cache = { token: lp.token, src: style, out: mergeStylePatch(style, lp.data.patch) };
  return cache.out;
}

/** Plays a patch in the live player (or stops it when that row is the one playing). */
export function toggleStyleFxPreview(current: string, key: string, data: StyleFxPreviewData): void {
  if (current === key) stopLivePreview();
  else startLivePreview<StyleFxPreviewData>(STYLE_FX_SCOPE, key, data);
}
