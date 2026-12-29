/** riri v3 effects (settings in `style.riri3`). See types.ts. */
import { RIRI3_SPEC, riri3Settings, type Riri3Settings } from '../riri3Style';
import { rowKit, specSlider, type FxCtl, type StyleFxAdapter } from './types';

const { bool } = rowKit<Riri3Settings>();
const sl = (key: keyof typeof RIRI3_SPEC, label: string, unit = '', digits?: number): FxCtl<Riri3Settings> => specSlider<Riri3Settings>(RIRI3_SPEC, key, label, unit, digits);

export const RIRI3_FX: StyleFxAdapter<Riri3Settings> = {
  styleId: 'riri-v3',
  field: 'riri3',
  read: riri3Settings,
  keywords: 'stretch glitch sections every line planet spinning symbol mirror spin rise',
  groups: [
    {
      id: 'fx',
      label: 'Effects',
      mode: 'multi',
      rows: [
        {
          id: 'glitch',
          label: 'Stretch glitch',
          hint: 'The old line blows up tall for a few frames, then the new line lands stretched and settles (the first lyric and when the video starts).',
          on: (s) => s.glitch !== 'off',
          set: (s, on) => ({ glitch: on ? (s.glitch === 'off' ? 'sections' : s.glitch) : 'off' }),
          preview: () => ({ glitch: 'lines' }),
          main: [{ t: 'seg', key: 'glitch', label: 'When the glitch fires', options: [['sections', 'New sections'], ['lines', 'Every line'], ['off', 'Off']] }, sl('glitchAmount', 'Strength', '%')],
          more: [sl('glitchFrames', 'Frames'), sl('glitchAfterGapSec', 'Also after a pause of', ' s', 1)],
        },
        bool('symbol', 'Spinning planet', 'symbol', {
          hint: 'A line-drawn planet spins under the lyrics.',
          main: [{ t: 'color', key: 'symbolColor', label: 'Line colour' }, sl('symbolSize', 'Size', '%'), sl('symbolSpeed', 'Spin speed', '°/s')],
          more: [
            sl('symbolY', 'Height on screen', '%', 1),
            { t: 'toggle', key: 'symbolClockwise', label: 'Spin clockwise' },
            { t: 'toggle', key: 'symbolRise', label: 'Rise in at the start' },
            { t: 'toggle', key: 'mirrorOnSteps', label: 'Mirror symbols on each step' },
          ],
        }),
      ],
    },
  ],
};
