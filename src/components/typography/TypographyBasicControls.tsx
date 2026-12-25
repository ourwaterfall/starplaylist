/**
 * The settings every typography style shares (colour combo, intensity, reroll, censor), used at the
 * top of each TypographyVNPanel. Shared by all five panels: builders do not edit it.
 */
import React from 'react';
import { Shuffle } from 'lucide-react';
import type { LyricStyleConfig } from '../../types/studio';
import type { TypoBaseSettings, TypographyStyleModule } from '../../utils/typography/shared';
import { CensorToggle, PaletteGrid, PSection, PSlider, panelBtn } from '../styleControls';

interface Props<S extends TypoBaseSettings> {
  module: TypographyStyleModule<S>;
  settings: S;
  onChange: (patch: Partial<S>) => void;
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
}

export function TypographyBasicControls<S extends TypoBaseSettings>({ module, settings, onChange, style, onUpdateStyle }: Props<S>) {
  const reroll = () => onChange({ seed: Math.floor(Math.random() * 2147483647) } as Partial<S>);
  return (
    <>
      <PSection group="colours" testId={`${module.id}-colours`}>
        <PaletteGrid
          label={`${module.label} colours`}
          items={module.combos.map((c) => ({ id: c.id, label: c.label, a: c.bg, b: c.text }))}
          value={settings.combo}
          onPick={(id) => onChange({ combo: id } as Partial<S>)}
        />
      </PSection>
      <PSection
        group="motion"
        testId={`${module.id}-motion`}
        action={
          <button type="button" className={panelBtn} onClick={reroll} title="New random choices">
            <Shuffle size={12} /> Reroll
          </button>
        }
      >
        <PSlider label="Intensity" value={settings.intensity} min={0} max={200} unit="%" onChange={(v) => onChange({ intensity: v } as Partial<S>)} />
      </PSection>
      <PSection group="text" testId={`${module.id}-text`}>
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>
    </>
  );
}
