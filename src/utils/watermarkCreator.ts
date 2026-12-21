/**
 * Watermark text resolution, shared by every style.
 *
 * Rule: the text the user typed wins. When the box is blank (empty, only spaces, never set, or an
 * old save that stored ''), the style draws its creator handle:
 *   1. the uploader's handle when the style was loaded from a community preset (style.watermarkCreator),
 *   2. otherwise its family's creator (FAMILY_CREATORS in data/styleLibrary.ts).
 * Blank no longer means "no watermark": each style has its own Show / Off control for that.
 *
 * Pure (no DOM), unit tested in watermarkCreator.test.ts.
 */
import { familyCreator } from '../data/styleLibrary';
import type { LyricStyleConfig } from '../types/studio';

export const WATERMARK_HANDLE_MAX = 40;

/**
 * A handle from a display name: "@" + the name without spaces or symbols, lower case
 * ("Juju Smith" -> "@jujusmith", "@Juju" -> "@juju"). '' when nothing usable is left.
 */
export function ownerHandle(ownerName: string | null | undefined): string {
  const raw = String(ownerName ?? '').trim().replace(/^@+/, '');
  const slug = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}._]/gu, '')
    .replace(/^[._]+|[._]+$/g, '')
    .slice(0, WATERMARK_HANDLE_MAX - 1);
  return slug ? `@${slug}` : '';
}

type CreatorSource = Pick<LyricStyleConfig, 'animationStyle' | 'watermarkCreator'> | null | undefined;

/** Who made this style: the community uploader's handle if it came from one, else the family creator. */
export function creatorHandle(style: CreatorSource): string {
  const own = typeof style?.watermarkCreator === 'string' ? style.watermarkCreator.trim().slice(0, WATERMARK_HANDLE_MAX) : '';
  return own || familyCreator(style?.animationStyle);
}

/** The watermark text to draw: what the user typed, or the creator handle when that is blank. */
export function resolveWatermarkText(typed: string | null | undefined, style: CreatorSource): string {
  const t = typeof typed === 'string' ? typed.trim() : '';
  return t || creatorHandle(style);
}

/**
 * The shared (top-level) watermark text for the styles that use style.watermarkText (the classic
 * styles, ilham, riri v1 / v2, ourplaylist v1). '' when the watermark is switched off.
 */
export function sharedWatermarkText(style: Pick<LyricStyleConfig, 'animationStyle' | 'watermarkCreator' | 'watermarkText' | 'watermarkMode'>): string {
  if ((style.watermarkMode ?? 'always') === 'off') return '';
  return resolveWatermarkText(style.watermarkText, style);
}

/**
 * A style's own nested settings with the watermark resolved for drawing: hidden -> '' (the
 * renderers already treat '' as "no watermark"), blank -> the creator handle.
 */
export function withResolvedWatermark<S extends { wmText: string; wmShow?: boolean }>(s: S, style: CreatorSource): S {
  const wmText = s.wmShow === false ? '' : resolveWatermarkText(s.wmText, style);
  return wmText === s.wmText ? s : { ...s, wmText };
}

/** "Leave blank to use @creator" hint under a watermark text box. */
export function creatorHint(style: CreatorSource): string {
  const h = creatorHandle(style);
  return h ? `Leave blank to use ${h}.` : '';
}
