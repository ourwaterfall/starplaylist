/** sir.erok v1 effects (settings in `style.sirErokV1`). See types.ts. */
import { SIR_EFFECTS, SIR_EFFECT_LABELS, SIR_EROK_V1_DEFAULTS, SIR_EROK_V1_SPEC, SIR_RED_EVERY_OPTIONS, sirErokV1Settings, type SirErokV1Settings } from '../sirErokV1Style';
import { rowKit, specSlider, type FxCtl, type StyleFxAdapter } from './types';

const D = SIR_EROK_V1_DEFAULTS;
const { amount, bool } = rowKit<SirErokV1Settings>();
const sl = (key: keyof typeof SIR_EROK_V1_SPEC, label: string, unit = '', digits?: number): FxCtl<SirErokV1Settings> => specSlider<SirErokV1Settings>(SIR_EROK_V1_SPEC, key, label, unit, digits);
const mixOnly = (s: SirErokV1Settings) => s.only === 'auto';
const nth = (n: number) => `${n}${n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;

export const SIR_EROK_FX: StyleFxAdapter<SirErokV1Settings> = {
  styleId: 'sir-erok-v1',
  field: 'sirErokV1',
  read: sirErokV1Settings,
  keywords: 'red stretch tilt line effect planner random word type letter spacing zoom hold cracks slices blocks texture glitch',
  thumbBase: () => ({ wmShow: false }),
  groups: [
    {
      id: 'mix',
      label: 'Effect mix',
      mode: 'multi',
      rows: [
        amount('fit', 'Plain word type', 'wFit', D.wFit, { hint: 'The line set in the word-type box.', preview: () => ({ only: 'fit' }), main: [{ ...sl('wFit', 'How often'), when: mixOnly }] }),
        amount('red', 'Red stretching word', 'redEvery', D.redEvery, {
          hint: 'The line ends on a giant red word that stretches.',
          preview: () => ({ redEvery: 1 }),
          main: [
            { t: 'seg', key: 'redEvery', label: 'Red word every … lines', num: true, options: SIR_RED_EVERY_OPTIONS.map((n) => [String(n), n === 1 ? 'Every' : `${n}`] as [string, string]) },
            { t: 'note', text: (s) => (s.redEvery === 1 ? 'Every line ends on the red word.' : `The red word lands on line 1, then every ${nth(s.redEvery)} line (reference: every 3rd).`) },
            sl('redFrom', 'Height when it lands', '%'),
            sl('redTo', 'Height at the end', '%'),
          ],
          more: [
            sl('redWidth', 'Width', '%'),
            sl('redLineCap', 'Line size with it', '%'),
            sl('redGlow', 'Glow', '%'),
            sl('redBgGlow', 'Red light behind', '%'),
            sl('redGhost', 'Faint giant copy', '%'),
            sl('redLinger', 'Stays after the line', ' s', 2),
            sl('redCut', 'Cuts the background', '%'),
          ],
        }),
        amount('redLine', 'Red lines', 'wRedLine', 15, { hint: 'A whole line in the accent colour with the glow.', preview: () => ({ only: 'redLine' }), main: [{ ...sl('wRedLine', 'How often'), when: mixOnly }] }),
        amount('stretch', 'Stretching lines', 'wStretch', 18, { hint: 'The line stretches taller while it is sung.', preview: () => ({ only: 'stretch' }), main: [{ ...sl('wStretch', 'How often'), when: mixOnly }, sl('stretchTo', 'Grows to', '%')] }),
        amount('tilt', 'Tilted lines', 'wTilt', 12, { hint: 'The line sits at an angle.', preview: () => ({ only: 'tilt' }), main: [{ ...sl('wTilt', 'How often'), when: mixOnly }, sl('tiltDeg', 'Angle', '°')] }),
      ],
    },
    {
      id: 'hold',
      label: 'While a line holds',
      mode: 'multi',
      rows: [
        bool('zoom', 'Letter spacing opens while a line holds', 'zoomOn', {
          hint: 'Reference: the letters spread apart (the line ~13 % wider by the next word, slow then faster) while their height stays the same.',
          main: [
            { t: 'seg', key: 'holdMotion', label: 'While a word holds', options: [['spacing', 'Spacing opens'], ['zoom', 'Line zooms in']] },
            { ...sl('zoomAmount', 'How much wider', '%'), when: (s) => s.holdMotion === 'spacing' },
            { ...sl('zoomAmount', 'Amount', '%'), when: (s) => s.holdMotion !== 'spacing' },
          ],
          more: [sl('zoomSec', 'Min. time', ' s', 2), sl('maxWidth', 'Widest', '%')],
        }),
      ],
    },
    {
      id: 'texture',
      label: 'Texture',
      mode: 'multi',
      rows: [
        amount('cracks', 'Hair cracks', 'cracks', D.cracks, { hint: 'Fine cracks over the letters.', main: [sl('cracks', 'Amount', '%')] }),
        amount('slices', 'Slices as words land', 'slices', D.slices, { hint: 'Some words land sliced.', forced: 100, main: [sl('slices', 'Share of words', '%')] }),
        amount('blocks', 'Grey blocks', 'blocks', D.blocks, { hint: 'Grey glitch blocks.', main: [sl('blocks', 'Amount', '%')] }),
      ],
    },
  ],
  more: [
    { t: 'select', key: 'only', label: 'Effect for every line', options: [['auto', 'Mix (picked per line)'], ...SIR_EFFECTS.map((e) => [e, `${SIR_EFFECT_LABELS[e]} only`] as [string, string])] },
    sl('refitSec', 'Re-fit glide (0 = cut)', ' s', 2),
  ],
};
