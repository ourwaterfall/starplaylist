/** ilham v5 effects (settings in `style.ilhamV5`). See types.ts. */
import { ILHAM_V5_AUTO_MIN_GAP, ILHAM_V5_SPEC, ilhamV5Settings, type IlhamV5Settings } from '../ilhamV5Style';
import { rowKit, specSlider, type FxCtl, type StyleFxAdapter } from './types';

const { bool, choice } = rowKit<IlhamV5Settings>();
const sl = (key: keyof typeof ILHAM_V5_SPEC, label: string, unit = '', digits?: number): FxCtl<IlhamV5Settings> => specSlider<IlhamV5Settings>(ILHAM_V5_SPEC, key, label, unit, digits);

export const ILHAM_V5_FX: StyleFxAdapter<IlhamV5Settings> = {
  styleId: 'ilham-v5',
  field: 'ilhamV5',
  read: ilhamV5Settings,
  keywords: 'smear smooth type in blur syllable dash reveal auto every word by line pop scale bigger small big stretch tall first word exit fade hold out invert swap negative',
  thumbBase: () => ({ wmShow: false }),
  groups: [
    {
      id: 'reveal',
      label: 'Lyrics appear',
      mode: 'single',
      rows: [
        choice('auto', 'Auto', 'reveal', 'auto', {
          hint: `Auto picks per line: word by word when the line has its own word timings and its words are at least ${ILHAM_V5_AUTO_MIN_GAP.toFixed(2)} s apart (on average, the middle gap); otherwise the whole line appears at once.`,
        }),
        choice('word', 'Every word', 'reveal', 'word', { hint: 'Every word (and syllable) types in on its own beat.' }),
        choice('line', 'By line', 'reveal', 'line', { hint: 'The whole line appears at once, with the same smear and small / big pop.' }),
      ],
    },
    {
      id: 'moves',
      label: 'Word moves',
      mode: 'multi',
      rows: [
        bool('type', 'Smooth type-in (smear)', 'typeOn', {
          hint: 'Each new word (or syllable) smears in for about a frame, the words already there smear a little, then everything is sharp.',
          main: [sl('typeSec', 'Smear time', ' s', 3), sl('typeSmear', 'New word smear', '%')],
          more: [
            sl('typePre', 'Smear before next word', ' s', 3),
            sl('lineSmear', 'Line smear', '%'),
            sl('typeFade', 'New word fade', '%'),
            { t: 'seg', key: 'smearDir', label: 'Smear direction', options: [['horizontal', 'Sideways'], ['vertical', 'Up / down'], ['mixed', 'Mixed']] },
          ],
        }),
        bool('syllables', 'Type syllable by syllable', 'syllables', {
          hint: 'Long words type in by syllable, like "in–" then "inside".',
          main: [{ t: 'seg', key: 'syllableMark', label: 'After a part-sung word', options: [['dash', '–'], ['hyphen', '-'], ['tilde', '~'], ['none', 'None']] }],
          more: [sl('syllableMinLetters', 'Words from (letters)'), sl('syllableMinSec', 'Sung at least', ' s', 2)],
        }),
        {
          id: 'pop',
          label: 'Small then big',
          hint: 'Small then big: the whole line switches between its small size and the big size on every word or syllable (reference 119 %). Pop & settle: every step lands big and eases back.',
          on: (s) => s.popMode !== 'off',
          set: (s, on) => ({ popMode: on ? (s.popMode === 'off' ? 'alternate' : s.popMode) : 'off' }),
          main: [
            { t: 'seg', key: 'popMode', label: 'Size on every word', options: [['alternate', 'Small then big'], ['pop', 'Pop & settle'], ['off', 'Off']] },
            { ...sl('popScale', 'Big size', '%'), when: (s) => s.popMode !== 'off' },
            { ...sl('popSec', 'Change time', ' s', 2), when: (s) => s.popMode === 'alternate' },
            { ...sl('popSec', 'Settle time', ' s', 2), when: (s) => s.popMode === 'pop' },
          ],
          more: [{ t: 'toggle', key: 'startBig', label: 'First word of a line is big', when: (s) => s.popMode === 'alternate' }],
        },
        bool('stretch', 'First word lands stretched', 'stretchOn', {
          hint: 'The first word of a line lands tall (the reference is 1× wide and 3.4× tall), then settles back.',
          main: [sl('stretchX', 'Intensity X (width)', '×', 2), sl('stretchY', 'Intensity Y (height)', '×', 2)],
          more: [sl('stretchSmooth', 'Smoothness', '%')],
        }),
        bool('exit', 'Old line smears out', 'exitOn', {
          hint: 'A line with the next one right behind it smears out; otherwise it stays a moment after its last word, then fades.',
          main: [sl('exitSec', 'Smear-out time', ' s', 3)],
          more: [sl('exitSmear', 'Smear-out length', '%')],
        }),
        bool('invert', 'Auto invert', 'autoInvert', {
          hint: 'Everything swaps to its negative (background and video light, the words dark), then back on the next word or line. The first one stays normal.',
          main: [{ t: 'seg', key: 'invertBy', label: 'Invert by', options: [['word', 'Word'], ['line', 'Line']] }],
        }),
      ],
      more: [sl('holdSec', 'Stay after last word', ' s', 1), sl('fadeOutSec', 'Fade out', ' s', 2)],
    },
  ],
};
