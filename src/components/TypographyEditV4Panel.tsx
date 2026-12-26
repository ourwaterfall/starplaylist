/**
 * typography edit v4 settings (Style tab). Every knob lives in `style.typographyEditV4`; ranges come
 * from TYPO_V4_SPEC. Each effect switch shows its own settings right beneath it when it is on.
 */
import React from 'react';
import type { LyricStyleConfig } from '../types/studio';
import type { UserFont } from '../utils/fontStore';
import { TYPO_V4_DEFAULTS, TYPO_V4_FACES, TYPO_V4_PALETTES, TYPO_V4_SPEC, typographyEditV4Settings } from '../utils/typographyEditV4Style';
import { TypoEditPanel, col, grid, hint, seg, sl, tg, type PanelSection } from './TypoEditPanelKit';

export const SECTIONS: PanelSection[] = [
  { group: 'colours', title: 'Colours', testId: 'typo4-colours', items: [grid(col('bg', 'Background'), col('text', 'Words'), col('accent', 'Dimmed'))] },
  {
    group: 'text',
    title: 'Text & font',
    testId: 'typo4-text',
    keywords: 'font bebas upload caps pair',
    items: [
      { k: 'face', key: 'font', label: 'Font', faces: TYPO_V4_FACES, hint: 'Bebas Neue is the reference face (bundled, free). Upload any font you own to use it instead.' },
      seg('textCase', 'Letters', [
        ['upper', 'CAPS'],
        ['asis', 'As typed'],
      ]),
      tg('pairWords', 'Two short words share a card', [grid(sl('pairSize', 'Second word size', '%'), sl('stackChance', 'Stacked', '%'))]),
      { k: 'censor' },
    ],
  },
  { group: 'layout', title: 'Size', testId: 'typo4-layout', items: [grid(sl('fill', 'Widest', '%'), sl('maxCap', 'Tallest', '%')), sl('holdMax', 'Longest hold', ' s', 1), { k: 'reroll', key: 'seed', label: 'New moves' }] },
  {
    group: 'motion',
    title: 'Entries',
    testId: 'typo4-entries',
    keywords: 'spin flip converge push entry',
    items: [
      hint('Each card enters with one of the moves that are on.'),
      sl('entrySec', 'Entry time', ' s', 2),
      tg('spinIn', 'Spin-zoom in', [sl('spinTurn', 'Turn', '°')]),
      tg('flipIn', 'Flip in'),
      tg('spreadIn', 'Letters converge', [sl('spreadAmount', 'Spread', '%')]),
      tg('pushIn', 'Push in from far'),
    ],
  },
  {
    group: 'motion',
    title: 'Hold & exits',
    order: 60,
    testId: 'typo4-exits',
    keywords: '3d tilt swing shade fly portal dive rewind smear',
    items: [
      tg('tiltOn', '3D tilt', [grid(sl('tilt', 'Tilt', '°'), sl('turnSpeed', 'Turn speed', '°'))]),
      tg('swingOn', 'Long-hold swing', [sl('swingAmount', 'Amount', '%')]),
      tg('shadeOn', 'Dim as it turns away', [sl('shade', 'Amount', '%')]),
      sl('exitSec', 'Exit time', ' s', 2),
      tg('flyOut', 'Fly at the camera', [sl('flyScale', 'Grow', '%')]),
      tg('awayOut', 'Shrink away'),
      tg('portalOn', 'Dive through letters', [grid(sl('portalChance', 'How often', '%'), sl('portalSec', 'Dive time', ' s', 2))], 'The camera flies through an O / D / A into the next words.'),
      sl('smear', 'Motion smear', '%'),
    ],
  },
  {
    group: 'effects',
    title: 'Ending',
    testId: 'typo4-ending',
    keywords: 'rewind fade',
    items: [tg('rewindOn', 'Rewind ending', [grid(sl('rewindLen', 'Length', ' s', 1), sl('rewindSpeed', 'Speed', '×', 1))]), grid(sl('fadeIn', 'Fade in', ' s', 2), sl('fadeOut', 'Fade out', ' s', 2))],
  },
  { group: 'watermark', title: 'Watermark', testId: 'typo4-wm', items: [tg('wmShow', 'Show watermark', [{ k: 'wm', key: 'wmText' }, grid(sl('wmSize', 'Size', '%'), sl('wmOpacity', 'Opacity', '%'))])] },
];

export const TypographyEditV4Panel: React.FC<{ style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void; userFonts?: UserFont[]; onUploadFont?: (file: File) => void }> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => (
  <TypoEditPanel
    field="typographyEditV4"
    s={typographyEditV4Settings(style) as unknown as Record<string, unknown>}
    spec={TYPO_V4_SPEC}
    palettes={TYPO_V4_PALETTES}
    paletteKey="palette"
    paletteKeys={['bg', 'text', 'accent']}
    defaults={TYPO_V4_DEFAULTS as unknown as Record<string, unknown>}
    sections={SECTIONS}
    style={style}
    onUpdateStyle={onUpdateStyle}
    userFonts={userFonts}
    onUploadFont={onUploadFont}
    testId="typo4-section"
    label="typography edit v4"
  />
);

export default TypographyEditV4Panel;
