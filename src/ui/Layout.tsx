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
      className={`rounded-3xl border border-line/70 bg-surface p-4 shadow-card md:p-5 ${className}`}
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
        `group flex min-h-16 flex-col items-center justify-center gap-1 px-1 text-xs font-bold transition-colors md:min-h-12 md:flex-row md:justify-start md:gap-3 md:rounded-2xl md:px-4 md:text-[15px] ${
          isActive
            ? 'text-ink md:bg-primary md:text-on-primary md:shadow-[0_8px_20px_-6px_rgb(255_178_30_/_0.55)]'
            : 'text-muted hover:text-ink md:hover:bg-surface-2'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <span
            className={`grid h-8 w-12 place-items-center rounded-full leading-none md:h-auto md:w-auto md:rounded-none md:bg-transparent ${
              isActive ? 'bg-primary text-on-primary' : ''
            }`}
          >
            {item.icon}
          </span>
          <span>{item.label}</span>
        </>
      )}
    </NavLink>
  );
}

/**
 * Phones: white bottom bar with rounded top and a round "+" in the middle.
 * Tablets/desktops: white side bar (logo on top, nav pills, a card at the bottom).
 */
export function TabBar({
  items,
  label,
  action,
  top,
  bottom,
}: {
  items: TabItem[];
  label: string;
  action?: TabAction;
  /** desktop side bar: shown above the links (logo) */
  top?: ReactNode;
  /** desktop side bar: shown under the links (promo / help card) */
  bottom?: ReactNode;
}) {
  const phone = items.filter((i) => i.mobile !== false);
  const half = Math.ceil(phone.length / 2);
  return (
    <nav
      aria-label={label}
      className="no-print fixed inset-x-0 bottom-0 z-40 rounded-t-3xl bg-surface pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_30px_rgb(18_18_35_/_0.08)] md:sticky md:top-0 md:flex md:h-dvh md:w-64 md:shrink-0 md:flex-col md:rounded-none md:pb-0 md:shadow-[1px_0_0_var(--line)]"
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
              className="grid h-14 w-14 -translate-y-2 place-items-center rounded-full bg-primary text-on-primary shadow-[0_10px_24px_-6px_rgb(255_178_30_/_0.7)]"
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
      {top && <div className="hidden px-6 pb-4 pt-7 md:block">{top}</div>}
      <ul className="hidden md:flex md:flex-col md:gap-1.5 md:px-4 md:py-2">
        {items.map((item) => (
          <li key={item.to}>
            <TabLink item={item} />
          </li>
        ))}
        {action && (
          <li className="mt-2">
            <button
              type="button"
              onClick={action.onClick}
              className="flex min-h-12 w-full items-center gap-3 rounded-2xl border-2 border-dashed border-line px-4 font-bold text-accent-text hover:bg-primary-soft"
            >
              {action.icon}
              <span>{action.label}</span>
            </button>
          </li>
        )}
      </ul>
      {bottom && <div className="mt-auto hidden p-4 md:block">{bottom}</div>}
    </nav>
  );
}
