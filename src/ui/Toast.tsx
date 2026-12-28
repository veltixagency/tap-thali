import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

type ToastTone = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
  action?: { label: string; onClick: () => void };
  /** How many times the same message arrived in a row (shown as ×N). */
  count: number;
}
interface ToastApi {
  show: (message: string, tone?: ToastTone, action?: ToastItem['action']) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

/** Quick and quiet for normal saves; errors and undo stay long enough to act on. */
const DURATION_MS = { quick: 2000, long: 6000 };

/**
 * One small pill at the bottom of the screen, one at a time.
 * - The same message again (fast clicks) updates the pill and shows ×N, it never stacks.
 * - Clicks pass through it, so buttons under it keep working.
 * - It does not pause on hover; it hides on its own.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [item, setItem] = useState<ToastItem | null>(null);
  const nextId = useRef(1);
  const timer = useRef<number | undefined>(undefined);

  const dismiss = useCallback(() => {
    window.clearTimeout(timer.current);
    setItem(null);
  }, []);

  const show = useCallback<ToastApi['show']>((message, tone = 'success', action) => {
    window.clearTimeout(timer.current);
    setItem((prev) => {
      if (prev && !action && !prev.action && prev.message === message && prev.tone === tone)
        return { ...prev, count: prev.count + 1 };
      return { id: nextId.current++, message, tone, action, count: 1 };
    });
    const ms = action || tone === 'error' ? DURATION_MS.long : DURATION_MS.quick;
    timer.current = window.setTimeout(() => setItem(null), ms);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const api = useMemo(() => ({ show }), [show]);
  const isError = item?.tone === 'error';

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        role="status"
        className="pointer-events-none fixed inset-x-0 bottom-28 z-[60] flex justify-center px-4"
      >
        {item && (
          <div
            key={item.id}
            className={`inline-flex max-w-[min(100%,26rem)] items-center gap-2.5 rounded-full py-1.5 pl-1.5 shadow-[0_8px_24px_rgba(17,18,29,0.18)] backdrop-blur-md ${
              item.action ? 'pr-1.5' : 'pr-4'
            } ${isError ? 'border border-[#F3C7C2] bg-white' : 'bg-[#151620]/[0.92]'}`}
          >
            <span
              aria-hidden="true"
              className={`grid size-[30px] flex-none place-items-center rounded-full ${
                isError ? 'bg-[#D92D20]' : item.tone === 'info' ? 'bg-[#3B82F6]' : 'bg-[#16A34A]'
              }`}
            >
              {isError ? (
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#FFFFFF"
                  strokeWidth="3"
                  strokeLinecap="round"
                >
                  <path d="M12 7v6M12 17h.01" />
                </svg>
              ) : item.tone === 'info' ? (
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#FFFFFF"
                  strokeWidth="3"
                  strokeLinecap="round"
                >
                  <path d="M12 11v6M12 7h.01" />
                </svg>
              ) : (
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#FFFFFF"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              )}
            </span>
            <span
              className={`truncate text-sm font-bold ${isError ? 'text-[#A61B10]' : 'text-white'}`}
            >
              {item.message}
            </span>
            {item.count > 1 && (
              <span className="flex-none rounded-full bg-[#FFB21E] px-2 py-0.5 text-xs font-extrabold text-[#11121D]">
                ×{item.count}
              </span>
            )}
            {item.action && (
              <button
                type="button"
                className={`pointer-events-auto min-h-9 flex-none rounded-full px-3.5 text-[13px] font-extrabold ${
                  isError
                    ? 'bg-[#FDE7E4] text-[#A61B10]'
                    : 'bg-white/15 text-white hover:bg-white/25'
                }`}
                onClick={() => {
                  item.action?.onClick();
                  dismiss();
                }}
              >
                {item.action.label}
              </button>
            )}
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
