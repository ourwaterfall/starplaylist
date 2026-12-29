/** ourplaylist v3 effects (settings in `style.ourplaylist3`). See types.ts. */
import { OURPLAYLIST3_SPEC, ourplaylist3Settings, type Op3LyricPos, type Op3LyricReveal, type Op3SweepDir, type Ourplaylist3Settings } from '../ourplaylist3Style';
import { rowKit, specSlider, type FxCtl, type StyleFxAdapter } from './types';

const { bool } = rowKit<Ourplaylist3Settings>();
const sl = (key: keyof typeof OURPLAYLIST3_SPEC, label: string, unit = '', digits?: number): FxCtl<Ourplaylist3Settings> => specSlider<Ourplaylist3Settings>(OURPLAYLIST3_SPEC, key, label, unit, digits);
const note = (text: string): FxCtl<Ourplaylist3Settings> => ({ t: 'note', text });

export const OURPLAYLIST3_FX: StyleFxAdapter<Ourplaylist3Settings> = {
  styleId: 'ourplaylist-v3',
  field: 'ourplaylist3',
  read: ourplaylist3Settings,
  keywords: 'music player cover outline spin gap pause controls repeat progress stop waveform bars card gradient wipe sweep shadow home indicator lyrics karaoke handle type caret blink fade in out',
  groups: [
    {
      id: 'screen',
      label: 'Player screen',
      caption: 'Every part of the player screen can be switched on or off; the gear opens its sizes and colours',
      mode: 'multi',
      rows: [
        bool('cover', 'Cover art', 'coverOn', {
          hint: 'Your uploaded cover photo or video (else the background photo / dark vinyl placeholder) as the square album cover.',
          main: [sl('coverSize', 'Cover size', ' px'), sl('coverY', 'Cover height', ' px', 1), sl('coverRadius', 'Cover corners', ' px', 1)],
        }),
        bool('outline', 'Turning outline', 'coverOutlineOn', {
          hint: 'The white rounded-square outline around the cover with one gap that turns clockwise.',
          main: [sl('outlineWidth', 'Outline width', ' px', 1), sl('outlineGap', 'Outline gap', '%'), sl('outlineSpin', 'Turn time', ' s', 1)],
        }),
        bool('pause', 'Pause glyph', 'pauseGlyphOn', {
          hint: 'The three small pause bars inside the cover, bottom left.',
          main: [note('Drawn inside the cover; switch Cover art on to see it.')],
          preview: () => ({ coverOn: true }),
        }),
        bool('title', 'Title', 'titleOn', {
          hint: 'The song title, bold white, centred under the cover.',
          main: [sl('titleSize', 'Title size', ' px', 1), sl('titleY', 'Title height', ' px', 1)],
          more: [{ t: 'color', key: 'titleColor', label: 'Title colour' }],
        }),
        bool('artist', 'Artist', 'artistOn', {
          hint: 'The artist line, grey, centred under the title.',
          main: [sl('artistSize', 'Artist size', ' px', 1), sl('artistY', 'Artist height', ' px', 1)],
          more: [{ t: 'color', key: 'artistColor', label: 'Artist colour' }],
        }),
        bool('controls', 'Player controls', 'controlsOn', {
          hint: 'Repeat, the progress line, the dots, the light pill and the stop button.',
          main: [sl('controlsY', 'Controls height', ' px', 1)],
        }),
        bool('wave', 'Outer waveform', 'waveOn', {
          hint: 'The static white waveform bars either side of the card.',
          main: [sl('waveBars', 'Waveform bars'), sl('waveScale', 'Waveform height', '%'), sl('waveWidth', 'Waveform thickness', '%')],
        }),
        bool('card', 'Gradient card', 'cardOn', {
          hint: 'The grey diagonal-gradient card with its rounded bars (two dark).',
          main: [sl('cardBars', 'Card bars'), sl('cardBarScale', 'Card bar height', '%'), sl('cardBarWidth', 'Card bar thickness', '%')],
        }),
        bool('sweep', 'Card wipe', 'sweepOn', {
          hint: 'The white wipe that crosses the card as the song plays, with a soft shadow at its edge.',
          main: [sl('sweepSpeed', 'Wipe speed', '%'), sl('sweepStart', 'Wipe start', '%')],
          more: [{ t: 'seg', key: 'sweepDir', label: 'Wipe direction', options: [['ltr', 'Left to right'], ['rtl', 'Right to left']] as Array<[Op3SweepDir, string]> }],
          // the wipe lives inside the card: its preview shows the card too, a third of the way in
          preview: () => ({ cardOn: true, sweepStart: 40 }),
        }),
        bool('home', 'Home indicator', 'homeBarOn', {
          hint: 'The white home pill at the very bottom.',
          main: [note('The home pill is 427 × 13.5 px at 720p, centred on the frame.')],
        }),
      ],
    },
    {
      id: 'words',
      label: 'Lyrics & handle',
      caption: 'The lyric line under the card and the small typed handle at the top',
      mode: 'multi',
      rows: [
        bool('lyrics', 'Lyrics', 'lyricsOn', {
          hint: 'The lyric line, word by word karaoke: sung words in the lyric colour, the rest dim.',
          main: [sl('lyricSize', 'Lyric size', ' px', 1), sl('lyricY', 'Lyric height', ' px', 1), sl('lyricDim', 'Unsung words', '%'), sl('lyricHold', 'Line stay', ' s', 2)],
          more: [
            { t: 'seg', key: 'lyricReveal', label: 'Lyrics appear', options: [['word', 'Word by word'], ['line', 'Whole line']] as Array<[Op3LyricReveal, string]> },
            { t: 'seg', key: 'lyricPos', label: 'Lyrics position', options: [['band', 'Under the card'], ['title', 'In the title spot']] as Array<[Op3LyricPos, string]> },
            { t: 'color', key: 'lyricColor', label: 'Lyric colour' },
          ],
        }),
        bool('handle', 'Typed handle', 'handleOn', {
          hint: 'A small handle at the top centre: a caret blinks, types the handle, holds, then the text is wiped away from the left. Blank by default (nothing is drawn).',
          main: [
            { t: 'text', key: 'handleText', label: 'Handle text', placeholder: '@yourhandle', maxLength: 64 },
            sl('handleSize', 'Handle size', ' px', 1),
            sl('handleY', 'Handle height', ' px', 1),
          ],
          more: [
            { t: 'color', key: 'handleColor', label: 'Handle colour' },
            sl('handleStart', 'Caret appears', ' s', 2),
            sl('handleLead', 'Caret wait', ' s', 2),
            sl('handleCharSec', 'Time per letter', ' s', 2),
            sl('handleHold', 'Hold after typing', ' s', 2),
            sl('handleWipeSec', 'Wipe away time', ' s', 2),
            { t: 'toggle', key: 'handleCursor', label: 'Blinking caret' },
            sl('handleBlinkSec', 'Blink period', ' s', 2),
          ],
          preview: (s) => (s.handleText.trim() ? {} : { handleText: '@yourhandle' }),
        }),
      ],
    },
  ],
  more: [
    { t: 'toggle', key: 'playerOn', label: 'Show the player screen' },
    { t: 'color', key: 'bg', label: 'Page colour' },
    sl('fadeInSec', 'Fade in', ' s', 2),
    sl('fadeOutSec', 'Fade out', ' s', 2),
  ],
};
