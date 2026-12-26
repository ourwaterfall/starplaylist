/**
 * typography edit v5 settings (Style tab). Every knob lives in `style.typographyEditV5`; ranges come
 * from TYPO_V5_SPEC. Each effect switch shows its own settings right beneath it when it is on.
 */
import React from 'react';
import type { LyricStyleConfig } from '../types/studio';
import type { UserFont } from '../utils/fontStore';
import { TYPO_V5_DEFAULTS, TYPO_V5_FACES, TYPO_V5_PALETTES, TYPO_V5_SPEC, typographyEditV5Settings } from '../utils/typographyEditV5Style';
import { TypoEditPanel, col, grid, hint, seg, sl, tg, type PanelSection } from './TypoEditPanelKit';

export const SECTIONS: PanelSection[] = [
  { group: 'colours', title: 'Colours', testId: 'typo5-colours', items: [grid(col('bg', 'Corners'), col('bg2', 'Grey light'), col('text', 'Words'), col('accent', 'Cyan light'), col('accent2', 'Cyan glow'))] },
  {
    group: 'text',
    title: 'Text & font',
    testId: 'typo5-text',
    keywords: 'font serif old standard upload spacing',
    items: [
      { k: 'face', key: 'font', label: 'Font', faces: TYPO_V5_FACES, hint: 'Old Standard is the closest free face to the reference serif (bundled). Upload the exact face if you own it.' },
      seg('textCase', 'Letters', [
        ['upper', 'CAPS'],
        ['asis', 'As typed'],
        ['lower', 'lower'],
      ]),
      grid(sl('capsSpacing', 'CAPS spacing', '%'), sl('rowStagger', 'Row stagger', '%')),
      { k: 'censor' },
    ],
  },
  { group: 'layout', title: 'Layout & size', testId: 'typo5-layout', items: [grid(sl('textSize', 'Text size', '%'), sl('fitWidth', 'Widest line', '%'), sl('groupWords', 'Words at a time'), sl('rowChars', 'Letters a row'), sl('wander', 'Wander', '%')), hint('Words at a time: a short word joins the word after it; 0 shows each whole line.'), { k: 'reroll', key: 'seed', label: 'New angles' }] },
  {
    group: 'motion',
    title: 'Motion',
    testId: 'typo5-motion',
    keywords: 'letters fly 3d orbit tilt exit echo zoom blur',
    items: [
      tg('letterOn', 'Letters fly in', [grid(sl('letterStagger', 'Letter gap', ' s', 3), sl('letterSec', 'Letter time', ' s', 2), sl('letterDepth', 'From how far', '%'))]),
      tg('orbitOn', '3D orbit', [grid(sl('tiltX', 'Tilt X', '°'), sl('tiltY', 'Tilt Y', '°'), sl('roll', 'Roll', '°'))]),
      tg('echoOn', 'Echo trail', [grid(sl('echoCount', 'Copies'), sl('echoGap', 'Gap', ' s', 3), sl('echoAlpha', 'Strength', '%'))], 'Earlier copies of the letters trail behind while a line turns.'),
      tg('exitOn', 'Fly past the camera', [sl('exitSec', 'Time', ' s', 2)]),
      tg('zoomBlurOn', 'Zoom blur', [sl('zoomBlur', 'Amount', '%')]),
      grid(sl('arriveSec', 'Arrive from far', ' s', 2), sl('fitSec', 'Shrink-to-fit time', ' s', 2), sl('gapFade', 'Fade out after a gap of', ' s', 1), sl('holdMax', 'Hold before a gap', ' s', 1)),
    ],
  },
  {
    group: 'background',
    title: 'Scenes',
    testId: 'typo5-scenes',
    keywords: 'scene cyan grey hearts flash tunnel particles triangles star',
    items: [
      tg('scenesOn', 'Scenes (grey, cyan, hearts)', [sl('sceneLines', 'Lines per scene'), tg('flashOn', 'White flash between scenes', [sl('flash', 'Amount', '%')]), tg('tunnelOn', 'Light tunnel as cyan starts')]),
      sl('bgGlow', 'Light', '%'),
      tg('particlesOn', 'Particles (bokeh, snow, hearts)', [grid(sl('particleCount', 'How many'), sl('particleSize', 'Size', '%'), sl('particleSpeed', 'Speed', '%'), sl('dof', 'Depth of field', '%'))]),
      tg('shapesOn', 'Outline stars & triangles', [sl('shapeCount', 'How many')]),
      tg('bigStarOn', 'Big star behind the first line'),
      sl('vignette', 'Vignette', '%'),
      hint('With scenes off the whole video stays in the grey scene.'),
    ],
  },
  { group: 'effects', title: 'Effects', testId: 'typo5-effects', keywords: 'glow fade', items: [sl('glow', 'Lyric glow', '%'), grid(sl('fadeIn', 'Fade in', ' s', 2), sl('fadeOut', 'Fade out', ' s', 2))] },
  { group: 'watermark', title: 'Watermark', testId: 'typo5-wm', items: [tg('wmShow', 'Show watermark', [{ k: 'wm', key: 'wmText' }, grid(sl('wmSize', 'Size', '%'), sl('wmOpacity', 'Opacity', '%'))])] },
];

export const TypographyEditV5Panel: React.FC<{ style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void; userFonts?: UserFont[]; onUploadFont?: (file: File) => void }> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => (
  <TypoEditPanel
    field="typographyEditV5"
    s={typographyEditV5Settings(style) as unknown as Record<string, unknown>}
    spec={TYPO_V5_SPEC}
    palettes={TYPO_V5_PALETTES}
    paletteKey="palette"
    paletteKeys={['bg', 'bg2', 'text', 'accent', 'accent2']}
    defaults={TYPO_V5_DEFAULTS as unknown as Record<string, unknown>}
    sections={SECTIONS}
    style={style}
    onUpdateStyle={onUpdateStyle}
    userFonts={userFonts}
    onUploadFont={onUploadFont}
    testId="typo5-section"
    label="typography edit v5"
  />
);

export default TypographyEditV5Panel;
