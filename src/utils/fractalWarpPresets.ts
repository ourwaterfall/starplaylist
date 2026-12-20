import type { LyricStyleConfig } from '../types/studio';

export interface FractalWarpPreset {
  id: 'heat' | 'water' | 'wobble' | 'liquid';
  label: string;
  tagline: string;
  patch: Required<
    Pick<
      LyricStyleConfig,
      | 'fractalWarpEnabled'
      | 'fractalWarpPosXEnabled'
      | 'fractalWarpPosYEnabled'
      | 'fractalWarpParallaxXEnabled'
      | 'fractalWarpParallaxYEnabled'
      | 'fractalWarpPosX'
      | 'fractalWarpPosY'
      | 'fractalWarpPosXSpeed'
      | 'fractalWarpPosYSpeed'
      | 'fractalWarpParallaxX'
      | 'fractalWarpParallaxY'
      | 'fractalWarpParallaxXSpeed'
      | 'fractalWarpParallaxYSpeed'
      | 'fractalWarpMagnitude'
      | 'fractalWarpDetail'
      | 'fractalWarpLacunarity'
      | 'fractalWarpOctaves'
      | 'fractalWarpScreenSpace'
    >
  >;
}

export const QUICK_FRACTAL_WARP_PRESETS: readonly FractalWarpPreset[] = [
  {
    id: 'heat',
    label: 'Heat',
    tagline: 'Rising thermal shimmer',
    patch: {
      fractalWarpEnabled: true,
      fractalWarpPosXEnabled: false,
      fractalWarpPosYEnabled: false,
      fractalWarpParallaxXEnabled: false,
      fractalWarpParallaxYEnabled: true,
      fractalWarpPosX: 0,
      fractalWarpPosY: 0,
      fractalWarpPosXSpeed: 0,
      fractalWarpPosYSpeed: 0,
      fractalWarpParallaxX: 0,
      fractalWarpParallaxY: 42,
      fractalWarpParallaxXSpeed: 100,
      fractalWarpParallaxYSpeed: 140,
      fractalWarpMagnitude: 24,
      fractalWarpDetail: 145,
      fractalWarpLacunarity: 210,
      fractalWarpOctaves: 3,
      fractalWarpScreenSpace: false,
    },
  },
  {
    id: 'water',
    label: 'Water',
    tagline: 'Fluid underwater ripple',
    patch: {
      fractalWarpEnabled: true,
      fractalWarpPosXEnabled: false,
      fractalWarpPosYEnabled: false,
      fractalWarpParallaxXEnabled: true,
      fractalWarpParallaxYEnabled: true,
      fractalWarpPosX: 0,
      fractalWarpPosY: 0,
      fractalWarpPosXSpeed: 0,
      fractalWarpPosYSpeed: 0,
      fractalWarpParallaxX: 28,
      fractalWarpParallaxY: 14,
      fractalWarpParallaxXSpeed: 110,
      fractalWarpParallaxYSpeed: 80,
      fractalWarpMagnitude: 34,
      fractalWarpDetail: 78,
      fractalWarpLacunarity: 175,
      fractalWarpOctaves: 2,
      fractalWarpScreenSpace: false,
    },
  },
  {
    id: 'wobble',
    label: 'Wobble',
    tagline: 'Gentle slow drift',
    patch: {
      fractalWarpEnabled: true,
      fractalWarpPosXEnabled: true,
      fractalWarpPosYEnabled: true,
      fractalWarpParallaxXEnabled: true,
      fractalWarpParallaxYEnabled: true,
      fractalWarpPosX: 0,
      fractalWarpPosY: 0,
      fractalWarpPosXSpeed: 30,
      fractalWarpPosYSpeed: 20,
      fractalWarpParallaxX: 10,
      fractalWarpParallaxY: 10,
      fractalWarpParallaxXSpeed: 80,
      fractalWarpParallaxYSpeed: 80,
      fractalWarpMagnitude: 16,
      fractalWarpDetail: 62,
      fractalWarpLacunarity: 155,
      fractalWarpOctaves: 2,
      fractalWarpScreenSpace: false,
    },
  },
  {
    id: 'liquid',
    label: 'Liquid',
    tagline: 'Rich multi-octave glass wave',
    patch: {
      fractalWarpEnabled: true,
      fractalWarpPosXEnabled: false,
      fractalWarpPosYEnabled: true,
      fractalWarpParallaxXEnabled: true,
      fractalWarpParallaxYEnabled: true,
      fractalWarpPosX: 0,
      fractalWarpPosY: 0,
      fractalWarpPosXSpeed: 0,
      fractalWarpPosYSpeed: 40,
      fractalWarpParallaxX: 20,
      fractalWarpParallaxY: 28,
      fractalWarpParallaxXSpeed: 95,
      fractalWarpParallaxYSpeed: 110,
      fractalWarpMagnitude: 26,
      fractalWarpDetail: 165,
      fractalWarpLacunarity: 215,
      fractalWarpOctaves: 6,
      fractalWarpScreenSpace: false,
    },
  },
];

export const ALL_FRACTAL_WARP_PRESETS: readonly FractalWarpPreset[] = QUICK_FRACTAL_WARP_PRESETS;

export function matchesFractalWarpPreset(style: Partial<LyricStyleConfig>, preset: FractalWarpPreset): boolean {
  if (!style.fractalWarpEnabled) return false;
  const p = preset.patch;
  return (
    Boolean(style.fractalWarpPosXEnabled) === Boolean(p.fractalWarpPosXEnabled) &&
    Boolean(style.fractalWarpPosYEnabled) === Boolean(p.fractalWarpPosYEnabled) &&
    Boolean(style.fractalWarpParallaxXEnabled) === Boolean(p.fractalWarpParallaxXEnabled) &&
    (style.fractalWarpParallaxYEnabled !== false) === Boolean(p.fractalWarpParallaxYEnabled) &&
    (style.fractalWarpPosX ?? 0) === p.fractalWarpPosX &&
    (style.fractalWarpPosY ?? 0) === p.fractalWarpPosY &&
    (style.fractalWarpPosXSpeed ?? 0) === p.fractalWarpPosXSpeed &&
    (style.fractalWarpPosYSpeed ?? 0) === p.fractalWarpPosYSpeed &&
    (style.fractalWarpParallaxX ?? 0) === p.fractalWarpParallaxX &&
    (style.fractalWarpParallaxY ?? 22) === p.fractalWarpParallaxY &&
    (style.fractalWarpParallaxXSpeed ?? 100) === p.fractalWarpParallaxXSpeed &&
    (style.fractalWarpParallaxYSpeed ?? 100) === p.fractalWarpParallaxYSpeed &&
    (style.fractalWarpMagnitude ?? 24) === p.fractalWarpMagnitude &&
    (style.fractalWarpDetail ?? 100) === p.fractalWarpDetail &&
    (style.fractalWarpLacunarity ?? 200) === p.fractalWarpLacunarity &&
    Math.round(style.fractalWarpOctaves ?? 3) === p.fractalWarpOctaves &&
    Boolean(style.fractalWarpScreenSpace) === Boolean(p.fractalWarpScreenSpace)
  );
}

export function findMatchingFractalWarpPresetId(style: Partial<LyricStyleConfig>): FractalWarpPreset['id'] | null {
  for (const preset of ALL_FRACTAL_WARP_PRESETS) {
    if (matchesFractalWarpPreset(style, preset)) return preset.id;
  }
  return null;
}
