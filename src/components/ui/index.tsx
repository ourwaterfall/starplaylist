import React from 'react';
import { StarGlyph as StarGlyphImpl } from './StarGlyph';

export { AmbientField } from './AmbientField';
export { StarGlyph } from './StarGlyph';
export { CoverArt } from './CoverArt';
export { ProgressRing } from './ProgressRing';

import { reloadForFreshCode, resolveDefaultModule } from '../../utils/moduleLoad';

const StarGlyphLazyFallback: React.FC = () => <StarGlyphImpl className="crystal-fallback" />;

const CrystalFallbackView: React.FC<CrystalProps> = ({ variant = 'hero', className = '' }) => (
  <div className={`crystal-scene ${className}`} data-variant={variant} aria-hidden="true">
    <span className="crystal-halo" />
    <StarGlyphLazyFallback />
  </div>
);

const CrystalScene = React.lazy(() =>
  resolveDefaultModule<React.ComponentType<CrystalProps>>(
    () => import('./CrystalScene'),
    CrystalFallbackView,
    () => { reloadForFreshCode(); }
  )
);

class CrystalErrorBoundary extends React.Component<{ fallback: React.ReactNode; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export interface CrystalProps {
  variant?: 'hero' | 'badge';
  paused?: boolean;
  className?: string;
}

/**
 * The 3D ice star, loaded on demand (the WebGL code is its own chunk); the cut-glass SVG star
 * stands in while it loads and wherever WebGL is missing.
 */
export const Crystal: React.FC<CrystalProps> = ({ variant = 'hero', paused, className = '' }) => {
  const fallback = <CrystalFallbackView variant={variant} className={className} />;
  if (typeof window === 'undefined') return fallback;
  return (
    <CrystalErrorBoundary fallback={fallback}>
      <React.Suspense fallback={fallback}>
        <CrystalScene variant={variant} paused={paused} className={className} />
      </React.Suspense>
    </CrystalErrorBoundary>
  );
};

export interface BrandMarkProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const BRAND_SIZE: Record<NonNullable<BrandMarkProps['size']>, React.CSSProperties | undefined> = {
  sm: { width: '1.75rem', height: '1.75rem', borderRadius: '0.55rem' },
  md: undefined,
  lg: { width: '3.25rem', height: '3.25rem', borderRadius: '1rem' },
};

/**
 * Cadence brand mark: the cut-glass star in an ice prism tile. A light sweeps across it now and
 * then and it turns a little on hover (CSS only; still with reduced motion).
 */
export const BrandMark: React.FC<BrandMarkProps> = ({ size = 'md', className = '' }) => (
  <span aria-hidden="true" className={`ui-brand-mark ${className}`} style={BRAND_SIZE[size]}>
    <StarGlyphImpl tone="ink" className="ui-brand-star" />
    <span className="ui-brand-sheen" />
  </span>
);

export interface PillNavItem<T extends string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
}

export interface PillNavProps<T extends string> {
  label: string;
  value: T;
  onChange: (value: T) => void;
  items: Array<PillNavItem<T>>;
  className?: string;
}

/**
 * Primary navigation: a dark well with a raised, ice-rimmed puck that slides to the current page
 * (one element moved with transform + width, measured from the active button).
 */
export function PillNav<T extends string>({ label, value, onChange, items, className = '' }: PillNavProps<T>) {
  const navRef = React.useRef<HTMLElement | null>(null);
  const puckRef = React.useRef<HTMLSpanElement | null>(null);

  const place = React.useCallback(() => {
    const nav = navRef.current;
    const puck = puckRef.current;
    if (!nav || !puck) return;
    const active = nav.querySelector<HTMLElement>('button[aria-current="page"]');
    if (!active) {
      puck.style.opacity = '0';
      return;
    }
    puck.style.opacity = '1';
    puck.style.width = `${active.offsetWidth}px`;
    puck.style.transform = `translateX(${active.offsetLeft}px)`;
  }, []);

  React.useLayoutEffect(() => {
    place();
  }, [place, value, items.length]);

  React.useEffect(() => {
    const nav = navRef.current;
    if (!nav || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => place());
    ro.observe(nav);
    return () => ro.disconnect();
  }, [place]);

  return (
    <nav ref={navRef} aria-label={label} className={`app-nav ${className}`}>
      <span ref={puckRef} className="app-nav-puck" aria-hidden="true" />
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            aria-label={item.label}
            onClick={() => onChange(item.id)}
          >
            {item.icon}
            <span className="hidden sm:inline">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

export interface SegmentedOption<T extends string> {
  id: T;
  label: React.ReactNode;
  ariaLabel?: string;
}

export interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: Array<SegmentedOption<T>>;
  className?: string;
  itemClassName?: string;
}

/**
 * Segmented control (e.g. the aspect ratio picker): a recessed well with one sliding puck.
 */
export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  className = '',
  itemClassName = '',
}: SegmentedProps<T>) {
  const index = Math.max(0, options.findIndex((o) => o.id === value));
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`ui-seg ui-seg-ind ${className}`}
      style={{ '--seg-n': options.length, '--seg-i': index } as React.CSSProperties}
    >
      <span className="ui-seg-puck" aria-hidden="true" />
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={opt.ariaLabel}
            onClick={() => onChange(opt.id)}
            className={itemClassName}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
