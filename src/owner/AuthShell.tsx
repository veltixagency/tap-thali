import type { ReactNode } from 'react';

/**
 * Figma kit sign-in look: navy hero with fan-line decoration, white sheet with a
 * rounded top on phones; a centred card on tablets/desktops.
 */
export function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <main className="flex min-h-dvh flex-col bg-navy sm:items-center sm:justify-center sm:px-4 sm:py-10">
      <div className="relative overflow-hidden px-6 pb-10 pt-16 text-center text-on-navy sm:w-full sm:max-w-md sm:pt-4">
        <svg
          aria-hidden
          viewBox="0 0 200 200"
          className="pointer-events-none absolute -left-16 -top-16 h-52 w-52 opacity-10"
        >
          {Array.from({ length: 18 }, (_, i) => (
            <line
              key={i}
              x1="100"
              y1="100"
              x2={100 + 95 * Math.cos((i * Math.PI) / 18)}
              y2={100 + 95 * Math.sin((i * Math.PI) / 18)}
              stroke="white"
              strokeWidth="5"
            />
          ))}
        </svg>
        <svg
          aria-hidden
          viewBox="0 0 100 160"
          className="pointer-events-none absolute -right-6 top-6 h-40 w-24 opacity-20"
        >
          <path
            d="M90 0 C 40 40, 95 90, 20 160"
            stroke="white"
            strokeWidth="3"
            strokeDasharray="8 8"
            fill="none"
          />
        </svg>
        <h1 className="relative text-[30px] font-extrabold">{title}</h1>
        {subtitle && <p className="relative mt-2 text-base text-white/85">{subtitle}</p>}
      </div>
      <div className="flex-1 rounded-t-[28px] bg-surface px-6 pb-10 pt-8 sm:w-full sm:max-w-md sm:flex-none sm:rounded-[28px] sm:shadow-card">
        {children}
      </div>
    </main>
  );
}
