/** kenn v1 effects (settings in `style.kenn`). See types.ts. */
import { KENN_DEFAULTS, kennSettings, type KennSettings } from '../kennStyle';
import { rowKit, type StyleFxAdapter } from './types';

const D = KENN_DEFAULTS;
const { bool: boolRow, amount: amountRow, pct } = rowKit<KennSettings>();
/** A giant word on every line of the preview. */
const giantShown = { giantMode: 'auto' as const, giantChance: 100 };

export const KENN_FX: StyleFxAdapter<KennSettings> = {
  styleId: 'kenn-v1',
  field: 'kenn',
  read: kennSettings,
  keywords: 'spread stacked outline thin one word ghost giant echo build split script circle wipe squeeze wobble grain',
  thumbBase: () => ({ wmMode: 'off' }),
  groups: [
    {
      id: 'lines',
      label: 'Line looks',
      caption: 'Line looks (picked per line)',
      mode: 'multi',
      // a line look shows on plain lines: no giant word (nor ghost) in its preview
      previewBase: () => ({ giantMode: 'off', giantWords: '', ghost: false }),
      rows: [
        amountRow('spread', 'Spread lines', 'scatterChance', D.scatterChance, { hint: 'Words spread across the frame.', forced: 100, main: [pct('scatterChance', 'Spread lines')] }),
        amountRow('stack', 'Stacked lines', 'stackChance', D.stackChance, { hint: 'Words stacked one under the other.', forced: 100, main: [pct('stackChance', 'Stacked lines')] }),
        amountRow('outline', 'Outline caps', 'karaokeChance', D.karaokeChance, { hint: 'Outlined capitals; the sung word fills in.', forced: 100, main: [pct('karaokeChance', 'Outline caps')] }),
        amountRow('thin', 'Thin lines', 'thinChance', D.thinChance, { hint: 'Set in a thin weight.', forced: 100, main: [pct('thinChance', 'Thin lines')] }),
        amountRow('solo', 'One word at a time', 'soloChance', D.soloChance, { hint: 'Every word on its own, none skipped.', forced: 100, main: [pct('soloChance', 'One word at a time')] }),
        boolRow('ghost', 'Faint giant word behind lines', 'ghost', {
          hint: 'A faint giant copy of a word sits behind the line.',
          preview: () => ({ ghostChance: 100 }),
          main: [pct('ghostAlpha', 'Ghost strength', 60)],
          more: [pct('ghostChance', 'Ghost lines')],
        }),
      ],
    },
    {
      id: 'giant',
      label: 'Giant words',
      mode: 'multi',
      rows: [
        {
          id: 'giant',
          label: 'Giant words',
          hint: 'Some words fill the frame. Words written in CAPITALS in the lyrics always go giant.',
          on: (s) => s.giantMode !== 'off',
          set: (s, on) => ({ giantMode: on ? (s.giantMode === 'off' ? 'auto' : s.giantMode) : 'off' }),
          preview: () => giantShown,
          main: [
            { t: 'seg', key: 'giantMode', label: 'Which words', options: [['auto', 'Auto + list'], ['list', 'Only my list'], ['off', 'Off']] },
            { t: 'slider', key: 'giantSize', label: 'Giant size', min: 40, max: 130, unit: '%' },
            { t: 'slider', key: 'giantChance', label: 'Auto giant chance', min: 0, max: 100, unit: '%', when: (s) => s.giantMode === 'auto' },
            { t: 'text', key: 'giantWords', label: 'Always giant (comma separated)', placeholder: 'gold, sensitive, dont forget', maxLength: 400 },
          ],
        },
        boolRow('echo', 'Echo', 'echo', { hint: 'Giant words repeat as fading echoes.', preview: () => giantShown, main: [{ t: 'note', text: 'Shows on giant words.' }] }),
        boolRow('build', 'Build', 'build', { hint: 'Giant words build up letter by letter.', preview: () => giantShown, main: [{ t: 'note', text: 'Shows on giant words.' }] }),
        boolRow('outlineGiant', 'Outline', 'outline', { hint: 'Giant words drawn as outlines.', preview: () => giantShown, main: [{ t: 'note', text: 'Shows on giant words.' }] }),
        boolRow('split', 'Split', 'split', { hint: 'The next line sits in the gap of a split giant word.', preview: () => ({ ...giantShown, splitChance: 100 }), main: [pct('splitChance', 'Split chance (next line in the gap)')] }),
        boolRow('script', 'Red script over giant words', 'script', {
          hint: 'A red handwritten copy over some giant words.',
          preview: () => ({ ...giantShown, scriptChance: 100, scriptWords: '' }),
          main: [pct('scriptChance', 'Script chance'), { t: 'color', key: 'scriptColor', label: 'Script colour' }],
          more: [{ t: 'text', key: 'scriptWords', label: 'Words that get the script', placeholder: 'Only these giant words (comma separated)', maxLength: 400 }],
        }),
      ],
    },
    {
      id: 'cuts',
      label: 'Cuts & texture',
      mode: 'multi',
      rows: [
        boolRow('circle', 'Circle wipe', 'circle', { hint: 'Some cuts open with a growing circle.', preview: () => ({ circleChance: 100 }), main: [pct('circleChance', 'Circle chance')] }),
        boolRow('squeeze', 'Squeeze flash', 'squeeze', { hint: 'A quick squeeze flash on some cuts.', preview: () => ({ squeezeChance: 100 }), more: [pct('squeezeChance', 'Squeeze chance')] }),
        amountRow('wobble', 'Wobble', 'wobble', D.wobble || 40, { hint: 'The letters wobble a little.', main: [pct('wobble', 'Wobble')] }),
        amountRow('grain', 'Grain', 'grain', D.grain || 12, { hint: 'Film grain over the frame.', main: [pct('grain', 'Grain')] }),
      ],
    },
  ],
};
