import { useEffect, useState, type ReactNode } from "react";
import { formatRupees } from "../lib/format";
import type { PendingOrder } from "../lib/live";
import { t } from "../lib/strings";
import { Button, ConfirmDialog, Input, Modal } from "../ui";

/** Small drawing for the popup header: an order ticket and a ringing service bell. */
function PopupArt() {
  return (
    <svg viewBox="0 0 120 92" className="guest-float h-24 w-auto">
      <g transform="rotate(-8 36 46)">
        <path
          d="M14 10h40v66l-5-4-5 4-5-4-5 4-5-4-5 4-5-4-5 4z"
          fill="#fff"
          stroke="#1b1b23"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <rect x="21" y="18" width="26" height="5" rx="2.5" fill="#1b1b23" />
        <rect x="21" y="30" width="20" height="3.5" rx="1.75" fill="#c9c9d2" />
        <rect x="21" y="38" width="24" height="3.5" rx="1.75" fill="#c9c9d2" />
        <rect x="21" y="46" width="16" height="3.5" rx="1.75" fill="#c9c9d2" />
        <rect x="21" y="56" width="26" height="9" rx="4.5" fill="#1e7a44" />
      </g>
      <ellipse cx="88" cy="86" rx="26" ry="4" fill="#1b1b23" opacity="0.12" />
      <rect x="64" y="76" width="48" height="6" rx="3" fill="#1b1b23" />
      <path
        d="M68 76a20 20 0 0 1 40 0z"
        fill="#ffd36e"
        stroke="#1b1b23"
        strokeWidth="2.2"
      />
      <circle cx="88" cy="53" r="3.5" fill="#1b1b23" />
      <path
        d="M66 44l-6-6M110 44l6-6M88 38v-9"
        stroke="#fff"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path d="M100 14l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#fff" />
    </svg>
  );
}

function Pill({
  children,
  tone = "white",
}: {
  children: ReactNode;
  tone?: "white" | "dark" | "warn";
}) {
  const cls =
    tone === "dark"
      ? "bg-[#1b1b23] text-white"
      : tone === "warn"
        ? "bg-[#fde8e8] text-[#a3251d]"
        : "bg-white/85 text-[#1b1b23]";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-extrabold shadow-sm ${cls}`}
    >
      {children}
    </span>
  );
}

function Glyph({ d }: { d: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={d} />
    </svg>
  );
}

function minutesSince(iso: string, now: number) {
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
}

/**
 * The "new order" popup. Shows one waiting order at a time (oldest first).
 * Owner can untick items that ran out, accept, reject with a reason, or block the phone.
 */
export function OrderPopup({
  order,
  position,
  total,
  onAccept,
  onReject,
  onBlock,
  onClose,
  startRejecting = false,
}: {
  startRejecting?: boolean;
  order: PendingOrder;
  position: number;
  total: number;
  onAccept: (removeItemIds: string[]) => void;
  onReject: (reason: string) => void;
  onBlock: () => void;
  onClose: () => void;
}) {
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [rejecting, setRejecting] = useState(startRejecting);
  const [reason, setReason] = useState("");
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const keep = order.items.filter((i) => !removed.has(i.id));
  const total2 = keep.reduce((s, i) => s + i.line_total, 0);
  const geo =
    order.geo_status === "inside"
      ? { tone: "success" as const, text: t.locationInside }
      : order.geo_status === "far"
        ? {
            tone: "danger" as const,
            text: `${t.locationFar}${order.geo_distance_m !== null ? ` · ${(order.geo_distance_m / 1000).toFixed(1)} km` : ""}`,
          }
        : { tone: "neutral" as const, text: t.locationUnknown };

  const title = `${t.newOrder} · ${t.table} ${order.table_number}${order.table_label ? ` (${order.table_label})` : ""}`;

  return (
    <>
      <Modal
        open={!confirmBlock}
        onClose={onClose}
        title={title}
        hero={{
          art: <PopupArt />,
          below: (
            <div className="flex flex-wrap items-center gap-1.5">
              <Pill tone="dark">
                {t.round} {order.round_no}
              </Pill>
              {total > 1 && (
                <Pill>
                  {position} {t.orderOf} {total}
                </Pill>
              )}
              <Pill
                tone={
                  minutesSince(order.placed_at, now) >= 5 ? "warn" : "white"
                }
              >
                <Glyph d="M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z" />
                {t.waitingFor} {minutesSince(order.placed_at, now)} {t.minutes}
              </Pill>
            </div>
          ),
        }}
        footer={
          rejecting ? (
            <>
              <Button
                variant="secondary"
                block
                onClick={() =>
                  startRejecting ? onClose() : setRejecting(false)
                }
              >
                {t.back}
              </Button>
              <Button
                variant="danger"
                block
                disabled={reason.trim().length < 2}
                onClick={() => onReject(reason.trim())}
              >
                {t.rejectSend}
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="secondary"
                block
                onClick={() => setRejecting(true)}
              >
                {t.reject}
              </Button>
              <Button
                block
                onClick={() => onAccept([...removed])}
                disabled={keep.length === 0}
              >
                {t.accept}
              </Button>
            </>
          )
        }
      >
        <div className="flex flex-col gap-4">
          {rejecting ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap gap-2">
                {t.rejectReasons.split("|").map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setReason(r)}
                    aria-pressed={reason === r}
                    className={`min-h-11 rounded-full px-4 text-sm font-bold ${reason === r ? "bg-navy text-on-navy" : "bg-surface-2 text-ink"}`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <Input
                label={t.rejectReason}
                value={reason}
                maxLength={200}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
          ) : (
            <>
              <fieldset>
                <legend className="mb-2.5 text-sm font-semibold text-muted">
                  {t.untickHelp}
                </legend>
                <ul className="flex flex-col gap-2">
                  {order.items.map((i) => {
                    const on = !removed.has(i.id);
                    return (
                      <li key={i.id}>
                        <label
                          className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl border px-3 py-2.5 shadow-sm transition ${
                            on
                              ? "border-[#ffb21e]/60 bg-linear-to-r from-primary-soft/70 to-surface"
                              : "border-dashed border-line bg-surface-2 opacity-60"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() =>
                              setRemoved((s) => {
                                const n = new Set(s);
                                if (n.has(i.id)) n.delete(i.id);
                                else n.add(i.id);
                                return n;
                              })
                            }
                            className="h-5 w-5 shrink-0 accent-[var(--accent-ui)]"
                          />
                          <span className="flex-1">
                            <span
                              className={`block text-base font-bold ${on ? "" : "line-through"}`}
                            >
                              {i.qty} × {i.name}
                            </span>
                            {i.modifiers.length > 0 && (
                              <span className="block text-sm text-muted">
                                + {i.modifiers.map((m) => m.name).join(", ")}
                              </span>
                            )}
                          </span>
                          <span className="rounded-full bg-surface px-2.5 py-0.5 text-sm font-extrabold tabular-nums shadow-sm">
                            {formatRupees(i.line_total)}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
              <p className="flex items-center justify-between rounded-2xl border-2 border-dashed border-[#ffb21e]/60 px-4 py-3 text-lg font-extrabold">
                <span>{t.subtotal}</span>
                <span className="tabular-nums text-accent-text">
                  {formatRupees(total2)}
                </span>
              </p>
              {(order.customer_name || order.note) && (
                <div className="flex flex-col gap-1 rounded-2xl border border-line/70 bg-surface p-3 text-base shadow-sm">
                  {order.customer_name && (
                    <p>
                      <span className="font-bold">{t.customerLabel}:</span>{" "}
                      {order.customer_name}
                    </p>
                  )}
                  {order.note && (
                    <p data-testid="order-note">
                      <span className="font-bold">{t.noteFromCustomer}:</span>{" "}
                      {order.note}
                    </p>
                  )}
                </div>
              )}
              <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                <div className="flex flex-col gap-1 rounded-2xl bg-surface-2/80 p-2.5">
                  <dt className="flex items-center gap-1 font-bold text-muted">
                    <Glyph d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />
                    {t.location}
                  </dt>
                  <dd
                    className={`text-sm font-extrabold leading-tight ${
                      geo.tone === "success"
                        ? "text-success"
                        : geo.tone === "danger"
                          ? "text-danger"
                          : "text-ink-2"
                    }`}
                  >
                    {geo.text}
                  </dd>
                </div>
                <div className="flex flex-col gap-1 rounded-2xl bg-surface-2/80 p-2.5">
                  <dt className="flex items-center gap-1 font-bold text-muted">
                    <Glyph d="M8 2h8a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM11 18h2" />
                    {t.phonesAtTable}
                  </dt>
                  <dd className="text-base font-extrabold">
                    {order.device_count}
                  </dd>
                </div>
                <div
                  className={`col-span-2 flex flex-col gap-1 rounded-2xl p-2.5 sm:col-span-1 ${order.device_orders_today >= 8 ? "bg-warning-soft" : "bg-surface-2/80"}`}
                >
                  <dt className="flex items-center gap-1 font-bold text-muted">
                    <Glyph d="M4 19V5M4 19h16M8 15v-4M12 15V8M16 15v-6" />
                    {t.ordersToday}
                  </dt>
                  <dd className="text-base font-extrabold">
                    {order.device_orders_today}
                  </dd>
                </div>
              </dl>
              <button
                type="button"
                onClick={() => setConfirmBlock(true)}
                className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-xl px-2 text-sm font-bold text-danger underline underline-offset-4"
              >
                <Glyph d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM5.6 5.6l12.8 12.8" />
                {t.blockDevice}
              </button>
            </>
          )}
        </div>
      </Modal>
      <ConfirmDialog
        open={confirmBlock}
        title={t.blockTitle}
        body={t.blockBody}
        confirmLabel={t.blockDevice}
        danger
        onCancel={() => setConfirmBlock(false)}
        onConfirm={() => {
          setConfirmBlock(false);
          onBlock();
        }}
      />
    </>
  );
}
