/**
 * typography edit v3 settings (Style tab). Every knob lives in `style.typographyEditV3`; ranges come
 * from TYPO_V3_SPEC. Each effect switch shows its own settings right beneath it when it is on.
 */
import React from 'react';
import type { LyricStyleConfig } from '../types/studio';
import type { UserFont } from '../utils/fontStore';
import { TYPO_V3_DEFAULTS, TYPO_V3_FACES, TYPO_V3_PALETTES, TYPO_V3_SIG_FACES, TYPO_V3_SPEC, typographyEditV3Settings } from '../utils/typographyEditV3Style';
import { TypoEditPanel, col, grid, seg, sl, tg, type PanelSection } from './TypoEditPanelKit';

export const SECTIONS: PanelSection[] = [
  { group: 'colours', title: 'Colours', testId: 'typo3-colours', items: [grid(col('bg', 'Background'), col('text', 'Words'), col('accent', 'Fading grey'))] },
  {
    group: 'text',
    title: 'Text & font',
    testId: 'typo3-text',
    keywords: 'font oswald upload caps spacing',
    items: [
      { k: 'face', key: 'font', label: 'Font', faces: TYPO_V3_FACES, hint: 'Oswald is the closest free face to the reference (bundled). Upload any font you own to use it instead.' },
      seg('textCase', 'Letters', [
        ['upper', 'CAPS'],
        ['asis', 'As typed'],
      ]),
      sl('letterSpacing', 'Letter spacing', '%'),
      tg('pairWords', 'Two short words share a card'),
      { k: 'censor' },
    ],
  },
  { group: 'layout', title: 'Size', testId: 'typo3-layout', items: [grid(sl('fill', 'Widest', '%'), sl('maxCap', 'Tallest', '%')), sl('holdMax', 'Longest hold', ' s', 1), { k: 'reroll', key: 'seed', label: 'New angles' }] },
  {
    group: 'motion',
    title: 'Motion',
    testId: 'typo3-motion',
    keywords: 'cascade letters turn roll perspective 3d',
    items: [
      tg('cascadeOn', 'Letter cascade', [grid(sl('cascadeStagger', 'Letter gap', ' s', 3), sl('cascadeSec', 'Letter time', ' s', 2), sl('cascadeFrom', 'Start size', '%'), sl('cascadeArc', 'Arc', '%'))]),
      tg('rollOn', 'Turn', [grid(sl('rollRange', 'Turn', '°'), sl('rollDrift', 'Drift while held', '°'))]),
      tg('perspOn', 'Perspective (3D tilt)', [grid(sl('perspY', 'Tilt Y', '°'), sl('perspX', 'Tilt X', '°'))]),
    ],
  },
  {
    group: 'effects',
    title: 'Effects',
    testId: 'typo3-effects',
    keywords: 'whip smear shatter vanish signature',
    items: [
      tg('whipOn', 'Whip exit', [grid(sl('whipSec', 'Time', ' s', 2), sl('whipTurn', 'Turn', '°'), sl('whipScale', 'Grow', '%'), sl('vanishChance', 'Letters vanish instead', '%'))]),
      sl('smear', 'Motion smear', '%'),
      tg('shatterOn', 'Break apart (long last word)', [grid(sl('shatterChance', 'How often', '%'), sl('shatterSpread', 'Spread', '%'))]),
      tg('sigOn', 'Signature at the end', [{ k: 'text', key: 'sigText', label: 'Signature', max: 32 }, { k: 'face', key: 'sigFont', label: 'Signature font', faces: TYPO_V3_SIG_FACES }, grid(sl('sigSize', 'Size', '%'), sl('sigSec', 'Time', ' s', 1))]),
      grid(sl('fadeIn', 'Fade in', ' s', 2), sl('fadeOut', 'Fade out', ' s', 2)),
    ],
  },
  { group: 'watermark', title: 'Watermark', testId: 'typo3-wm', items: [tg('wmShow', 'Show watermark', [{ k: 'wm', key: 'wmText' }, grid(sl('wmSize', 'Size', '%'), sl('wmOpacity', 'Opacity', '%'))])] },
];

export const TypographyEditV3Panel: React.FC<{ style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void; userFonts?: UserFont[]; onUploadFont?: (file: File) => void }> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => (
  <TypoEditPanel
    field="typographyEditV3"
    s={typographyEditV3Settings(style) as unknown as Record<string, unknown>}
    spec={TYPO_V3_SPEC}
    palettes={TYPO_V3_PALETTES}
    paletteKey="palette"
    paletteKeys={['bg', 'text', 'accent']}
    defaults={TYPO_V3_DEFAULTS as unknown as Record<string, unknown>}
    sections={SECTIONS}
    style={style}
    onUpdateStyle={onUpdateStyle}
    userFonts={userFonts}
    onUploadFont={onUploadFont}
    testId="typo3-section"
    label="typography edit v3"
  />
);

export default TypographyEditV3Panel;
