/** evxlyrics v2 effects (settings in `style.evx2`). See types.ts. */
import { EVX2_DEFAULTS, evx2Settings, type Evx2Settings } from '../evx2Style';
import { rowKit, type StyleFxAdapter } from './types';

const D = EVX2_DEFAULTS;
const { bool, amount, pct } = rowKit<Evx2Settings>();

export const EVX2_FX: StyleFxAdapter<Evx2Settings> = {
  styleId: 'evxlyrics-v2',
  field: 'evx2',
  read: evx2Settings,
  keywords: 'glide slide entry flicker echo invert dots gaps vignette push in three fonts random positions',
  thumbBase: () => ({ wmShow: false }),
  groups: [
    {
      id: 'motion',
      label: 'Motion',
      mode: 'multi',
      rows: [
        amount('glide', 'Sideways glide', 'glide', D.glide || 100, {
          hint: 'Every word drifts sideways while it shows (mostly left, sometimes right).',
          main: [pct('glide', 'Glide', 200)],
        }),
        amount('slide', 'Entry slide', 'slide', D.slide || 100, {
          hint: 'Words land offset to the right and ease into place.',
          main: [pct('slide', 'Slide', 200)],
        }),
        amount('pushIn', 'Push in', 'pushIn', 40, { hint: 'A slow zoom while the phrase holds (the reference is still).', main: [pct('pushIn', 'Push in')] }),
        bool('flicker', 'Words flicker as they land', 'flicker', {
          hint: 'As in the reference: a word lands, blinks off for 2-4 frames, then stays on.',
          preview: () => ({ flickerChance: 100 }),
          more: [pct('flickerChance', 'Flicker on words')],
        }),
      ],
    },
    {
      id: 'extras',
      label: 'Effects',
      mode: 'multi',
      rows: [
        bool('echo', 'Big blurred echo', 'echo', {
          hint: 'One big blurred copy of the words already sung, scaled about the cluster and shifted per phrase.',
          main: [pct('echoStrength', 'Echo strength')],
          more: [
            { t: 'slider', key: 'echoBlur', label: 'Echo blur', min: 0, max: 300, unit: '%' },
            { t: 'slider', key: 'echoScale', label: 'Echo size', min: 100, max: 200, unit: '%' },
            { t: 'slider', key: 'echoShift', label: 'Echo offset', min: 0, max: 200, unit: '%' },
          ],
        }),
        bool('invert', 'Auto invert', 'autoInvert', {
          hint: 'The background and the words swap colours on every word as it lands.',
          main: [{ t: 'seg', key: 'invertBy', label: 'Invert by', options: [['word', 'Word'], ['line', 'Line']] }],
          more: [{ t: 'slider', key: 'flipLeadMs', label: 'Flip ahead', min: 0, max: 500, unit: ' ms' }],
        }),
        bool('dots', '"..." in instrumental gaps', 'dots', {
          hint: 'Three rounded squares fill the gaps between sung parts.',
          main: [{ t: 'note', text: 'Shows in the song\u2019s instrumental gaps.' }],
          more: [
            { t: 'slider', key: 'gapMin', label: 'Shortest gap', min: 0.3, max: 10, step: 0.1, digits: 1, unit: ' s' },
            { t: 'slider', key: 'gapFlipSec', label: 'Flip every', min: 0, max: 10, step: 0.05, digits: 2, unit: ' s' },
          ],
        }),
        amount('vignette', 'Vignette', 'vignette', 45, { hint: 'Darker corners (the reference has none).', main: [pct('vignette', 'Vignette')] }),
      ],
    },
  ],
};
