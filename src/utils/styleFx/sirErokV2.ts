/** sir.erok v2 effects (settings in `style.sirErokV2`). See types.ts. */
import { EROK2_FONTS, SIR_EROK_V2_DEFAULTS, SIR_EROK_V2_SPEC, erok2IsReferenceMove, sirErokV2Settings, type Erok2BgFlip, type SirErokV2Settings } from '../sirErokV2Style';
import { rowKit, specSlider, type FxCtl, type StyleFxAdapter } from './types';

const D = SIR_EROK_V2_DEFAULTS;
const { amount, bool } = rowKit<SirErokV2Settings>();
const sl = (key: keyof typeof SIR_EROK_V2_SPEC, label: string, unit = '', digits?: number): FxCtl<SirErokV2Settings> => specSlider<SirErokV2Settings>(SIR_EROK_V2_SPEC, key, label, unit, digits);

export const SIR_EROK_V2_FX: StyleFxAdapter<SirErokV2Settings> = {
  styleId: 'sir-erok-v2',
  field: 'sirErokV2',
  read: sirErokV2Settings,
  keywords: 'cd disc jewel case 3d tilt perspective spin cover image camera movement motion loop amplitude speed slack shake z shake depth lean angle beat zoom drift handle watermark waveform audio bars roboto narrow gradient syllable red line telephone fade wobble morph smear accent outline hollow echo ghost glitch tear dust star burst stretch background flip intro outro ring iris light line',
  thumbBase: () => ({}),
  groups: [
    {
      id: 'reference',
      label: 'Text effects (the reference)',
      mode: 'multi',
      rows: [
        {
          id: 'redLine',
          label: 'Red line over the white one',
          hint: 'Every Nth line lands in red (a bold narrow face) over the white line before it; the white line holds a moment, then fades out.',
          on: (s) => s.accentMode === 'line',
          set: (s, on) => ({ accentMode: on ? 'line' : s.accentMode === 'line' ? 'off' : s.accentMode }),
          preview: () => ({ accentMode: 'line', accentEvery: 2 }),
          main: [sl('accentEvery', 'Every Nth line'), sl('accentSize', 'Size', '%')],
          more: [
            { t: 'select', key: 'accentFont', label: 'Red line font', options: EROK2_FONTS.map((f) => [f.id, f.label] as [string, string]) },
            sl('accentWeight', 'Red line weight'),
            sl('dimHold', 'White line stays', ' s', 2),
            sl('dimSec', 'White line fade', ' s', 2),
          ],
        },
        {
          id: 'syllables',
          label: 'Long words syllable by syllable',
          hint: 'Long words appear a syllable at a time ("te", "tele", "telephone"), re-fitting the block each time.',
          on: (s) => s.syllables !== 'off',
          set: (s, on) => ({ syllables: on ? (s.syllables !== 'off' ? s.syllables : 'long') : 'off' }),
          preview: () => ({ syllables: 'all' }),
          main: [{ t: 'seg', key: 'syllables', label: 'Which words', options: [['long', 'Words of 3+ syllables'], ['all', 'Every word']] }],
        },
      ],
    },
    {
      id: 'extras',
      label: 'Extra effects (from the inspiration clips)',
      mode: 'multi',
      rows: [
        {
          id: 'accent',
          label: 'Red accent words',
          hint: 'Some single words are drawn in the red accent colour with a glow (replaces the red line).',
          on: (s) => (s.accentMode === 'last' || s.accentMode === 'random') && s.accentPct > 0,
          set: (s, on) => ({ accentMode: on ? (s.accentMode === 'last' || s.accentMode === 'random' ? s.accentMode : 'random') : 'off', accentPct: on ? (s.accentPct > 0 ? s.accentPct : 35) : s.accentPct }),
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
        bool('camera', 'CD movement (your motion clip)', 'camOn', {
          hint: 'The CD, case, handle and audio bars glide along the loop measured frame by frame on your motion clip (one loop every 1.25 s, no zoom or turn); the text stays still. The defaults are the clip exactly.',
          main: [
            { t: 'note', text: (s) => (erok2IsReferenceMove(s) ? 'Matches the reference movement exactly.' : 'Changed from the reference movement (Match reference movement puts it back).') },
            sl('camAmount', 'Amplitude', '%'),
            sl('camSpeed', 'Speed', 'x', 2),
            sl('camStrength', 'Camera strength', '%'),
          ],
          more: [
            sl('moveAngle', 'Path angle', '°'),
            sl('moveSlack', 'Slack (lag + overshoot)', '%'),
            sl('shakeXY', 'XY shake', '%'),
            sl('shakeZ', 'Z shake (depth)', '%'),
            sl('lean', 'Lean into the movement', '°', 1),
            sl('zoomPulse', 'Zoom pulse', '%'),
            sl('beatReact', 'Beat kick', '%'),
            sl('moveSeed', 'Shake seed'),
          ],
        }),
        amount('spin', 'CD spin', 'spin', D.spin, { hint: 'Your CD image (or the first background photo) spins clockwise on the disc.', preview: () => ({ spin: 360 }), main: [sl('spin', 'Speed', '°/s')], more: [{ t: 'seg', key: 'discSource', label: 'Disc picture', options: [['cover', 'CD image / photo'], ['print', 'Built-in print']] }, { t: 'toggle', key: 'discMono', label: 'Black and white picture' }] }),
        {
          id: 'tilt',
          label: 'CD tilt (3D case)',
          hint: 'The jewel case is turned in 3D: the right side comes toward you (the reference 15°). Sway rocks it slowly.',
          on: (s) => Math.abs(s.caseYaw) > 0.01 || Math.abs(s.casePitch) > 0.01 || s.tiltSway > 0,
          set: (s, on) => (on ? { caseYaw: Math.abs(s.caseYaw) > 0.01 ? s.caseYaw : D.caseYaw } : { caseYaw: 0, casePitch: 0, tiltSway: 0 }),
          preview: () => ({ caseYaw: 30, tiltSway: 12 }),
          main: [sl('caseYaw', 'Turn (left / right)', '°', 1), sl('casePitch', 'Lean (up / down)', '°', 1)],
          more: [sl('tiltSway', 'Sway', '°', 1), sl('cdSize', 'CD size', '%')],
        },
        bool('handle', 'Handle above the case', 'handleShow', { hint: 'The slab-serif "@sir.erok" handle above the jewel case.', main: [{ t: 'text', key: 'handleText', label: 'Handle text', placeholder: '@sir.erok', maxLength: 64 }, sl('handleSize', 'Size', '%')], more: [{ t: 'toggle', key: 'handleHideAt', label: 'Without the "@"' }] }),
        bool('wave', 'Audio bars under the case', 'waveShow', { hint: 'A dashed baseline whose bar clusters pulse with the audio.', main: [sl('waveAmp', 'Height', '%')] }),
        bool('wait', 'Black until the first lyric', 'waitFirst', { hint: 'After the intro the frame stays black until the first lyric, then the scene cuts in (as in the reference).', main: [{ t: 'note', text: 'The CD, handle and audio bars cut in with the first word.' }] }),
      ],
    },
    {
      id: 'transitions',
      label: 'Transitions',
      mode: 'multi',
      rows: [
        amount('intro', 'Ring / iris intro and outro', 'introSec', D.introSec, { hint: 'A glowing dot grows into a ring, opens as an iris with a bright band, then a thin light line sweeps up; the same backwards at the end.', main: [sl('introSec', 'Length', ' s', 2)] }),
        amount('morph', 'Word landing morph', 'morphSec', 0.06, { hint: 'Every word that lands smears the old layout out and blurs the new one in (the reference re-fits instantly).', main: [sl('morphSec', 'Length', ' s', 2), sl('blur', 'Smear', '%')] }),
      ],
    },
  ],
  more: [
    { t: 'seg', key: 'textCase', label: 'Letter case', options: [['asis', 'As written'], ['upper', 'CAPITALS']] },
    { t: 'seg', key: 'align', label: 'Rows', options: [['left', 'Left-aligned'], ['center', 'Centred']] },
    sl('squeeze', 'Letter width', '%'),
    sl('gradient', 'Letters shrink left to right', '%'),
    sl('tilt', 'Row fan', '°'),
    sl('jitter', 'Letter tilt', '°'),
    sl('wobble', 'Row wobble', '%'),
    { t: 'select', key: 'font', label: 'Font', options: EROK2_FONTS.map((f) => [f.id, f.label] as [string, string]) },
  ],
};
