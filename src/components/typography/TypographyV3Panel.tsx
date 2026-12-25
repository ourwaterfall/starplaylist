/**
 * typography v3 settings (Style tab). Every knob lives in `style.typographyV3` (one Firestore field).
 * Owned by the typography v3 builder: add this style's own controls below the shared basics.
 */
import React from 'react';
import type { LyricStyleConfig } from '../../types/studio';
import { TYPOGRAPHY_V3, type TypographyV3Settings } from '../../utils/typography/typographyV3';
import { TypographyBasicControls } from './TypographyBasicControls';
import { PSection, PSlider } from '../styleControls';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
}

export const TypographyV3Panel: React.FC<Props> = ({ style, onUpdateStyle }) => {
  const s = TYPOGRAPHY_V3.settings(style);
  const set = (patch: Partial<TypographyV3Settings>) => onUpdateStyle({ typographyV3: { ...s, ...patch } });
  return (
    <div data-testid="typography-v3-section" className="contents">
      <TypographyBasicControls module={TYPOGRAPHY_V3} settings={s} onChange={set} style={style} onUpdateStyle={onUpdateStyle} />
      {/* typography v3: this style's own controls (add more PSection blocks here) */}
      <PSection group="effects" testId="typography-v3-effects">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Glow" value={s.glow} min={0} max={100} unit="%" onChange={(v) => set({ glow: v })} />
          <PSlider label="3D depth" value={s.extrude} min={0} max={100} unit="%" onChange={(v) => set({ extrude: v })} />
          <PSlider label="Camera drift" value={s.camera} min={0} max={100} unit="%" onChange={(v) => set({ camera: v })} />
        </div>
      </PSection>
    </div>
  );
};

export default TypographyV3Panel;
