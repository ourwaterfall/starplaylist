/**
 * Which settings each video style exposes in its Style-tab panel (see settingsCoverage.test.ts).
 *
 * The test reads each style's renderer sources and its settings defaults and checks that every
 * setting the renderer reads (top-level keys) and every key of the style's own nested settings is
 * written by a control in the style's panel files, unless it is listed here as internal with the
 * reason. Adding a setting to a style without a control in its panel makes the test fail.
 *
 * Nothing here is read at runtime.
 */
import type { LyricAnimationStyle } from '../types/studio';

export interface TopLevelFamily {
  styles: LyricAnimationStyle[];
  /** Renderer sources whose `style.<key>` reads are this family's top-level settings. */
  renderers: string[];
  /** Panel / inspector sources that hold this family's controls. */
  ui: string[];
  /** Top-level keys the family's panel shows (each must be written in `ui`). */
  exposed: string[];
  /** Keys the renderer mentions but that change nothing on screen, with why. */
  unused?: Record<string, string>;
}

const INSPECTOR = 'src/components/LyricsInspector.tsx';
/** Controls shared by the ourplaylist v1 / v2 panels (big-word font, corner decorations). */
const OP_CONTROLS = 'src/components/ourplaylistControls.tsx';
const WATERMARK_KEYS = ['watermarkText', 'watermarkMode', 'watermarkPosition', 'watermarkMotion', 'watermarkMotionIntensity', 'watermarkEveryLines', 'watermarkOpacity', 'watermarkSize', 'watermarkTyping'];
const WARP_KEYS = [
  'fractalWarpEnabled',
  'fractalWarpPosXEnabled',
  'fractalWarpPosYEnabled',
  'fractalWarpParallaxXEnabled',
  'fractalWarpParallaxYEnabled',
  'fractalWarpPosX',
  'fractalWarpPosY',
  'fractalWarpPosXSpeed',
  'fractalWarpPosYSpeed',
  'fractalWarpParallaxX',
  'fractalWarpParallaxY',
  'fractalWarpParallaxXSpeed',
  'fractalWarpParallaxYSpeed',
  'fractalWarpMagnitude',
  'fractalWarpDetail',
  'fractalWarpLacunarity',
  'fractalWarpOctaves',
  'fractalWarpScreenSpace',
  // Fractal warp v2 (nested settings object, see fractalWarpV2.ts)
  'fractalWarpV2',
];
/** Shared by every style (Deep glow section, Word finisher where the style has it). */
const SHARED = ['deepGlow', 'raindrops', 'galaxy', 'blurProfanity', 'customFontFamily', 'beatInvert'];

export const TOP_LEVEL_FAMILIES: Record<string, TopLevelFamily> = {
  classic: {
    styles: ['kinetic-flip', 'editorial', 'boxed-narrow', 'riri-v4'],
    renderers: ['src/utils/canvasRenderer.ts', 'src/utils/watermark.ts', 'src/utils/primoFonts.ts'],
    ui: [INSPECTOR, 'src/components/LegacyStyleFxPanel.tsx', 'src/utils/styleFx/legacy.ts'],
    exposed: [
      ...SHARED,
      'fontFamily', 'fontSize', 'normalTextSize', 'fontWeight', 'lineSpacing', 'textCase', 'verticalPosition', 'bigWordSize', 'textSheen',
      'activeColor', 'accentColor', 'solidColor', 'gradientFrom',
      'autoInvertEnabled', 'invertMode', 'blackFlashEnabled', 'blackFlashPattern', 'blackFlashIntensity', 'blackFlashSpeed',
      'bottomSymbol', 'symbolSize', 'symbolSpin', 'symbolBeatBounce', 'symbolMirrorOnSteps',
      'boxedNarrowMotionBlurEnabled', 'boxedNarrowMotionBlur', 'boxedNarrowMotionBlurBlend', 'boxedNarrowMotionBlurDirection', 'boxedNarrowMotionBlurSamples',
      ...WATERMARK_KEYS, ...WARP_KEYS, 'finisher',
      // 2026-12-28 Word explode + Vertical bars + hide symbols (Primo v2 effect picker, styleFx/legacy.ts)
      'wordFx',
      // 2026-12-29 Text size alternator (Primo v2 effect picker, styleFx/legacy.ts)
      'sizeAlt',
      // 2026-12-29 Moving line (Primo v2 effect picker, styleFx/legacy.ts; drawn by movingLineFx.ts)
      'movingLine',
      // 2026-12-29 Primo v2 Big words font (Style tab, primoFonts.ts)
      'bigWordFont',
      // 2026-12-29 Primo v1 / riri v4 effects (fade in, fill in, light sweep, fonts A / B, capital first word; editorialFx.ts)
      'editorialFx',
    ],
  },
  'ilham-v1': {
    styles: ['ilham-v1'],
    renderers: ['src/utils/ilhamRenderer.ts', 'src/utils/watermark.ts'],
    ui: [INSPECTOR, 'src/components/LegacyStyleFxPanel.tsx', 'src/utils/styleFx/legacy.ts'],
    exposed: [...SHARED, 'fontFamily', 'fontWeight', 'lineSpacing', 'normalTextSize', 'fontSize', 'textWidthPct', 'verticalPosition', 'activeColor', 'gradientFrom', 'gradientTo', 'solidColor', 'backdropDim', 'ilhamFx', ...WATERMARK_KEYS, 'finisher'],
  },
  fx: {
    styles: ['ilham-v1-glow', 'ilham-v2', 'riri-v2'],
    renderers: ['src/utils/ilhamFxRenderer.ts', 'src/utils/watermark.ts'],
    ui: [INSPECTOR, 'src/components/LegacyStyleFxPanel.tsx', 'src/utils/styleFx/legacy.ts'],
    exposed: [...SHARED, 'fontFamily', 'normalTextSize', 'fontSize', 'textCase', 'verticalPosition', 'ilhamFx', ...WATERMARK_KEYS, 'finisher'],
  },
  'riri-v1': {
    styles: ['riri-v1'],
    renderers: ['src/utils/ririRenderer.ts', 'src/utils/watermark.ts'],
    ui: [INSPECTOR, 'src/components/LegacyStyleFxPanel.tsx', 'src/utils/styleFx/legacy.ts'],
    exposed: [...SHARED, 'fontFamily', 'fontWeight', 'fontSize', 'normalTextSize', 'textWidthPct', 'activeColor', 'inactiveColor', 'solidColor', 'riri', ...WATERMARK_KEYS, 'finisher'],
    unused: { glowIntensity: 'copied into the text context but never drawn (riri v1 uses its own Text glow)' },
  },
  'ourplaylist-v1': {
    styles: ['ourplaylist-v1'],
    renderers: ['src/utils/ourplaylistRenderer.ts'],
    ui: ['src/components/OurplaylistPanel.tsx', 'src/utils/styleFx/ourplaylist.ts', OP_CONTROLS, INSPECTOR],
    exposed: [...SHARED, 'fontFamily', 'fontWeight', 'textCase', 'verticalPosition', 'ourplaylist', ...WATERMARK_KEYS, 'finisher'],
  },
  'kenn-v1': {
    styles: ['kenn-v1'],
    renderers: ['src/utils/kennRenderer.ts'],
    ui: ['src/components/KennPanel.tsx', 'src/utils/styleFx/kenn.ts', INSPECTOR],
    exposed: [...SHARED, 'textCase', 'kenn', ...WARP_KEYS, 'finisher'],
  },
  'natlusmd-v1': { styles: ['natlusmd-v1'], renderers: ['src/utils/natlusRenderer.ts'], ui: ['src/components/NatlusPanel.tsx', 'src/utils/styleFx/natlus.ts'], exposed: [...SHARED, 'textCase', 'natlus'] },
  'evxlyrics-v1': { styles: ['evxlyrics-v1'], renderers: ['src/utils/evxRenderer.ts'], ui: ['src/components/EvxPanel.tsx', 'src/utils/styleFx/evx.ts', INSPECTOR], exposed: [...SHARED, 'textCase', 'evx', 'finisher'] },
  'evxlyrics-v2': { styles: ['evxlyrics-v2'], renderers: ['src/utils/evx2Renderer.ts'], ui: ['src/components/Evx2Panel.tsx', 'src/utils/styleFx/evx2.ts', INSPECTOR], exposed: [...SHARED, 'textCase', 'evx2'] },
  // ourplaylist v2 takes the app's Fractal warp (Inspector section), drawn in canvasRenderer.ts
  'ourplaylist-v2': { styles: ['ourplaylist-v2'], renderers: ['src/utils/ourplaylist2Renderer.ts'], ui: ['src/components/Ourplaylist2Panel.tsx', OP_CONTROLS, INSPECTOR], exposed: [...SHARED, 'textCase', 'ourplaylist2', ...WARP_KEYS] },
  'primo-v1': { styles: ['primo-v1'], renderers: ['src/utils/primoRenderer.ts'], ui: ['src/components/PrimoPanel.tsx', 'src/utils/styleFx/primo.ts', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'primo', 'finisher'] },
  'riri-v3': { styles: ['riri-v3'], renderers: ['src/utils/riri3Renderer.ts'], ui: ['src/components/Riri3Panel.tsx', 'src/utils/styleFx/riri3.ts', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'textCase', 'riri3', 'finisher'] },
  // vibey v1 takes the app's Fractal warp (Inspector section), drawn in canvasRenderer.ts
  'vibey-v1': { styles: ['vibey-v1'], renderers: ['src/utils/vibeyV1Renderer.ts'], ui: ['src/components/VibeyV1Panel.tsx', 'src/utils/styleFx/vibey.ts', 'src/utils/vibeyDirector.ts', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'vibeyV1', 'customFontFamily', ...WARP_KEYS] },
  // ilham v5 takes the app's Fractal warp (Inspector section), drawn in canvasRenderer.ts
  // typography edit v1: self-contained (its own panel; no shared warp)
  'typography-edit-v1': { styles: ['typography-edit-v1'], renderers: ['src/utils/typographyEditV1Renderer.ts'], ui: ['src/components/TypographyEditV1Panel.tsx', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'typographyEditV1'] },
  // typography edit v2: self-contained (its own panel; no shared warp)
  'typography-edit-v2': { styles: ['typography-edit-v2'], renderers: ['src/utils/typographyEditV2Renderer.ts'], ui: ['src/components/TypographyEditV2Panel.tsx', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'typographyEditV2'] },
  // typography edit v3: self-contained (its own panel; no shared warp)
  'typography-edit-v3': { styles: ['typography-edit-v3'], renderers: ['src/utils/typographyEditV3Renderer.ts'], ui: ['src/components/TypographyEditV3Panel.tsx', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'typographyEditV3'] },
  // typography edit v4: self-contained (its own panel; no shared warp)
  'typography-edit-v4': { styles: ['typography-edit-v4'], renderers: ['src/utils/typographyEditV4Renderer.ts'], ui: ['src/components/TypographyEditV4Panel.tsx', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'typographyEditV4'] },
  // typography edit v5: self-contained (its own panel; no shared warp)
  'typography-edit-v5': { styles: ['typography-edit-v5'], renderers: ['src/utils/typographyEditV5Renderer.ts'], ui: ['src/components/TypographyEditV5Panel.tsx', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'typographyEditV5'] },
  'ilham-v3': { styles: ['ilham-v3'], renderers: ['src/utils/ilhamV3Renderer.ts'], ui: ['src/components/IlhamV3Panel.tsx', 'src/utils/styleFx/ilhamV3.ts', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'ilhamV3', ...WARP_KEYS] },
  'ilham-v5': { styles: ['ilham-v5'], renderers: ['src/utils/ilhamV5Renderer.ts'], ui: ['src/components/IlhamV5Panel.tsx', 'src/utils/styleFx/ilhamV5.ts', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'ilhamV5', ...WARP_KEYS] },
  // ourplaylist v3: self-contained black music-player screen (its own panel; no shared warp)
  'ourplaylist-v3': { styles: ['ourplaylist-v3'], renderers: ['src/utils/ourplaylist3Renderer.ts'], ui: ['src/components/Ourplaylist3Panel.tsx', 'src/utils/styleFx/ourplaylist3.ts', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'ourplaylist3'] },
  // ourplaylist v4: self-contained (its own panel; takes the shared warp on the lyrics)
  'ourplaylist-v4': { styles: ['ourplaylist-v4'], renderers: ['src/utils/ourplaylist4Renderer.ts'], ui: ['src/components/Ourplaylist4Panel.tsx', 'src/utils/styleFx/ourplaylist4.ts', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'ourplaylist4', ...WARP_KEYS] },
  'sir-erok-v1': { styles: ['sir-erok-v1'], renderers: ['src/utils/sirErokV1Renderer.ts'], ui: ['src/components/SirErokV1Panel.tsx', 'src/utils/styleFx/sirErok.ts', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'sirErokV1'] },
  'sir-erok-v2': { styles: ['sir-erok-v2'], renderers: ['src/utils/sirErokV2Renderer.ts'], ui: ['src/components/SirErokV2Panel.tsx', 'src/utils/styleFx/sirErokV2.ts', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'sirErokV2'] },
  'rain-lyrics-v1': { styles: ['rain-lyrics-v1'], renderers: ['src/utils/rainLyricsV1Renderer.ts'], ui: ['src/components/RainLyricsV1Panel.tsx', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'rainLyricsV1'] },
  'rincvz-v1': { styles: ['rincvz-v1'], renderers: ['src/utils/rincvzV1Renderer.ts'], ui: ['src/components/RincvzV1Panel.tsx', 'src/utils/styleFx/rincvz.ts', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'rincvzV1'] },
  'ezret-v1': { styles: ['ezret-v1'], renderers: ['src/utils/ezretV1Renderer.ts'], ui: ['src/components/EzretV1Panel.tsx', 'src/utils/styleFx/ezret.ts', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'ezretV1'] },
  'thunderclouds-v1': { styles: ['thunderclouds-v1'], renderers: ['src/utils/thunder1Renderer.ts'], ui: ['src/components/Thunder1Panel.tsx', 'src/utils/styleFx/thunder1.ts'], exposed: ['deepGlow', 'blurProfanity', 'thunder1'] },
  'thunderclouds-v2': { styles: ['thunderclouds-v2'], renderers: ['src/utils/thunder2Renderer.ts'], ui: ['src/components/Thunder2Panel.tsx', 'src/utils/styleFx/thunder2.ts'], exposed: ['deepGlow', 'textCase', 'thunder2'] },
};

/** Top-level keys renderers read that are not settings (style id, ratio, ...). */
export const TOP_LEVEL_INTERNAL: Record<string, string> = {
  animationStyle: 'the style itself (Video style picker)',
  aspectRatio: 'the project aspect ratio (Track / export)',
  backgroundPhotoIds: 'photos added with the Background photos uploader',
  watermarkCreator: 'set when a community preset is applied (credits its maker)',
};

export interface NestedSettings {
  /** The nested field on LyricStyleConfig (e.g. 'kenn'), or 'ilhamFx.fractal'. */
  field: string;
  /** Sources holding its controls. */
  ui: string[];
  /** Keys that are not user settings, with why. */
  internal: Record<string, string>;
}

const VERSION = 'saved-settings version marker (not a setting)';
const CD_IMAGE = 'set with the CD image picker (Upload / Remove), stored on this device';

export const NESTED_SETTINGS: NestedSettings[] = [
  { field: 'kenn', ui: ['src/components/KennPanel.tsx', 'src/utils/styleFx/kenn.ts'], internal: { v: VERSION } },
  // Raindrops v1 / v2 / v3: shared by every style (one section in the Style tab)
  { field: 'raindrops', ui: ['src/components/RaindropsSection.tsx'], internal: {} },
  // Galaxy particles: shared by every style (one section in the Style tab, Effects)
  { field: 'galaxy', ui: ['src/components/GalaxySection.tsx'], internal: {} },
  // Motion blur: shared by every style (one section in the Style tab, Effects)
  { field: 'motionBlur', ui: ['src/components/MotionBlurSection.tsx'], internal: {} },
  // Instrumental beat invert: shared by the styles that have an auto invert (one section in the Style tab, Effects)
  { field: 'beatInvert', ui: ['src/components/BeatInvertSection.tsx'], internal: { v: VERSION, enabled: 'legacy v1 switch, split into beatOn + symOn in v2 and no longer written (derived flag)' } },
  // TikTok watermark: shared by the styles in TIKTOK_WM_STYLES (inside each style's Watermark section)
  { field: 'tiktokWm', ui: ['src/components/TikTokWatermarkSection.tsx'], internal: {} },
  { field: 'natlus', ui: ['src/components/NatlusPanel.tsx', 'src/utils/styleFx/natlus.ts'], internal: { v: VERSION } },
  { field: 'evx', ui: ['src/components/EvxPanel.tsx', 'src/utils/styleFx/evx.ts'], internal: { v: VERSION } },
  { field: 'evx2', ui: ['src/components/Evx2Panel.tsx', 'src/utils/styleFx/evx2.ts'], internal: { v: VERSION } },
  { field: 'ourplaylist', ui: ['src/components/OurplaylistPanel.tsx', 'src/utils/styleFx/ourplaylist.ts', OP_CONTROLS], internal: {} },
  { field: 'ourplaylist2', ui: ['src/components/Ourplaylist2Panel.tsx', OP_CONTROLS], internal: { v: VERSION, fillStyle: 'old Fill style (v2 un-filled sung syllables); since v13 the fill follows the reveal steps and never un-fills, so it is no longer read', liq2Hollow: 'Liquid text v2 hollow tubes from the old warp version (the counter stretched); Liquid text v2 now never warps the letters, so it is no longer read', sweepLook: 'Line sweep look: since v21 there is one look (inside the letters only); the old "line over the text" reads as it' } },
  { field: 'primo', ui: ['src/components/PrimoPanel.tsx', 'src/utils/styleFx/primo.ts'], internal: { v: VERSION, caseSize: 'old case size, replaced by CD size and no longer read', cdImageId: CD_IMAGE } },
  { field: 'riri3', ui: ['src/components/Riri3Panel.tsx', 'src/utils/styleFx/riri3.ts'], internal: { v: VERSION } },
  { field: 'riri', ui: [INSPECTOR, 'src/utils/styleFx/legacy.ts'], internal: { camV: VERSION, cdImageId: CD_IMAGE } },
  { field: 'vibeyV1', ui: ['src/components/VibeyV1Panel.tsx', 'src/utils/styleFx/vibey.ts', 'src/utils/vibeyDirector.ts'], internal: { v: VERSION } },
  { field: 'rincvzV1', ui: ['src/components/RincvzV1Panel.tsx', 'src/utils/styleFx/rincvz.ts'], internal: { v: VERSION } },
  { field: 'ezretV1', ui: ['src/components/EzretV1Panel.tsx', 'src/utils/styleFx/ezret.ts'], internal: { v: VERSION } },
  { field: 'sirErokV1', ui: ['src/components/SirErokV1Panel.tsx', 'src/utils/styleFx/sirErok.ts'], internal: { v: VERSION } },
  { field: 'sirErokV2', ui: ['src/components/SirErokV2Panel.tsx', 'src/utils/styleFx/sirErokV2.ts'], internal: { v: VERSION, cdImageId: CD_IMAGE } },
  { field: 'rainLyricsV1', ui: ['src/components/RainLyricsV1Panel.tsx'], internal: { v: VERSION } },
  { field: 'typographyEditV1', ui: ['src/components/TypographyEditV1Panel.tsx'], internal: { v: VERSION } },
  { field: 'typographyEditV2', ui: ['src/components/TypographyEditV2Panel.tsx'], internal: { v: VERSION } },
  { field: 'typographyEditV3', ui: ['src/components/TypographyEditV3Panel.tsx'], internal: { v: VERSION } },
  { field: 'typographyEditV4', ui: ['src/components/TypographyEditV4Panel.tsx'], internal: { v: VERSION } },
  { field: 'typographyEditV5', ui: ['src/components/TypographyEditV5Panel.tsx'], internal: { v: VERSION } },
  { field: 'ourplaylist4', ui: ['src/components/Ourplaylist4Panel.tsx', 'src/utils/styleFx/ourplaylist4.ts'], internal: { v: VERSION } },
  { field: 'ilhamV3', ui: ['src/components/IlhamV3Panel.tsx', 'src/utils/styleFx/ilhamV3.ts'], internal: { v: VERSION } },
  { field: 'ilhamV5', ui: ['src/components/IlhamV5Panel.tsx', 'src/utils/styleFx/ilhamV5.ts'], internal: { v: VERSION, seed: 'kept for future random choices; nothing random is drawn yet except the Mixed smear direction, which has no reroll button' } },
  { field: 'ourplaylist3', ui: ['src/components/Ourplaylist3Panel.tsx', 'src/utils/styleFx/ourplaylist3.ts'], internal: { v: VERSION } },
  { field: 'thunder1', ui: ['src/components/Thunder1Panel.tsx', 'src/utils/styleFx/thunder1.ts'], internal: { caseSize: 'old case size, replaced by CD size and no longer read', cdImageId: CD_IMAGE, look: 'records the last Look button pressed (informational, not read when drawing)' } },
  { field: 'thunder2', ui: ['src/components/Thunder2Panel.tsx', 'src/utils/styleFx/thunder2.ts'], internal: { v: VERSION } },
  { field: 'ilhamFx', ui: [INSPECTOR, 'src/utils/styleFx/legacy.ts'], internal: { motionRev: VERSION, bgDesat: 'kept for old saves; no renderer reads it' } },
  { field: 'ilhamFx.fractal', ui: [INSPECTOR], internal: {} },
  { field: 'deepGlow', ui: [INSPECTOR], internal: {} },
  { field: 'finisher', ui: [INSPECTOR], internal: {} },
  { field: 'fractalWarpV2', ui: [INSPECTOR], internal: {} },
];
