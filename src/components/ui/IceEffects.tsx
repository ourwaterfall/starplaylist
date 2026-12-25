/**
 * The React Bits effects (src/components/reactbits, MIT) dressed in Cadence's ice blue, so every
 * one of them matches the app: colours come from the theme's accent tokens, they hold still with
 * reduced motion / data saver / a hidden tab. Interface only: never drawn into a video.
 *   - IceStarButton (StarBorder): a button with a star of light running round its border.
 *   - IceElectricStar (ElectricLogo): the brand star traced in crackling electric blue.
 *   - IceTechText (TechText): a word drawn with dashed blueprint guides that react to touch.
 *   - IceTunnel (LineSpiral): the line tunnel behind the sign-in and loading screens.
 * The WebGL ones load on demand (their own chunks).
 */
import React from 'react';
import StarBorderJs from '../reactbits/StarBorder.jsx';
import { StarGlyph } from './StarGlyph';
import { isCalmMotion, onMotionChange } from '../../utils/motionPref';

// the React Bits sources are plain JS: their props are typed by the wrappers below
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyProps = React.ComponentType<any>;
const StarBorder = StarBorderJs as unknown as AnyProps;
const lazyJs = (load: () => Promise<{ default: unknown }>) => React.lazy(() => load().then((m) => ({ default: m.default as AnyProps })));
const LineSpiral = lazyJs(() => import('../reactbits/LineSpiral.jsx'));
const ElectricLogo = lazyJs(() => import('../reactbits/ElectricLogo.jsx'));
const TechText = lazyJs(() => import('../reactbits/TechText.jsx'));

export interface IcePalette {
  ice: string;
  sky: string;
  electric: string;
  deep: string;
  ink: string;
  surface: string;
}

const FALLBACK: IcePalette = { ice: '#BFE6FF', sky: '#7CC8FF', electric: '#4DB3FF', deep: '#1E7FD0', ink: '#F2F7FC', surface: '#0A0E15' };

/** The theme's accent colours (re-read when the theme changes). */
export function useIcePalette(): IcePalette {
  const read = React.useCallback((): IcePalette => {
    if (typeof window === 'undefined' || typeof getComputedStyle === 'undefined') return FALLBACK;
    const cs = getComputedStyle(document.documentElement);
    const v = (n: string, d: string) => cs.getPropertyValue(n).trim() || d;
    return {
      ice: v('--accent-hover', FALLBACK.ice),
      sky: v('--accent', FALLBACK.sky),
      electric: v('--accent-strong', FALLBACK.electric),
      deep: v('--accent-deep', FALLBACK.deep),
      ink: v('--text-primary', FALLBACK.ink),
      surface: v('--bg-surface', FALLBACK.surface),
    };
  }, []);
  const [pal, setPal] = React.useState<IcePalette>(read);
  React.useEffect(() => {
    // keep the same object while the colours are the same: <html>'s class also changes for things
    // that are not the theme (e.g. a screen change), and a new palette object re-rendered every
    // WebGL effect that reads it
    const upd = () =>
      setPal((prev) => {
        const next = read();
        return (Object.keys(next) as (keyof IcePalette)[]).every((k) => next[k] === prev[k]) ? prev : next;
      });
    upd();
    if (typeof MutationObserver === 'undefined') return undefined;
    const mo = new MutationObserver(upd);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    return () => mo.disconnect();
  }, [read]);
  return pal;
}

/** True when animation should stand still: calm motion (src/utils/motionPref.ts: phones, tablets,
 *  embedded previews, Settings → Reduce motion, the device's reduced-motion setting) or data saver.
 *  Read synchronously on the first render, so nothing starts moving and then stops. */
function readCalm(): boolean {
  if (typeof window === 'undefined') return false;
  const saveData = !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  return isCalmMotion() || saveData;
}
export function useCalmMotion(): boolean {
  const [calm, setCalm] = React.useState(readCalm);
  React.useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const upd = () => setCalm(readCalm());
    upd();
    mq?.addEventListener?.('change', upd);
    const off = onMotionChange(upd);
    return () => {
      mq?.removeEventListener?.('change', upd);
      off();
    };
  }, []);
  return calm;
}

function usePageHidden(): boolean {
  const [hidden, setHidden] = React.useState(false);
  React.useEffect(() => {
    const upd = () => setHidden(document.visibilityState !== 'visible');
    document.addEventListener('visibilitychange', upd);
    return () => document.removeEventListener('visibilitychange', upd);
  }, []);
  return hidden;
}

// ---- IceStarButton ----------------------------------------------------------------------------

export interface IceStarButtonProps {
  children: React.ReactNode;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  /** 'solid' = a primary action (deep blue body, two stars); 'quiet' = surface body, one star. */
  tone?: 'solid' | 'quiet';
  className?: string;
  ariaLabel?: string;
  type?: 'button' | 'submit';
  testId?: string;
}

export const IceStarButton: React.FC<IceStarButtonProps> = ({ children, onClick, disabled, tone = 'solid', className = '', ariaLabel, type = 'button', testId }) => {
  const p = useIcePalette();
  const calm = useCalmMotion();
  const solid = tone === 'solid';
  return (
    <StarBorder
      as="button"
      type={type}
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      data-testid={testId}
      className={`ice-star-button ice-star-button--${tone} ${className}`}
      color={p.ice}
      trailColor={p.sky}
      duration={solid ? 3.6 : 5}
      thickness={1.25}
      radius={999}
      trailLength={0.34}
      stars={solid ? 2 : 1}
      glow={solid ? 0.8 : 0.55}
      sparkle={solid && !calm}
      hover="lap"
      clickPulse
      theme="dark"
      backgroundColor={solid ? `color-mix(in srgb, ${p.deep} 34%, ${p.surface})` : p.surface}
      textColor={p.ink}
      borderColor={`color-mix(in srgb, ${p.sky} 26%, transparent)`}
    >
      {children}
    </StarBorder>
  );
};

// ---- IceElectricStar ---------------------------------------------------------------------------

/** The brand star (same proportions as StarGlyph), white on clear, for the electric trace. */
export const BRAND_STAR_SVG = (() => {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? 30 : 13.2;
    pts.push(`${(32 + Math.cos(a) * r).toFixed(2)},${(33 + Math.sin(a) * r).toFixed(2)}`);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><polygon points="${pts.join(' ')}" fill="#fff" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
})();

export interface IceElectricStarProps {
  className?: string;
  /** 0 = outline only, 1 = the star filled with light */
  fill?: number;
  intensity?: number;
  interactive?: boolean;
}

export const IceElectricStar: React.FC<IceElectricStarProps> = ({ className = '', fill = 0.08, intensity = 1, interactive = true }) => {
  const p = useIcePalette();
  const calm = useCalmMotion();
  return (
    <div className={`ice-electric ${className}`} aria-hidden="true">
      <StarGlyph className="ice-electric-underlay" />
      <React.Suspense fallback={null}>
        <ElectricLogo
          src={BRAND_STAR_SVG}
          color={p.ice}
          glowColor={p.electric}
          scale={0.74}
          intensity={intensity}
          glow={1.1}
          thickness={1.4}
          strands={4}
          bend={0.55}
          crackle={1.4}
          arcs={1}
          flicker={calm ? 0 : 0.5}
          fill={fill}
          speed={calm ? 0.4 : 2.2}
          interactive={interactive && !calm}
          cursorIntensity={0.8}
          cursorRadius={90}
          theme="dark"
        />
      </React.Suspense>
    </div>
  );
};

// ---- IceTechText -------------------------------------------------------------------------------

export interface IceTechTextProps {
  text: string;
  className?: string;
  /** px at the canvas' own size */
  fontSize?: number;
  align?: 'left' | 'center' | 'right';
  /** blueprint labels (letter metrics) next to the guides */
  labels?: boolean;
}

export const IceTechText: React.FC<IceTechTextProps> = ({ text, className = '', fontSize = 96, align = 'left', labels = false }) => {
  const p = useIcePalette();
  const calm = useCalmMotion();
  return (
    <div className={`ice-tech-text ${className}`} role="img" aria-label={text}>
      <React.Suspense fallback={<span className="ice-tech-text-fallback">{text}</span>}>
        <TechText
          text={text}
          fontFamily="'Cadence UI Display', 'Instrument Serif', serif"
          fontWeight={400}
          fontSize={fontSize}
          letterSpacing={-0.02}
          color={p.ink}
          accentColor={p.sky}
          align={align}
          reach={150}
          softness={0.72}
          dashLength={4}
          dashGap={3}
          strokeWidth={1.1}
          lineStyle="dashed"
          reveal="letter"
          specks={0}
          selection={false}
          labels={labels}
          draggable={!calm}
          bounce={0.35}
          sweep={false}
          speed={1}
          clickKick={!calm}
          intro="none"
          introDuration={0}
        />
      </React.Suspense>
    </div>
  );
};

// ---- IceTunnel ---------------------------------------------------------------------------------

export interface IceTunnelProps {
  className?: string;
  /** hold still (e.g. a video is exporting) */
  paused?: boolean;
  opacity?: number;
  /** fade the edges into the page (0 - 1) */
  fade?: number;
  interactive?: boolean;
}

// The tunnel's fade-in intro plays once per visit: it is unmounted while the studio is open (it is
// paused there anyway), and replaying the intro on every return to Projects read as a flash.
let tunnelIntroPlayed = false;

export const IceTunnel: React.FC<IceTunnelProps> = ({ className = '', paused = false, opacity = 0.85, fade = 0.55, interactive = true }) => {
  const p = useIcePalette();
  const calm = useCalmMotion();
  const hidden = usePageHidden();
  const [intro] = React.useState(() => !tunnelIntroPlayed && !readCalm());
  React.useEffect(() => {
    tunnelIntroPlayed = true;
  }, []);
  return (
    <div className={`ice-tunnel ${className}`} aria-hidden="true">
      <React.Suspense fallback={null}>
        <LineSpiral
          colors={[p.ink, p.ice, p.sky, p.deep]}
          lines={5}
          layers={3}
          twist={1}
          speed={0.6}
          spin={0.16}
          streaks={0.7}
          glow={0.7}
          blur={0.35}
          fade={fade}
          opacity={opacity}
          intro={intro}
          mouseInteraction={interactive}
          clickBurst={interactive}
          paused={paused || calm || hidden}
          // a still tunnel on a phone / tablet: 1x pixels (it sits under glass and a fade; the
          // full-screen buffer at 1.5x cost ~2.25x the GPU memory for no visible gain)
          dpr={calm ? 1 : 1.5}
        />
      </React.Suspense>
    </div>
  );
};
