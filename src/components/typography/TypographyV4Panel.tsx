/**
 * typography v4 settings (Style tab). Every knob lives in `style.typographyV4` (one Firestore field).
 * Owned by the typography v4 builder: add this style's own controls below the shared basics.
 */
import React from 'react';
import type { LyricStyleConfig } from '../../types/studio';
import { TYPOGRAPHY_V4, type TypographyV4Settings } from '../../utils/typography/typographyV4';
import { TypographyBasicControls } from './TypographyBasicControls';
import { PSection, PSlider } from '../styleControls';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
}

export const TypographyV4Panel: React.FC<Props> = ({ style, onUpdateStyle }) => {
  const s = TYPOGRAPHY_V4.settings(style);
  const set = (patch: Partial<TypographyV4Settings>) => onUpdateStyle({ typographyV4: { ...s, ...patch } });
  return (
    <div data-testid="typography-v4-section" className="contents">
      <TypographyBasicControls module={TYPOGRAPHY_V4} settings={s} onChange={set} style={style} onUpdateStyle={onUpdateStyle} />
      {/* typography v4: this style's own controls (add more PSection blocks here) */}
      <PSection group="effects" testId="typography-v4-effects">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Glow" value={s.glow} min={0} max={100} unit="%" onChange={(v) => set({ glow: v })} />
          <PSlider label="3D depth" value={s.extrude} min={0} max={100} unit="%" onChange={(v) => set({ extrude: v })} />
          <PSlider label="Camera drift" value={s.camera} min={0} max={100} unit="%" onChange={(v) => set({ camera: v })} />
        </div>
      </PSection>
    </div>
  );
};

export default TypographyV4Panel;
