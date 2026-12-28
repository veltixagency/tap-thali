import { useEffect, useRef } from 'react';
import { listenToMenu } from '../lib/customer';
import { t } from '../lib/strings';

/**
 * Keeps an open guest page in step with the owner: when a dish is sold out, a price
 * changes, or a table / the shop is switched off, the menu is loaded again by itself.
 * Phones wait a random moment first, so a full restaurant does not ask all at once.
 */
export function useMenuLive(liveId: string | undefined, reload: () => void) {
  const latest = useRef(reload);
  useEffect(() => {
    latest.current = reload;
  });
  useEffect(() => {
    if (!liveId) return;
    let timer = 0;
    const stop = listenToMenu(liveId, () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => latest.current(), 150 + Math.random() * 700);
    });
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [liveId]);
}

/** "Paneer Tikka just sold out. It is taken out of your cart." */
export function SoldOutNote({ names, onClose }: { names: string[]; onClose: () => void }) {
  if (names.length === 0) return null;
  return (
    <div
      role="status"
      data-testid="sold-out-note"
      className="flex items-start gap-2 rounded-2xl border border-danger/25 bg-danger-soft py-3 pl-4 pr-2"
    >
      <div className="min-w-0 flex-1">
        <p className="text-base font-extrabold text-danger">
          {names.join(', ')} {t.soldOutJust}
        </p>
        <p className="text-[15px] text-ink-2">{t.soldOutCart}</p>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label={t.close}
        className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-xl font-bold text-danger"
      >
        ×
      </button>
    </div>
  );
}
