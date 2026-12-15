import { formatRupees } from '../lib/format';
import { halfRate, splitGst } from '../lib/gst';
import { t } from '../lib/strings';

/**
 * CGST + SGST lines for a GST amount the DATABASE already worked out.
 * Shows nothing when there is no GST.
 */
export function GstLines({
  tax,
  rate,
  className = 'text-[15px]',
}: {
  tax: number;
  rate: number;
  className?: string;
}) {
  if (!(tax > 0)) return null;
  const { cgst, sgst } = splitGst(tax);
  const half = rate > 0 ? ` @ ${halfRate(rate)}%` : '';
  return (
    <>
      <p className={`flex justify-between text-ink-2 ${className}`}>
        <span>
          {t.cgst}
          {half}
        </span>
        <span className="tabular-nums">{formatRupees(cgst)}</span>
      </p>
      <p className={`flex justify-between text-ink-2 ${className}`}>
        <span>
          {t.sgst}
          {half}
        </span>
        <span className="tabular-nums">{formatRupees(sgst)}</span>
      </p>
    </>
  );
}
