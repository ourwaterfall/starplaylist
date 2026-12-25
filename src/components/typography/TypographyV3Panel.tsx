/**
 * typography v3 settings (Style tab). Every knob lives in `style.typographyV3` (one Firestore field).
 * Owned by the typography v3 builder: add this style's own controls below the shared basics.
 */
import React from 'react';
import type { LyricStyleConfig } from '../../types/studio';
import { TYPOGRAPHY_V3, type TypographyV3Settings } from '../../utils/typography/typographyV3';
import { TypographyBasicControls } from './TypographyBasicControls';
import { PSection, PSeg, PSlider } from '../styleControls';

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
      {/* typography v3: this style's own controls */}
      <PSection group="text" testId="typography-v3-letters">
        <PSeg
          label="Weight"
          value={s.weight === 'bold' ? 'bold' : 'regular'}
          options={[
            ['regular', 'Regular'],
            ['bold', 'Bold'],
          ]}
          onChange={(v) => set({ weight: v })}
        />
      </PSection>
      <PSection group="motion" testId="typography-v3-moves">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Word size" value={s.size} min={60} max={140} unit="%" onChange={(v) => set({ size: v })} />
          <PSlider label="Speed" value={s.speed} min={50} max={200} unit="%" onChange={(v) => set({ speed: v })} />
          <PSlider label="Camera" value={s.camera} min={0} max={100} unit="%" onChange={(v) => set({ camera: v })} />
          <PSlider label="Letter scatter" value={s.scatter} min={0} max={200} unit="%" onChange={(v) => set({ scatter: v })} />
        </div>
      </PSection>
      <PSection group="effects" testId="typography-v3-effects">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Motion blur" value={s.motionBlur} min={0} max={100} unit="%" onChange={(v) => set({ motionBlur: v })} />
          <PSlider label="Depth fade" value={s.depthFade} min={0} max={100} unit="%" onChange={(v) => set({ depthFade: v })} />
          <PSlider label="Mirror flip" value={s.mirror} min={0} max={100} unit="%" onChange={(v) => set({ mirror: v })} />
          <PSlider label="Zoom through" value={s.zoomThrough} min={0} max={100} unit="%" onChange={(v) => set({ zoomThrough: v })} />
          <PSlider label="Letter spiral" value={s.spiral} min={0} max={100} unit="%" onChange={(v) => set({ spiral: v })} />
          <PSlider label="Glow" value={s.glow} min={0} max={100} unit="%" onChange={(v) => set({ glow: v })} />
          <PSlider label="3D depth" value={s.extrude} min={0} max={100} unit="%" onChange={(v) => set({ extrude: v })} />
        </div>
      </PSection>
    </div>
  );
};

export default TypographyV3Panel;
