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
    <Tag
      className={`rounded-3xl border border-line bg-surface p-4 shadow-card md:p-5 ${className}`}
    >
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
    <header className="mb-3 flex flex-wrap items-center justify-between gap-2 md:mb-4">
      <div className="min-w-0">
        <h1 className="text-xl font-extrabold text-ink md:text-2xl">{title}</h1>
        {subtitle && <p className="text-sm text-muted md:mt-1 md:text-base">{subtitle}</p>}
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
  /** false = only in the desktop side bar (keeps the phone bar to 4 tabs) */
  mobile?: boolean;
}

export interface TabAction {
  label: string;
  icon: ReactNode;
  onClick: () => void;
}

function TabLink({ item }: { item: TabItem }) {
  return (
    <NavLink
      to={item.to}
      end={item.end}
      className={({ isActive }) =>
        `flex min-h-16 flex-col items-center justify-center gap-1 px-1 text-xs font-bold md:min-h-12 md:flex-row md:justify-start md:gap-3 md:rounded-2xl md:px-4 md:text-base ${
          isActive ? 'text-accent-text md:bg-primary-soft' : 'text-muted hover:text-ink'
        }`
      }
    >
      <span className="leading-none">{item.icon}</span>
      <span>{item.label}</span>
    </NavLink>
  );
}

/**
 * Phones: white bottom bar with rounded top and a round "+" in the middle (Figma chef-app style).
 * Tablets/desktops: left side bar with the action as the first button.
 */
export function TabBar({
  items,
  label,
  action,
}: {
  items: TabItem[];
  label: string;
  action?: TabAction;
}) {
  const phone = items.filter((i) => i.mobile !== false);
  const half = Math.ceil(phone.length / 2);
  return (
    <nav
      aria-label={label}
      className="no-print fixed inset-x-0 bottom-0 z-40 rounded-t-3xl bg-surface pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_30px_rgb(18_18_35_/_0.08)] md:static md:w-60 md:shrink-0 md:rounded-none md:border-r md:border-line md:bg-transparent md:pb-0 md:shadow-none"
    >
      {/* phone */}
      <ul className={`grid items-center md:hidden ${action ? 'grid-cols-5' : 'grid-cols-4'}`}>
        {phone.slice(0, half).map((item) => (
          <li key={item.to}>
            <TabLink item={item} />
          </li>
        ))}
        {action && (
          <li className="flex justify-center">
            <button
              type="button"
              onClick={action.onClick}
              aria-label={action.label}
              className="grid h-14 w-14 -translate-y-1 place-items-center rounded-full border border-accent-ui bg-primary-soft text-accent-text shadow-card"
            >
              {action.icon}
            </button>
          </li>
        )}
        {phone.slice(half).map((item) => (
          <li key={item.to}>
            <TabLink item={item} />
          </li>
        ))}
      </ul>
      {/* tablet / desktop */}
      <ul className="hidden md:flex md:flex-col md:gap-1 md:p-3">
        {action && (
          <li className="mb-2">
            <button
              type="button"
              onClick={action.onClick}
              className="flex min-h-12 w-full items-center gap-3 rounded-2xl bg-primary px-4 font-bold text-on-primary hover:bg-primary-hover"
            >
              {action.icon}
              <span>{action.label}</span>
            </button>
          </li>
        )}
        {items.map((item) => (
          <li key={item.to}>
            <TabLink item={item} />
          </li>
        ))}
      </ul>
    </nav>
  );
}
