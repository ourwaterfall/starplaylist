/** rincvz v1 effects (settings in `style.rincvzV1`). See types.ts. */
import { RINC_EFFECTS, RINC_EFFECT_LABELS, RINCVZ_V1_DEFAULTS, RINCVZ_V1_SPEC, rincvzV1Settings, type RincvzV1Settings } from '../rincvzV1Style';
import { rowKit, specSlider, type FxCtl, type StyleFxAdapter } from './types';

const D = RINCVZ_V1_DEFAULTS;
const { amount } = rowKit<RincvzV1Settings>();
const sl = (key: keyof typeof RINCVZ_V1_SPEC, label: string, unit = '', digits?: number): FxCtl<RincvzV1Settings> => specSlider<RincvzV1Settings>(RINCVZ_V1_SPEC, key, label, unit, digits);
const mixOnly = (s: RincvzV1Settings) => s.only === 'auto';

export const RINCVZ_FX: StyleFxAdapter<RincvzV1Settings> = {
  styleId: 'rincvz-v1',
  field: 'rincvzV1',
  read: rincvzV1Settings,
  keywords: 'ghost big fill typed line frequency planner grunge distress scratch wobble glitch',
  thumbBase: () => ({ wmShow: false }),
  groups: [
    {
      id: 'mix',
      label: 'Effect mix',
      caption: 'Effect mix (each line gets the effect that suits it)',
      mode: 'multi',
      keepOne: true,
      rows: [
        amount('line', 'Typed lines', 'wLine', D.wLine, {
          hint: 'Longer lines type on word by word.',
          preview: () => ({ only: 'line' }),
          main: [{ ...sl('wLine', 'How often (typed lines)'), when: mixOnly }],
          more: [{ t: 'toggle', key: 'tilde', label: 'Show "~" after a part-sung word' }],
        }),
        amount('ghost', 'Syllable ghost', 'wGhost', D.wGhost, {
          hint: 'One or two long words, with a giant faint ghost behind.',
          preview: () => ({ only: 'ghost' }),
          main: [{ ...sl('wGhost', 'How often (syllable ghost)'), when: mixOnly }, sl('ghostOpacity', 'Ghost opacity', '%')],
        }),
        amount('big', 'Big words', 'wBig', D.wBig, {
          hint: 'Short slow lines as giant words.',
          preview: () => ({ only: 'big' }),
          main: [{ ...sl('wBig', 'How often (big words)'), when: mixOnly }],
          more: [sl('wobble', 'Giant letter wobble', '%')],
        }),
        amount('fill', 'Big word fill-in', 'wFill', D.wFill, {
          hint: 'An outlined giant word fills in as it is sung.',
          preview: () => ({ only: 'fill' }),
          main: [{ ...sl('wFill', 'How often (fill-in)'), when: mixOnly }],
          more: [sl('fillFrom', 'Fill-in lands at', '%'), sl('fillSec', 'Fill-in snap time', ' s', 2), sl('outlineWidth', 'Outline width', '%')],
        }),
      ],
    },
    {
      id: 'texture',
      label: 'Texture',
      mode: 'multi',
      rows: [
        amount('distress', 'Distressed letters', 'distress', D.distress, { hint: 'Pin holes and dust in the letters.', main: [sl('distress', 'Distressed letters', '%')] }),
        amount('scratch', 'Hair scratches', 'scratch', D.scratch, { hint: 'Hair scratches drifting over the frame.', main: [sl('scratch', 'Hair scratches', '%')] }),
        amount('glitch', 'Break-up before cuts', 'glitch', D.glitch, { hint: 'The last frame before some cuts breaks into slices.', forced: 100, main: [sl('glitch', 'Break-up before cuts', '%')] }),
      ],
    },
  ],
  more: [
    { t: 'select', key: 'only', label: 'Effect for every line', options: [['auto', 'Mix (picked per line)'], ...RINC_EFFECTS.map((e) => [e, `${RINC_EFFECT_LABELS[e]} only`] as [string, string])] },
    sl('maxWords', 'Most words per line'),
  ],
};
