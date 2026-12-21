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
  return (
    <div role={tabs ? 'tablist' : 'radiogroup'} aria-label={p.label} className={`ui-seg ${p.className ?? ''}`}>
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
              (e.currentTarget.parentElement?.children[p.options.indexOf(n)] as HTMLElement | undefined)?.focus();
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
