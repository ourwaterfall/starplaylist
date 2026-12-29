/**
 * typography edit v2 settings (Style tab). Every knob lives in `style.typographyEditV2`; ranges come
 * from TYPO_V2_SPEC. Each effect switch shows its own settings right beneath it when it is on.
 */
import React from 'react';
import type { LyricStyleConfig } from '../types/studio';
import type { UserFont } from '../utils/fontStore';
import { TYPO_V2_DEFAULTS, TYPO_V2_FACES, TYPO_V2_PALETTES, TYPO_V2_SPEC, typographyEditV2Settings } from '../utils/typographyEditV2Style';
import { TypoEditPanel, col, grid, seg, sl, tg, type PanelSection } from './TypoEditPanelKit';

export const SECTIONS: PanelSection[] = [
  { group: 'colours', title: 'Colours', testId: 'typo2-colours', items: [grid(col('bg', 'Corners'), col('bg2', 'Centre glow'), col('text', 'Words'), col('accent', 'Extruded word'), col('accent2', 'Red word'))] },
  {
    group: 'text',
    title: 'Text & font',
    testId: 'typo2-text',
    keywords: 'font serif old standard upload spacing',
    items: [
      { k: 'face', key: 'font', label: 'Font', faces: TYPO_V2_FACES, hint: 'Old Standard is the closest free face to the reference serif (bundled). Upload the exact face if you own it.' },
      seg('textCase', 'Letters', [
        ['asis', 'As typed'],
        ['upper', 'CAPS'],
        ['lower', 'lower'],
      ]),
      grid(sl('capsSpacing', 'CAPS spacing', '%'), sl('rowStagger', 'Row stagger', '%')),
      { k: 'censor' },
    ],
  },
  { group: 'layout', title: 'Layout & size', testId: 'typo2-layout', items: [grid(sl('textSize', 'Text size', '%'), sl('fitWidth', 'Widest line', '%'), sl('rowChars', 'Letters a row'), sl('wander', 'Wander', '%')), { k: 'reroll', key: 'seed', label: 'New angles' }] },
  {
    group: 'motion',
    title: 'Motion',
    testId: 'typo2-motion',
    keywords: 'letters fly 3d orbit tilt exit arrive',
    items: [
      tg('letterOn', 'Letters fly in', [grid(sl('letterStagger', 'Letter gap', ' s', 3), sl('letterSec', 'Letter time', ' s', 2), sl('letterDepth', 'From how far', '%'))]),
      tg('orbitOn', '3D orbit', [grid(sl('tiltX', 'Tilt X', '°'), sl('tiltY', 'Tilt Y', '°'), sl('roll', 'Roll', '°'))]),
      tg('exitOn', 'Fly past the camera', [grid(sl('exitSec', 'Time', ' s', 2), sl('smear', 'Smear', '%'))]),
      grid(sl('arriveSec', 'Arrive from far', ' s', 2), sl('fitSec', 'Shrink-to-fit time', ' s', 2), sl('gapFade', 'Fade out after a gap of', ' s', 1), sl('holdMax', 'Hold before a gap', ' s', 1)),
    ],
  },
  {
    group: 'background',
    title: 'Background',
    testId: 'typo2-bg',
    keywords: 'glow bokeh stars vignette',
    items: [
      sl('bgGlow', 'Centre glow', '%'),
      tg('gapDark', 'Dark between sections'),
      tg('bokehOn', 'Bokeh', [grid(sl('bokehCount', 'How many'), sl('bokehSize', 'Size', '%'), sl('bokehSpeed', 'Speed', '%'), sl('bokehDof', 'Depth of field', '%'))]),
      tg('starsOn', 'Stars', [grid(sl('bigStarChance', 'Big star how often', '%'), sl('bigStarSize', 'Big star size', '%'), sl('smallStars', 'Small stars'))]),
      sl('vignette', 'Vignette', '%'),
    ],
  },
  {
    group: 'effects',
    title: 'Effects',
    testId: 'typo2-effects',
    keywords: 'glow accent yellow red extrude floor',
    items: [
      sl('glow', 'Lyric glow', '%'),
      tg('accentOn', 'Yellow & red accent', [grid(sl('accentEvery', 'Every N lines'), sl('accentDepth', 'Extrude depth', '%')), tg('floorOn', 'Yellow word lies down as a floor')]),
      tg('redWordOn', 'Red word', [sl('redEvery', 'Every N lines')]),
      grid(sl('fadeIn', 'Fade in', ' s', 2), sl('fadeOut', 'Fade out', ' s', 2)),
    ],
  },
  { group: 'watermark', title: 'Watermark', testId: 'typo2-wm', items: [tg('wmShow', 'Show watermark', [{ k: 'wm', key: 'wmText' }, grid(sl('wmSize', 'Size', '%'), sl('wmOpacity', 'Opacity', '%'))])] },
];

export const TypographyEditV2Panel: React.FC<{ style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void; userFonts?: UserFont[]; onUploadFont?: (file: File) => void }> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => (
  <TypoEditPanel
    field="typographyEditV2"
    s={typographyEditV2Settings(style) as unknown as Record<string, unknown>}
    spec={TYPO_V2_SPEC}
    palettes={TYPO_V2_PALETTES}
    paletteKey="palette"
    paletteKeys={['bg', 'bg2', 'text', 'accent', 'accent2']}
    defaults={TYPO_V2_DEFAULTS as unknown as Record<string, unknown>}
    sections={SECTIONS}
    style={style}
    onUpdateStyle={onUpdateStyle}
    userFonts={userFonts}
    onUploadFont={onUploadFont}
    testId="typo2-section"
    label="typography edit v2"
  />
);

export default TypographyEditV2Panel;
