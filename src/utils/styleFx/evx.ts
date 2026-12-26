/** evxlyrics v1 effects (settings in `style.evx`). See types.ts. */
import { EVX_DEFAULTS, evxSettings, type EvxSettings } from '../evxStyle';
import { rowKit, type StyleFxAdapter } from './types';

const D = EVX_DEFAULTS;
const { bool, amount, choice, pct } = rowKit<EvxSettings>();

export const EVX_FX: StyleFxAdapter<EvxSettings> = {
  styleId: 'evxlyrics-v1',
  field: 'evx',
  read: evxSettings,
  keywords: 'camera smooth instant still 3d tilt flicker echo invert dots gaps vignette push in',
  thumbBase: () => ({ wmShow: false }),
  groups: [
    {
      id: 'camera',
      label: 'Camera when a word lands',
      mode: 'single',
      rows: [
        choice('smooth', 'Smooth camera', 'cameraMode', 'smooth', { hint: 'The camera glides to each new word.' }),
        choice('instant', 'Instant camera', 'cameraMode', 'instant', { hint: 'The camera jumps to each new word.' }),
        choice('still', 'Still camera', 'cameraMode', 'still', { hint: 'The camera stays put.' }),
      ],
      more: [
        { t: 'slider', key: 'camera', label: 'Camera move', min: 0, max: 200, unit: '%' },
        pct('pushIn', 'Push in'),
      ],
    },
    {
      id: 'extras',
      label: 'Effects',
      mode: 'multi',
      rows: [
        amount('tilt', '3D tilt', 'tilt', D.tilt || 100, {
          hint: 'One smooth 3D turn on every Nth line.',
          preview: () => ({ tiltEvery: 1 }),
          main: [
            { t: 'slider', key: 'tilt', label: '3D tilt', min: 0, max: 250, unit: '%' },
            { t: 'seg', key: 'tiltEvery', label: 'Tilt every', num: true, options: [['1', 'Every line'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6']] },
            { t: 'seg', key: 'tiltSide', label: 'Tilt side', options: [['right', 'Right'], ['left', 'Left'], ['alternate', 'Alternate']] },
          ],
          more: [
            { t: 'toggle', key: 'tiltSettle', label: 'Settle before last word' },
            { t: 'note', text: (s) => (s.tiltSettle ? 'The tilt and camera stop just before the last word of each line appears, then hold still.' : 'The tilt keeps drifting until the line is replaced.') },
            { t: 'slider', key: 'tiltSec', label: 'Tilt time (max)', min: 0.3, max: 6, step: 0.1, digits: 1, unit: ' s' },
          ],
        }),
        bool('flicker', 'Words flicker as they land', 'flicker', { hint: 'New words flicker on.', preview: () => ({ flickerChance: 100 }), more: [pct('flickerChance', 'Flicker on later words')] }),
        bool('echo', 'Blurred echoes at the edges', 'echo', {
          hint: 'Soft blurred copies of the words at the edges of the frame.',
          main: [pct('echoStrength', 'Echo strength')],
          more: [{ t: 'slider', key: 'echoBlur', label: 'Echo blur', min: 0, max: 300, unit: '%' }],
        }),
        bool('invert', 'Auto invert', 'autoInvert', {
          hint: 'The background and the words swap colours.',
          main: [{ t: 'seg', key: 'invertBy', label: 'Invert by', options: [['auto', 'Line + breaths'], ['line', 'Line'], ['word', 'Word']] }],
          more: [
            { t: 'slider', key: 'midFlipSec', label: 'Flip inside a line every', min: 0, max: 10, step: 0.05, digits: 2, unit: ' s' },
            { t: 'slider', key: 'flipLeadMs', label: 'Flip ahead', min: 0, max: 500, unit: ' ms' },
          ],
        }),
        bool('dots', '"..." in instrumental gaps', 'dots', {
          hint: 'Three dots fill the gaps between sung parts.',
          main: [{ t: 'note', text: 'Shows in the song\u2019s instrumental gaps.' }],
          more: [
            { t: 'slider', key: 'gapMin', label: 'Shortest gap', min: 0.3, max: 10, step: 0.1, digits: 1, unit: ' s' },
            { t: 'slider', key: 'gapFlipSec', label: 'Flip every', min: 0, max: 10, step: 0.05, digits: 2, unit: ' s' },
          ],
        }),
        amount('vignette', 'Vignette', 'vignette', D.vignette || 45, { hint: 'Darker corners.', main: [pct('vignette', 'Vignette')] }),
      ],
    },
  ],
};
