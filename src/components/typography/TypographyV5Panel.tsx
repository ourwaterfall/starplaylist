/**
 * typography v5 settings (Style tab). Every knob lives in `style.typographyV5` (one Firestore field).
 * Owned by the typography v5 builder.
 */
import React from 'react';
import type { LyricStyleConfig } from '../../types/studio';
import { TYPOGRAPHY_V5, type TypographyV5Settings } from '../../utils/typography/typographyV5';
import { TypographyBasicControls } from './TypographyBasicControls';
import { PSection, PSeg, PSlider } from '../styleControls';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
}

export const TypographyV5Panel: React.FC<Props> = ({ style, onUpdateStyle }) => {
  const s = TYPOGRAPHY_V5.settings(style);
  const set = (patch: Partial<TypographyV5Settings>) => onUpdateStyle({ typographyV5: { ...s, ...patch } });
  return (
    <div data-testid="typography-v5-section" className="contents">
      <TypographyBasicControls module={TYPOGRAPHY_V5} settings={s} onChange={set} style={style} onUpdateStyle={onUpdateStyle} />
      <PSection group="text" testId="typography-v5-text">
        <PSeg
          label="Serif"
          value={s.font}
          options={[
            ['playfair', 'Playfair'],
            ['oldstandard', 'Old Standard'],
            ['cormorant', 'Cormorant'],
          ]}
          onChange={(v) => set({ font: v })}
        />
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Text size" value={s.size} min={60} max={140} unit="%" onChange={(v) => set({ size: v })} />
          <PSlider label="Letter spacing" value={s.tracking} min={0} max={100} unit="%" onChange={(v) => set({ tracking: v })} />
        </div>
      </PSection>
      <PSection group="effects" testId="typography-v5-effects">
        <PSeg
          label="Colour sections"
          value={s.grade}
          options={[
            ['cycle', 'Sections'],
            ['mono', 'Grey'],
            ['graded', 'Colour'],
          ]}
          onChange={(v) => set({ grade: v })}
        />
        <PSeg
          label="Particles"
          value={s.motif}
          options={[
            ['auto', 'Auto'],
            ['stars', 'Stars'],
            ['dots', 'Dots'],
            ['triangles', 'Triangles'],
            ['hearts', 'Hearts'],
            ['snow', 'Snow'],
          ]}
          onChange={(v) => set({ motif: v })}
        />
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Bloom" value={s.glow} min={0} max={100} unit="%" onChange={(v) => set({ glow: v })} />
          <PSlider label="3D depth" value={s.extrude} min={0} max={100} unit="%" onChange={(v) => set({ extrude: v })} />
          <PSlider label="Camera drift" value={s.camera} min={0} max={100} unit="%" onChange={(v) => set({ camera: v })} />
          <PSlider label="Particle amount" value={s.particles} min={0} max={100} unit="%" onChange={(v) => set({ particles: v })} />
          <PSlider label="Neon shapes" value={s.shapes} min={0} max={100} unit="%" onChange={(v) => set({ shapes: v })} />
          <PSlider label="Light cuts" value={s.flashes} min={0} max={100} unit="%" onChange={(v) => set({ flashes: v })} />
          <PSlider label="Echo trails" value={s.echo} min={0} max={100} unit="%" onChange={(v) => set({ echo: v })} />
        </div>
      </PSection>
    </div>
  );
};

export default TypographyV5Panel;
