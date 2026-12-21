/**
 * Shared UI primitives (the app's design system; styles in index.css under "Shared component
 * classes"). Buttons, icon buttons and segmented controls look and behave the same on every screen,
 * with 44 px touch targets on phones.
 */
import React from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

export const Button = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'md' | 'lg'; icon?: React.ReactNode }
>(function Button({ variant = 'secondary', size = 'md', icon, className = '', children, type = 'button', ...rest }, ref) {
  return (
    <button ref={ref} type={type} className={`ui-btn ui-btn-${variant} ${size === 'lg' ? 'ui-btn-lg' : ''} ${className}`} {...rest}>
      {icon}
      {children}
    </button>
  );
});

/** A square icon-only button; `label` is its accessible name and tooltip. */
export const IconButton = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; pressed?: boolean }
>(function IconButton({ label, pressed, className = '', children, type = 'button', ...rest }, ref) {
  return (
    <button ref={ref} type={type} aria-label={label} title={label} aria-pressed={pressed} className={`ui-icon-btn ${className}`} {...rest}>
      {children}
    </button>
  );
});

/** Segmented control (one choice of a few). `role` tablist for tabs, radiogroup for a setting. */
export function Segmented<T extends string>(p: {
  value: T;
  options: Array<{ id: T; label: React.ReactNode; icon?: React.ReactNode; ariaLabel?: string; controls?: string }>;
  onChange: (v: T) => void;
  label: string;
  kind?: 'tabs' | 'radio';
  className?: string;
  itemClassName?: string;
}) {
  const tabs = p.kind === 'tabs';
  const idx = Math.max(0, p.options.findIndex((o) => o.id === p.value));
  return (
    <div
      role={tabs ? 'tablist' : 'radiogroup'}
      aria-label={p.label}
      className={`ui-seg ui-seg-ind ${p.className ?? ''}`}
      style={{ '--seg-n': p.options.length, '--seg-i': idx } as React.CSSProperties}
    >
      <span className="ui-seg-puck" aria-hidden="true" />
      {p.options.map((o) => {
        const on = o.id === p.value;
        return (
          <button
            key={o.id}
            type="button"
            role={tabs ? 'tab' : 'radio'}
            aria-selected={tabs ? on : undefined}
            aria-checked={tabs ? undefined : on}
            aria-controls={o.controls}
            aria-label={o.ariaLabel}
            tabIndex={on ? 0 : -1}
            onClick={() => p.onChange(o.id)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
              e.preventDefault();
              const i = p.options.findIndex((x) => x.id === p.value);
              const n = p.options[(i + (e.key === 'ArrowRight' ? 1 : p.options.length - 1)) % p.options.length];
              p.onChange(n.id);
              (e.currentTarget.parentElement?.querySelectorAll('button')[p.options.indexOf(n)] as HTMLElement | undefined)?.focus();
            }}
            className={p.itemClassName}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Primary navigation as a pill group: a single raised "puck" glides under the current item
 * (measured, transform + width only). Items keep `aria-current="page"` for the active one.
 */
export function PillNav<T extends string>(p: {
  value: T;
  items: Array<{ id: T; label: string; icon?: React.ReactNode }>;
  onChange: (v: T) => void;
  label: string;
  className?: string;
}) {
  const ref = React.useRef<HTMLElement>(null);
  const puck = React.useRef<HTMLSpanElement>(null);
  const place = React.useCallback(() => {
    const nav = ref.current;
    const el = nav?.querySelector<HTMLElement>('button[aria-current="page"]');
    if (!nav || !puck.current) return;
    if (!el) {
      puck.current.style.opacity = '0';
      return;
    }
    puck.current.style.opacity = '1';
    puck.current.style.width = `${el.offsetWidth}px`;
    puck.current.style.transform = `translateX(${el.offsetLeft}px)`;
  }, []);
  React.useLayoutEffect(place, [p.value, place]);
  React.useEffect(() => {
    const nav = ref.current;
    if (!nav || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(place);
    ro.observe(nav);
    void document.fonts?.ready.then(place);
    return () => ro.disconnect();
  }, [place]);
  return (
    <nav ref={ref} aria-label={p.label} className={`app-nav ${p.className ?? ''}`}>
      <span ref={puck} className="app-nav-puck" aria-hidden="true" />
      {p.items.map((it) => {
        const active = it.id === p.value;
        return (
          <button
            key={it.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            aria-label={it.label}
            title={it.label}
            onClick={() => p.onChange(it.id)}
          >
            {it.icon}
            <span className="hidden sm:inline">{it.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

/** The Cadence mark: a lit accent tile with sound lines. */
export function BrandMark(p: { size?: 'sm' | 'lg' }) {
  const lg = p.size === 'lg';
  return (
    <span className="ui-brand-mark" style={lg ? { width: '2.75rem', height: '2.75rem', borderRadius: '0.85rem' } : undefined} aria-hidden="true">
      <svg viewBox="0 0 24 24" width={lg ? 22 : 15} height={lg ? 22 : 15} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
        <path d="M5 10v4M9.5 6.5v11M14 9v6M18.5 7.5v9" />
      </svg>
    </span>
  );
}
