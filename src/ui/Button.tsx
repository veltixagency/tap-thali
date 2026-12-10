import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Spinner } from './Feedback';

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-primary text-on-primary hover:bg-primary-hover uppercase tracking-wide',
  secondary: 'bg-surface-2 text-ink hover:bg-line',
  danger: 'bg-danger text-white hover:opacity-90 uppercase tracking-wide',
  ghost: 'bg-transparent text-accent-text hover:bg-primary-soft',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  loading?: boolean;
  block?: boolean;
  icon?: ReactNode;
}

/** 44px minimum height so every button is easy to tap. */
export function Button({
  variant = 'primary',
  loading = false,
  block = false,
  icon,
  disabled,
  className = '',
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 text-[15px] font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${VARIANTS[variant]} ${block ? 'w-full' : ''} ${className}`}
      {...rest}
    >
      {loading ? <Spinner size={18} label="" /> : icon}
      <span>{children}</span>
    </button>
  );
}

/** Square icon button with a required accessible label. */
export function IconButton({
  label,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex h-11 w-11 items-center justify-center rounded-full bg-surface-2 text-ink hover:bg-line disabled:opacity-40 ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
