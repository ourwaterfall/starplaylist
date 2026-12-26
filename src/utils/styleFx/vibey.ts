/** vibey v1 effects (settings in `style.vibeyV1`): the effects the director may use. See types.ts. */
import { VIBEY_V1_DEFAULTS, VIBEY_V1_SPEC, vibeyV1Settings, type VibeyV1Settings } from '../vibeyV1Style';
import { VIBEY_EFFECT_INFO, type VibeyEffectInfo } from '../vibeyDirector';
import { specSlider, type FxCtl, type FxRow, type StyleFxAdapter } from './types';

type S = VibeyV1Settings;
const sl = (key: keyof typeof VIBEY_V1_SPEC, label: string, unit = '', digits?: number): FxCtl<S> => specSlider<S>(VIBEY_V1_SPEC, key, label, unit, digits);
/** Switching an effect back on restores its default weight (50 when its default is off). */
const onWeight = (k: string) => {
  const d = (VIBEY_V1_DEFAULTS as unknown as Record<string, number>)[k];
  return typeof d === 'number' && d > 0 ? d : 50;
};

/** Each effect's own settings, beyond its "How often". */
const EXTRA: Record<string, { main?: FxCtl<S>[]; more?: FxCtl<S>[] }> = {
  script: { more: [sl('scriptInBig', 'Script inside big lines', '%')] },
  natlus: {
    main: [sl('natSize', 'Word size', '%'), sl('natSpread', 'Spread', '%'), sl('natDrift', 'Slide & glide', '%')],
    more: [
      { t: 'toggle', key: 'natNarrow', label: 'Arial Narrow for these lines' },
      { t: 'note', text: 'Uses Arial Narrow when your device has it (or the font you upload here), otherwise the free look-alike Liberation Sans Narrow. Only these lines change font.', when: (s) => s.natNarrow },
      { t: 'toggle', key: 'natEcho', label: 'Blurred echo copies at the edges' },
      { t: 'select', key: 'natInvertBy', label: 'Colour flip on these lines', options: [['line', 'Once per line (natlusmd v1)'], ['word', 'On every word']] },
    ],
  },
  camera: {
    main: [sl('camZoom', 'Zoom', '%'), sl('camSize', 'Text size', '%')],
    more: [sl('camPanSec', 'Glide to next word', ' s', 2), sl('camOutSec', 'Zoom out', ' s', 2), { t: 'note', text: 'The camera follows the sung word and zooms back out when the next line uses another effect.' }],
  },
};

const row = (e: VibeyEffectInfo): FxRow<S> => ({
  id: e.id,
  label: e.label,
  hint: e.hint,
  on: (s) => Number((s as unknown as Record<string, number>)[e.weightKey]) > 0,
  set: (s, on) => {
    const cur = Number((s as unknown as Record<string, number>)[e.weightKey]);
    return { [e.weightKey]: on ? (cur > 0 ? cur : onWeight(e.weightKey)) : 0 } as Partial<S>;
  },
  // the preview: this effect on every line (custom order, "Effect for every line")
  preview: () => ({ director: 'custom', only: e.id, pins: [] }) as Partial<S>,
  main: [{ ...sl(e.weightKey as keyof typeof VIBEY_V1_SPEC, 'How often (50 = neutral)'), when: (s) => s.director === 'auto' }, ...(EXTRA[e.id]?.main ?? [])],
  more: EXTRA[e.id]?.more,
});

const fam = (f: VibeyEffectInfo['family']) => VIBEY_EFFECT_INFO.filter((e) => e.family === f).map(row);

export const VIBEY_FX: StyleFxAdapter<S> = {
  styleId: 'vibey-v1',
  field: 'vibeyV1',
  read: vibeyV1Settings,
  keywords: 'effects director big script typed stack single italic fade slam outline scatter corner build caps band stutter spell random words natlusmd camera focus',
  // no intro symbols or watermark in a thumbnail: the effect from the first word
  thumbBase: () => ({ intro: false, wmShow: false }),
  groups: [
    { id: 'orig', label: 'vibey v1 effects', mode: 'multi', rows: fam('orig') },
    { id: 'ref', label: 'From the 2nd video', mode: 'multi', rows: fam('ref') },
    { id: 'ref3', label: 'From the 3rd video', mode: 'multi', rows: fam('ref3') },
  ],
  more: [sl('maxWords', 'Most words per line')],
};
