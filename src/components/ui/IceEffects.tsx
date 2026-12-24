/**
 * The React Bits effects (src/components/reactbits, MIT) dressed in Cadence's ice blue, so every
 * one of them matches the app: colours come from the theme's accent tokens, they hold still with
 * reduced motion / data saver / a hidden tab, and touch screens (no hover) get the light moving on
 * its own. Interface only: never drawn into a video.
 *   - IceButton: the glass "specular" button, its lit edge follows the pointer.
 *   - IceCard: the brushed blue-steel reflective card (account card in Settings).
 *   - IceTunnel: the line-spiral tunnel (sign-in and loading backdrops). Loaded on demand.
 */
import React from 'react';
import SpecularButtonJs from '../reactbits/SpecularButton.jsx';
import ReflectiveCardJs from '../reactbits/ReflectiveCard.jsx';

// the React Bits sources are plain JS: their props are typed by IceButton / IceCard / IceTunnel below
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyProps = React.ComponentType<any>;
const SpecularButton = SpecularButtonJs as unknown as AnyProps;
const ReflectiveCard = ReflectiveCardJs as unknown as AnyProps;
const LineSpiral = React.lazy(() => import('../reactbits/LineSpiral.jsx').then((m) => ({ default: m.default as unknown as AnyProps })));

export interface IcePalette {
  ice: string;
  sky: string;
  electric: string;
  deep: string;
  ink: string;
}

const FALLBACK: IcePalette = { ice: '#BFE6FF', sky: '#7CC8FF', electric: '#4DB3FF', deep: '#1E7FD0', ink: '#F2F7FC' };

/** The theme's accent colours (read once per theme change). */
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
    };
  }, []);
  const [pal, setPal] = React.useState<IcePalette>(FALLBACK);
  React.useEffect(() => {
    setPal(read());
    if (typeof MutationObserver === 'undefined') return undefined;
    const mo = new MutationObserver(() => setPal(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    return () => mo.disconnect();
  }, [read]);
  return pal;
}

/** True when animation should stand still (reduced motion or data saver). */
export function useCalmMotion(): boolean {
  const [calm, setCalm] = React.useState(false);
  React.useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const saveData = !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    const upd = () => setCalm(!!mq?.matches || saveData);
    upd();
    mq?.addEventListener?.('change', upd);
    return () => mq?.removeEventListener?.('change', upd);
  }, []);
  return calm;
}

function useCoarsePointer(): boolean {
  const [coarse, setCoarse] = React.useState(false);
  React.useEffect(() => {
    const mq = window.matchMedia?.('(hover: none)');
    setCoarse(!!mq?.matches);
  }, []);
  return coarse;
}

export interface IceButtonProps {
  children: React.ReactNode;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  size?: 'sm' | 'md' | 'lg';
  /** 'solid' = a primary action (blue glass body); 'glass' = clear glass, lit edge only. */
  tone?: 'solid' | 'glass';
  className?: string;
  ariaLabel?: string;
  type?: 'button' | 'submit';
  testId?: string;
}

export const IceButton: React.FC<IceButtonProps> = ({ children, onClick, disabled, size = 'md', tone = 'solid', className = '', ariaLabel, type = 'button', testId }) => {
  const p = useIcePalette();
  const coarse = useCoarsePointer();
  const calm = useCalmMotion();
  const solid = tone === 'solid';
  return (
    <SpecularButton
      size={size}
      radius={999}
      tint={solid ? p.sky : p.ice}
      tintOpacity={solid ? 0.2 : 0.05}
      textColor={p.ink}
      lineColor={p.ice}
      baseColor={p.deep}
      intensity={1.15}
      idleIntensity={0.45}
      shineSize={14}
      shineFade={40}
      thickness={1.4}
      glow={1.2}
      followMouse
      proximity={220}
      autoAnimate={coarse && !calm}
      speed={0.5}
      disabled={disabled}
      onClick={onClick}
      type={type}
      aria-label={ariaLabel}
      data-testid={testId}
      className={`ice-button ice-button--${tone} ${className}`}
    >
      {children}
    </SpecularButton>
  );
};

export interface IceCardProps {
  name: string;
  role?: string;
  badge?: string;
  status?: string;
  idLabel?: string;
  idValue?: string;
  width?: number | string;
  height?: number | string;
  className?: string;
}

export const IceCard: React.FC<IceCardProps> = ({ name, role, badge = 'Verified', status = 'Synced', idLabel = 'Account', idValue, width = 320, height = 440, className = '' }) => {
  const p = useIcePalette();
  const calm = useCalmMotion();
  return (
    <ReflectiveCard
      name={name}
      role={role}
      badge={badge}
      status={status}
      statusColor={p.sky}
      idLabel={idLabel}
      idValue={idValue}
      theme="dark"
      tint={p.sky}
      metalness={1}
      roughness={0.32}
      blurStrength={6}
      grayscale={0}
      warp={0.6}
      shine={1.1}
      bevel={3}
      glare={0.55}
      enableTilt={!calm}
      tiltStrength={12}
      intro={!calm}
      width={width}
      height={height}
      radius={26}
      className={`ice-card ${className}`}
    />
  );
};

export interface IceTunnelProps {
  className?: string;
  /** hold still (e.g. a video is exporting) */
  paused?: boolean;
  opacity?: number;
  /** fade the edges into the page (0 - 1) */
  fade?: number;
  interactive?: boolean;
}

export const IceTunnel: React.FC<IceTunnelProps> = ({ className = '', paused = false, opacity = 0.85, fade = 0.55, interactive = true }) => {
  const p = useIcePalette();
  const calm = useCalmMotion();
  const [hidden, setHidden] = React.useState(false);
  React.useEffect(() => {
    const upd = () => setHidden(document.visibilityState !== 'visible');
    document.addEventListener('visibilitychange', upd);
    return () => document.removeEventListener('visibilitychange', upd);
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
          intro={!calm}
          mouseInteraction={interactive}
          clickBurst={interactive}
          paused={paused || calm || hidden}
          dpr={1.5}
        />
      </React.Suspense>
    </div>
  );
};
