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

/**
 * Overflow menu: a trigger button and a small popover of actions. Closes on outside tap, Escape,
 * or after an item runs. Items are plain buttons (`.ui-menu-item`), so every action stays a real,
 * labelled control.
 */
export function OverflowMenu(p: {
  label: string;
  icon: React.ReactNode;
  className?: string;
  align?: 'left' | 'right';
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const menuId = React.useId();
  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const close = React.useCallback(() => setOpen(false), []);
  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        aria-label={p.label}
        title={p.label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
        className={`ui-icon-btn ${open ? '!bg-[var(--bg-surface-hover)] !text-[var(--text-primary)]' : ''} ${p.className ?? ''}`}
      >
        {p.icon}
      </button>
      {open && (
        <div id={menuId} role="menu" aria-label={p.label} className={`ui-menu top-[calc(100%+6px)] ${p.align === 'left' ? 'left-0' : 'right-0'}`}>
          {p.children(close)}
        </div>
      )}
    </div>
  );
}

/** Page header: big title, one-line description, optional actions on the right. */
export function PageHeader(p: { title: string; subtitle?: React.ReactNode; actions?: React.ReactNode; className?: string; as?: 'h1' | 'h2' }) {
  const H = p.as ?? 'h1';
  return (
    <header className={`page-head ${p.className ?? ''}`}>
      <div className="min-w-0">
        <H>{p.title}</H>
        {p.subtitle && <p>{p.subtitle}</p>}
      </div>
      {p.actions && <div className="flex items-center gap-2 flex-wrap">{p.actions}</div>}
    </header>
  );
}

/** Empty state: an icon tile, a title, a line of help and an optional action. */
export function EmptyState(p: { icon: React.ReactNode; title: string; text?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={`ui-empty ${p.className ?? ''}`}>
      <span className="ui-empty-icon" aria-hidden="true">
        {p.icon}
      </span>
      <p className="text-base font-semibold text-[var(--text-primary)]">{p.title}</p>
      {p.text && <p className="text-sm leading-relaxed text-[var(--text-secondary)] max-w-xs">{p.text}</p>}
      {p.action && <div className="pt-1">{p.action}</div>}
    </div>
  );
}
