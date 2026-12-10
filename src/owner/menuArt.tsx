/**
 * Decorative drawings for the owner Menu page. All drawn in code (no image files),
 * all aria-hidden: they add looks only, never meaning.
 */

type Kind = 'all' | 'starters' | 'mains' | 'breads' | 'drinks' | 'desserts' | 'rice' | 'dish';

const WORDS: [Kind, RegExp][] = [
  ['drinks', /drink|beverage|juice|lassi|chai|tea|coffee|shake|soda|mocktail|cooler/i],
  ['desserts', /dessert|sweet|ice|cake|kulfi|mithai/i],
  ['breads', /bread|roti|naan|paratha|kulcha|tandoor/i],
  ['rice', /rice|biryani|pulao/i],
  ['starters', /starter|snack|tikka|kebab|chaat|appetizer|tandoori|fry/i],
  ['mains', /main|curry|thali|gravy|dal|sabzi/i],
];

function categoryKind(name: string): Kind {
  for (const [kind, re] of WORDS) if (re.test(name)) return kind;
  return 'dish';
}

/** A small line drawing that matches the category name (skewer, bowl, naan, glass…). */
export function CategoryIcon({
  name,
  all = false,
  size = 24,
}: {
  name: string;
  all?: boolean;
  size?: number;
}) {
  const kind: Kind = all ? 'all' : categoryKind(name);
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {kind === 'all' && (
        <>
          <rect x="4" y="3" width="16" height="18" rx="3" />
          <path d="M8 8h8M8 12h8M8 16h5" />
        </>
      )}
      {kind === 'starters' && (
        <>
          <path d="M4 20L20 4" />
          <rect x="6.5" y="12.5" width="5" height="5" rx="1.5" transform="rotate(-45 9 15)" />
          <rect x="10.5" y="8.5" width="5" height="5" rx="1.5" transform="rotate(-45 13 11)" />
          <rect x="14.5" y="4.5" width="4" height="4" rx="1.2" transform="rotate(-45 16.5 6.5)" />
        </>
      )}
      {kind === 'mains' && (
        <>
          <path d="M3 12h18a9 7 0 0 1-18 0z" />
          <path d="M8 19h8" />
          <path d="M9 8c-1-1.5 1-2.5 0-4M13 8c-1-1.5 1-2.5 0-4" />
        </>
      )}
      {kind === 'rice' && (
        <>
          <path d="M3 13h18a9 6.5 0 0 1-18 0z" />
          <path d="M6 13c1-4 4-6 6-6s5 2 6 6" />
          <path d="M10 10h.01M13 9h.01M15 11h.01M9 12h.01" strokeWidth={2.6} />
        </>
      )}
      {kind === 'breads' && (
        <>
          <path d="M4 15c-1-5 3-10 9-10 5 0 8 3 7 7-1 5-6 8-11 7-3-.5-4.5-2-5-4z" />
          <path d="M9 10h.01M13 9h.01M15 13h.01M10 14h.01" strokeWidth={2.8} />
        </>
      )}
      {kind === 'drinks' && (
        <>
          <path d="M6 7h12l-1.5 13a1.5 1.5 0 0 1-1.5 1.3H9a1.5 1.5 0 0 1-1.5-1.3z" />
          <path d="M14 7l2-5h3" />
          <path d="M7 12h10" />
        </>
      )}
      {kind === 'desserts' && (
        <>
          <path d="M8 11l4 11 4-11" />
          <path d="M7 11a5 5 0 0 1 10 0z" />
          <path d="M12 4v2" />
        </>
      )}
      {kind === 'dish' && (
        <>
          <path d="M3 18h18" />
          <path d="M5 18a7 7 0 0 1 14 0" />
          <path d="M12 9V7M10.5 7h3" />
        </>
      )}
    </svg>
  );
}

/** Faint doodles (chilli, leaf, spoon, star, dots) used behind each category card. */
export const MENU_DOODLES =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='170' height='170' fill='none' stroke='%23ffb21e' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' opacity='0.09'%3E%3Cpath d='M20 30c10-4 22 2 26 14-8-4-18-4-26 0 2-6 1-10 0-14zM18 28c-2-4-1-7 2-9'/%3E%3Cpath d='M112 24c12 0 20 8 20 20-12 0-20-8-20-20zM112 24l20 20'/%3E%3Cpath d='M40 112v34M34 112c0 8 12 8 12 0'/%3E%3Cpath d='M128 122l3 8 8 3-8 3-3 8-3-8-8-3 8-3z'/%3E%3Ccircle cx='86' cy='86' r='2'/%3E%3Ccircle cx='96' cy='80' r='2'/%3E%3Ccircle cx='92' cy='92' r='2'/%3E%3C/svg%3E\")";

/** Hero illustration: a menu board with a chef hat, a bowl of curry and a chilli. */
export function MenuArt() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 260 160"
      className="pointer-events-none absolute -bottom-3 right-3 hidden h-44 w-auto md:block lg:right-8"
    >
      {/* menu board */}
      <g transform="rotate(-6 70 80)">
        <rect
          x="26"
          y="20"
          width="92"
          height="126"
          rx="12"
          fill="#fff"
          stroke="#1b1b23"
          strokeWidth="2.5"
        />
        <rect x="40" y="34" width="64" height="12" rx="6" fill="#1b1b23" />
        <text
          x="72"
          y="43.5"
          textAnchor="middle"
          fontSize="9"
          fontWeight="800"
          fill="#ffd36e"
          letterSpacing="2"
        >
          MENU
        </text>
        {[60, 80, 100, 120].map((y, i) => (
          <g key={y}>
            <rect x="40" y={y} width={i % 2 ? 30 : 38} height="5" rx="2.5" fill="#c9c9d2" />
            <rect x="88" y={y} width="16" height="5" rx="2.5" fill="#ffb21e" />
          </g>
        ))}
      </g>
      {/* chef hat */}
      <g transform="translate(108 6)">
        <path
          d="M10 38c-9 0-12-12-4-16 0-10 13-13 18-6 5-7 18-4 18 6 8 4 5 16-4 16z"
          fill="#fff"
          stroke="#1b1b23"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        <rect
          x="10"
          y="38"
          width="28"
          height="10"
          rx="3"
          fill="#fff"
          stroke="#1b1b23"
          strokeWidth="2.5"
        />
      </g>
      {/* bowl of curry */}
      <ellipse cx="190" cy="146" rx="56" ry="8" fill="#1b1b23" opacity="0.1" />
      <path d="M140 104h100a50 40 0 0 1-100 0z" fill="#fff" stroke="#1b1b23" strokeWidth="2.5" />
      <ellipse
        cx="190"
        cy="104"
        rx="50"
        ry="10"
        fill="#f25c54"
        stroke="#1b1b23"
        strokeWidth="2.5"
      />
      <path
        d="M172 100l6 4M196 98l-3 6M210 102l5-2"
        stroke="#4caf50"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
      <path
        d="M176 88c-5-6 5-10 0-18M200 88c-5-6 5-10 0-18"
        stroke="#fff"
        strokeWidth="3.5"
        strokeLinecap="round"
        fill="none"
      />
      {/* chilli */}
      <path
        d="M226 58c10 2 16 14 10 26-2-10-10-16-20-18 2-4 6-8 10-8z"
        fill="#f25c54"
        stroke="#1b1b23"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M226 58c0-5 3-8 7-9"
        stroke="#2e7d32"
        strokeWidth="3"
        strokeLinecap="round"
        fill="none"
      />
      {/* sparkles */}
      <path d="M150 30l2.5 6.5 6.5 2.5-6.5 2.5-2.5 6.5-2.5-6.5-6.5-2.5 6.5-2.5z" fill="#fff" />
      <path d="M244 112l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#fff" />
    </svg>
  );
}
