/**
 * Every style whose Effects section is an effect picker (2026-12-26), by style id. The typography edit
 * v1-v5 panels build theirs from their own section data (components/TypoEditPanelKit.tsx); rain lyrics
 * v1 and ourplaylist v2 have their own pickers.
 */
import type { StyleFxAdapter } from './types';
import { KENN_FX } from './kenn';
import { NATLUS_FX } from './natlus';
import { EVX_FX } from './evx';
import { EVX2_FX } from './evx2';
import { RINCVZ_FX } from './rincvz';
import { EZRET_FX } from './ezret';
import { SIR_EROK_FX } from './sirErok';
import { SIR_EROK_V2_FX } from './sirErokV2';
import { ILHAM_V3_FX } from './ilhamV3';
import { ILHAM_V5_FX } from './ilhamV5';
import { OURPLAYLIST3_FX } from './ourplaylist3';
import { OURPLAYLIST4_FX } from './ourplaylist4';
import { THUNDER2_FX } from './thunder2';
import { THUNDER1_FX } from './thunder1';
import { RIRI3_FX } from './riri3';
import { VIBEY_FX } from './vibey';
import { OURPLAYLIST_FX } from './ourplaylist';
import { PRIMO_FX } from './primo';
import { BOXED_NARROW_FX, EDITORIAL_FX, ILHAM_V1_FX, ILHAM_V1_GLOW_FX, ILHAM_V2_FX, KINETIC_FLIP_FX, RIRI_V1_FX, RIRI_V2_FX, RIRI_V4_FX } from './legacy';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const STYLE_FX_ADAPTERS: StyleFxAdapter<any>[] = [KENN_FX, NATLUS_FX, EVX_FX, EVX2_FX, RINCVZ_FX, EZRET_FX, SIR_EROK_FX, SIR_EROK_V2_FX, ILHAM_V3_FX, ILHAM_V5_FX, OURPLAYLIST3_FX, THUNDER2_FX, THUNDER1_FX, RIRI3_FX, VIBEY_FX, OURPLAYLIST_FX, PRIMO_FX,
  // 2026-12-27: the styles whose effects were loose boxes in the Style tab
  EDITORIAL_FX, KINETIC_FLIP_FX, BOXED_NARROW_FX, ILHAM_V1_FX, ILHAM_V1_GLOW_FX, ILHAM_V2_FX, RIRI_V1_FX, RIRI_V2_FX, RIRI_V4_FX,
  // 2026-12-29: ourplaylist v4 (new style)
  OURPLAYLIST4_FX];
