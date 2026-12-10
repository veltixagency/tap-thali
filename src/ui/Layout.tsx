import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';

export function Card({
  children,
  className = '',
  as: Tag = 'section',
}: {
  children: ReactNode;
  className?: string;
  as?: 'section' | 'div' | 'li';
}) {
  return (
    <Tag className={`rounded-2xl border border-line bg-surface p-4 shadow-card ${className}`}>
      {children}
    </Tag>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold text-ink">{title}</h1>
        {subtitle && <p className="mt-1 text-base text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

export interface TabItem {
  to: string;
  label: string;
  icon: ReactNode;
  end?: boolean;
}

/** Bottom tab bar on phones, left side bar on tablets/desktops. */
export function TabBar({ items, label }: { items: TabItem[]; label: string }) {
  return (
    <nav
      aria-label={label}
      className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:static md:w-56 md:shrink-0 md:border-t-0 md:border-r md:bg-transparent md:pb-0"
    >
      <ul className="grid grid-cols-4 md:flex md:flex-col md:gap-1 md:p-3">
        {items.map((item) => (
          <li
            key={item.to}
            className={
              item.to.endsWith('/history') || item.to.endsWith('/analytics')
                ? 'hidden md:block'
                : ''
            }
          >
            <NavLink
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-xs font-semibold md:min-h-11 md:flex-row md:justify-start md:gap-3 md:rounded-xl md:px-3 md:text-base ${
                  isActive ? 'text-primary md:bg-primary-soft' : 'text-muted hover:text-ink'
                }`
              }
            >
              <span aria-hidden className="text-xl leading-none md:text-lg">
                {item.icon}
              </span>
              <span>{item.label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
