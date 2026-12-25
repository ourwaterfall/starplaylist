/**
 * typography v1 settings (Style tab). Every knob lives in `style.typographyV1` (one Firestore field).
 * Owned by the typography v1 builder: add this style's own controls below the shared basics.
 */
import React from 'react';
import type { LyricStyleConfig } from '../../types/studio';
import { TYPOGRAPHY_V1, type TypographyV1Settings } from '../../utils/typography/typographyV1';
import { TypographyBasicControls } from './TypographyBasicControls';
import { PSection, PSlider } from '../styleControls';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
}

export const TypographyV1Panel: React.FC<Props> = ({ style, onUpdateStyle }) => {
  const s = TYPOGRAPHY_V1.settings(style);
  const set = (patch: Partial<TypographyV1Settings>) => onUpdateStyle({ typographyV1: { ...s, ...patch } });
  return (
    <div data-testid="typography-v1-section" className="contents">
      <TypographyBasicControls module={TYPOGRAPHY_V1} settings={s} onChange={set} style={style} onUpdateStyle={onUpdateStyle} />
      {/* typography v1: this style's own controls (add more PSection blocks here) */}
      <PSection group="effects" testId="typography-v1-effects">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Glow" value={s.glow} min={0} max={100} unit="%" onChange={(v) => set({ glow: v })} />
          <PSlider label="3D depth" value={s.extrude} min={0} max={100} unit="%" onChange={(v) => set({ extrude: v })} />
          <PSlider label="Camera drift" value={s.camera} min={0} max={100} unit="%" onChange={(v) => set({ camera: v })} />
        </div>
      </PSection>
    </div>
  );
};

export default TypographyV1Panel;
