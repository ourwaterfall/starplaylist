/** sir.erok v2 effects (settings in `style.sirErokV2`). See types.ts. */
import { EROK2_CD_STYLES, EROK2_FONTS, SIR_EROK_V2_DEFAULTS, SIR_EROK_V2_SPEC, erok2IsReferenceMove, sirErokV2Settings, type Erok2BgFlip, type Erok2CdStyle, type SirErokV2Settings } from '../sirErokV2Style';
import { rowKit, specSlider, type FxCtl, type StyleFxAdapter } from './types';

const D = SIR_EROK_V2_DEFAULTS;
const { amount, bool } = rowKit<SirErokV2Settings>();
const sl = (key: keyof typeof SIR_EROK_V2_SPEC, label: string, unit = '', digits?: number): FxCtl<SirErokV2Settings> => specSlider<SirErokV2Settings>(SIR_EROK_V2_SPEC, key, label, unit, digits);

export const SIR_EROK_V2_FX: StyleFxAdapter<SirErokV2Settings> = {
  styleId: 'sir-erok-v2',
  field: 'sirErokV2',
  read: sirErokV2Settings,
  keywords: 'stretch text stretch widen snap back cd disc jewel case 3d tilt perspective spin cover image camera movement motion loop amplitude speed slack shake z shake depth lean angle beat zoom drift riri whole frame handle watermark waveform audio bars roboto type on word by word swing sway rotate roll balanced rows background flip intro outro ring iris light line',
  thumbBase: () => ({}),
  groups: [
    {
      id: 'reference',
      label: 'Lyrics (one animation: words type on as sung)',
      mode: 'multi',
      rows: [
        {
          id: 'rows',
          label: 'Short phrases, short rows',
          hint: 'Words appear one by one exactly as they are sung, each with one clean cut (no fade, no smear). A long line is shown a short phrase at a time (Max words on screen, default 5) in rows of one or two words (Max rows, default 3); each phrase clears the screen and starts big, then re-fits smaller as words arrive. Off = one row at a time.',
          on: (s) => s.maxRows > 1,
          set: (s, on) => ({ maxRows: on ? (s.maxRows > 1 ? s.maxRows : D.maxRows) : 1 }),
          main: [sl('maxWords', 'Max words on screen'), sl('maxRows', 'Max rows'), sl('rowLen', 'Longest row', ' em', 1)],
        },
        amount('wordKick', 'Word blur on arrival (optional)', 'wordKick', 60, {
          hint: 'Off by default: each new word just pops in. On, a new word gets a soft motion blur for a frame or two and the block eases in from a few % larger.',
          preview: () => ({ wordKick: 200 }),
          main: [sl('wordKick', 'Blur', '%')],
        }),
        bool('stretch', 'Auto text stretch', 'stretch', {
          hint: 'Your clip’s stretch: the text grows steadily taller (widths unchanged) while a word stays on screen and snaps back to its normal height when the next word lands. Intensity = how much taller it gets before the next landing (50 % = 1.5×, the clip’s peak); Speed = how quickly it gets there (100 % = full height at the next landing).',
          preview: () => ({ stretchIntensity: 70 }),
          main: [
            sl('stretchIntensity', 'Intensity', '%'),
            sl('stretchSpeed', 'Speed', '%'),
            { t: 'seg', key: 'stretchScope', label: 'Stretches', options: [['block', 'Whole block'], ['word', 'New word only']] },
          ],
        }),
        amount('swing', 'Text rotate-swing', 'swing', 100, {
          hint: 'The text block swings around its centre like your clip (±2.7° every 1.3 s at 100 %).',
          preview: () => ({ swing: 250 }),
          main: [sl('swing', 'Swing', '%'), sl('swingSpeed', 'Speed', 'x', 2)],
        }),
        amount('sway', 'Text sideways sway', 'sway', 100, { hint: 'The text drifts left and right (±1.9 % of the width every 1.4 s at 100 %).', preview: () => ({ sway: 250 }), main: [sl('sway', 'Sway', '%')] }),
        amount('persp', 'Text tilted in 3D', 'persp', 100, {
          hint: 'The text sits on a plane turned toward you on the left: letters get smaller to the right, tops slope down and bottoms up, as in your clip.',
          preview: () => ({ persp: 220 }),
          main: [sl('persp', '3D turn', '%'), sl('textRoll', 'Roll', '°', 1)],
        }),
      ],
    },
    {
      id: 'camera',
      label: 'Wobble movement (whole video)',
      mode: 'multi',
      rows: [
        bool('frameCam', 'Wobble movement v2 (whole frame)', 'frameCam', {
          hint: 'The whole frame (text, CD, case, handle and bars) wobbles as one: v2 is the clip’s 3 s loop about the frame centre (zoom 95–104 %, roll ±2.3°, sway ±64 px); v1 is riri’s older curve.',
          main: [
            sl('frameCamStrength', 'Strength', '%'),
            sl('frameCamSpeed', 'Speed', '%'),
            { t: 'seg', key: 'frameCamVersion', label: 'Movement', options: [['v2', 'Wobble v2'], ['v1', 'riri v1']] },
          ],
        }),
        bool('moveGlow', 'Glow on camera moves', 'moveGlow', {
          hint: 'A bloom burst on camera moves (needs the camera movement on). v2 blooms only on your clip’s fast swings (the clip has no glow of its own); v1 blooms on every move and settles on each hold. On the white flipped pages it becomes a soft dark halo so the page never washes out.',
          preview: () => ({ moveGlowStrength: 100 }),
          main: [sl('moveGlowStrength', 'Strength', '%')],
        }),
        {
          id: 'bgFlip',
          label: 'Background flips to white',
          hint: 'The background turns white (black text) on every other line, on every word or on the beat.',
          on: (s) => s.bgFlip !== 'off',
          set: (s, on) => ({ bgFlip: (on ? (s.bgFlip !== 'off' ? s.bgFlip : 'line') : 'off') as Erok2BgFlip }),
          preview: () => ({ bgFlip: 'line' }),
          main: [{ t: 'seg', key: 'bgFlip', label: 'Flips', options: [['line', 'Every other line'], ['word', 'Every word'], ['beat', 'On the beat']] }],
        },
      ],
    },
    {
      id: 'motion',
      label: 'CD, case, handle and camera',
      mode: 'multi',
      rows: [
        bool('camera', 'CD movement (your motion clip)', 'camOn', {
          hint: 'The CD, case, handle and audio bars glide along the loop measured frame by frame on your motion clip (one loop every 1.25 s, no zoom or turn). The defaults are the clip exactly.',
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
          id: 'cdStyle',
          label: 'CD style (disc & case artwork)',
          hint: '16 disc and case styles: Classic (your CD image printed on the disc in the white line-art case, the original look), X-ray Glass (clear disc, glowing wireframe case, the reference image) and 14 painted jewel cases — the six thunderclouds looks (Gold Tray, Amethyst Crest, Frost Tray, Clear Outline, Chrome X-Frame, Smoke Tray) and eight ornate cases (Rose Gold Filigree, Obsidian Silver, Glacier Ice, Pink Kawaii, Matte Black Serpent, Cyber Neon, Carrara Marble, Magma Lava). Black and white CD turns the whole case and disc monochrome. Switch off for Classic.',
          on: (s) => s.cdStyle !== 'classic',
          set: (s, on) => ({ cdStyle: (on ? (s.cdStyle !== 'classic' ? s.cdStyle : 'xray') : 'classic') as Erok2CdStyle }),
          preview: () => ({ cdStyle: 'xray' }),
          main: [{ t: 'select', key: 'cdStyle', label: 'CD style', options: EROK2_CD_STYLES.map((st) => [st.id, st.label] as [string, string]) }],
          more: [{ t: 'toggle', key: 'cdMono', label: 'Black and white CD' }],
        },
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
        bool('wait', 'Black until the first lyric', 'waitFirst', { hint: 'Off by default: the CD, case, handle and bars are shown from the intro on. On: after the intro the frame stays black until the first lyric, then the scene cuts in.', main: [{ t: 'note', text: 'On, the CD, handle and audio bars cut in with the first word; off, they are there from the start.' }] }),
      ],
    },
    {
      id: 'transitions',
      label: 'Transitions',
      mode: 'multi',
      rows: [amount('intro', 'Ring / iris intro and outro', 'introSec', D.introSec, { hint: 'A glowing dot grows into a ring, opens as an iris with a bright band, then a thin light line sweeps up; the same backwards at the end.', main: [sl('introSec', 'Length', ' s', 2)] })],
    },
  ],
  more: [
    { t: 'seg', key: 'textCase', label: 'Letter case', options: [['asis', 'As written'], ['upper', 'CAPITALS']] },
    { t: 'seg', key: 'align', label: 'Rows', options: [['left', 'Left-aligned'], ['center', 'Centred']] },
    sl('squeeze', 'Letter width', '%'),
    { t: 'select', key: 'font', label: 'Font', options: EROK2_FONTS.map((f) => [f.id, f.label] as [string, string]) },
  ],
};
