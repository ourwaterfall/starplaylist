/**
 * typography edit v1 settings (Style tab). Every knob lives in `style.typographyEditV1`; ranges come
 * from TYPO_V1_SPEC. Each effect switch shows its own settings right beneath it when it is on.
 */
import React from 'react';
import type { LyricStyleConfig } from '../types/studio';
import type { UserFont } from '../utils/fontStore';
import { TYPO_V1_DEFAULTS, TYPO_V1_FACES, TYPO_V1_PALETTES, TYPO_V1_SPEC, typographyEditV1Settings } from '../utils/typographyEditV1Style';
import { TypoEditPanel, col, grid, hint, seg, sl, tg, type PanelSection } from './TypoEditPanelKit';

export const SECTIONS: PanelSection[] = [
  {
    group: 'colours',
    title: 'Colours',
    testId: 'typo1-colours',
    items: [grid(col('bg', 'Page'), col('text', 'Words'), col('accent', 'New word (lands at)'))],
  },
  {
    group: 'text',
    title: 'Text & font',
    testId: 'typo1-text',
    keywords: 'font roboto upload caps',
    items: [
      { k: 'face', key: 'font', label: 'Font', faces: TYPO_V1_FACES, hint: 'Roboto Black is the reference face (bundled, free). Upload any font you own to use it instead.' },
      seg('textCase', 'Letters', [
        ['upper', 'CAPS'],
        ['asis', 'As typed'],
      ]),
      { k: 'censor' },
    ],
  },
  {
    group: 'layout',
    title: 'Layout & size',
    testId: 'typo1-layout',
    keywords: 'stack row size gap',
    items: [
      grid(sl('wordSize', 'Word size', '%'), sl('rowGap', 'Row gap', '%'), sl('rowWords', 'Words a row'), sl('keepLines', 'Lines kept on screen')),
      grid(sl('stackChance', 'Stack lines', '%'), sl('stackUpChance', 'Stack upwards', '%')),
      hint('A stacked line puts one word on each row, rows justified to one width; otherwise a line runs left to right.'),
      tg('rollOn', 'Turned blocks', [sl('rollChance', 'How often', '%'), tg('flipOn', 'Upside-down blocks')], 'Some lines sit turned 90 / 180 / 30 deg.'),
      { k: 'reroll', key: 'seed', label: 'New layout' },
    ],
  },
  {
    group: 'motion',
    title: 'Camera',
    testId: 'typo1-camera',
    keywords: 'camera zoom pan roll glide blur drift',
    items: [
      grid(sl('camFill', 'Frame fill', '%'), sl('camSec', 'Glide time', ' s', 2)),
      tg('driftOn', 'Drift (slow push-in and sway)', [sl('driftAmount', 'Amount', '%')]),
      tg('camBlurOn', 'Camera motion blur', [sl('camBlur', 'Amount', '%')]),
    ],
  },
  {
    group: 'effects',
    title: 'Effects',
    testId: 'typo1-effects',
    keywords: 'land grey intro underline fade',
    items: [
      tg('landOn', 'Words land grey', [grid(sl('landSec', 'Land time', ' s', 2), sl('landScale', 'Land size', '%'))]),
      tg('introOn', 'Intro strokes', [sl('introSec', 'Intro length', ' s', 1)]),
      seg('underline', 'Underline bar', [
        ['first', 'First line'],
        ['every', 'Every line'],
        ['off', 'Off'],
      ]),
      sl('underlineSize', 'Bar thickness', '%'),
      grid(sl('fadeIn', 'Fade in', ' s', 2), sl('fadeOut', 'Fade out', ' s', 2)),
    ],
  },
  {
    group: 'watermark',
    title: 'Watermark',
    testId: 'typo1-wm',
    items: [tg('wmShow', 'Show watermark', [{ k: 'wm', key: 'wmText' }, grid(sl('wmSize', 'Size', '%'), sl('wmOpacity', 'Opacity', '%'))])],
  },
];

export const TypographyEditV1Panel: React.FC<{ style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void; userFonts?: UserFont[]; onUploadFont?: (file: File) => void }> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => (
  <TypoEditPanel
    field="typographyEditV1"
    s={typographyEditV1Settings(style) as unknown as Record<string, unknown>}
    spec={TYPO_V1_SPEC}
    palettes={TYPO_V1_PALETTES}
    paletteKey="palette"
    paletteKeys={['bg', 'text', 'accent']}
    defaults={TYPO_V1_DEFAULTS as unknown as Record<string, unknown>}
    sections={SECTIONS}
    style={style}
    onUpdateStyle={onUpdateStyle}
    userFonts={userFonts}
    onUploadFont={onUploadFont}
    testId="typo1-section"
    label="typography edit v1"
  />
);

export default TypographyEditV1Panel;
