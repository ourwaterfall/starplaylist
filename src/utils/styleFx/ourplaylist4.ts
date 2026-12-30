/** ourplaylist v4 effects (settings in `style.ourplaylist4`). See types.ts. */
import { OURPLAYLIST4_SPEC, ourplaylist4Settings, type Ourplaylist4NumKey, type Ourplaylist4Settings } from '../ourplaylist4Style';
import { rowKit, specSlider, type FxCtl, type FxRow, type StyleFxAdapter } from './types';

const { bool, amount, choice } = rowKit<Ourplaylist4Settings>();
const sl = (key: Ourplaylist4NumKey, label: string, unit = '', digits?: number): FxCtl<Ourplaylist4Settings> => specSlider<Ourplaylist4Settings>(OURPLAYLIST4_SPEC, key, label, unit, digits);

/** Extra contrast: neutral at 100 % (the reference is ungraded). */
const contrastRow: FxRow<Ourplaylist4Settings> = {
  id: 'contrast',
  label: 'Extra contrast',
  hint: 'A little more punch in the black & white video (100 % is neutral; the reference is ungraded, 100 %).',
  on: (s) => s.bgContrast !== 100,
  set: (s, on) => ({ bgContrast: on ? (s.bgContrast === 100 ? 115 : s.bgContrast) : 100 }),
  preview: () => ({ bgContrast: 115 }),
  main: [sl('bgContrast', 'Contrast', '%')],
};

/** The handle typing loop: on = the reference loop, off = a still handle. */
const loopRow: FxRow<Ourplaylist4Settings> = {
  id: 'loop',
  label: 'Typewriter loop',
  hint: 'The handle plays a loop: the bar grows down, drops and slides to the text start, the handle types on with the bar at its front, the bar steps right to its rest place and shrinks away, the text stays alone, wipes away with the bar at its front, then the bar comes back and shrinks to nothing. Off: a still handle.',
  on: (s) => s.wmAnim === 'type',
  set: (_s, on) => ({ wmAnim: on ? 'type' : 'static' }),
  preview: () => ({ wmShow: true, wmAnim: 'type' }),
  main: [sl('wmTypeSec', 'Type-on time', ' s', 2), sl('wmHoldSec', 'Hold with the bar', ' s', 2), sl('wmHoldTextSec', 'Hold text alone', ' s', 2)],
  more: [sl('wmCycleSec', 'Loop length', ' s', 2), sl('wmStartSec', 'First loop starts', ' s', 2)],
};

export const OURPLAYLIST4_FX: StyleFxAdapter<Ourplaylist4Settings> = {
  styleId: 'ourplaylist-v4',
  field: 'ourplaylist4',
  read: ourplaylist4Settings,
  keywords: 'fade in word by word hard cut glow halo black white grey night video dim contrast soften blur bloom vignette handle watermark typewriter cursor bar loop wipe words per line split chunks',
  groups: [
    {
      id: 'words',
      label: 'Lyrics appear',
      mode: 'multi',
      rows: [
        bool('word', 'Word by word fade-in', 'wordByWord', {
          hint: 'Every word fades in from 0 to white at its own start time (the reference takes 0.32 s), no move, no scale. Off: the whole line fades in together.',
          main: [sl('fadeSec', 'Fade-in time', ' s', 2)],
        }),
        bool('end', 'Last line fades out', 'endFade', {
          hint: 'At the end of the video the last line fades out (the reference: 0.2 s, finishing 0.3 s before the end).',
          main: [sl('endFadeSec', 'Fade-out time', ' s', 2)],
        }),
      ],
    },
    {
      id: 'lines',
      label: 'Line change',
      mode: 'single',
      rows: [
        choice('cut', 'Hard cut (reference)', 'lineChange', 'cut', {
          hint: 'A line stays until the moment the next line’s first word starts to fade in, then it is replaced in one frame.',
        }),
        choice('fade', 'Quick fade', 'lineChange', 'fade', {
          hint: 'The old line fades out before the next line appears.',
          main: [sl('lineFadeSec', 'Line fade time', ' s', 2)],
        }),
      ],
      more: [sl('maxWords', 'Most words per line')],
    },
    {
      id: 'glow',
      label: 'Letter glow',
      mode: 'multi',
      rows: [
        amount('glow', 'Glow around the letters', 'glow', 30, {
          hint: 'An extra tight white halo drawn by the style itself. The reference halo comes from the Deep glow effect (on by default), so this is off in the reference.',
          main: [sl('glow', 'Glow', '%'), sl('glowSize', 'Glow size', '%')],
        }),
      ],
    },
    {
      id: 'video',
      label: 'Background video',
      mode: 'multi',
      rows: [
        bool('grey', 'Black & white video', 'bgGrey', {
          hint: 'The reference grades your video to black & white. Off: your video keeps its colours.',
          main: [{ t: 'note', text: 'Off keeps your video in colour (the darkening, contrast, blur, bloom and vignette still apply).' }],
        }),
        amount('dim', 'Darken the video', 'bgDim', 70, {
          hint: 'Pulls the video down to a very dark night look. The reference is already dark and ungraded (off); 70 % gives a heavy night dim.',
          main: [sl('bgDim', 'Darken video', '%')],
        }),
        contrastRow,
        amount('blur', 'Soften the video', 'bgBlur', 2.5, {
          hint: 'A light blur so the words stay sharp on top of the video. The reference video is sharp (off); 2.5 px at 720p is a gentle soften.',
          main: [sl('bgBlur', 'Soften video', ' px', 1)],
        }),
        amount('bloom', 'Bloom on the lights', 'bgBloom', 45, {
          hint: 'Street lamps and bright spots bloom into a soft glow. Off in the reference (45 % is a clear bloom).',
          main: [sl('bgBloom', 'Bloom', '%')],
        }),
        amount('vignette', 'Vignette', 'vignette', 45, {
          hint: 'Darkens the corners so the eye stays on the words. Off in the reference (45 % is a clear vignette).',
          main: [sl('vignette', 'Vignette', '%')],
        }),
      ],
    },
    {
      id: 'handle',
      label: 'Handle',
      mode: 'multi',
      rows: [
        bool('show', 'Show handle', 'wmShow', {
          hint: 'A small handle at the bottom centre, in the text colour. Leave the text blank to show the family handle (@ourplaylist), as in the reference.',
          preview: () => ({ wmAnim: 'type' }),
          main: [
            { t: 'text', key: 'wmText', label: 'Handle text', placeholder: '@ourplaylist', maxLength: 64 },
            sl('wmSize', 'Handle size', '%'),
            sl('wmOpacity', 'Handle opacity', '%'),
            sl('wmY', 'Handle height on screen', '%', 1),
          ],
        }),
        bool('cursor', 'Cursor bar', 'wmCursor', {
          hint: 'The bar that rides the front of the handle while it types on, then sits after it while it holds.',
          preview: () => ({ wmShow: true, wmAnim: 'type' }),
          main: [{ t: 'note', text: 'Off: the handle types on and wipes away without the bar.' }],
        }),
        loopRow,
      ],
    },
  ],
};
