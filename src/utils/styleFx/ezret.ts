/** ezret v1 effects (settings in `style.ezretV1`). See types.ts. */
import { EZRET_V1_DEFAULTS, EZRET_V1_SPEC, ezretV1Settings, type EzretV1Settings } from '../ezretV1Style';
import { rowKit, specSlider, type FxCtl, type StyleFxAdapter } from './types';

const D = EZRET_V1_DEFAULTS;
const { amount, bool } = rowKit<EzretV1Settings>();
const sl = (key: keyof typeof EZRET_V1_SPEC, label: string, unit = '', digits?: number): FxCtl<EzretV1Settings> => specSlider<EzretV1Settings>(EZRET_V1_SPEC, key, label, unit, digits);

export const EZRET_FX: StyleFxAdapter<EzretV1Settings> = {
  styleId: 'ezret-v1',
  field: 'ezretV1',
  read: ezretV1Settings,
  keywords: 'serif italic typed outline fill slam giant condensed grow stretch smear blur halo glow flicker weave flip two colours screens watermark',
  thumbBase: () => ({ wmShow: false }),
  groups: [
    {
      id: 'mix',
      label: 'Effect mix',
      caption: 'Effect mix (each line gets the kind that suits it)',
      mode: 'multi',
      keepOne: true,
      rows: [
        amount('type', 'Typed serif lines', 'wType', D.wType, {
          hint: 'A line of two or more words types on in a small italic serif, syllable by syllable, on the light screen.',
          preview: () => ({ wType: 100 }),
          main: [
            sl('wType', 'How often (typed lines)', '%'),
            sl('smallSize', 'Text size', '%'),
            sl('wordSpacing', 'Word spacing', '%'),
            sl('textY', 'Height', '%'),
            {
              t: 'seg',
              key: 'lineCase',
              label: 'Letter case',
              options: [
                ['asis', 'As typed'],
                ['lower', 'lowercase'],
              ],
            },
          ],
        }),
        amount('fill', 'Outlined word fill-in', 'wFill', D.wFill, {
          hint: 'A long single word (7+ letters) is drawn huge and outlined, and only the syllable being sung is filled in solid.',
          preview: () => ({ wFill: 100 }),
          main: [sl('wFill', 'How often (fill-in)', '%'), sl('outlineWidth', 'Outline width', '%')],
        }),
        amount('slam', 'Giant slam words', 'wSlam', D.wSlam, {
          hint: 'A single short word (or every word, with typed lines off) is slammed in huge and condensed, filling the frame.',
          preview: () => ({ wSlam: 100 }),
          main: [sl('wSlam', 'How often (slam)', '%'), sl('bigSize', 'Height', '%'), sl('bigWidth', 'Letter width', '%')],
          more: [{ t: 'toggle', key: 'grow', label: 'Growing slam words ("PA" becomes "PAPA")' }],
        }),
      ],
    },
    {
      id: 'screen',
      label: 'Colour cuts',
      mode: 'multi',
      rows: [
        bool('flip', 'Colour flip on every piece', 'flip', {
          hint: 'The light and dark screens swap on every word and syllable: smooth (a quick cross-dissolve) or instant (a hard cut).',
          main: [{ t: 'note', text: 'The two screens are the colour pair picked in the panel above.' }],
        }),
        bool('startLight', 'Start on the light screen', 'startLight', {
          hint: 'The first word of the video lands on the light screen.',
          main: [{ t: 'note', text: 'Off: the video opens on the dark screen.' }],
        }),
        bool('watermark', 'Watermark (your handle)', 'wmShow', {
          hint: 'Your handle, small, under the start of a finished line that holds.',
          preview: () => ({ wmShow: true }),
          main: [
            sl('wmSize', 'Handle size', '%'),
            sl('wmHold', 'Shows after', ' s', 2),
            {
              t: 'seg',
              key: 'wmSide',
              label: 'Handle side',
              options: [
                ['left', 'Under the start'],
                ['right', 'Under the end'],
                ['auto', 'Alternate'],
              ],
            },
          ],
        }),
      ],
      more: [
        {
          t: 'seg',
          key: 'cutMode',
          label: 'Colour flip transition',
          options: [
            ['smooth', 'Smooth dissolve'],
            ['instant', 'Instant cut'],
          ],
        },
        { ...sl('transDur', 'Smooth dissolve time', ' s', 2), when: (s) => s.cutMode === 'smooth' },
      ],
    },
    {
      id: 'motion',
      label: 'Landing & camera',
      mode: 'multi',
      rows: [
        amount('stretch', 'Landing stretch', 'stretch', D.stretch, {
          hint: 'Each word stretches tall for a moment as it lands.',
          preview: () => ({ stretch: 100 }),
          main: [sl('stretch', 'Stretch amount', '%')],
        }),
        amount('blur', 'Landing smear', 'blur', D.blur, {
          hint: 'A quick motion smear as each word lands.',
          preview: () => ({ blur: 100 }),
          main: [sl('blur', 'Smear amount', '%')],
        }),
        amount('halo', 'Light-screen glow', 'halo', D.halo, {
          hint: 'A soft glow around the ink on the light screen.',
          preview: () => ({ halo: 100 }),
          main: [sl('halo', 'Glow amount', '%')],
        }),
        amount('flicker', 'Background flicker', 'flicker', D.flicker, {
          hint: 'The background brightness flickers from frame to frame, like film.',
          preview: () => ({ flicker: 9 }),
          main: [sl('flicker', 'Flicker amount', '%', 1)],
        }),
        amount('weave', 'Camera weave', 'weave', D.weave, {
          hint: 'A tiny hand-held drift on the whole frame.',
          preview: () => ({ weave: 100 }),
          main: [sl('weave', 'Weave amount', '%')],
        }),
        amount('endFade', 'Fade out at the end', 'endFade', D.endFade, {
          hint: 'The last screen fades to black.',
          preview: () => ({ endFade: 0.35 }),
          main: [sl('endFade', 'Fade length', ' s', 2)],
        }),
      ],
    },
  ],
  more: [sl('maxWords', 'Most words per line')],
};
