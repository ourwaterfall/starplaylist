/**
 * The Effects section (effect picker: live thumbnail, switch, gear with settings) for the styles whose
 * effects used to be separate boxes in the Style tab: Primo v1 / v2, Narrow Box, ilham v1, ilham v1
 * glow, ilham v2, riri v1 and riri v2. Adapters in utils/styleFx/legacy.ts.
 *
 * Controls the data can't describe (the bottom symbol picker, the fractal ridge settings, ilham v2's
 * colour list) come from the inspector through `rowExtra` and show inside that effect's gear.
 */
import React from 'react';
import type { AspectRatio, LyricAnimationStyle, LyricStyleConfig } from '../types/studio';
import { StyleFxSection } from './StyleFxSection';
import type { FxSettings, StyleFxAdapter } from '../utils/styleFx/types';
import { RIRI_GLOW_DEFAULT, RIRI_MEASURED_RPM, ririSettings } from '../utils/ririStyle';
import { BOXED_NARROW_FX, EDITORIAL_FX, ILHAM_V1_FX, ILHAM_V1_GLOW_FX, ILHAM_V2_FX, KINETIC_FLIP_FX, RIRI_V1_FX, RIRI_V2_FX, RIRI_V4_FX } from '../utils/styleFx/legacy';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const LEGACY_FX: Partial<Record<LyricAnimationStyle, StyleFxAdapter<any>>> = {
  editorial: EDITORIAL_FX,
  'riri-v4': RIRI_V4_FX,
  'kinetic-flip': KINETIC_FLIP_FX,
  'boxed-narrow': BOXED_NARROW_FX,
  'ilham-v1': ILHAM_V1_FX,
  'ilham-v1-glow': ILHAM_V1_GLOW_FX,
  'ilham-v2': ILHAM_V2_FX,
  'riri-v1': RIRI_V1_FX,
  'riri-v2': RIRI_V2_FX,
};

const refBtn = 'h-8 px-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]';

export const LegacyStyleFxPanel: React.FC<{
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  aspectRatio?: AspectRatio;
  /** Extra controls of one effect (`<list id>:<row id>`), drawn inside its gear. */
  rowExtra?: (rowId: string) => React.ReactNode;
}> = ({ style, onUpdateStyle, aspectRatio, rowExtra }) => {
  const id = (style.animationStyle || 'kinetic-flip') as LyricAnimationStyle;
  const adapter = LEGACY_FX[id] as StyleFxAdapter<FxSettings> | undefined;
  if (!adapter) return null;
  const extra = (rowId: string): React.ReactNode => {
    const own = id === 'riri-v1' ? ririExtra(rowId, style, onUpdateStyle) : null;
    const given = rowExtra?.(rowId) ?? null;
    if (!own && !given) return null;
    return (
      <>
        {given}
        {own}
      </>
    );
  };
  return <StyleFxSection adapter={adapter} style={style} onUpdateStyle={onUpdateStyle} aspectRatio={aspectRatio} testId="legacy-fx" rowExtra={extra} />;
};

/** riri v1: the "Reference" buttons the old Camera / Disc spin boxes had. */
function ririExtra(rowId: string, style: LyricStyleConfig, onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void): React.ReactNode {
  const riri = ririSettings(style);
  if (rowId === 'fx:camera')
    return (
      <button type="button" className={refBtn} onClick={() => onUpdateStyle({ riri: { ...riri, cameraMotion: 100, cameraSpeed: 100, cameraGlow: RIRI_GLOW_DEFAULT, motionBlur: 0, beatPulse: 0 } })}>
        Camera: back to reference
      </button>
    );
  if (rowId === 'fx:spin')
    return (
      <button type="button" className={refBtn} onClick={() => onUpdateStyle({ riri: { ...riri, spinRpm: RIRI_MEASURED_RPM } })}>
        Spin: reference speed
      </button>
    );
  return null;
}

export default LegacyStyleFxPanel;
