/**
 * typography v2: Black space with white bokeh and drifting particles, soft vignette. Elegant white serif (Old Standard) with glow, outlined glowing spinning stars the words sit inside. Words fly in 3D (rotateX / Y, words lying on a receding plane), mixed sizes and italics on one line, a single coloured word (red / yellow, a yellow 3D road plane). Letters scatter / assemble with per-letter 3D offsets and blur; camera dolly through.
 *
 * Reference: files/uploads/1000033636-8af5a3f3c08d.mp4 (1280x720, 30 fps, 29.6 s).
 * Font: Old Standard TT (regular / italic / bold, bundled for this style).
 *
 * MODULE CONTRACT (docs/TYPOGRAPHY.md): this file is the WHOLE style. The shared wiring
 * (typographyRenderer.ts, presets, Style tab, export) only reads `TYPOGRAPHY_V2` at the bottom.
 *   - `drawTypographyV2(frame)` paints the whole frame (background included) from
 *     `TypographyFrame<TypographyV2Settings>`: ctx, width, height, timeSec (lyric clock), durationSec,
 *     lyrics / words (display lyrics, already censored), settings (normalised), seed, colors (the
 *     chosen combo), style, exporting, backdrop. It must be a pure function of those values (no state
 *     that depends on frame order), so the preview and the export draw the same frame.
 *   - Settings live in ONE nested field, `style.typographyV2`: add keys to `TypographyV2Settings`,
 *     give each a default in `TYPOGRAPHY_V2_DEFAULTS` (and a range / choices in SPEC), and a control in
 *     src/components/typography/TypographyV2Panel.tsx (settingsCoverage.test.ts checks both).
 *   - Builders of this style edit only this file, TypographyV2Panel.tsx and typographyV2.test.ts.
 *
 * PLACEHOLDER: centred word-by-word 3D pop-in from the shared helpers, until the real look lands.
 */
import type { LyricStyleConfig } from '../../types/studio';
import {
  drawPlaceholderScene,
  normaliseSettings,
  type TypoCombo,
  type TypoFont,
  type TypoSpec,
  type TypographyFrame,
  type TypographyStyleModule,
} from './shared';

export const TYPOGRAPHY_V2_VERSION = 1;

export interface TypographyV2Settings {
  /** Settings version (internal). */
  v: number;
  /** Colour combo id (TYPOGRAPHY_V2_COMBOS). */
  combo: string;
  /** Overall motion / effect intensity, 0-200 %. */
  intensity: number;
  /** Seed for every random choice (internal). */
  seed: number;
  /** Glow around the words, 0-100 %. */
  glow: number;
  /** 3D extrusion depth of the letters, 0-100 %. */
  extrude: number;
  /** Camera drift, 0-100 %. */
  camera: number;
}

export const TYPOGRAPHY_V2_COMBOS: TypoCombo[] = [
  { id: 'night', label: 'Night', bg: '#000000', text: '#FFFFFF', accent: '#E0262B' },
  { id: 'gold', label: 'Gold', bg: '#000000', text: '#FFFFFF', accent: '#F5C518' },
  { id: 'rose', label: 'Rose', bg: '#0B0508', text: '#FFF0F3', accent: '#FF4D6D' },
];

export const TYPOGRAPHY_V2_DEFAULTS: TypographyV2Settings = {
  v: TYPOGRAPHY_V2_VERSION,
  combo: 'night',
  intensity: 100,
  seed: 15838,
  glow: 60,
  extrude: 0,
  camera: 60,
};

const SPEC: TypoSpec<TypographyV2Settings> = {
  intensity: [0, 200],
  seed: [0, 2147483647],
  glow: [0, 100],
  extrude: [0, 100],
  camera: [0, 100],
};

/** Normalised settings of a style (every key present and in range). */
export function typographyV2Settings(style: Pick<LyricStyleConfig, 'typographyV2'> | null | undefined): TypographyV2Settings {
  return normaliseSettings(style?.typographyV2, TYPOGRAPHY_V2_DEFAULTS, SPEC, TYPOGRAPHY_V2_COMBOS);
}

/** The lyric face (registered in src/index.css and scripts/style-frames/render.ts). */
export const TYPOGRAPHY_V2_FONT: TypoFont = { family: 'Typo Old Standard', weight: 400 };
export const TYPOGRAPHY_V2_FONT_LOADS: readonly string[] = ['400 64px "Typo Old Standard"', 'italic 400 64px "Typo Old Standard"', '700 64px "Typo Old Standard"'];

/** Paint one frame of typography v2. */
export function drawTypographyV2(f: TypographyFrame<TypographyV2Settings>): void {
  const s = f.settings;
  drawPlaceholderScene(f, { font: TYPOGRAPHY_V2_FONT, size: 0.95, glow: (s.glow / 100) * 0.8, extrude: (s.extrude / 100) * 0.32, drift: s.camera / 100 });
}

export const TYPOGRAPHY_V2: TypographyStyleModule<TypographyV2Settings> = {
  id: 'typography-v2',
  field: 'typographyV2',
  label: 'typography v2',
  defaults: TYPOGRAPHY_V2_DEFAULTS,
  combos: TYPOGRAPHY_V2_COMBOS,
  settings: typographyV2Settings,
  fontLoads: TYPOGRAPHY_V2_FONT_LOADS,
  effects: [
    { id: 'intensity', label: 'Motion', hint: 'How far words fly, turn and drift.', parts: [{ path: 'typographyV2.intensity', off: 0, on: 100 }] },
    { id: 'glow', label: 'Glow', hint: 'A soft glow around the words.', parts: [{ path: 'typographyV2.glow', off: 0, on: 60 }] },
    { id: 'extrude', label: '3D depth', hint: 'Letters get a solid extruded side.', parts: [{ path: 'typographyV2.extrude', off: 0, on: 70 }] },
    { id: 'camera', label: 'Camera drift', hint: 'The camera floats gently around the words.', parts: [{ path: 'typographyV2.camera', off: 0, on: 60 }] },
  ],
  effectSettings: {
    intensity: [{ kind: 'slider', path: 'typographyV2.intensity', label: 'Amount', min: 0, max: 200, unit: '%' }],
    glow: [{ kind: 'slider', path: 'typographyV2.glow', label: 'Amount', min: 0, max: 100, unit: '%' }],
    extrude: [{ kind: 'slider', path: 'typographyV2.extrude', label: 'Depth', min: 0, max: 100, unit: '%' }],
    camera: [{ kind: 'slider', path: 'typographyV2.camera', label: 'Amount', min: 0, max: 100, unit: '%' }],
  },
  draw: drawTypographyV2,
};
