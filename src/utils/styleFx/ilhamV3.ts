/** ilham v3 effects (settings in `style.ilhamV3`). See types.ts. */
import { ILHAM_V3_SPEC, ilhamV3Settings, type IlhamV3Settings } from '../ilhamV3Style';
import { rowKit, specSlider, type FxCtl, type StyleFxAdapter } from './types';
const { bool, amount } = rowKit<IlhamV3Settings>();
const sl = (key: keyof typeof ILHAM_V3_SPEC, label: string, unit = '', digits?: number): FxCtl<IlhamV3Settings> => specSlider<IlhamV3Settings>(ILHAM_V3_SPEC, key, label, unit, digits);
export const ILHAM_V3_FX: StyleFxAdapter<IlhamV3Settings> = {
  styleId: 'ilham-v3',
  field: 'ilhamV3',
  read: ilhamV3Settings,
  keywords: 'type typing word by word cyan light blue active colour settle white glow halo deep glow float swing drift line shadow dark grade night blue grey tint desaturate contrast blur vignette fade black hold out watermark handle words per line split chunks',
  thumbBase: () => ({ wmShow: false }),
  groups: [
    {
      id: 'typing',
      label: 'Word typing',
      mode: 'multi',
      rows: [
        bool('type', 'Word by word typing', 'typeOn', {
          hint: 'Each word appears whole in its final place as it is sung; words already sung stay white.',
          main: [sl('wordFade', 'Word fade-in', ' s', 2)],
        }),
        amount('settle', 'Cyan, then white', 'settleSec', 0.15, {
          hint: 'The word being sung is light cyan and brightens to white in 0.15 s (the reference); off = words are white as soon as they appear.',
          main: [
            sl('settleSec', 'Cyan hold (fixed)', ' s', 2),
            sl('activeDim', 'Starts at brightness', '%'),
            sl('activeWhite', 'White mixed in by the end', '%'),
            { t: 'color', key: 'activeColor', label: 'Active word colour' },
          ],
          more: [
            { t: 'toggle', key: 'activeByWord', label: 'Cyan hold = the word’s sung length' },
            sl('settleFade', 'Cross-fade to white', ' s', 2),
            sl('activeGlow', 'Cyan glow boost', '%'),
          ],
        }),
        bool('float', 'Line float', 'floatOn', {
          hint: 'Every line swings a little across and up / down, then settles back to centre (reference 14 px across, 16 px up / down, period 2.05 s, settling over 3 s).',
          main: [sl('floatAmount', 'Swing', '%'), sl('floatPeriod', 'Swing time', ' s', 1)],
          more: [sl('floatDecay', 'Settle time', ' s', 1)],
        }),
      ],
      more: [sl('maxWords', 'Most words per line'), sl('holdSec', 'Stay after last word', ' s', 2), sl('fadeOutSec', 'Fade out', ' s', 2)],
    },
    {
      id: 'look',
      label: 'Glow and shadow',
      mode: 'multi',
      rows: [
        amount('glow', 'Soft glow', 'glow', 30, {
          hint: 'An extra halo drawn by the style itself (white on settled words, cyan on the active word). The reference halo comes from the Deep glow effect (on by default), so this is off in the reference.',
          main: [sl('glow', 'Amount', '%'), sl('glowSize', 'Size', '%')],
        }),
        amount('shadow', 'Text shadow', 'shadow', 40, {
          hint: 'A dark shadow behind the letters, for bright footage. Off in the reference.',
          main: [sl('shadow', 'Amount', '%')],
        }),
      ],
    },
    {
      id: 'video',
      label: 'Night-drive video',
      mode: 'multi',
      rows: [
        amount('grade', 'Dark blue-grey grade', 'bgDim', 45, {
          hint: 'Darkens the video, takes the colour out, tints it a cool grey and can push the contrast. The reference clip is already a dark night video and is left as it is (off).',
          main: [sl('bgDim', 'Darken', '%'), sl('bgDesat', 'Greyscale', '%'), sl('bgTint', 'Blue-grey tint', '%')],
          more: [
            { t: 'color', key: 'bgTintColor', label: 'Tint colour' },
            sl('bgContrast', 'Contrast', '%'),
            sl('bgBlur', 'Video blur', ' px', 1),
          ],
        }),
        amount('vignette', 'Vignette', 'vignette', 60, {
          hint: 'Darker corners over the video. The reference grade is flat (off); switch it on for a darker edge.',
          forced: 70,
          main: [sl('vignette', 'Amount', '%')],
        }),
      ],
    },
    {
      id: 'end',
      label: 'Fades and handle',
      mode: 'multi',
      rows: [
        bool('clipFade', 'Fade from / to black', 'clipFade', {
          hint: 'Exports fade in from black at the start and out to black at the end, like the reference clip (0.4 s in, 0.6 s out).',
          main: [sl('clipFadeIn', 'Fade in from black', ' s', 2), sl('clipFadeOut', 'Fade out to black', ' s', 2)],
        }),
        bool('watermark', 'Handle watermark', 'wmShow', {
          hint: 'Your handle in small grey letters at the bottom centre. Nothing is drawn until you type one.',
          main: [sl('wmSize', 'Size', '%'), sl('wmOpacity', 'Opacity', '%')],
          more: [sl('wmY', 'Height from top', '%', 1)],
        }),
      ],
    },
  ],
};
