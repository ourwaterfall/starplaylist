/** thunderclouds v2 effects (settings in `style.thunder2`). See types.ts. */
import { THUNDER2_DEFAULTS, thunder2Settings, type Thunder2Settings } from '../thunder2Style';
import { rowKit, type StyleFxAdapter } from './types';

const D = THUNDER2_DEFAULTS;
const { bool, amount, choice } = rowKit<Thunder2Settings>();

export const THUNDER2_FX: StyleFxAdapter<Thunder2Settings> = {
  styleId: 'thunderclouds-v2',
  field: 'thunder2',
  read: thunder2Settings,
  keywords: 'words come in syllable word line slam big flip white black sway depth zoom drift',
  thumbBase: () => ({ wmShow: false }),
  groups: [
    {
      id: 'reveal',
      label: 'Words come in',
      mode: 'single',
      rows: [
        choice('syllable', 'By syllable', 'reveal', 'syllable', { hint: 'The line builds syllable by syllable.' }),
        choice('word', 'By word', 'reveal', 'word', { hint: 'The line builds word by word.' }),
        choice('line', 'Whole line', 'reveal', 'line', { hint: 'The whole line shows at once.' }),
      ],
    },
    {
      id: 'moves',
      label: 'Effects',
      mode: 'multi',
      rows: [
        bool('slam', 'First word slams in big', 'slam', {
          hint: 'The first word of a line lands huge and snaps to size.',
          main: [
            { t: 'slider', key: 'slamScale', label: 'Slam size', min: 100, max: 500, unit: '%' },
            { t: 'slider', key: 'slamMs', label: 'Slam time', min: 0, max: 800, step: 5, unit: ' ms' },
          ],
        }),
        bool('flip', 'Flip on every new syllable / word', 'flipOnText', {
          hint: 'White / black flips on every new syllable or word. The text always takes the opposite colour.',
          preview: () => ({ sections: 'flip' }),
          more: [
            { t: 'slider', key: 'holdFlipSec', label: 'Flip again after', min: 0, max: 3, step: 0.05, digits: 2, unit: ' s' },
            { t: 'slider', key: 'minFlipSec', label: 'Fastest flip', min: 0.03, max: 1, step: 0.01, digits: 2, unit: ' s' },
            { t: 'note', text: '"Flip again after" cuts a held word into more flips (0 = never).' },
          ],
        }),
        amount('sway', 'Sway', 'sway', D.sway, {
          hint: 'The line drifts right-and-down, then left-and-up, growing a little as it passes the middle (measured: 1.53 s a loop).',
          main: [
            { t: 'slider', key: 'sway', label: 'Sway', min: 0, max: 300, unit: '%' },
            { t: 'slider', key: 'swayZoom', label: 'Depth zoom', min: 0, max: 300, unit: '%' },
          ],
          more: [
            { t: 'slider', key: 'swayPeriod', label: 'One loop', min: 0.4, max: 6, step: 0.01, digits: 2, unit: ' s' },
            { t: 'slider', key: 'swayPhase', label: 'Sway start offset', min: -3, max: 3, step: 0.01, digits: 2, unit: ' s' },
          ],
        }),
        amount('drift', 'Word drift', 'drift', D.drift, { hint: 'A held line also floats slowly sideways and in.', main: [{ t: 'slider', key: 'drift', label: 'Word drift', min: 0, max: 300, unit: '%' }] }),
      ],
    },
  ],
};
