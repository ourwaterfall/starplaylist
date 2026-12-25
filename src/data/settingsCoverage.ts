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
];
/** Shared by every style (Deep glow section, Word finisher where the style has it). */
const SHARED = ['deepGlow', 'raindrops', 'blurProfanity', 'customFontFamily'];

export const TOP_LEVEL_FAMILIES: Record<string, TopLevelFamily> = {
  classic: {
    styles: ['kinetic-flip', 'editorial', 'boxed-narrow'],
    renderers: ['src/utils/canvasRenderer.ts', 'src/utils/watermark.ts'],
    ui: [INSPECTOR],
    exposed: [
      ...SHARED,
      'fontFamily', 'fontSize', 'normalTextSize', 'fontWeight', 'lineSpacing', 'textCase', 'verticalPosition', 'bigWordSize', 'textSheen',
      'activeColor', 'accentColor', 'solidColor', 'gradientFrom',
      'autoInvertEnabled', 'invertMode', 'blackFlashEnabled', 'blackFlashPattern', 'blackFlashIntensity', 'blackFlashSpeed',
      'bottomSymbol', 'symbolSize', 'symbolSpin', 'symbolBeatBounce', 'symbolMirrorOnSteps',
      'boxedNarrowMotionBlurEnabled', 'boxedNarrowMotionBlur', 'boxedNarrowMotionBlurBlend', 'boxedNarrowMotionBlurDirection', 'boxedNarrowMotionBlurSamples',
      ...WATERMARK_KEYS, ...WARP_KEYS, 'finisher',
    ],
  },
  'ilham-v1': {
    styles: ['ilham-v1'],
    renderers: ['src/utils/ilhamRenderer.ts', 'src/utils/watermark.ts'],
    ui: [INSPECTOR],
    exposed: [...SHARED, 'fontFamily', 'fontWeight', 'lineSpacing', 'normalTextSize', 'fontSize', 'textWidthPct', 'verticalPosition', 'activeColor', 'gradientFrom', 'gradientTo', 'solidColor', 'backdropDim', 'ilhamFx', ...WATERMARK_KEYS, 'finisher'],
  },
  fx: {
    styles: ['ilham-v1-glow', 'ilham-v2', 'riri-v2'],
    renderers: ['src/utils/ilhamFxRenderer.ts', 'src/utils/watermark.ts'],
    ui: [INSPECTOR],
    exposed: [...SHARED, 'fontFamily', 'normalTextSize', 'fontSize', 'textCase', 'verticalPosition', 'ilhamFx', ...WATERMARK_KEYS, 'finisher'],
  },
  'riri-v1': {
    styles: ['riri-v1'],
    renderers: ['src/utils/ririRenderer.ts', 'src/utils/watermark.ts'],
    ui: [INSPECTOR],
    exposed: [...SHARED, 'fontFamily', 'fontWeight', 'fontSize', 'normalTextSize', 'textWidthPct', 'activeColor', 'inactiveColor', 'solidColor', 'riri', ...WATERMARK_KEYS, 'finisher'],
    unused: { glowIntensity: 'copied into the text context but never drawn (riri v1 uses its own Text glow)' },
  },
  'ourplaylist-v1': {
    styles: ['ourplaylist-v1'],
    renderers: ['src/utils/ourplaylistRenderer.ts'],
    ui: ['src/components/OurplaylistPanel.tsx', OP_CONTROLS, INSPECTOR],
    exposed: [...SHARED, 'fontFamily', 'fontWeight', 'textCase', 'verticalPosition', 'ourplaylist', ...WATERMARK_KEYS, 'finisher'],
  },
  'kenn-v1': {
    styles: ['kenn-v1'],
    renderers: ['src/utils/kennRenderer.ts'],
    ui: ['src/components/KennPanel.tsx', INSPECTOR],
    exposed: [...SHARED, 'textCase', 'kenn', ...WARP_KEYS, 'finisher'],
  },
  'natlusmd-v1': { styles: ['natlusmd-v1'], renderers: ['src/utils/natlusRenderer.ts'], ui: ['src/components/NatlusPanel.tsx'], exposed: [...SHARED, 'textCase', 'natlus'] },
  'evxlyrics-v1': { styles: ['evxlyrics-v1'], renderers: ['src/utils/evxRenderer.ts'], ui: ['src/components/EvxPanel.tsx', INSPECTOR], exposed: [...SHARED, 'textCase', 'evx', 'finisher'] },
  // ourplaylist v2 takes the app's Fractal warp (Inspector section), drawn in canvasRenderer.ts
  'ourplaylist-v2': { styles: ['ourplaylist-v2'], renderers: ['src/utils/ourplaylist2Renderer.ts'], ui: ['src/components/Ourplaylist2Panel.tsx', OP_CONTROLS, INSPECTOR], exposed: [...SHARED, 'textCase', 'ourplaylist2', ...WARP_KEYS] },
  'primo-v1': { styles: ['primo-v1'], renderers: ['src/utils/primoRenderer.ts'], ui: ['src/components/PrimoPanel.tsx', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'primo', 'finisher'] },
  'riri-v3': { styles: ['riri-v3'], renderers: ['src/utils/riri3Renderer.ts'], ui: ['src/components/Riri3Panel.tsx', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'textCase', 'riri3', 'finisher'] },
  // vibey v1 takes the app's Fractal warp (Inspector section), drawn in canvasRenderer.ts
  'vibey-v1': { styles: ['vibey-v1'], renderers: ['src/utils/vibeyV1Renderer.ts'], ui: ['src/components/VibeyV1Panel.tsx', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'vibeyV1', 'customFontFamily', ...WARP_KEYS] },
  // ilham v5 takes the app's Fractal warp (Inspector section), drawn in canvasRenderer.ts
  'ilham-v5': { styles: ['ilham-v5'], renderers: ['src/utils/ilhamV5Renderer.ts'], ui: ['src/components/IlhamV5Panel.tsx', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'ilhamV5', ...WARP_KEYS] },
  // typography v1-v5: one module each; the shared basics (colours, intensity, censor) in TypographyBasicControls
  'typography-v1': { styles: ['typography-v1'], renderers: ['src/utils/typography/typographyV1.ts', 'src/utils/typography/typographyRenderer.ts'], ui: ['src/components/typography/TypographyV1Panel.tsx', 'src/components/typography/TypographyBasicControls.tsx', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'typographyV1'] },
  'typography-v2': { styles: ['typography-v2'], renderers: ['src/utils/typography/typographyV2.ts', 'src/utils/typography/typographyRenderer.ts'], ui: ['src/components/typography/TypographyV2Panel.tsx', 'src/components/typography/TypographyBasicControls.tsx', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'typographyV2'] },
  'typography-v3': { styles: ['typography-v3'], renderers: ['src/utils/typography/typographyV3.ts', 'src/utils/typography/typographyRenderer.ts'], ui: ['src/components/typography/TypographyV3Panel.tsx', 'src/components/typography/TypographyBasicControls.tsx', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'typographyV3'] },
  'typography-v4': { styles: ['typography-v4'], renderers: ['src/utils/typography/typographyV4.ts', 'src/utils/typography/typographyRenderer.ts'], ui: ['src/components/typography/TypographyV4Panel.tsx', 'src/components/typography/TypographyBasicControls.tsx', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'typographyV4'] },
  'typography-v5': { styles: ['typography-v5'], renderers: ['src/utils/typography/typographyV5.ts', 'src/utils/typography/typographyRenderer.ts'], ui: ['src/components/typography/TypographyV5Panel.tsx', 'src/components/typography/TypographyBasicControls.tsx', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'typographyV5'] },
  'sir-erok-v1': { styles: ['sir-erok-v1'], renderers: ['src/utils/sirErokV1Renderer.ts'], ui: ['src/components/SirErokV1Panel.tsx', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'sirErokV1'] },
  'rain-lyrics-v1': { styles: ['rain-lyrics-v1'], renderers: ['src/utils/rainLyricsV1Renderer.ts'], ui: ['src/components/RainLyricsV1Panel.tsx', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'rainLyricsV1'] },
  'rincvz-v1': { styles: ['rincvz-v1'], renderers: ['src/utils/rincvzV1Renderer.ts'], ui: ['src/components/RincvzV1Panel.tsx', INSPECTOR], exposed: ['deepGlow', 'blurProfanity', 'rincvzV1'] },
  'thunderclouds-v1': { styles: ['thunderclouds-v1'], renderers: ['src/utils/thunder1Renderer.ts'], ui: ['src/components/Thunder1Panel.tsx'], exposed: ['deepGlow', 'blurProfanity', 'thunder1'] },
  'thunderclouds-v2': { styles: ['thunderclouds-v2'], renderers: ['src/utils/thunder2Renderer.ts'], ui: ['src/components/Thunder2Panel.tsx'], exposed: ['deepGlow', 'textCase', 'thunder2'] },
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
  { field: 'kenn', ui: ['src/components/KennPanel.tsx'], internal: { v: VERSION } },
  // Raindrops v1 / v2 / v3: shared by every style (one section in the Style tab)
  { field: 'raindrops', ui: ['src/components/RaindropsSection.tsx'], internal: {} },
  // Motion blur: shared by every style (one section in the Style tab, Effects)
  { field: 'motionBlur', ui: ['src/components/MotionBlurSection.tsx'], internal: {} },
  // TikTok watermark: shared by the styles in TIKTOK_WM_STYLES (inside each style's Watermark section)
  { field: 'tiktokWm', ui: ['src/components/TikTokWatermarkSection.tsx'], internal: {} },
  { field: 'natlus', ui: ['src/components/NatlusPanel.tsx'], internal: { v: VERSION } },
  { field: 'evx', ui: ['src/components/EvxPanel.tsx'], internal: { v: VERSION } },
  { field: 'ourplaylist', ui: ['src/components/OurplaylistPanel.tsx', OP_CONTROLS], internal: {} },
  { field: 'ourplaylist2', ui: ['src/components/Ourplaylist2Panel.tsx', OP_CONTROLS], internal: { v: VERSION, fillStyle: 'old Fill style (v2 un-filled sung syllables); since v13 the fill follows the reveal steps and never un-fills, so it is no longer read' } },
  { field: 'primo', ui: ['src/components/PrimoPanel.tsx'], internal: { v: VERSION, caseSize: 'old case size, replaced by CD size and no longer read', cdImageId: CD_IMAGE } },
  { field: 'riri3', ui: ['src/components/Riri3Panel.tsx'], internal: { v: VERSION } },
  { field: 'riri', ui: [INSPECTOR], internal: { camV: VERSION, cdImageId: CD_IMAGE } },
  { field: 'vibeyV1', ui: ['src/components/VibeyV1Panel.tsx'], internal: { v: VERSION } },
  { field: 'rincvzV1', ui: ['src/components/RincvzV1Panel.tsx'], internal: { v: VERSION } },
  { field: 'sirErokV1', ui: ['src/components/SirErokV1Panel.tsx'], internal: { v: VERSION } },
  { field: 'rainLyricsV1', ui: ['src/components/RainLyricsV1Panel.tsx'], internal: { v: VERSION } },
  { field: 'ilhamV5', ui: ['src/components/IlhamV5Panel.tsx'], internal: { v: VERSION, seed: 'kept for future random choices; nothing random is drawn yet except the Mixed smear direction, which has no reroll button' } },
  { field: 'typographyV1', ui: ['src/components/typography/TypographyV1Panel.tsx', 'src/components/typography/TypographyBasicControls.tsx'], internal: { v: VERSION, seed: 'random choices; written only by the Reroll button' } },
  { field: 'typographyV2', ui: ['src/components/typography/TypographyV2Panel.tsx', 'src/components/typography/TypographyBasicControls.tsx'], internal: { v: VERSION, seed: 'random choices; written only by the Reroll button' } },
  { field: 'typographyV3', ui: ['src/components/typography/TypographyV3Panel.tsx', 'src/components/typography/TypographyBasicControls.tsx'], internal: { v: VERSION, seed: 'random choices; written only by the Reroll button' } },
  { field: 'typographyV4', ui: ['src/components/typography/TypographyV4Panel.tsx', 'src/components/typography/TypographyBasicControls.tsx'], internal: { v: VERSION, seed: 'random choices; written only by the Reroll button' } },
  { field: 'typographyV5', ui: ['src/components/typography/TypographyV5Panel.tsx', 'src/components/typography/TypographyBasicControls.tsx'], internal: { v: VERSION, seed: 'random choices; written only by the Reroll button' } },
  { field: 'thunder1', ui: ['src/components/Thunder1Panel.tsx'], internal: { caseSize: 'old case size, replaced by CD size and no longer read', cdImageId: CD_IMAGE, look: 'records the last Look button pressed (informational, not read when drawing)' } },
  { field: 'thunder2', ui: ['src/components/Thunder2Panel.tsx'], internal: { v: VERSION } },
  { field: 'ilhamFx', ui: [INSPECTOR], internal: { motionRev: VERSION, bgDesat: 'kept for old saves; no renderer reads it' } },
  { field: 'ilhamFx.fractal', ui: [INSPECTOR], internal: {} },
  { field: 'deepGlow', ui: [INSPECTOR], internal: {} },
  { field: 'finisher', ui: [INSPECTOR], internal: {} },
];
