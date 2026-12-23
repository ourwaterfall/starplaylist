/**
 * Cadence design tokens — "Black Ice".
 *
 * The single TypeScript source for the interface's colours, type, spacing, radii, elevation and
 * motion. `src/index.css` declares the same values as CSS custom properties (the app's components
 * read those); `src/theme/tokens.test.ts` keeps the two in step.
 *
 * Interface only: nothing here is ever read by the lyric-video renderer, so changing a token never
 * changes a rendered video (no glow, colour or font of the video comes from here).
 */

/** Layered near-black surfaces, darkest (the canvas) to the most raised. */
export const surfaces = {
  void: '#000000',
  canvas: '#000000',
  base: '#05070B',
  surface: '#0A0E15',
  surfaceHover: '#111722',
  raised: '#121925',
  input: '#06090E',
} as const;

/** The light-blue accent family. Glow is for interface chrome only. */
export const ice = {
  /** pale highlight, headings on dark, focus halos */
  ice: '#BFE6FF',
  /** the accent: primary buttons, the active choice, played waveform */
  sky: '#7CC8FF',
  /** deeper, more saturated blue for gradients and small marks */
  electric: '#4DB3FF',
  /** the darkest step, used at the bottom of gradients */
  deep: '#1E7FD0',
  /** dark text on light-blue fills (AA on every step above) */
  ink: '#02111C',
} as const;

export const text = {
  primary: '#F2F7FC',
  secondary: '#A9B7C8',
  muted: '#7F8C9D',
} as const;

export const status = {
  danger: '#FF6B7D',
  success: '#5BE3AE',
  warning: '#FFC56B',
} as const;

/** Hairlines are light-blue at a whisper, so edges read as light catching glass. */
export const lines = {
  subtle: 'rgba(170, 215, 255, 0.085)',
  strong: 'rgba(170, 215, 255, 0.16)',
} as const;

export const fonts = {
  /** refined display serif for page titles and the sign-in hero */
  display: "'Cadence UI Display', 'Instrument Serif', 'Times New Roman', serif",
  /** clean interface sans */
  ui: "'Cadence UI Sans', 'Geist', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  /** timecodes and numbers */
  mono: "'Cadence UI Mono', 'Geist Mono', 'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
} as const;

/** Fluid type scale: [min px, preferred vw expression, max px]. */
export const typeScale = {
  caption: 'clamp(0.6875rem, 0.66rem + 0.1vw, 0.75rem)',
  small: 'clamp(0.75rem, 0.73rem + 0.1vw, 0.8125rem)',
  body: 'clamp(0.8125rem, 0.79rem + 0.12vw, 0.875rem)',
  lead: 'clamp(0.9375rem, 0.9rem + 0.2vw, 1.0625rem)',
  title: 'clamp(1.125rem, 1.05rem + 0.35vw, 1.375rem)',
  page: 'clamp(2rem, 1.6rem + 1.9vw, 3.25rem)',
  display: 'clamp(2.5rem, 1.9rem + 3vw, 4.5rem)',
} as const;

/** 4px spacing scale. */
export const space = [0, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64] as const;

export const radii = {
  sm: '0.5rem',
  md: '0.75rem',
  lg: '0.875rem',
  xl: '1.125rem',
  '2xl': '1.375rem',
  '3xl': '1.75rem',
  pill: '999px',
} as const;

export const motion = {
  easeOut: 'cubic-bezier(0.22, 1, 0.36, 1)',
  easeSpring: 'cubic-bezier(0.32, 0.72, 0, 1)',
  fast: 140,
  base: 220,
  slow: 380,
  sheet: 460,
} as const;

/** Minimum touch target in px. */
export const TAP = 44;

/**
 * The ambient 3D field behind the app (src/components/ui/AmbientField.tsx). Kept tiny so phones
 * stay cool: a capped frame rate, few points, and it stops whenever the video plays or exports.
 */
export const ambient = {
  fpsCap: 30,
  colsPhone: 30,
  rowsPhone: 16,
  colsDesktop: 52,
  rowsDesktop: 22,
  /** device-pixel ratio cap for the canvas */
  maxDpr: 1.5,
} as const;

/**
 * The 3D ice star (src/components/ui/CrystalScene.tsx, WebGL): pixel-ratio caps and a ceiling on
 * the fragments drawn per frame, so a phone with a 3× screen still draws at most ~0.6 MP.
 */
export const crystal = {
  maxDprPhone: 1.75,
  maxDprDesktop: 1.5,
  maxPixels: 640_000,
} as const;

/** Spring curves for micro-interactions (CSS linear() approximations of a damped spring). */
export const springs = {
  /** quick, one small overshoot: presses, toggles, the nav puck */
  snappy: 'linear(0, 0.42 12%, 0.86 26%, 1.04 38%, 1.07 46%, 1.03 60%, 0.995 78%, 1)',
  /** softer, for panels and cards */
  soft: 'linear(0, 0.25 10%, 0.62 24%, 0.9 40%, 1.02 55%, 1.015 70%, 1)',
} as const;

/** Every CSS custom property the Black Ice theme sets, with its value (checked against index.css). */
export const blackIceCssVars: Record<string, string> = {
  '--bg-canvas': surfaces.canvas,
  '--bg-base': surfaces.base,
  '--bg-surface': surfaces.surface,
  '--bg-surface-hover': surfaces.surfaceHover,
  '--bg-surface-raised': surfaces.raised,
  '--bg-input': surfaces.input,
  '--border-subtle': lines.subtle,
  '--border-strong': lines.strong,
  '--text-primary': text.primary,
  '--text-secondary': text.secondary,
  '--text-muted': text.muted,
  '--accent': ice.sky,
  '--accent-hover': ice.ice,
  '--accent-strong': ice.electric,
  '--accent-deep': ice.deep,
  '--accent-ink': ice.ink,
  '--danger': status.danger,
  '--success': status.success,
  '--warning': status.warning,
};
