/**
 * Studio themes: every theme is Black Ice's true-black glass, lit in a different colour.
 *
 * Only the light changes from theme to theme (the accent family, the hairlines, the glow, the 3D
 * background's colour); the blacks, the text greys and the status colours stay Black Ice's, so every
 * theme reads exactly as well as Black Ice does. A theme can have a second hue ("Aurora" runs green
 * into violet): its highlights and the bottom of its gradients take the second colour.
 *
 * The values are applied as CSS custom properties on <html> (applyThemeVars), so everything built
 * on the tokens (buttons, the crystal star, the waveform, React Bits effects, the spiral) follows.
 * Interface only: the video renderers never read any of this (src/theme/tokens.test.ts).
 */

export type ThemeGroup = 'signature' | 'rainbow' | 'unique';

export interface AccentThemeDef {
  id: string;
  label: string;
  description: string;
  group: ThemeGroup;
  /** the accent itself: buttons, the active choice, played waveform */
  accent: string;
  /** optional second hue for highlights and gradient ends */
  second?: string;
  /** exact steps, when a theme's hand-tuned values must be kept (Black Ice) */
  steps?: { hover: string; strong: string; deep: string; ink: string; line?: string; waveIdle?: string };
}

/** Black Ice first (the default), then the rainbow in spectrum order, then the unusual ones. */
export const ACCENT_THEMES = [
  // id stays 'obsidian' (saved preferences know it): the default theme
  { id: 'obsidian', label: 'Black Ice', description: 'True black glass lit in ice blue', group: 'signature', accent: '#7CC8FF', steps: { hover: '#BFE6FF', strong: '#4DB3FF', deep: '#1E7FD0', ink: '#02111C', line: '#AAD7FF', waveIdle: '#1C2735' } },

  { id: 'ruby', label: 'Ruby', description: 'Deep red light on black glass', group: 'rainbow', accent: '#FF6F7E' },
  { id: 'ember', label: 'Ember', description: 'Glowing coal orange', group: 'rainbow', accent: '#FF9659' },
  { id: 'amber', label: 'Amber', description: 'Warm honey gold', group: 'rainbow', accent: '#FFBE4D' },
  { id: 'citrine', label: 'Citrine', description: 'Bright lemon yellow', group: 'rainbow', accent: '#F2DF5A' },
  { id: 'lime', label: 'Lime', description: 'Zesty yellow-green', group: 'rainbow', accent: '#BDEB5B' },
  { id: 'emerald', label: 'Emerald', description: 'Rich jewel green', group: 'rainbow', accent: '#58E39B' },
  { id: 'mint', label: 'Mint', description: 'Cool fresh mint', group: 'rainbow', accent: '#7EF0CF' },
  { id: 'teal', label: 'Teal', description: 'Lagoon teal', group: 'rainbow', accent: '#4FD6D0' },
  { id: 'cyan', label: 'Cyan', description: 'Electric cyan current', group: 'rainbow', accent: '#5AD2F4' },
  { id: 'cobalt', label: 'Cobalt', description: 'Saturated royal blue', group: 'rainbow', accent: '#73A0FF' },
  { id: 'indigo', label: 'Indigo', description: 'Blue-violet twilight', group: 'rainbow', accent: '#8F94FF' },
  { id: 'violet', label: 'Violet', description: 'Glowing violet', group: 'rainbow', accent: '#AA8CFF' },
  { id: 'amethyst', label: 'Amethyst', description: 'Crystal purple', group: 'rainbow', accent: '#C88CFF' },
  { id: 'magenta', label: 'Magenta', description: 'Hot neon magenta', group: 'rainbow', accent: '#F07CFF' },
  { id: 'rose', label: 'Rose', description: 'Vivid pink', group: 'rainbow', accent: '#FF7DB6' },

  { id: 'aurora', label: 'Aurora', description: 'Northern lights, green into violet', group: 'unique', accent: '#6EF0C2', second: '#B590FF' },
  { id: 'sunset', label: 'Sunset', description: 'Orange melting into pink', group: 'unique', accent: '#FF9A5C', second: '#FF6FA8' },
  { id: 'vapor', label: 'Vaporwave', description: 'Neon pink and cyan', group: 'unique', accent: '#FF7EDB', second: '#7ADCFF' },
  { id: 'nebula', label: 'Nebula', description: 'Space violet with a pink core', group: 'unique', accent: '#A98BFF', second: '#FF80BF' },
  { id: 'lagoon', label: 'Lagoon', description: 'Blue water over green shallows', group: 'unique', accent: '#5CC8FF', second: '#6EF0B0' },
  { id: 'sakura', label: 'Sakura', description: 'Soft cherry blossom', group: 'unique', accent: '#FFB4CF' },
  { id: 'coral', label: 'Coral', description: 'Living coral', group: 'unique', accent: '#FF8E7A' },
  { id: 'peach', label: 'Peach', description: 'Soft peach glow', group: 'unique', accent: '#FFBA92' },
  { id: 'copper', label: 'Copper', description: 'Polished copper', group: 'unique', accent: '#E89A6C' },
  { id: 'gold', label: 'Gold', description: 'Brushed gold', group: 'unique', accent: '#E6C46B' },
  { id: 'champagne', label: 'Champagne', description: 'Pale champagne', group: 'unique', accent: '#EBD8B2' },
  { id: 'acid', label: 'Acid', description: 'Toxic acid green', group: 'unique', accent: '#B8FF3C' },
  { id: 'seafoam', label: 'Seafoam', description: 'Pale sea green', group: 'unique', accent: '#9DF0D8' },
  { id: 'glacier', label: 'Glacier', description: 'Almost-white ice', group: 'unique', accent: '#C4EAFF' },
  { id: 'lavender', label: 'Lavender', description: 'Calm pale purple', group: 'unique', accent: '#CBB9FF' },
  { id: 'silver', label: 'Silver', description: 'Pure monochrome chrome', group: 'unique', accent: '#D3DAE4' },
] as const satisfies readonly AccentThemeDef[];

export type AccentThemeId = (typeof ACCENT_THEMES)[number]['id'];
export const THEME_IDS: readonly AccentThemeId[] = ACCENT_THEMES.map((t) => t.id);
export const DEFAULT_THEME_ID: AccentThemeId = 'obsidian';

/** Themes that were removed (Dec 2026), mapped to the closest one that is left. */
export const LEGACY_THEME_MAP: Readonly<Record<string, AccentThemeId>> = {
  midnight: 'cyan',
  paper: 'obsidian',
};

/** Any saved value (old theme, typo, nothing) becomes a theme that exists. */
export function normalizeThemeId(id: unknown): AccentThemeId {
  if (typeof id === 'string') {
    if ((THEME_IDS as readonly string[]).includes(id)) return id as AccentThemeId;
    if (id in LEGACY_THEME_MAP) return LEGACY_THEME_MAP[id];
  }
  return DEFAULT_THEME_ID;
}

export function getAccentTheme(id: unknown): AccentThemeDef {
  const n = normalizeThemeId(id);
  return ACCENT_THEMES.find((t) => t.id === n) ?? ACCENT_THEMES[0];
}

// ---- colour maths ------------------------------------------------------------------------------

type RGB = [number, number, number];

export function hexToRgb(hex: string): RGB {
  const n = hex.replace('#', '');
  const full = n.length === 3 ? n.split('').map((c) => c + c).join('') : n;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as RGB;
}

function toHex([r, g, b]: RGB): string {
  return `#${[r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** keep the hue, push saturation up a little (the "strong" step reads as more colour, not grey) */
function saturate([r, g, b]: RGB, amount: number): RGB {
  const grey = (r + g + b) / 3;
  return [r + (r - grey) * amount, g + (g - grey) * amount, b + (b - grey) * amount];
}

const WHITE: RGB = [255, 255, 255];
const BLACK: RGB = [0, 0, 0];

export function relativeLuminance(hex: string): number {
  const c = hexToRgb(hex)
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export function contrastRatio(a: string, b: string): number {
  const [x, y] = [relativeLuminance(a), relativeLuminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const rgba = (c: RGB, a: number) => `rgba(${c.map((v) => Math.round(v)).join(', ')}, ${a})`;

export interface ThemePalette {
  accent: string;
  hover: string;
  strong: string;
  deep: string;
  ink: string;
  /** canvas, surface, accent: the three swatches a theme card draws */
  swatches: [string, string, string];
  vars: Record<string, string>;
}

/** Every CSS custom property a theme sets. Black Ice's blacks and greys are shared by all. */
export function themePalette(def: AccentThemeDef): ThemePalette {
  const a = hexToRgb(def.accent);
  const s = hexToRgb(def.second ?? def.accent);
  const hover = def.steps?.hover ?? toHex(mix(s, WHITE, def.second ? 0.32 : 0.45));
  const strong = def.steps?.strong ?? toHex(saturate(mix(a, BLACK, 0.1), 0.25));
  const deep = def.steps?.deep ?? toHex(saturate(mix(s, BLACK, 0.42), 0.2));
  // dark text on accent fills: the darkest shade of the accent's own hue
  const ink = def.steps?.ink ?? toHex(mix(a, BLACK, 0.9));
  const line = def.steps?.line ? hexToRgb(def.steps.line) : mix(a, WHITE, 0.55);
  const glow = hexToRgb(hover);
  const vars: Record<string, string> = {
    '--accent': def.accent.toUpperCase(),
    '--accent-hover': hover,
    '--accent-strong': strong,
    '--accent-deep': deep,
    '--accent-ink': ink,
    '--accent-soft': rgba(a, 0.13),
    '--accent-2': (def.second ?? def.accent).toUpperCase(),
    '--border-subtle': rgba(line, 0.085),
    '--border-strong': rgba(line, 0.16),
    '--wave-played': def.accent.toUpperCase(),
    '--wave-idle': def.steps?.waveIdle ?? toHex(mix([10, 14, 21], a, 0.14)),
    '--shadow-stage': `0 40px 90px -30px rgba(0, 0, 0, 0.95), 0 0 0 1px ${rgba(line, 0.1)}`,
    '--ambient': rgba(hexToRgb(strong), 0.11),
    '--ambient-2': rgba(glow, 0.05),
    '--field-rgb': a.join(', '),
  };
  return { accent: def.accent.toUpperCase(), hover, strong, deep, ink, swatches: ['#000000', '#0A0E15', def.accent.toUpperCase()], vars };
}

/** Put a theme on an element (normally <html>), then flag it so observers repaint. */
export function applyThemeVars(el: HTMLElement, id: unknown): AccentThemeDef {
  const def = getAccentTheme(id);
  const { vars } = themePalette(def);
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
  el.setAttribute('data-theme', def.id);
  return def;
}
