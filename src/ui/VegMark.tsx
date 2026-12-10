import { t } from '../lib/strings';

/** Indian veg (green) / non-veg (red) symbol. */
export function VegMark({ veg }: { veg: boolean }) {
  return (
    <span
      role="img"
      aria-label={veg ? t.veg : t.nonVeg}
      className={`inline-grid h-4 w-4 shrink-0 place-items-center rounded-sm border-2 ${veg ? 'border-success' : 'border-danger'}`}
    >
      <span className={`h-2 w-2 rounded-full ${veg ? 'bg-success' : 'bg-danger'}`} />
    </span>
  );
}
