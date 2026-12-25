/**
 * typography v1 settings (Style tab). Every knob lives in `style.typographyV1` (one Firestore field).
 * Owned by the typography v1 builder.
 */
import React from 'react';
import type { LyricStyleConfig } from '../../types/studio';
import { TYPOGRAPHY_V1, type TypographyV1Settings } from '../../utils/typography/typographyV1';
import { TypographyBasicControls } from './TypographyBasicControls';
import { PSection, PSeg, PSlider } from '../styleControls';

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
      <PSection group="text" testId="typography-v1-type">
        <div className="grid grid-cols-2 gap-3">
          <PSeg
            label="Letters"
            value={s.caseMode as 'caps' | 'typed'}
            options={[
              ['caps', 'CAPS'],
              ['typed', 'As typed'],
            ]}
            onChange={(v) => set({ caseMode: v })}
          />
          <PSeg
            label="Face"
            value={s.face as 'roboto' | 'archivo'}
            options={[
              ['roboto', 'Roboto'],
              ['archivo', 'Archivo'],
            ]}
            onChange={(v) => set({ face: v })}
          />
        </div>
      </PSection>
      <PSection group="motion" testId="typography-v1-camera">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Camera turns" value={s.turns} min={0} max={100} unit="%" onChange={(v) => set({ turns: v })} />
          <PSlider label="Zoom punch" value={s.zoom} min={0} max={100} unit="%" onChange={(v) => set({ zoom: v })} />
          <PSlider label="3D tilt" value={s.camera} min={0} max={100} unit="%" onChange={(v) => set({ camera: v })} />
          <PSlider label="Grey flash" value={s.flash} min={0} max={100} unit="%" onChange={(v) => set({ flash: v })} />
        </div>
      </PSection>
      <PSection group="effects" testId="typography-v1-effects">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Rules & slashes" value={s.bars} min={0} max={100} unit="%" onChange={(v) => set({ bars: v })} />
          <PSlider label="Line rules" value={s.lineBars} min={0} max={100} unit="%" onChange={(v) => set({ lineBars: v })} />
          <PSlider label="3D depth" value={s.extrude} min={0} max={100} unit="%" onChange={(v) => set({ extrude: v })} />
          <PSlider label="Glow" value={s.glow} min={0} max={100} unit="%" onChange={(v) => set({ glow: v })} />
          <PSlider label="Photo stickers" value={s.sticker} min={0} max={100} unit="%" onChange={(v) => set({ sticker: v })} />
        </div>
      </PSection>
    </div>
  );
};

export default TypographyV1Panel;
