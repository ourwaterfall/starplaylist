/** sir.erok v2 effects (settings in `style.sirErokV2`). See types.ts. */
import { EROK2_FONTS, SIR_EROK_V2_DEFAULTS, SIR_EROK_V2_SPEC, sirErokV2Settings, type Erok2BgFlip, type SirErokV2Settings } from '../sirErokV2Style';
import { rowKit, specSlider, type FxCtl, type StyleFxAdapter } from './types';

const D = SIR_EROK_V2_DEFAULTS;
const { amount, bool } = rowKit<SirErokV2Settings>();
const sl = (key: keyof typeof SIR_EROK_V2_SPEC, label: string, unit = '', digits?: number): FxCtl<SirErokV2Settings> => specSlider<SirErokV2Settings>(SIR_EROK_V2_SPEC, key, label, unit, digits);

export const SIR_EROK_V2_FX: StyleFxAdapter<SirErokV2Settings> = {
  styleId: 'sir-erok-v2',
  field: 'sirErokV2',
  read: sirErokV2Settings,
  keywords: 'cd disc jewel case spin camera zoom rotate drift handle watermark waveform audio bars arial narrow gradient tilt wobble morph smear accent red outline hollow echo ghost glitch tear dust star burst stretch syllable background flip intro outro ring iris light line',
  thumbBase: () => ({}),
  groups: [
    {
      id: 'extras',
      label: 'Extra effects (from the inspiration clips)',
      mode: 'multi',
      rows: [
        {
          id: 'accent',
          label: 'Red accent words',
          hint: 'Some words are drawn in the red accent colour with a glow.',
          on: (s) => s.accentMode !== 'off' && s.accentPct > 0,
          set: (s, on) => ({ accentMode: on ? (s.accentMode !== 'off' ? s.accentMode : 'random') : 'off', accentPct: on ? (s.accentPct > 0 ? s.accentPct : 35) : s.accentPct }),
          preview: () => ({ accentMode: 'random', accentPct: 100 }),
          main: [
            { t: 'seg', key: 'accentMode', label: 'Which words', options: [['random', 'Random words'], ['last', 'Last word of the line']] },
            sl('accentPct', 'Share of words', '%'),
          ],
          more: [sl('accentGlow', 'Glow', '%')],
        },
        amount('outline', 'Hollow outline words', 'outlinePct', 50, { hint: 'Some words are drawn as an outline only (the last word of a line most often).', preview: () => ({ outlinePct: 100 }), main: [sl('outlinePct', 'Share of words', '%')] }),
        amount('echo', 'Echo of the line behind', 'echoPct', 50, { hint: 'The previous line stays faint behind the new one.', preview: () => ({ echoPct: 100 }), main: [sl('echoPct', 'Share of lines', '%')] }),
        amount('glitch', 'Block-tear glitch', 'glitch', 70, { hint: 'As a word lands the text tears into shifted horizontal strips for a moment.', preview: () => ({ glitch: 100 }), main: [sl('glitch', 'Amount', '%')] }),
        amount('dust', 'Red dust', 'dust', 60, { hint: 'Red specks drifting up through the frame.', preview: () => ({ dust: 100 }), main: [sl('dust', 'Amount', '%')] }),
        amount('star', 'Star burst', 'star', 80, { hint: 'A white star flash bursts behind the text when a new line starts.', preview: () => ({ star: 100 }), main: [sl('star', 'How often', '%')] }),
        amount('stretch', 'Stretched syllable', 'stretchPct', 80, { hint: 'The last word of some lines stretches its vowel while the line holds: "Star" -> "Sta-a-a-ar".', preview: () => ({ stretchPct: 100 }), main: [sl('stretchPct', 'Share of lines', '%')] }),
        {
          id: 'bgFlip',
          label: 'Background flips to white',
          hint: 'The background turns white (black text) on every other line or on the beat.',
          on: (s) => s.bgFlip !== 'off',
          set: (s, on) => ({ bgFlip: (on ? (s.bgFlip !== 'off' ? s.bgFlip : 'line') : 'off') as Erok2BgFlip }),
          preview: () => ({ bgFlip: 'line' }),
          main: [{ t: 'seg', key: 'bgFlip', label: 'Flips', options: [['line', 'Every other line'], ['beat', 'On the beat']] }],
        },
      ],
    },
    {
      id: 'motion',
      label: 'CD, case, handle and camera',
      mode: 'multi',
      rows: [
        bool('camera', 'Camera loop (zoom, rotate, drift)', 'camOn', { hint: 'The reference 2.9 s camera loop: zoom in and out, a slight rotation and a drift about the frame centre.', main: [sl('camAmount', 'Strength', '%'), sl('camSpeed', 'Speed', 'x', 2)] }),
        amount('spin', 'CD spin', 'spin', 83, { hint: 'The disc turns clockwise; the rim symbols turn with it.', preview: () => ({ spin: 300 }), main: [sl('spin', 'Speed', '°/s')] }),
        bool('handle', 'Handle above the case', 'handleShow', { hint: 'The slab-serif "@sir.erok" handle above the jewel case.', main: [{ t: 'text', key: 'handleText', label: 'Handle text', placeholder: '@sir.erok', maxLength: 64 }, sl('handleSize', 'Size', '%')], more: [{ t: 'toggle', key: 'handleHideAt', label: 'Without the "@"' }] }),
        bool('wave', 'Audio bars under the case', 'waveShow', { hint: 'A dotted baseline with rounded bars that pulse with the audio.', main: [sl('waveAmp', 'Height', '%')] }),
      ],
    },
    {
      id: 'transitions',
      label: 'Transitions',
      mode: 'multi',
      rows: [
        amount('intro', 'Ring / iris intro and outro', 'introSec', D.introSec, { hint: 'A glowing dot grows into a ring, opens as an iris with a bright band, then a thin light line sweeps up; the same backwards at the end.', main: [sl('introSec', 'Length', ' s', 2)] }),
        amount('morph', 'Word landing morph', 'morphSec', D.morphSec, { hint: 'Every word that lands smears the old layout out and blurs the new one in.', main: [sl('morphSec', 'Length', ' s', 2), sl('blur', 'Smear', '%')] }),
      ],
    },
  ],
  more: [
    { t: 'seg', key: 'textCase', label: 'Letter case', options: [['asis', 'As written'], ['upper', 'CAPITALS']] },
    sl('gradient', 'Letters shrink left to right', '%'),
    sl('tilt', 'Row fan', '°'),
    sl('jitter', 'Letter tilt', '°'),
    sl('wobble', 'Row wobble', '%'),
    { t: 'select', key: 'font', label: 'Font', options: EROK2_FONTS.map((f) => [f.id, f.label] as [string, string]) },
  ],
};
