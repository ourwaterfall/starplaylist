/**
 * typography family (v1-v5): the registry the shared wiring reads. Each style is one module
 * (typographyVN.ts) exporting `TYPOGRAPHY_VN`; nothing here is style specific, so the five styles
 * can be built in parallel without touching this file.
 */
import type { LyricAnimationStyle, LyricStyleConfig } from '../../types/studio';
import type { TypoBaseSettings, TypographySettingsField, TypographyStyleId, TypographyStyleModule } from './shared';
import { TYPOGRAPHY_V1 } from './typographyV1';
import { TYPOGRAPHY_V2 } from './typographyV2';
import { TYPOGRAPHY_V3 } from './typographyV3';
import { TYPOGRAPHY_V4 } from './typographyV4';
import { TYPOGRAPHY_V5 } from './typographyV5';

type AnyModule = TypographyStyleModule<TypoBaseSettings>;

/** Every typography style module, in version order. */
export const TYPOGRAPHY_MODULES: readonly AnyModule[] = [
  TYPOGRAPHY_V1 as unknown as AnyModule,
  TYPOGRAPHY_V2 as unknown as AnyModule,
  TYPOGRAPHY_V3 as unknown as AnyModule,
  TYPOGRAPHY_V4 as unknown as AnyModule,
  TYPOGRAPHY_V5 as unknown as AnyModule,
];

export const TYPOGRAPHY_STYLE_IDS: readonly TypographyStyleId[] = TYPOGRAPHY_MODULES.map((m) => m.id);
export const TYPOGRAPHY_SETTINGS_FIELDS: readonly TypographySettingsField[] = TYPOGRAPHY_MODULES.map((m) => m.field);

export function isTypographyStyle(id: LyricAnimationStyle | string | undefined | null): id is TypographyStyleId {
  return typeof id === 'string' && (TYPOGRAPHY_STYLE_IDS as readonly string[]).includes(id);
}

export function typographyModule(id: LyricAnimationStyle | string | undefined | null): AnyModule | undefined {
  return TYPOGRAPHY_MODULES.find((m) => m.id === id);
}

/** Every face any typography style draws (style library previews load them up front). */
export const TYPOGRAPHY_FONT_LOADS: readonly string[] = [...new Set(TYPOGRAPHY_MODULES.flatMap((m) => m.fontLoads))];

/** Font loads for the current style ([] when it is not a typography style). */
export function typographyFontLoads(style: Pick<LyricStyleConfig, 'animationStyle'> | null | undefined): string[] {
  const m = typographyModule(style?.animationStyle);
  return m ? [...m.fontLoads] : [];
}
