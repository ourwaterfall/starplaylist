import React from 'react';

export { AmbientField } from './AmbientField';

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
 * Cadence brand mark: three rising "sound" bars cut into an ice prism (light-blue glass tile).
 */
export const BrandMark: React.FC<BrandMarkProps> = ({ size = 'md', className = '' }) => (
  <span aria-hidden="true" className={`ui-brand-mark ${className}`} style={BRAND_SIZE[size]}>
    <svg viewBox="0 0 24 24" width="58%" height="58%" fill="none">
      <rect x="4.2" y="9" width="3" height="8" rx="1.5" fill="currentColor" opacity="0.72" />
      <rect x="10.5" y="4.5" width="3" height="15" rx="1.5" fill="currentColor" />
      <rect x="16.8" y="7" width="3" height="11.5" rx="1.5" fill="currentColor" opacity="0.86" />
    </svg>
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
