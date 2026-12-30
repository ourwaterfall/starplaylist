/**
 * Maps a project's active LyricStyleConfig to ONLY the CSS font descriptors that style actually
 * renders with. Prevents PreviewCanvas, videoExport, and the Style Library from downloading fonts
 * for 20+ unrelated styles (or 50 random fonts at once) on initial mount.
 */
import type { LyricStyleConfig } from '../types/studio';
import { ourplaylistFontLoads } from './ourplaylistShared';
import { primoFontLoads } from './primoFonts';
import { vibeyV1FontLoads } from './vibeyV1Style';
import { rincvzV1FontLoads } from './rincvzV1Style';
import { ezretV1FontLoads } from './ezretV1Style';
import { evx2FontLoads } from './evx2Style';
import { sirErokV1FontLoads } from './sirErokV1Style';
import { sirErokV2FontLoads } from './sirErokV2Style';
import { rainLyricsV1FontLoads } from './rainLyricsV1Style';
import { ilhamV3FontLoads } from './ilhamV3Style';
import { ilhamV5FontLoads } from './ilhamV5Style';
import { ourplaylist3FontLoads } from './ourplaylist3Style';
import { ourplaylist4FontLoads } from './ourplaylist4Style';
import { typographyEditV1FontLoads } from './typographyEditV1Style';
import { typographyEditV2FontLoads } from './typographyEditV2Style';
import { typographyEditV3FontLoads } from './typographyEditV3Style';
import { typographyEditV4FontLoads } from './typographyEditV4Style';
import { typographyEditV5FontLoads } from './typographyEditV5Style';
import { editorialFontLoads } from './editorialFx';

export type FontLoadMode = 'preview' | 'export';

/**
 * Maximum number of ourplaylist v2 random elegant faces preloaded eagerly during live preview.
 * All selected faces are still registered on document.fonts (zero network requests), and any
 * face beyond this cap loads lazily on demand when a word on screen draws it.
 */
export const OP2_PREVIEW_EAGER_CAP = 4;

function baseFontsForStyle(styleId: string | undefined): string[] {
  switch (styleId) {
    case 'ourplaylist-v2':
      return ['800 48px "Op2 Lines"', '400 96px "Op2 Big"'];
    case 'ourplaylist-v1':
      return ['400 48px "Coolvetica"', '400 96px "Coolvetica"', '400 48px "Liberation Sans Narrow"', '700 48px "Liberation Sans Narrow"'];
    case 'thunderclouds-v2':
      return ['400 96px "Thunder Script"', '700 32px "Thunder Serif"'];
    case 'thunderclouds-v1':
      return [
        '400 48px "Liberation Sans Narrow"',
        '700 48px "Liberation Sans Narrow"',
        '400 64px "Liberation Sans Narrow"',
        '700 64px "Liberation Sans Narrow"',
        '400 64px "Thunder1 Hand"',
      ];
    case 'ilham-v1':
      return ['400 48px "Coolvetica"', '400 96px "Coolvetica"', '400 48px "Liberation Sans Narrow"', '700 48px "Liberation Sans Narrow"'];
    case 'ilham-v1-glow':
    case 'ilham-v2':
    case 'riri-v2':
      return ['700 48px "Playfair Display"', '400 48px "Berkshire Swash"'];
    case 'ilham-v4':
      // retired id (opens as ilham v5): its old faces
      return ['400 48px "Coolvetica"', '400 48px "Berkshire Swash"'];
    case 'ilham-v3':
      // ilham v3: its own complete *FontLoads() helper below
      return [];
    case 'kenn-v1':
    case 'natlusmd-v1':
    case 'evxlyrics-v1':
      return [
        '800 48px "Onest"',
        '700 48px "Onest"',
        '400 48px "Onest"',
        '400 96px "League Gothic"',
        '400 96px "Allison"',
        '400 48px "Liberation Sans Narrow"',
      ];
    case 'primo-v1':
      return ['400 62px "Primo Hand"', '400 48px "Liberation Sans Narrow"', '700 48px "Liberation Sans Narrow"'];
    case 'riri-v1':
    case 'riri-v3':
      return ['400 48px "Coolvetica"', '400 96px "Coolvetica"', '400 48px "Liberation Sans Narrow"'];
    case 'vibey-v1':
    case 'rincvz-v1':
    case 'ezret-v1':
    case 'sir-erok-v1':
    case 'sir-erok-v2':
    case 'rain-lyrics-v1':
    case 'ilham-v5':
    case 'ourplaylist-v3':
    case 'ourplaylist-v4':
    case 'ilham-v3':
    case 'typography-edit-v1':
    case 'typography-edit-v2':
    case 'typography-edit-v3':
    case 'typography-edit-v4':
    case 'typography-edit-v5':
      // Each of these has its own complete *FontLoads() helper below.
      return [];
    default:
      // Generic / classic styles
      return ['400 48px "Coolvetica"', '400 48px "Liberation Sans Narrow"', '700 48px "Playfair Display"'];
  }
}

function dedupe(list: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

/**
 * Returns the deduplicated list of CSS font descriptors to load for `style`.
 * - In `'preview'` mode, ourplaylist-v2 caps eager random-font preloads at `OP2_PREVIEW_EAGER_CAP`
 *   (all selected faces remain registered for on-demand rendering).
 * - In `'export'` mode, every selected font is included so exported frames are guaranteed exact.
 */
export function fontsForAnimationStyle(
  style: Partial<LyricStyleConfig> | null | undefined,
  mode: FontLoadMode = 'preview'
): string[] {
  if (!style) return [];
  const base = baseFontsForStyle(style.animationStyle);
  const custom: string[] = [];
  if (style.customFontFamily) {
    custom.push(`400 48px "${style.customFontFamily}"`);
  }
  if (!style.animationStyle) {
    return dedupe([...base, ...custom]);
  }
  const typedStyle: LyricStyleConfig = style as LyricStyleConfig;

  let opLoads = ourplaylistFontLoads(typedStyle);
  if (mode === 'preview' && typedStyle.animationStyle === 'ourplaylist-v2' && opLoads.length > 0) {
    // Non-random faces always load eagerly; random elegant faces are capped to avoid 50-font bursts.
    // ourplaylistFontLoads returns: [Onest 800, Onest 700, Coolvetica Rg, bigFont?, Thunder Script?, ...elegant]
    const raw = typedStyle.ourplaylist2 as { scriptOn?: unknown; fontRandOn?: unknown } | undefined;
    if (raw?.fontRandOn === true) {
      const fixedCount = 3 + 1 + (raw.scriptOn === true ? 1 : 0);
      const maxTotal = fixedCount + OP2_PREVIEW_EAGER_CAP;
      if (opLoads.length > maxTotal) {
        opLoads = opLoads.slice(0, maxTotal);
      }
    }
  }

  const perStyle = [
    ...opLoads,
    // 2026-12-29 Primo v1 / v2 / Narrow Box: the lyric font library faces picked as the Normal / Big words font
    ...(['kinetic-flip', 'editorial', 'boxed-narrow', 'riri-v4'].includes(typedStyle.animationStyle) ? primoFontLoads(typedStyle) : []),
    // 2026-12-29 Primo v1 / riri v4 faces (editorialFx.ts): Fraunces Soft, font A / font B
    ...editorialFontLoads(typedStyle),
    ...vibeyV1FontLoads(typedStyle),
    ...rincvzV1FontLoads(typedStyle),
    ...ezretV1FontLoads(typedStyle),
    ...evx2FontLoads(typedStyle),
    ...sirErokV1FontLoads(typedStyle),
    ...sirErokV2FontLoads(typedStyle),
    ...rainLyricsV1FontLoads(typedStyle),
    ...ilhamV3FontLoads(typedStyle),
    ...ilhamV5FontLoads(typedStyle),
    ...ourplaylist3FontLoads(typedStyle),
    ...ourplaylist4FontLoads(typedStyle),
    ...typographyEditV1FontLoads(typedStyle),
    ...typographyEditV2FontLoads(typedStyle),
    ...typographyEditV3FontLoads(typedStyle),
    ...typographyEditV4FontLoads(typedStyle),
    ...typographyEditV5FontLoads(typedStyle),
  ];

  return dedupe([...base, ...perStyle, ...custom]);
}
