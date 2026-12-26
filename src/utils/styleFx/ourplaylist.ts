/** ourplaylist v1 effects (settings in `style.ourplaylist`). See types.ts. ourplaylist v2 has its own panel. */
import { ourplaylistSettings, type OurplaylistSettings } from '../ourplaylistStyle';
import { rowKit, type StyleFxAdapter } from './types';

type S = OurplaylistSettings;
const { bool, choice } = rowKit<S>();

export const OURPLAYLIST_FX: StyleFxAdapter<S> = {
  styleId: 'ourplaylist-v1',
  field: 'ourplaylist',
  read: ourplaylistSettings,
  keywords: 'word reveal type fade pop overlap layout white flash first word big black flash strobe glow end fade',
  groups: [
    {
      id: 'reveal',
      label: 'Word reveal',
      mode: 'single',
      rows: [
        choice('type', 'Word type', 'reveal', 'type', { hint: 'Words type on one at a time.' }),
        choice('fade', 'Fade in', 'reveal', 'fade', { hint: 'Words fade in one at a time.' }),
      ],
      more: [
        { t: 'seg', key: 'lineLayout', label: 'Line layout', options: [['recentre', 'Centre each word'], ['fixed', 'Words stay put']] },
        { t: 'slider', key: 'popAmount', label: 'Pop size', min: 0, max: 40, unit: '%' },
        { t: 'slider', key: 'popMs', label: 'Pop settle', min: 30, max: 600, step: 10, unit: 'ms', when: (s) => s.popAmount > 0 },
        { t: 'slider', key: 'ghostMs', label: 'Overlap frame', min: 0, max: 150, unit: 'ms', when: (s) => s.reveal === 'type' },
        {
          t: 'note',
          text: 'Pop 0 = no bounce: each word appears instantly at its final size. Centre each word = the line re-centres as words come in (reference); Words stay put = every word lands where the full line puts it, nothing slides.',
        },
      ],
    },
    {
      id: 'fx',
      label: 'Effects',
      mode: 'multi',
      rows: [
        bool('flash', 'White flash on the first word', 'flashOn', {
          hint: 'A near-white wash with the first word big and spaced out (reference: 66 ms at 63 %).',
          preview: () => ({ firstLinePlain: false }),
          main: [
            { t: 'color', key: 'flashColor', label: 'Flash colour' },
            { t: 'color', key: 'flashWordColor', label: 'Word colour' },
            { t: 'toggle', key: 'firstLinePlain', label: 'First line: plain white big word (no flash)' },
          ],
          more: [
            { t: 'slider', key: 'flashOpacity', label: 'Flash opacity', min: 0, max: 100, unit: '%' },
            { t: 'slider', key: 'flashWordOpacity', label: 'Word opacity', min: 0, max: 100, unit: '%' },
            { t: 'slider', key: 'flashMs', label: 'Length', min: 17, max: 600, step: 0.1, digits: 1, unit: 'ms' },
            { t: 'slider', key: 'flashTailMs', label: 'Big word after', min: 0, max: 300, step: 0.1, digits: 1, unit: 'ms' },
            { t: 'slider', key: 'flashWordSize', label: 'Big word size', min: 30, max: 150, unit: '%' },
            { t: 'slider', key: 'flashTracking', label: 'Big letter spacing', min: 0, max: 60, unit: '%' },
          ],
        }),
        bool('black', 'Black flash', 'blackOn', {
          hint: 'A quick black frame over everything: right before a line or word lands, or straight after each white flash (a white-black strobe).',
          main: [
            { t: 'seg', key: 'blackWhen', label: 'When', options: [['lines', 'Between lines'], ['words', 'Each word'], ['white', 'On white flash']] },
            { t: 'slider', key: 'blackMs', label: 'Speed (length)', min: 17, max: 500, unit: 'ms' },
            { t: 'slider', key: 'blackIntensity', label: 'Intensity', min: 0, max: 100, unit: '%' },
          ],
        }),
        bool('glow', 'Text glow', 'glowOn', {
          hint: 'A soft glow around the words.',
          main: [
            { t: 'slider', key: 'glowRadius', label: 'Radius', min: 0, max: 80 },
            { t: 'slider', key: 'glowIntensity', label: 'Intensity', min: 0, max: 100, unit: '%' },
            { t: 'color', key: 'glowColor', label: 'Glow colour' },
          ],
        }),
      ],
      more: [
        { t: 'slider', key: 'endFadeSec', label: 'End fade to black', min: 0, max: 3, step: 0.05, digits: 2, unit: 's' },
        { t: 'note', text: 'Reference: no black between lines, only the end fade (0.52 s). End fade 0 = off.' },
      ],
    },
  ],
};
