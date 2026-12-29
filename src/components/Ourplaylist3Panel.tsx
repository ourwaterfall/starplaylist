/**
 * ourplaylist v3 settings (Style tab): the black minimal music-player screen. Every knob lives in
 * `style.ourplaylist3` (one Firestore field). The Effects section is built from OURPLAYLIST3_FX (one
 * switch per part of the player, gear = its settings); this panel adds the colour palettes, the
 * curse-word switch and the reset. Ranges come from OURPLAYLIST3_SPEC so panel and clamping agree.
 */
import React from 'react';
import { RotateCcw } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import { OP3_PALETTES, op3PaletteId, op3PalettePatch, ourplaylist3ResetToReference, ourplaylist3Settings } from '../utils/ourplaylist3Style';
import { PSection, PaletteGrid, panelBtn, panelHint, CensorToggle } from './styleControls';
import { StyleFxSection } from './StyleFxSection';
import { OURPLAYLIST3_FX } from '../utils/styleFx/ourplaylist3';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
}

export const Ourplaylist3Panel: React.FC<Props> = ({ style, onUpdateStyle }) => {
  const s = ourplaylist3Settings(style);
  const palette = op3PaletteId(s);
  return (
    <div data-testid="ourplaylist3-section" className="contents">
      {/* ---------------- effects / player ---------------- */}
      <StyleFxSection adapter={OURPLAYLIST3_FX} style={style} onUpdateStyle={onUpdateStyle} testId="ourplaylist3-fx" title="Effects & player">
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
        <button type="button" className={panelBtn} onClick={() => onUpdateStyle({ ourplaylist3: ourplaylist3ResetToReference(s) })}>
          <RotateCcw className="w-3 h-3" /> Reset everything to the reference look
        </button>
      </StyleFxSection>

      {/* ---------------- colour palettes ---------------- */}
      <PSection group="colours" title={`Colour palettes (${OP3_PALETTES.length})`} testId="ourplaylist3-palettes" keywords="palette colours background title artist lyric handle theme">
        <PaletteGrid
          label="ourplaylist v3 colour palettes"
          items={[...OP3_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.bg, b: p.title })), { id: 'custom', label: 'Custom', a: s.bg, b: s.titleColor }]}
          value={palette}
          onPick={(id) => {
            const p = OP3_PALETTES.find((x) => x.id === id);
            if (p) onUpdateStyle({ ourplaylist3: { ...s, ...op3PalettePatch(p) } });
          }}
        />
        <p className={panelHint}>Each palette sets the page, title, artist, lyric and handle colours together. Midnight is the reference look; the individual colours are under the effects&rsquo; gears (Title colour, Artist colour, Lyric colour, Handle colour) and Page colour under Advanced.</p>
      </PSection>
    </div>
  );
};

export default Ourplaylist3Panel;
