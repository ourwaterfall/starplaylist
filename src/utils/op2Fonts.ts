/**
 * ourplaylist v2 Font changer faces.
 *
 * 2026-12-31 the user: "for all fonts remove all the fonts in font changer on ourplaylist v2 and add
 * the font on primo v2 the whole list, add all those fonts across all styles ... and make sure all
 * fonts are synced across all files". The old 53-face catalogue (50 Google faces fetched by
 * scripts/fetch-op2-fonts.py + Mickten, Berkshire Swash, Coolvetica Rg) is gone: the Font changer now
 * offers the one shared list, src/utils/fontCatalogue.ts (Primo v2's 19 faces), which every style's
 * picker uses too. This module is the ourplaylist v2 adapter over it (the old id / field names are
 * kept so the picker, renderer and saved projects keep working), plus the migration of old saves.
 *
 * Loading stays lazy: a face is loaded (document.fonts.load through a paced queue) only when it is
 * selected (renderer, preview / export preloads) and, in the picker, when its row scrolls into view.
 * Every shared face is registered by src/index.css or the Google Fonts link in index.html, so no
 * FontFace is added by hand any more.
 */

import { SHARED_FONTS, SHARED_FONT_GROUPS, SHARED_FONT_IDS, sharedFont, type SharedFontGroup } from './fontCatalogue';
import { createFontLoadQueue, type FontLoadCallOptions, type FontLoadQueue } from './fontLoadQueue';

export type Op2FontGroup = SharedFontGroup;
/** Groups of the Font changer list (Sans / Serif / Script / Display / Mono), in catalogue order. */
export const OP2_FONT_GROUPS: ReadonlyArray<[Op2FontGroup, string]> = SHARED_FONT_GROUPS;

export interface Op2ElegantFont {
  id: string;
  label: string;
  group: Op2FontGroup;
  /** CSS family name. */
  family: string;
  /** The bundled file in public/fonts ('' when the device, an upload or Google Fonts provides it). */
  file: string;
  /** The licence file beside it. */
  license: string;
  weight: number;
  /** CSS family (quoted) + fallbacks. */
  stack: string;
  /** document.fonts.load string. */
  load: string;
  /** Joined script: letter spacing would break the joins, so Text spacing leaves it alone. */
  connected: boolean;
  /** Registered by src/index.css / index.html, not on demand. */
  css: boolean;
}

/** The shared 19 faces (Primo v2's list) in the shape the Font changer has always used. */
export const OP2_ELEGANT_FONTS: readonly Op2ElegantFont[] = SHARED_FONTS.map((f) => ({
  id: f.id,
  label: f.label,
  group: f.group,
  family: f.family,
  file: f.file,
  license: f.license,
  weight: f.weight,
  stack: f.stack,
  load: f.load,
  connected: f.connected,
  css: f.css,
}));
export const OP2_ELEGANT_IDS: readonly string[] = SHARED_FONT_IDS;
const BY_ID = new Map(OP2_ELEGANT_FONTS.map((f) => [f.id, f]));
/** A face by shared id, saved family name or old id (null when it is not in the shared list). */
export const op2ElegantFont = (id: string | null | undefined): Op2ElegantFont | undefined => {
  // a shared id / family name first, then an old 53-face id (so an unmigrated save still draws)
  const f = sharedFont(id) ?? sharedFont(migrateOp2FontId(id));
  return f ? BY_ID.get(f.id) : undefined;
};

/**
 * Old Font changer ids (the 53-face list) → the shared face that replaces them in a saved project.
 * Scripts map to Mickten (the shared script face), serif italics to Playfair Display, displays to
 * Coolvetica Rg; the faces that are in the shared list keep their own id.
 */
const LEGACY_TO_SHARED: Record<string, string> = {
  mickten: 'mickten',
  berkshireswash: 'berkshireswash',
  coolvetica: 'coolvetica',
  playfair: 'playfair',
  fraunces: 'fraunces',
  // script
  greatvibes: 'mickten',
  italianno: 'mickten',
  allura: 'mickten',
  parisienne: 'mickten',
  alexbrush: 'mickten',
  pinyonscript: 'mickten',
  tangerine: 'mickten',
  sacramento: 'mickten',
  dancingscript: 'mickten',
  satisfy: 'mickten',
  kaushan: 'mickten',
  mrssaintdelafield: 'mickten',
  monsieurladoulaise: 'mickten',
  rougescript: 'mickten',
  herrvonmuellerhoff: 'mickten',
  petitformal: 'mickten',
  euphoria: 'mickten',
  arizonia: 'mickten',
  pacifico: 'mickten',
  yellowtail: 'mickten',
  cookie: 'mickten',
  homemadeapple: 'mickten',
  // serif italic
  cormorant: 'playfair',
  bodonimoda: 'playfair',
  dmserif: 'playfair',
  librebaskerville: 'playfair',
  lora: 'playfair',
  ebgaramond: 'playfair',
  instrumentserif: 'playfair',
  crimsonpro: 'playfair',
  spectral: 'playfair',
  newsreader: 'playfair',
  cardo: 'playfair',
  sortsmillgoudy: 'playfair',
  // display
  cinzel: 'coolvetica',
  cinzeldecorative: 'coolvetica',
  prata: 'coolvetica',
  marcellus: 'coolvetica',
  italiana: 'coolvetica',
  bellefair: 'coolvetica',
  gildadisplay: 'coolvetica',
  abrilfatface: 'coolvetica',
  yesevaone: 'coolvetica',
  rozhaone: 'coolvetica',
  gloock: 'coolvetica',
  forum: 'coolvetica',
  poiretone: 'coolvetica',
  limelight: 'coolvetica',
};

/** A saved Font changer id (old 53-face id, shared id, shared family name) → its shared id, else null. */
export function migrateOp2FontId(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const direct = sharedFont(v);
  if (direct) return direct.id;
  const legacy = LEGACY_TO_SHARED[v.trim().toLowerCase().replace(/[^a-z0-9]/g, '')];
  return legacy ?? null;
}

/** A saved face list: every id migrated to the shared list, in catalogue order, no repeats. */
export function migrateOp2FontList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const on = new Set<string>();
  for (const x of v) {
    const id = migrateOp2FontId(x);
    if (id) on.add(id);
  }
  return SHARED_FONT_IDS.filter((id) => on.has(id));
}

/** The v20 six (an old save that never chose keeps picking from these; mapped to the shared list). */
export const OP2_FONTS_V20: readonly string[] = ['mickten', 'berkshireswash', 'playfair', 'fraunces', 'coolvetica', 'bebas-neue'];
/** The default selection for new projects: the whole shared list (every font the style offers). */
export const OP2_FONTS_DEFAULT: readonly string[] = [...SHARED_FONT_IDS];

// ---- lazy loading -----------------------------------------------------------------------------------

interface FontFaceLike {
  load(): Promise<unknown>;
}
interface FontEnv {
  FontFace: new (family: string, source: string, desc?: { weight?: string; style?: string; display?: string }) => FontFaceLike;
  fonts: { add(f: FontFaceLike): unknown; load(font: string): Promise<unknown>; check?(font: string): boolean };
}
let envOverride: FontEnv | null | undefined;
let op2Queue: FontLoadQueue | null = null;

/** Tests: a fake FontFace / document.fonts (null = none, undefined = the browser's). */
export function setOp2FontEnv(env: FontEnv | null | undefined): void {
  envOverride = env;
  registered.clear();
  loading.clear();
  op2Queue?.clear();
  op2Queue = null;
}
function env(): FontEnv | null {
  if (envOverride !== undefined) return envOverride;
  const g = globalThis as unknown as { FontFace?: FontEnv['FontFace']; document?: { fonts?: FontEnv['fonts'] } };
  return g.FontFace && g.document?.fonts ? { FontFace: g.FontFace, fonts: g.document.fonts } : null;
}

function getOp2Queue(e: FontEnv): FontLoadQueue {
  if (!op2Queue) {
    op2Queue = createFontLoadQueue({
      concurrency: 2,
      gapMs: envOverride !== undefined ? 0 : 45,
      loader: (descriptor) => e.fonts.load(descriptor),
    });
  }
  return op2Queue;
}

const registered = new Set<string>();
const loading = new Map<string, Promise<boolean>>();

/** The ids registered so far (tests / diagnostics). */
export const op2RegisteredFonts = (): string[] => [...registered];

/**
 * Registers face `id` on document.fonts (no download yet: the browser fetches it when it is first used
 * or loaded), so `document.fonts.load(face.load)` works for it. Every shared face is already in the
 * CSS (src/index.css or the Google Fonts link), so this only records it; a face that ever ships as a
 * bare file still gets its FontFace here.
 */
export function op2RegisterFont(id: string): Op2ElegantFont | undefined {
  const f = op2ElegantFont(id);
  if (!f || registered.has(f.id)) return f;
  const e = env();
  if (!e) return f;
  registered.add(f.id);
  if (!f.css && f.file) {
    try {
      e.fonts.add(new e.FontFace(f.family, `url(/fonts/${f.file}) format('woff2')`, { weight: String(f.weight), style: 'normal', display: 'swap' }));
    } catch {
      registered.delete(f.id);
    }
  }
  return f;
}

/** Registers and loads face `id` through a paced queue; resolves true once ready (evicts failures so retries recover). */
export function op2EnsureFont(id: string, opts?: FontLoadCallOptions): Promise<boolean> {
  const f = op2ElegantFont(id);
  if (!f) return Promise.resolve(false);
  const hit = loading.get(f.id);
  if (hit) return hit;
  op2RegisterFont(f.id);
  const e = env();
  if (!e) return Promise.resolve(false);
  const p = getOp2Queue(e)
    .loadOne(f.load, opts)
    .then((ok) => {
      if (!ok) loading.delete(f.id);
      return ok;
    });
  loading.set(f.id, p);
  return p;
}

/** Registers the selected faces and returns their load strings (preview / export preloads). */
export function op2FontLoadsFor(ids: readonly string[]): string[] {
  return ids.map((id) => op2RegisterFont(id)?.load).filter((x): x is string => !!x);
}
