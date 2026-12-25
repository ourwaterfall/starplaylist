/**
 * typography v4 settings (Style tab). Every knob lives in `style.typographyV4` (one Firestore field).
 * Owned by the typography v4 builder: this style's own controls sit below the shared basics.
 */
import React from 'react';
import type { LyricStyleConfig } from '../../types/studio';
import { TYPOGRAPHY_V4, type TypographyV4Settings } from '../../utils/typography/typographyV4';
import { TypographyBasicControls } from './TypographyBasicControls';
import { PSection, PSlider, PToggle } from '../styleControls';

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
      <PSection group="motion" title="Camera & planes" testId="typography-v4-camera" keywords="camera swing portal zoom O letter planes slide">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Camera swing" value={s.camera} min={0} max={100} unit="%" onChange={(v) => set({ camera: v })} />
          <PSlider label="O zoom-through" value={s.portal} min={0} max={100} unit="%" onChange={(v) => set({ portal: v })} />
          <PSlider label="Letter slide" value={s.letterSlide} min={0} max={100} unit="%" onChange={(v) => set({ letterSlide: v })} />
          <PSlider label="Word slide" value={s.slide} min={0} max={100} unit="%" onChange={(v) => set({ slide: v })} />
          <PSlider label="Word trail" value={s.trail} min={1} max={6} step={1} onChange={(v) => set({ trail: Math.round(v) })} />
          <PSlider label="Word size" value={s.size} min={60} max={150} unit="%" onChange={(v) => set({ size: v })} />
        </div>
        <PToggle label="Pair quick words" checked={s.pairs} onChange={(v) => set({ pairs: v })} hint="Two fast words share one plane (KISS ME, YOUR / CAR)." />
      </PSection>
      <PSection group="effects" testId="typography-v4-effects" keywords="depth haze blur glow extrude vignette">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Depth haze" value={s.depth} min={0} max={100} unit="%" onChange={(v) => set({ depth: v })} />
          <PSlider label="Motion blur" value={s.motionBlur} min={0} max={100} unit="%" onChange={(v) => set({ motionBlur: v })} />
          <PSlider label="Glow" value={s.glow} min={0} max={100} unit="%" onChange={(v) => set({ glow: v })} />
          <PSlider label="3D depth" value={s.extrude} min={0} max={100} unit="%" onChange={(v) => set({ extrude: v })} />
          <PSlider label="Vignette" value={s.vignette} min={0} max={100} unit="%" onChange={(v) => set({ vignette: v })} />
        </div>
      </PSection>
    </div>
  );
};

export default TypographyV4Panel;
