/**
 * typography v4: Black, white / grey Bebas Neue. Words on tilted 3D planes at various angles and depths (near white, far grey and blurred), the camera swings between them; a giant rounded letter 'O' (outlined / filled) zooms toward the camera with the next word inside its counter; words slide along their plane, previous words recede into depth.
 *
 * Reference: files/uploads/1000033638-a08632c6f31f.mp4 (1024x576, 24 fps, 13.4 s).
 * Font: Bebas Neue.
 *
 * MODULE CONTRACT (docs/TYPOGRAPHY.md): this file is the WHOLE style. The shared wiring
 * (typographyRenderer.ts, presets, Style tab, export) only reads `TYPOGRAPHY_V4` at the bottom.
 *   - `drawTypographyV4(frame)` paints the whole frame (background included) from
 *     `TypographyFrame<TypographyV4Settings>`: ctx, width, height, timeSec (lyric clock), durationSec,
 *     lyrics / words (display lyrics, already censored), settings (normalised), seed, colors (the
 *     chosen combo), style, exporting, backdrop. It must be a pure function of those values (no state
 *     that depends on frame order), so the preview and the export draw the same frame.
 *   - Settings live in ONE nested field, `style.typographyV4`: add keys to `TypographyV4Settings`,
 *     give each a default in `TYPOGRAPHY_V4_DEFAULTS` (and a range / choices in SPEC), and a control in
 *     src/components/typography/TypographyV4Panel.tsx (settingsCoverage.test.ts checks both).
 *   - Builders of this style edit only this file, TypographyV4Panel.tsx and typographyV4.test.ts.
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

export const TYPOGRAPHY_V4_VERSION = 1;

export interface TypographyV4Settings {
  /** Settings version (internal). */
  v: number;
  /** Colour combo id (TYPOGRAPHY_V4_COMBOS). */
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

export const TYPOGRAPHY_V4_COMBOS: TypoCombo[] = [
  { id: 'mono', label: 'Mono', bg: '#000000', text: '#FFFFFF', accent: '#7A7A7A' },
  { id: 'smoke', label: 'Smoke', bg: '#101010', text: '#E8E8E8', accent: '#555555' },
];

export const TYPOGRAPHY_V4_DEFAULTS: TypographyV4Settings = {
  v: TYPOGRAPHY_V4_VERSION,
  combo: 'mono',
  intensity: 100,
  seed: 31676,
  glow: 0,
  extrude: 0,
  camera: 60,
};

const SPEC: TypoSpec<TypographyV4Settings> = {
  intensity: [0, 200],
  seed: [0, 2147483647],
  glow: [0, 100],
  extrude: [0, 100],
  camera: [0, 100],
};

/** Normalised settings of a style (every key present and in range). */
export function typographyV4Settings(style: Pick<LyricStyleConfig, 'typographyV4'> | null | undefined): TypographyV4Settings {
  return normaliseSettings(style?.typographyV4, TYPOGRAPHY_V4_DEFAULTS, SPEC, TYPOGRAPHY_V4_COMBOS);
}

/** The lyric face (registered in src/index.css and scripts/style-frames/render.ts). */
export const TYPOGRAPHY_V4_FONT: TypoFont = { family: 'OPB Bebas Neue', weight: 400 };
export const TYPOGRAPHY_V4_FONT_LOADS: readonly string[] = ['400 64px "OPB Bebas Neue"'];

/** Paint one frame of typography v4. */
export function drawTypographyV4(f: TypographyFrame<TypographyV4Settings>): void {
  const s = f.settings;
  drawPlaceholderScene(f, { font: TYPOGRAPHY_V4_FONT, upper: true, size: 1.2, glow: (s.glow / 100) * 0.8, extrude: (s.extrude / 100) * 0.32, drift: s.camera / 100 });
}

export const TYPOGRAPHY_V4: TypographyStyleModule<TypographyV4Settings> = {
  id: 'typography-v4',
  field: 'typographyV4',
  label: 'typography v4',
  defaults: TYPOGRAPHY_V4_DEFAULTS,
  combos: TYPOGRAPHY_V4_COMBOS,
  settings: typographyV4Settings,
  fontLoads: TYPOGRAPHY_V4_FONT_LOADS,
  effects: [
    { id: 'intensity', label: 'Motion', hint: 'How far words fly, turn and drift.', parts: [{ path: 'typographyV4.intensity', off: 0, on: 100 }] },
    { id: 'glow', label: 'Glow', hint: 'A soft glow around the words.', parts: [{ path: 'typographyV4.glow', off: 0, on: 60 }] },
    { id: 'extrude', label: '3D depth', hint: 'Letters get a solid extruded side.', parts: [{ path: 'typographyV4.extrude', off: 0, on: 70 }] },
    { id: 'camera', label: 'Camera drift', hint: 'The camera floats gently around the words.', parts: [{ path: 'typographyV4.camera', off: 0, on: 60 }] },
  ],
  effectSettings: {
    intensity: [{ kind: 'slider', path: 'typographyV4.intensity', label: 'Amount', min: 0, max: 200, unit: '%' }],
    glow: [{ kind: 'slider', path: 'typographyV4.glow', label: 'Amount', min: 0, max: 100, unit: '%' }],
    extrude: [{ kind: 'slider', path: 'typographyV4.extrude', label: 'Depth', min: 0, max: 100, unit: '%' }],
    camera: [{ kind: 'slider', path: 'typographyV4.camera', label: 'Amount', min: 0, max: 100, unit: '%' }],
  },
  draw: drawTypographyV4,
};
