/**
 * typography v3: Black background, white tall condensed caps. Per-letter 3D: letters fly in from scattered positions / rotations and assemble into words, words tumble on a 3D plane, the camera flies through giant letters, a mirrored upside-down reflection of the next word under the current one, grey depth-faded letters behind, motion blur.
 *
 * Reference: files/uploads/1000033637-6e33c0393d98.mp4 (1280x720, 24 fps, 25.4 s).
 * Font: Oswald Bold (tall condensed caps).
 *
 * MODULE CONTRACT (docs/TYPOGRAPHY.md): this file is the WHOLE style. The shared wiring
 * (typographyRenderer.ts, presets, Style tab, export) only reads `TYPOGRAPHY_V3` at the bottom.
 *   - `drawTypographyV3(frame)` paints the whole frame (background included) from
 *     `TypographyFrame<TypographyV3Settings>`: ctx, width, height, timeSec (lyric clock), durationSec,
 *     lyrics / words (display lyrics, already censored), settings (normalised), seed, colors (the
 *     chosen combo), style, exporting, backdrop. It must be a pure function of those values (no state
 *     that depends on frame order), so the preview and the export draw the same frame.
 *   - Settings live in ONE nested field, `style.typographyV3`: add keys to `TypographyV3Settings`,
 *     give each a default in `TYPOGRAPHY_V3_DEFAULTS` (and a range / choices in SPEC), and a control in
 *     src/components/typography/TypographyV3Panel.tsx (settingsCoverage.test.ts checks both).
 *   - Builders of this style edit only this file, TypographyV3Panel.tsx and typographyV3.test.ts.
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

export const TYPOGRAPHY_V3_VERSION = 1;

export interface TypographyV3Settings {
  /** Settings version (internal). */
  v: number;
  /** Colour combo id (TYPOGRAPHY_V3_COMBOS). */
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

export const TYPOGRAPHY_V3_COMBOS: TypoCombo[] = [
  { id: 'mono', label: 'Mono', bg: '#000000', text: '#FFFFFF', accent: '#8A8A8A' },
  { id: 'paper', label: 'Paper', bg: '#F2F2F2', text: '#000000', accent: '#777777' },
];

export const TYPOGRAPHY_V3_DEFAULTS: TypographyV3Settings = {
  v: TYPOGRAPHY_V3_VERSION,
  combo: 'mono',
  intensity: 100,
  seed: 23757,
  glow: 0,
  extrude: 0,
  camera: 60,
};

const SPEC: TypoSpec<TypographyV3Settings> = {
  intensity: [0, 200],
  seed: [0, 2147483647],
  glow: [0, 100],
  extrude: [0, 100],
  camera: [0, 100],
};

/** Normalised settings of a style (every key present and in range). */
export function typographyV3Settings(style: Pick<LyricStyleConfig, 'typographyV3'> | null | undefined): TypographyV3Settings {
  return normaliseSettings(style?.typographyV3, TYPOGRAPHY_V3_DEFAULTS, SPEC, TYPOGRAPHY_V3_COMBOS);
}

/** The lyric face (registered in src/index.css and scripts/style-frames/render.ts). */
export const TYPOGRAPHY_V3_FONT: TypoFont = { family: 'OPB Oswald', weight: 700 };
export const TYPOGRAPHY_V3_FONT_LOADS: readonly string[] = ['700 64px "OPB Oswald"'];

/** Paint one frame of typography v3. */
export function drawTypographyV3(f: TypographyFrame<TypographyV3Settings>): void {
  const s = f.settings;
  drawPlaceholderScene(f, { font: TYPOGRAPHY_V3_FONT, upper: true, size: 1.2, glow: (s.glow / 100) * 0.8, extrude: (s.extrude / 100) * 0.32, drift: s.camera / 100 });
}

export const TYPOGRAPHY_V3: TypographyStyleModule<TypographyV3Settings> = {
  id: 'typography-v3',
  field: 'typographyV3',
  label: 'typography v3',
  defaults: TYPOGRAPHY_V3_DEFAULTS,
  combos: TYPOGRAPHY_V3_COMBOS,
  settings: typographyV3Settings,
  fontLoads: TYPOGRAPHY_V3_FONT_LOADS,
  effects: [
    { id: 'intensity', label: 'Motion', hint: 'How far words fly, turn and drift.', parts: [{ path: 'typographyV3.intensity', off: 0, on: 100 }] },
    { id: 'glow', label: 'Glow', hint: 'A soft glow around the words.', parts: [{ path: 'typographyV3.glow', off: 0, on: 60 }] },
    { id: 'extrude', label: '3D depth', hint: 'Letters get a solid extruded side.', parts: [{ path: 'typographyV3.extrude', off: 0, on: 70 }] },
    { id: 'camera', label: 'Camera drift', hint: 'The camera floats gently around the words.', parts: [{ path: 'typographyV3.camera', off: 0, on: 60 }] },
  ],
  effectSettings: {
    intensity: [{ kind: 'slider', path: 'typographyV3.intensity', label: 'Amount', min: 0, max: 200, unit: '%' }],
    glow: [{ kind: 'slider', path: 'typographyV3.glow', label: 'Amount', min: 0, max: 100, unit: '%' }],
    extrude: [{ kind: 'slider', path: 'typographyV3.extrude', label: 'Depth', min: 0, max: 100, unit: '%' }],
    camera: [{ kind: 'slider', path: 'typographyV3.camera', label: 'Amount', min: 0, max: 100, unit: '%' }],
  },
  draw: drawTypographyV3,
};
