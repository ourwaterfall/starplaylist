/** thunderclouds v1 effects (settings in `style.thunder1`). See types.ts. */
import { THUNDER1_DEFAULTS, thunder1Settings, type Thunder1Settings } from '../thunder1Style';
import { rowKit, type StyleFxAdapter } from './types';

type S = Thunder1Settings;
const D = THUNDER1_DEFAULTS;
const { bool, amount } = rowKit<S>();

export const THUNDER1_FX: StyleFxAdapter<S> = {
  styleId: 'thunderclouds-v1',
  field: 'thunder1',
  read: thunder1Settings,
  keywords: 'case zoom in out lyric motion hand shake camera',
  thumbBase: () => ({ wmShow: false }),
  groups: [
    {
      id: 'motion',
      label: 'Motion',
      mode: 'multi',
      rows: [
        bool('zoom', 'Case zooms in and out', 'zoom', {
          hint: 'Measured: 87.5 % to 103 %, the first cycle about 5 s, each one a bit faster.',
          main: [{ t: 'note', text: 'The whole CD case breathes in and out.' }],
          more: [
            { t: 'slider', key: 'zoomMin', label: 'Smallest', min: 50, max: 120, step: 0.5, digits: 1, unit: '%', write: (v: number, s) => ({ zoomMin: v, zoomMax: Math.max(v, s.zoomMax) }) },
            { t: 'slider', key: 'zoomMax', label: 'Largest', min: 50, max: 150, step: 0.5, digits: 1, unit: '%', write: (v: number, s) => ({ zoomMax: v, zoomMin: Math.min(v, s.zoomMin) }) },
            { t: 'slider', key: 'zoomPeriod', label: 'First cycle', min: 1, max: 12, step: 0.1, digits: 1, unit: 's' },
            { t: 'slider', key: 'zoomSpeedUp', label: 'Speed-up', min: 0, max: 100, unit: '%' },
          ],
        }),
        amount('textMotion', 'Lyric motion', 'textMotion', D.textMotion || 100, { hint: 'The lyrics drift with the camera.', main: [{ t: 'slider', key: 'textMotion', label: 'Lyric motion', min: 0, max: 300, unit: '%' }] }),
        amount('shake', 'Hand shake', 'shake', D.shake || 100, {
          hint: 'A small hand-held shake.',
          main: [
            { t: 'slider', key: 'shake', label: 'Hand shake', min: 0, max: 300, unit: '%' },
            { t: 'slider', key: 'shakeSpeed', label: 'Shake speed', min: 25, max: 300, unit: '%' },
          ],
        }),
      ],
    },
  ],
};
