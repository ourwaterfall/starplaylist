import React from 'react';

export interface BrandMarkProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const BRAND_SIZE_CLASSES: Record<NonNullable<BrandMarkProps['size']>, string> = {
  sm: 'w-7 h-7 rounded-lg',
  md: 'w-8 h-8 rounded-[10px]',
  lg: 'w-12 h-12 rounded-2xl',
};

const BAR_SIZE_CLASSES: Record<NonNullable<BrandMarkProps['size']>, string> = {
  sm: 'w-[2px]',
  md: 'w-[2.5px]',
  lg: 'w-[3px]',
};

/**
 * Cadence studio brand mark — rhythmic equalizer bars inside an accent badge.
 */
export const BrandMark: React.FC<BrandMarkProps> = ({ size = 'md', className = '' }) => {
  const barW = BAR_SIZE_CLASSES[size];
  const gap = size === 'lg' ? 'gap-[3px]' : 'gap-[2px]';
  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center shrink-0 bg-[linear-gradient(135deg,var(--accent),color-mix(in_srgb,var(--accent)_68%,#000))] text-[var(--accent-ink)] shadow-[0_6px_18px_color-mix(in_srgb,var(--accent)_32%,transparent)] ring-1 ring-white/15 ${BRAND_SIZE_CLASSES[size]} ${className}`}
    >
      <span className={`inline-flex items-center h-[52%] ${gap}`}>
        <span className={`${barW} h-[48%] rounded-full bg-current opacity-85`} />
        <span className={`${barW} h-[92%] rounded-full bg-current`} />
        <span className={`${barW} h-[66%] rounded-full bg-current opacity-90`} />
      </span>
    </span>
  );
};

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
 * Primary rounded pill navigation bar used in the Cadence studio header.
 */
export function PillNav<T extends string>({
  label,
  value,
  onChange,
  items,
  className = '',
}: PillNavProps<T>) {
  return (
    <nav
      aria-label={label}
      className={`inline-flex items-center gap-0.5 p-1 rounded-full bg-[color-mix(in_srgb,var(--bg-surface)_88%,transparent)] border border-[var(--border-subtle)] ${className}`}
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            aria-label={item.label}
            onClick={() => onChange(item.id)}
            className={`inline-flex items-center justify-center gap-2 min-h-[34px] px-2.5 sm:px-3.5 rounded-full text-[13px] font-medium whitespace-nowrap transition-colors shrink-0 ${
              active
                ? 'bg-[var(--bg-surface-raised)] text-[var(--text-primary)] shadow-[0_1px_2px_rgba(0,0,0,0.28)] ring-1 ring-[var(--border-strong)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[color-mix(in_srgb,var(--text-primary)_5%,transparent)]'
            }`}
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
 * Compact segmented control (e.g. aspect ratio picker in the studio toolbar).
 */
export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  className = '',
  itemClassName = '',
}: SegmentedProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] ${className}`}
    >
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
            className={`inline-flex items-center justify-center h-full px-3 rounded-[6px] text-xs font-medium transition-colors ${
              active
                ? 'bg-[var(--bg-surface-raised)] text-[var(--text-primary)] ring-1 ring-[var(--border-strong)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            } ${itemClassName}`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
