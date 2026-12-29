/** natlusmd v1 effects (settings in `style.natlus`). See types.ts. */
import { NATLUS_DEFAULTS, natlusSettings, type NatlusSettings } from '../natlusStyle';
import { rowKit, type StyleFxAdapter } from './types';

const D = NATLUS_DEFAULTS;
const { bool, amount, choice, pct } = rowKit<NatlusSettings>();

export const NATLUS_FX: StyleFxAdapter<NatlusSettings> = {
  styleId: 'natlusmd-v1',
  field: 'natlus',
  read: natlusSettings,
  keywords: 'words come in slide fade strobe move converge glide syllables echo invert dots gaps flicker grain movement lean',
  thumbBase: () => ({ wmShow: false }),
  groups: [
    {
      id: 'entry',
      label: 'Words come in',
      mode: 'single',
      rows: [
        choice('slide', 'Smooth slide', 'entry', 'slide', { hint: 'Each word slides in and settles (the reference).' }),
        choice('fade', 'Fade', 'entry', 'fade', { hint: 'Each word fades in where it lands.' }),
        choice('strobe', 'Strobe + slide', 'entry', 'strobe', { hint: 'Words strobe as they slide in (the old v2).' }),
      ],
      more: [
        { t: 'slider', key: 'fadeMs', label: 'Fade in', min: 0, max: 1500, unit: ' ms', when: (s) => s.entry !== 'strobe' },
        { t: 'slider', key: 'outMs', label: 'Fade out', min: 0, max: 1500, unit: ' ms' },
      ],
    },
    {
      id: 'motion',
      label: 'How words move',
      mode: 'single',
      rows: [
        choice('converge', 'Every word its own way', 'motion', 'converge', { hint: 'Each word drifts in from its own direction and keeps settling into the cluster while the next words come in.' }),
        choice('glide', 'Rows glide one way', 'motion', 'glide', { hint: 'Each row of words glides one way.' }),
      ],
      more: [
        { t: 'slider', key: 'drift', label: 'Movement', min: 0, max: 300, unit: '%' },
        pct('lean', 'Lean'),
      ],
    },
    {
      id: 'extras',
      label: 'Extras',
      mode: 'multi',
      rows: [
        bool('syllables', 'Long words by syllables', 'syllables', { hint: 'Long words come in syllable by syllable.', main: [{ t: 'note', text: 'Uses the syllable timing of each long word.' }] }),
        bool('echo', 'Blurred echoes at the edges', 'echo', {
          hint: 'Soft blurred copies of the words at the edges of the frame.',
          main: [pct('echoStrength', 'Echo strength')],
          more: [{ t: 'slider', key: 'echoBlur', label: 'Echo blur', min: 0, max: 300, unit: '%' }],
        }),
        bool('invert', 'Auto invert', 'autoInvert', {
          hint: 'The background and the words swap colours.',
          main: [{ t: 'seg', key: 'invertBy', label: 'Invert by', options: [['line', 'Line'], ['word', 'Word']] }],
          more: [{ t: 'slider', key: 'flipLeadMs', label: 'Flip ahead of the words', min: 0, max: 500, unit: ' ms' }],
        }),
        bool('dots', '"..." in instrumental gaps', 'dots', {
          hint: 'Three dots fill the gaps between sung parts.',
          main: [{ t: 'note', text: 'Shows in the song\u2019s instrumental gaps.' }],
          more: [
            { t: 'slider', key: 'gapMin', label: 'Shortest gap', min: 0.3, max: 10, step: 0.1, digits: 1, unit: ' s' },
            { t: 'slider', key: 'gapFlipSec', label: 'Flip every', min: 0, max: 10, step: 0.05, digits: 2, unit: ' s' },
          ],
        }),
        amount('flicker', 'Flicker', 'flicker', D.flicker || 30, { hint: 'The words flicker a little.', main: [pct('flicker', 'Flicker')] }),
        amount('grain', 'Grain', 'grain', D.grain || 6, { hint: 'Film grain over the frame.', main: [pct('grain', 'Grain')] }),
      ],
    },
  ],
};
