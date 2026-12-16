import { Link } from 'react-router-dom';
import * as api from '../lib/api';
import { t } from '../lib/strings';
import { useAsync } from '../lib/useAsync';
import { Button, ErrorState, IconPrint, SkeletonList } from '../ui';
import { useOwner } from './OwnerLayout';
import { QrCardImage } from './QrCard';
import { tableCardInput } from './qr-card-input';
import { chunk } from './qr-utils';

/** A4 sheet, 6 QR cards per page (2 x 3). Uses the browser's print dialog ("Save as PDF" works too). */
export function PrintQrPage() {
  const { restaurant } = useOwner();
  const { data, error, loading, reload } = useAsync(
    () => api.fetchTables(restaurant.id),
    [restaurant.id],
  );

  if (loading && !data) return <SkeletonList rows={3} />;
  if (error || !data) return <ErrorState onRetry={() => void reload()} />;

  const active = data.filter((x) => x.is_active);
  const pages = chunk(active, 6);
  const origin = window.location.origin;

  return (
    <div>
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t.printQr}</h1>
          <p className="text-muted">{t.printHelp}</p>
        </div>
        <div className="flex gap-2">
          <Link
            to="/owner/tables"
            className="inline-flex min-h-12 items-center rounded-xl bg-surface-2 px-5 font-bold"
          >
            {t.back}
          </Link>
          <Button onClick={() => window.print()} icon={<IconPrint size={20} />}>
            {t.printNow}
          </Button>
        </div>
      </div>

      {/* Pages keep their real A4 size; on a phone the preview scrolls sideways. */}
      <div
        className="overflow-x-auto pb-2 print:overflow-visible"
        role="region"
        aria-label={t.printQr}
        tabIndex={0}
      >
        {pages.map((page, i) => (
          <section
            key={i}
            aria-label={`Page ${i + 1}`}
            className="mx-auto mb-6 grid h-[297mm] w-[210mm] shrink-0 grid-cols-2 grid-rows-3 gap-[6mm] bg-white p-[10mm] text-black shadow-card [break-after:page] print:mb-0 print:h-[277mm] print:w-[190mm] print:p-0 print:shadow-none"
          >
            {page.map((table) => (
              <div
                key={table.id}
                className="min-h-0 min-w-0 rounded-2xl border-2 border-dashed border-neutral-300 p-[2mm]"
              >
                <QrCardImage
                  input={tableCardInput(restaurant, table, origin)}
                  fill
                  alt={`QR ${t.table} ${table.number}`}
                />
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
