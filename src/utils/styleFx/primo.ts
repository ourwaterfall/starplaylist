/** primo v1 CD effects (settings in `style.primo`). See types.ts. */
import { primoSettings, type PrimoSettings } from '../primoStyle';
import { rowKit, type StyleFxAdapter } from './types';

type S = PrimoSettings;
const { bool, choice } = rowKit<S>();

export const PRIMO_FX: StyleFxAdapter<S> = {
  styleId: 'primo-v1',
  field: 'primo',
  read: primoSettings,
  keywords: 'word appears smear fade instant slide recentre camera zoom tilt drift motion blur glow',
  thumbBase: () => ({ wmShow: false }),
  groups: [
    {
      id: 'reveal',
      label: 'Word appears',
      mode: 'single',
      rows: [
        choice('smear', 'Smear in', 'reveal', 'smear', { hint: 'Each word smears in sideways.' }),
        choice('fade', 'Fade in', 'reveal', 'fade', { hint: 'Each word fades in.' }),
        choice('type', 'Instant', 'reveal', 'type', { hint: 'Each word appears at once.' }),
      ],
      more: [
        { t: 'slider', key: 'revealMs', label: 'Word in time', min: 0, max: 600, unit: 'ms' },
        { t: 'slider', key: 'hSmear', label: 'Side smear', min: 0, max: 100 },
      ],
    },
    {
      id: 'fx',
      label: 'Effects',
      mode: 'multi',
      rows: [
        bool('recentre', 'Block slides to stay centred', 'recentre', { hint: 'On a new row the lyric block slides to stay centred.', main: [{ t: 'slider', key: 'vSmear', label: 'Slide motion blur', min: 0, max: 100 }] }),
        bool('camera', 'Camera movement', 'camera', {
          hint: 'The slow zoom, tilt and drift measured from the reference (one loop every 4.6 s). 100 = reference.',
          main: [
            { t: 'slider', key: 'camAmount', label: 'Amount', min: 0, max: 300, unit: '%' },
            { t: 'slider', key: 'camSpeed', label: 'Speed', min: 25, max: 300, unit: '%' },
          ],
          more: [
            { t: 'slider', key: 'motionBlur', label: 'Motion blur', min: 0, max: 100 },
            { t: 'slider', key: 'camGlow', label: 'Move glow', min: 0, max: 100 },
            { t: 'slider', key: 'textGlow', label: 'Lyric glow', min: 0, max: 100 },
            { t: 'note', text: 'The CD and the lyrics bloom on every camera move, like riri v1 (50 = its reference strength).' },
          ],
        }),
      ],
    },
  ],
};
