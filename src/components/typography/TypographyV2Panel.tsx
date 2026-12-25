/**
 * typography v2 settings (Style tab). Every knob lives in `style.typographyV2` (one Firestore field).
 * Owned by the typography v2 builder: this style's own controls sit below the shared basics.
 */
import React from 'react';
import type { LyricStyleConfig } from '../../types/studio';
import { TYPOGRAPHY_V2, type TypographyV2Layout, type TypographyV2Settings } from '../../utils/typography/typographyV2';
import { TypographyBasicControls } from './TypographyBasicControls';
import { PSection, PSeg, PSlider } from '../styleControls';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
}

const LAYOUT_OPTIONS: Array<[TypographyV2Layout, string]> = [
  ['cycle', 'Mix'],
  ['star', 'Star'],
  ['road', 'Road'],
  ['paragraph', 'Rows'],
  ['caps', 'Caps'],
  ['title', 'Title'],
];

export const TypographyV2Panel: React.FC<Props> = ({ style, onUpdateStyle }) => {
  const s = TYPOGRAPHY_V2.settings(style);
  const set = (patch: Partial<TypographyV2Settings>) => onUpdateStyle({ typographyV2: { ...s, ...patch } });
  return (
    <div data-testid="typography-v2-section" className="contents">
      <TypographyBasicControls module={TYPOGRAPHY_V2} settings={s} onChange={set} style={style} onUpdateStyle={onUpdateStyle} />
      <PSection group="motion" testId="typography-v2-shots">
        <PSeg label="Shot per line" value={s.layout} options={LAYOUT_OPTIONS} onChange={(v) => set({ layout: v })} />
        <PSeg
          label="Pauses"
          value={s.pauses}
          options={[
            ['fade', 'Fade to black'],
            ['hold', 'Hold'],
          ]}
          onChange={(v) => set({ pauses: v })}
        />
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Camera" value={s.camera} min={0} max={100} unit="%" onChange={(v) => set({ camera: v })} />
          <PSlider label="Letter scatter" value={s.scatter} min={0} max={100} unit="%" onChange={(v) => set({ scatter: v })} />
          <PSlider label="Sizes & italics" value={s.variety} min={0} max={100} unit="%" onChange={(v) => set({ variety: v })} />
        </div>
      </PSection>
      <PSection group="effects" testId="typography-v2-effects">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Glow" value={s.glow} min={0} max={100} unit="%" onChange={(v) => set({ glow: v })} />
          <PSlider label="Stars" value={s.stars} min={0} max={100} unit="%" onChange={(v) => set({ stars: v })} />
          <PSlider label="3D depth" value={s.extrude} min={0} max={100} unit="%" onChange={(v) => set({ extrude: v })} />
          <PSlider label="Bokeh" value={s.bokeh} min={0} max={100} unit="%" onChange={(v) => set({ bokeh: v })} />
          <PSlider label="Depth blur" value={s.dof} min={0} max={100} unit="%" onChange={(v) => set({ dof: v })} />
          <PSlider label="Accent words" value={s.accents} min={0} max={100} unit="%" onChange={(v) => set({ accents: v })} />
          <PSlider label="Spotlight" value={s.spotlight} min={0} max={100} unit="%" onChange={(v) => set({ spotlight: v })} />
        </div>
      </PSection>
    </div>
  );
};

export default TypographyV2Panel;
