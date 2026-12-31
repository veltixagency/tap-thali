import { useMemo, useState, type CSSProperties, type FormEvent } from 'react';
import { FEATURE_KEYS, featureOn } from '../lib/features';
import { FeaturesModal } from './FeaturesModal';
import { PlanModal } from './PlanModal';
import { PlansModal } from './PlansModal';
import { ProofModal } from './ProofModal';
import { billFor, inr, planOf } from '../lib/plans';
import { Navigate } from 'react-router-dom';
import * as api from '../lib/api';
import { useAuth } from '../lib/auth';
import { friendlyError } from '../lib/errors';
import { r as rt } from '../lib/strings-repeat';
import { t } from '../lib/strings';
import type { Plan, PlanPricing, Restaurant } from '../lib/types';
import { useAsync } from '../lib/useAsync';
import { fieldErrors, restaurantSchema } from '../lib/validation';
import {
  Button,
  EmptyState,
  ErrorState,
  IconLock,
  IconLogout,
  Input,
  Modal,
  OfflineBanner,
  SkeletonList,
  Spinner,
  useToast,
} from '../ui';
import { PasswordForm } from '../owner/SettingsBits';

/* ---------- look ---------- */

const DARK_DOODLES: CSSProperties = {
  backgroundColor: '#11121D',
  backgroundImage: 'url(/doodles/admin-doodle-dark.svg)',
  backgroundSize: '340px 320px',
};
const LIGHT_DOODLES: CSSProperties = {
  backgroundColor: '#F6F1E7',
  backgroundImage: 'url(/doodles/admin-doodle-light.svg)',
  backgroundSize: '340px 320px',
};
const TINTS = ['#FFD9B8', '#FFE7A3', '#CFE8FF', '#F3D3D0', '#D8F0DA', '#E6DCFF'];

const PLAN_PILL: Record<Plan['id'], string> = {
  basic: 'bg-[#E5F5EA] text-[#14643A]',
  standard: 'bg-[#FFE9D6] text-[#8A3D06]',
  premium: 'bg-[#EDE9FE] text-[#5B21B6]',
  repeat: 'bg-[#D7F0E6] text-[#0D3D2E]',
};

/* ---------- plan status ---------- */

type Kind = 'active' | 'expiring' | 'expired' | 'suspended';
type Filter = 'all' | Kind;

const DAY = 24 * 60 * 60 * 1000;

function daysLeft(r: Restaurant): number | null {
  if (!r.plan_expires_at) return null;
  return Math.ceil((new Date(r.plan_expires_at).getTime() - Date.now()) / DAY);
}

function kindOf(r: Restaurant): Kind {
  if (!r.is_active) return 'suspended';
  const d = daysLeft(r);
  if (d === null) return 'active';
  if (d < 0) return 'expired';
  if (d <= 7) return 'expiring';
  return 'active';
}

const KIND_LOOK: Record<
  Kind,
  { label: string; pill: string; dot: string; note: string; bar: string }
> = {
  active: {
    label: t.statusActive,
    pill: 'bg-[#E5F5EA] text-[#14643A]',
    dot: 'bg-[#14643A]',
    note: 'text-[#14643A]',
    bar: 'bg-[#2E9E5B]',
  },
  expiring: {
    label: t.statusExpiring,
    pill: 'bg-[#FFF1CC] text-[#7A4E00]',
    dot: 'bg-[#7A4E00]',
    note: 'text-[#8A5A00]',
    bar: 'bg-[#E5A100]',
  },
  expired: {
    label: t.planExpired,
    pill: 'bg-[#FDE7E4] text-[#A61B10]',
    dot: 'bg-[#A61B10]',
    note: 'text-[#A61B10]',
    bar: 'bg-[#D92D20]',
  },
  suspended: {
    label: t.statusSuspended,
    pill: 'bg-[#FDE7E4] text-[#A61B10]',
    dot: 'bg-[#A61B10]',
    note: 'text-[#A61B10]',
    bar: 'bg-[#D92D20]',
  },
};

function planNote(r: Restaurant): string {
  const d = daysLeft(r);
  if (d === null) return t.planNoLimit;
  if (d < 0) return t.planExpired;
  if (d === 0) return t.planEndsToday;
  if (d === 1) return t.planOneDayLeft;
  return `${d} ${t.planDaysLeft}`;
}

function planBar(r: Restaurant): string {
  const d = daysLeft(r);
  if (d === null) return '100%';
  return `${Math.max(0, Math.min(100, Math.round((d / 90) * 100)))}%`;
}

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return t.guestMorning;
  if (h < 17) return t.guestAfternoon;
  return t.guestEvening;
}

/* ---------- page ---------- */

export function AdminPage() {
  const { status, isAdmin } = useAuth();
  if (status === 'loading')
    return (
      <main className="grid min-h-dvh place-items-center">
        <Spinner />
      </main>
    );
  if (status === 'signedOut') return <Navigate to="/login" replace />;
  if (!isAdmin)
    return (
      <main className="mx-auto max-w-md p-6">
        <ErrorState message={t.notAdmin} />
      </main>
    );
  return <AdminDashboard />;
}

/** What a new restaurant bought (sets its plan and switches right after it is made). */
type Product = 'ordering' | 'repeat' | 'both';

type CreatedLogin = {
  product: Product;
  ownerEmail: string;
  tempPassword: string;
  restaurantName: string;
  slug: string;
  tableCount: string;
};

function AdminDashboard() {
  const { session, signOut } = useAuth();
  const toast = useToast();
  const { data, error, loading, reload } = useAsync(api.fetchAllRestaurants, []);
  const planData = useAsync(() => Promise.all([api.fetchPlans(), api.fetchPlanPricing()]), []);
  const plans = planData.data?.[0] ?? [];
  const pricing = planData.data?.[1] ?? null;
  const [planFor, setPlanFor] = useState<Restaurant | null>(null);
  const [plansOpen, setPlansOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<CreatedLogin | null>(null);
  const [resetFor, setResetFor] = useState<Restaurant | null>(null);
  const [featuresFor, setFeaturesFor] = useState<Restaurant | null>(null);
  const [proofFor, setProofFor] = useState<Restaurant | null>(null);
  const [myPassword, setMyPassword] = useState(false);

  const email = session?.user.email ?? '';
  const initials = (email.slice(0, 2) || 'AD').toUpperCase();
  const today = new Date().toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  const list = data ?? [];
  const counts = useMemo(() => {
    const c = { active: 0, expiring: 0, expired: 0, suspended: 0 };
    for (const r of data ?? []) c[kindOf(r)] += 1;
    return c;
  }, [data]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data ?? []).filter(
      (r) =>
        (filter === 'all' || kindOf(r) === filter) &&
        (!q || r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q)),
    );
  }, [data, query, filter]);

  async function act(fn: () => Promise<unknown>) {
    try {
      await fn();
      toast.show(t.saved);
      await reload();
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    }
  }

  const stats = [
    { label: t.statTotal, value: list.length, note: t.statTotalNote, dot: 'bg-white' },
    { label: t.statActive, value: counts.active, note: t.statActiveNote, dot: 'bg-[#4ADE80]' },
    {
      label: t.statExpiring,
      value: counts.expiring,
      note: t.statExpiringNote,
      dot: 'bg-[#FBBF24]',
    },
    {
      label: t.statInactive,
      value: counts.expired + counts.suspended,
      note: t.statInactiveNote,
      dot: 'bg-[#F87171]',
    },
  ];

  const filters: { id: Filter; label: string; count: number }[] = [
    { id: 'all', label: t.filterAll, count: list.length },
    { id: 'active', label: t.filterActive, count: counts.active },
    { id: 'expiring', label: t.filterExpiring, count: counts.expiring },
    { id: 'expired', label: t.filterExpired, count: counts.expired },
    { id: 'suspended', label: t.filterSuspended, count: counts.suspended },
  ];

  return (
    <div className="min-h-dvh text-[#151726]">
      <OfflineBanner />

      {/* hero + navbar */}
      <section style={DARK_DOODLES} className="px-4 pt-5 pb-28 sm:px-8">
        <div className="mx-auto flex max-w-[1240px] flex-col gap-11">
          <nav
            aria-label="Main"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[22px] border border-white/10 bg-white/[0.06] py-2.5 pr-2.5 pl-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_18px_40px_rgba(0,0,0,0.25)] backdrop-blur-md"
          >
            <div className="flex items-center gap-3.5">
              <div className="grid size-[42px] place-items-center rounded-[14px] bg-[#FF7A1A] shadow-[0_6px_16px_rgba(255,122,26,0.35)]">
                <svg
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#11121D"
                  strokeWidth="2.2"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="9" />
                  <circle cx="12" cy="12" r="5.5" />
                  <circle cx="12" cy="12" r="1.6" fill="#11121D" />
                </svg>
              </div>
              <span className="text-xl font-black tracking-tight text-white">{t.brandName}</span>
              <span aria-hidden="true" className="hidden h-[22px] w-px bg-white/15 sm:block" />
              <span className="hidden text-sm font-bold text-[#B9BCCB] sm:block">
                {t.adminControlRoom}
              </span>
            </div>

            <label className="order-last flex h-[46px] w-full items-center gap-2.5 rounded-[14px] border border-white/10 bg-black/25 px-4 text-[#B9BCCB] md:order-none md:w-auto md:max-w-[380px] md:flex-1">
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.5-3.5" />
              </svg>
              <span className="sr-only">{t.adminSearch}</span>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t.adminSearchPlaceholder}
                className="min-w-0 flex-1 bg-transparent text-sm font-semibold text-white outline-none placeholder:text-[#9EA2B4]"
              />
            </label>

            <div className="flex items-center gap-2">
              <div className="hidden h-[46px] items-center gap-2.5 rounded-[14px] border border-white/10 bg-white/[0.04] pr-3 pl-1.5 sm:flex">
                <span className="grid size-[34px] place-items-center rounded-[10px] bg-[#FFE2C7] text-[13px] font-black text-[#11121D]">
                  {initials}
                </span>
                <span className="flex flex-col leading-tight">
                  <span className="max-w-[180px] truncate text-sm font-extrabold text-white">
                    {email}
                  </span>
                  <span className="text-xs font-semibold text-[#9EA2B4]">{t.adminRole}</span>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMyPassword(true)}
                className="inline-flex h-[46px] items-center gap-2 rounded-[14px] border border-white/10 bg-white/[0.04] px-3.5 text-sm font-extrabold text-white hover:bg-white/10"
              >
                <IconLock size={18} />
                <span className="hidden sm:inline">{t.myPasswordButton}</span>
                <span className="sr-only sm:hidden">{t.myPasswordButton}</span>
              </button>
              <button
                type="button"
                onClick={() => void signOut()}
                className="inline-flex h-[46px] items-center gap-2 rounded-[14px] border border-white/10 bg-white/[0.04] px-3.5 text-sm font-extrabold text-[#FFB27A] hover:bg-white/10"
              >
                <IconLogout size={18} />
                <span className="hidden sm:inline">{t.signOut}</span>
                <span className="sr-only sm:hidden">{t.signOut}</span>
              </button>
            </div>
          </nav>

          <div className="flex flex-wrap items-end justify-between gap-5">
            <div className="flex flex-col gap-2.5">
              <span className="text-[13px] font-extrabold tracking-[0.12em] text-[#FFB27A] uppercase">
                {today}
              </span>
              <h1 className="m-0 text-[34px] leading-[1.08] font-black tracking-tight text-white sm:text-[44px]">
                {greeting()}
              </h1>
              <p className="m-0 text-base text-[#B9BCCB]">{t.adminHeroSub}</p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => setPlansOpen(true)}
                disabled={!pricing}
                className="inline-flex h-[54px] items-center gap-2.5 rounded-2xl border border-white/15 bg-white/[0.06] px-5 text-[15px] font-black text-white hover:bg-white/10 disabled:opacity-50"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z" />
                  <circle cx="7.5" cy="7.5" r="1.5" />
                </svg>
                {t.plansButton}
              </button>
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="inline-flex h-[54px] items-center gap-2.5 rounded-2xl bg-[#FF7A1A] px-6 text-[15px] font-black text-[#11121D] shadow-[0_10px_26px_rgba(255,122,26,0.35)] hover:bg-[#FF8A33]"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M12 5v14M5 12h14" />
                </svg>
                {t.addRestaurant}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-3.5">
            {stats.map((s) => (
              <div
                key={s.label}
                className="flex min-w-[200px] flex-[1_1_220px] flex-col gap-3 rounded-[20px] border border-white/[0.09] bg-white/5 px-[22px] py-5"
              >
                <div className="flex items-center gap-2">
                  <span className={`size-2 rounded-full ${s.dot}`} />
                  <span className="text-xs font-extrabold tracking-[0.06em] text-[#B9BCCB] uppercase">
                    {s.label}
                  </span>
                </div>
                <span className="text-4xl leading-none font-black text-white">
                  {data ? s.value : '–'}
                </span>
                <span className="text-[13px] text-[#9EA2B4]">{s.note}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* list */}
      <section style={LIGHT_DOODLES} className="px-4 pb-16 sm:px-8">
        <div className="mx-auto -mt-16 flex max-w-[1240px] flex-col gap-[22px]">
          <div className="flex flex-wrap items-center justify-between gap-3.5 rounded-[22px] border border-[#EDE6D8] bg-white/90 py-4 pr-4 pl-6 shadow-[0_20px_40px_rgba(17,18,29,0.10)] backdrop-blur-sm">
            <div className="flex items-baseline gap-2.5">
              <h2 className="m-0 text-[22px] font-black tracking-tight">{t.adminTitle}</h2>
              {data && (
                <span className="text-sm font-bold text-[#5B6072]">
                  {shown.length} {t.adminShown}
                </span>
              )}
            </div>
            <div
              role="group"
              aria-label={t.adminTitle}
              className="flex flex-wrap gap-1.5 rounded-2xl bg-[#F3EEE4] p-[5px]"
            >
              {filters.map((f) => {
                const on = filter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setFilter(f.id)}
                    className={`h-10 rounded-xl px-4 text-sm font-extrabold ${
                      on
                        ? 'bg-white text-[#11121D] shadow-[0_2px_8px_rgba(17,18,29,0.10)]'
                        : 'text-[#5B6072] hover:text-[#11121D]'
                    }`}
                  >
                    {f.label} <span className="opacity-60">{f.count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {loading && !data ? (
            <SkeletonList />
          ) : error || !data ? (
            <ErrorState onRetry={() => void reload()} />
          ) : data.length === 0 ? (
            <EmptyState title={t.noRestaurants} />
          ) : shown.length === 0 ? (
            <EmptyState title={t.adminNoMatches} />
          ) : (
            <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,400px),1fr))] gap-5 p-0">
              {shown.map((r, i) => (
                <RestaurantCard
                  key={r.id}
                  r={r}
                  tint={TINTS[i % TINTS.length]}
                  onPlan={(iso) => void act(() => api.setRestaurantStatus(r.id, r.is_active, iso))}
                  onToggle={() =>
                    void act(() => api.setRestaurantStatus(r.id, !r.is_active, r.plan_expires_at))
                  }
                  onReset={() => setResetFor(r)}
                  onFeatures={() => setFeaturesFor(r)}
                  onProof={() => setProofFor(r)}
                  plans={plans}
                  pricing={pricing}
                  onManagePlan={() => setPlanFor(r)}
                />
              ))}
            </ul>
          )}
        </div>
      </section>

      {adding && (
        <AddRestaurantModal
          onClose={() => setAdding(false)}
          onCreated={async (login) => {
            setAdding(false);
            setCreated(login);
            await reload();
          }}
        />
      )}

      {created && <CreatedModal login={created} onClose={() => setCreated(null)} />}

      {resetFor && <ResetModal restaurant={resetFor} onClose={() => setResetFor(null)} />}
      {featuresFor && (
        <FeaturesModal
          restaurant={featuresFor}
          onClose={() => setFeaturesFor(null)}
          onChanged={() => void reload()}
        />
      )}
      {proofFor && (
        <ProofModal
          restaurant={proofFor}
          plan={planOf(proofFor, plans)}
          pricing={pricing}
          onClose={() => setProofFor(null)}
        />
      )}
      {planFor && pricing && plans.length > 0 && (
        <PlanModal
          restaurant={planFor}
          plans={plans}
          pricing={pricing}
          onClose={() => setPlanFor(null)}
          onChanged={() => void reload()}
        />
      )}
      {plansOpen && pricing && (
        <PlansModal
          plans={plans}
          pricing={pricing}
          restaurants={list}
          onClose={() => setPlansOpen(false)}
          onChanged={() => {
            void planData.reload();
            void reload();
          }}
        />
      )}
      {myPassword && <MyPasswordModal email={email} onClose={() => setMyPassword(false)} />}
    </div>
  );
}

/* ---------- restaurant card ---------- */

function RestaurantCard({
  r,
  tint,
  onPlan,
  onToggle,
  onReset,
  onFeatures,
  onProof,
  plans,
  pricing,
  onManagePlan,
}: {
  r: Restaurant;
  tint: string;
  onPlan: (iso: string | null) => void;
  onToggle: () => void;
  onReset: () => void;
  onFeatures: () => void;
  onProof: () => void;
  plans: Plan[];
  pricing: PlanPricing | null;
  onManagePlan: () => void;
}) {
  const plan = planOf(r, plans);
  const extra = r.extra_tables ?? 0;
  const bill = plan && pricing ? billFor(plan, pricing, r.billing_cycle ?? 'monthly', extra) : null;
  const ordering = featureOn(r.features, 'ordering');
  const repeat = featureOn(r.features, 'repeat');
  const offCount = FEATURE_KEYS.filter((k) => !featureOn(r.features, k)).length;
  const kind = kindOf(r);
  const look = KIND_LOOK[kind];
  const dateId = `plan-${r.id}`;
  return (
    <li
      className={`flex min-w-0 flex-col gap-5 rounded-3xl border border-[#EFE9DD] bg-white p-6 shadow-[0_1px_2px_rgba(17,18,29,0.05),0_14px_34px_rgba(17,18,29,0.06)] ${
        kind === 'suspended' ? 'opacity-[0.92]' : ''
      }`}
    >
      <div className="flex items-start gap-3.5">
        <div
          className="grid size-[54px] flex-none place-items-center rounded-[17px] text-[22px] font-black text-[#11121D]"
          style={{ background: tint }}
          aria-hidden="true"
        >
          {r.name.trim().charAt(0).toUpperCase()}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className="m-0 truncate text-xl leading-tight font-black">{r.name}</h3>
          <span className="text-sm font-bold text-[#B4500A]">/{r.slug}</span>
        </div>
        <span
          className={`inline-flex flex-none items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-black tracking-wide uppercase ${look.pill}`}
        >
          <span className={`size-1.5 rounded-full ${look.dot}`} />
          {look.label}
        </span>
      </div>

      <div className="flex flex-col gap-2.5 rounded-[18px] border border-[#F0EADF] bg-[#FAF7F1] p-4">
        <div className="flex items-center justify-between gap-3">
          <label
            htmlFor={dateId}
            className="text-xs font-black tracking-[0.06em] text-[#5B6072] uppercase"
          >
            {t.planUntil}
          </label>
          <span className={`text-[13px] font-extrabold ${look.note}`}>{planNote(r)}</span>
        </div>
        <input
          id={dateId}
          type="date"
          defaultValue={r.plan_expires_at ? r.plan_expires_at.slice(0, 10) : ''}
          onBlur={(e) => {
            const v = e.target.value;
            const iso = v ? new Date(`${v}T23:59:59+05:30`).toISOString() : null;
            if ((r.plan_expires_at?.slice(0, 10) ?? '') !== v) onPlan(iso);
          }}
          className="h-11 w-full rounded-xl border border-[#E4DDCF] bg-white px-3 text-base font-extrabold text-[#151726]"
        />
        <div className="h-2 overflow-hidden rounded-full bg-[#ECE5D8]">
          <div className={`h-full rounded-full ${look.bar}`} style={{ width: planBar(r) }} />
        </div>
      </div>

      <div className="flex flex-col gap-3 rounded-[18px] border border-[#F0EADF] bg-[#FAF7F1] p-4">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-black tracking-[0.06em] text-[#5B6072] uppercase">
            {t.planSection}
          </span>
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-black ${PLAN_PILL[plan?.id ?? 'basic']}`}
          >
            {plan?.name ?? t.planBasic} ·{' '}
            {(r.billing_cycle ?? 'monthly') === 'yearly' ? t.planYearly : t.planMonthly}
          </span>
        </div>
        <div className="flex items-end justify-between gap-3">
          <div className="flex flex-col">
            <span className="text-[13px] font-bold text-[#5B6072]">{t.planTables}</span>
            <span className="text-lg font-black">
              {plan?.tables_included ?? '–'} {t.planTablesIn}
              {extra > 0 && (
                <span className="text-[#B4500A]">
                  {' '}
                  + {extra} {t.planTablesExtra}
                </span>
              )}{' '}
              = {r.table_limit ?? '–'}
            </span>
          </div>
          {bill && (
            <span className="text-lg font-black">
              {inr(bill.total)}
              <span className="text-sm text-[#5B6072]">{bill.per}</span>
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onManagePlan}
          disabled={!plan || !pricing}
          aria-label={`${t.planManage}: ${r.name}`}
          className="h-11 rounded-xl border border-[#FFC9A0] bg-white text-sm font-extrabold text-[#8A3D06] hover:bg-[#FFF6EE] disabled:opacity-50"
        >
          {t.planManage}
        </button>
      </div>

      <button
        type="button"
        onClick={onFeatures}
        aria-label={`${t.featuresButton}: ${r.name}`}
        className="flex h-[46px] items-center justify-between rounded-[13px] border border-[#E4DDCF] bg-[#FAF7F1] px-4 text-sm font-extrabold text-[#151726] hover:bg-[#F4EEE3]"
      >
        <span>⚙ {t.featuresButton}</span>
        <span
          className={`rounded-full px-2.5 py-1 text-xs font-black ${
            offCount && ordering ? 'bg-[#FDE8E8] text-[#A3251D]' : 'bg-[#E3F4EA] text-[#1E7A44]'
          }`}
        >
          {!ordering
            ? rt.onlyRepeat
            : offCount
              ? `${offCount} ${t.featuresOffCount}`
              : `${FEATURE_KEYS.length}/${FEATURE_KEYS.length}`}
        </span>
      </button>

      {repeat && (
        <button
          type="button"
          onClick={onProof}
          aria-label={`${rt.proof}: ${r.name}`}
          className="flex h-[46px] items-center justify-between rounded-[13px] bg-[#0D3D2E] px-4 text-sm font-extrabold text-white hover:bg-[#14573F]"
        >
          {rt.proof}
          <span aria-hidden="true">›</span>
        </button>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onReset}
          aria-label={`${t.sendReset}: ${r.name}`}
          className="h-[46px] flex-[1_1_0] rounded-[13px] bg-[#11121D] px-3 text-sm font-extrabold text-white hover:bg-[#23253A]"
        >
          {t.sendReset}
        </button>
        <button
          type="button"
          onClick={onToggle}
          aria-label={`${r.is_active ? t.suspend : t.activate}: ${r.name}`}
          className={`h-[46px] flex-[1_1_0] rounded-[13px] border bg-white px-3 text-sm font-extrabold ${
            r.is_active
              ? 'border-[#F3C7C2] text-[#B42318] hover:bg-[#FFF5F4]'
              : 'border-[#BFE3CB] text-[#14643A] hover:bg-[#F2FBF5]'
          }`}
        >
          {r.is_active ? t.suspend : t.activate}
        </button>
      </div>
    </li>
  );
}

/* ---------- created popup ---------- */

function CreatedModal({ login, onClose }: { login: CreatedLogin; onClose: () => void }) {
  const toast = useToast();
  const loginUrl = `${window.location.origin}/login`;
  const allDetails = `${t.whatsAppIntro}\n\n${t.loginLink}: ${loginUrl}\n${t.ownerEmail}: ${login.ownerEmail}\n${t.tempPassword}: ${login.tempPassword}`;

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.show(t.copied);
    } catch {
      toast.show(t.genericError, 'error');
    }
  }

  return (
    <Modal open onClose={onClose} title={t.restaurantCreatedTitle}>
      <div className="flex flex-col gap-5">
        <div style={DARK_DOODLES} className="flex items-center gap-4 rounded-[20px] p-5">
          <div className="grid size-16 flex-none place-items-center rounded-[20px] bg-[#CFE8FF] text-[28px] font-black text-[#11121D] shadow-[0_0_0_4px_rgba(255,255,255,0.08)]">
            {login.restaurantName.trim().charAt(0).toUpperCase()}
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <p className="m-0 text-2xl leading-tight font-black text-white">
              {login.restaurantName} {t.restaurantIsLive}
            </p>
            <p className="m-0 text-sm font-semibold text-[#B9BCCB]">
              /{login.slug} · {login.tableCount} {t.tablesWord}
            </p>
          </div>
        </div>

        <div className="rounded-[20px] border border-[#EFE8DB] bg-[#FAF7F1]">
          <dl className="m-0 flex flex-col gap-3 p-4">
            <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
              <dt className="text-xs font-black tracking-[0.06em] text-[#5B6072] uppercase">
                {t.loginLink}
              </dt>
              <dd className="m-0 text-sm font-bold break-all">{loginUrl}</dd>
            </div>
            <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
              <dt className="text-xs font-black tracking-[0.06em] text-[#5B6072] uppercase">
                {t.ownerEmail}
              </dt>
              <dd className="m-0 text-sm font-bold break-all">{login.ownerEmail}</dd>
            </div>
          </dl>
          <div aria-hidden="true" className="mx-4 border-t-2 border-dashed border-[#E2D8C6]" />
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex min-w-0 flex-col gap-1.5">
              <span className="text-xs font-black tracking-[0.06em] text-[#8A3D06] uppercase">
                {t.tempPassword}
              </span>
              <span className="font-mono text-2xl font-semibold tracking-wider text-[#11121D] select-all">
                {login.tempPassword}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void copy(login.tempPassword)}
              className="inline-flex h-[46px] items-center gap-2 rounded-[13px] bg-[#11121D] px-4 text-sm font-extrabold text-white hover:bg-[#23253A]"
            >
              {t.copy}
            </button>
          </div>
        </div>

        <p className="m-0 rounded-[14px] bg-[#FFF4DB] px-3.5 py-3 text-sm leading-snug text-[#5C3B00]">
          {t.tempPasswordNote}
        </p>

        <div className="flex flex-col gap-2.5">
          <p className="m-0 text-xs font-black tracking-[0.06em] text-[#5B6072] uppercase">
            {t.nextSteps}
          </p>
          <ol className="m-0 flex list-none flex-col gap-2 p-0">
            {[
              t.nextStep1,
              login.product === 'repeat' ? rt.nextStepRepeat : t.nextStep2,
              t.nextStep3,
            ].map((step, i) => (
              <li key={step} className="flex items-center gap-3 text-sm font-semibold">
                <span className="grid size-[26px] flex-none place-items-center rounded-lg bg-[#FFE2C7] text-[13px] font-black text-[#8A3D06]">
                  {i + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <a
            href={`https://wa.me/?text=${encodeURIComponent(allDetails)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-[54px] flex-[1.4_1_200px] items-center justify-center gap-2.5 rounded-[15px] bg-[#FF7A1A] text-[15px] font-black text-[#11121D] no-underline shadow-[0_10px_24px_rgba(255,122,26,0.30)] hover:bg-[#FF8A33]"
          >
            {t.sendWhatsApp}
          </a>
          <button
            type="button"
            onClick={() => void copy(allDetails)}
            className="h-[54px] flex-[1_1_160px] rounded-[15px] border border-[#E4DDCF] bg-white text-sm font-extrabold text-[#151726] hover:bg-[#FAF7F1]"
          >
            {t.copyAll}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* ---------- add restaurant (unchanged logic) ---------- */

function AddRestaurantModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (login: CreatedLogin) => Promise<void>;
}) {
  const [form, setForm] = useState({
    restaurantName: '',
    slug: '',
    ownerEmail: '',
    tableCount: '6',
  });
  const [product, setProduct] = useState<Product>('ordering');
  const toast = useToast();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = restaurantSchema.safeParse(form);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const res = await api.createRestaurant(parsed.data);
      // The restaurant exists now. A problem here must not hide the owner's password.
      try {
        if (product === 'repeat') await api.adminSetPlan(res.restaurantId, 'repeat', 'monthly', 0);
        if (product === 'both') await api.setRestaurantFeature(res.restaurantId, 'repeat', true);
      } catch {
        toast.show(rt.productPending, 'error');
      }
      await onCreated({
        product,
        ownerEmail: res.ownerEmail,
        tempPassword: res.tempPassword,
        restaurantName: form.restaurantName.trim(),
        slug: form.slug.trim(),
        tableCount: form.tableCount.trim(),
      });
    } catch (err) {
      const msg = friendlyError(err);
      setErrors(
        (err as { error?: string })?.error === 'SLUG_IN_USE' ? { slug: msg } : { ownerEmail: msg },
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={t.addRestaurant}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <fieldset className="m-0 border-0 p-0">
          <legend className="mb-2 text-[15px] font-bold">{rt.whichProduct}</legend>
          <div className="flex flex-col gap-2">
            {(
              [
                ['ordering', rt.featureOrdering],
                ['repeat', rt.onlyRepeat],
                ['both', rt.both],
              ] as const
            ).map(([id, label]) => (
              <label
                key={id}
                className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border-2 px-4 font-bold ${
                  product === id ? 'border-[#11121D] bg-[#FFF6EE]' : 'border-[#EFE9DD]'
                }`}
              >
                <input
                  type="radio"
                  name="product"
                  checked={product === id}
                  onChange={() => setProduct(id)}
                  className="size-5 accent-[#11121D]"
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <Input
          label={t.restaurantName}
          value={form.restaurantName}
          onChange={(e) => set('restaurantName', e.target.value)}
          error={errors.restaurantName}
        />
        <Input
          label={t.slug}
          help={t.slugHelp}
          value={form.slug}
          onChange={(e) => set('slug', e.target.value)}
          error={errors.slug}
          autoCapitalize="none"
        />
        <Input
          label={t.ownerEmail}
          type="email"
          value={form.ownerEmail}
          onChange={(e) => set('ownerEmail', e.target.value)}
          error={errors.ownerEmail}
          autoCapitalize="none"
        />
        <Input
          label={t.tablesToCreate}
          inputMode="numeric"
          value={form.tableCount}
          onChange={(e) => set('tableCount', e.target.value)}
          error={errors.tableCount}
        />
        <Button type="submit" block loading={busy}>
          {t.addRestaurant}
        </Button>
      </form>
    </Modal>
  );
}

/* ---------- owner password reset: new temporary password, no email needed ---------- */

function ResetModal({ restaurant, onClose }: { restaurant: Restaurant; onClose: () => void }) {
  const toast = useToast();
  const [result, setResult] = useState<{ ownerEmail: string; tempPassword: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const loginUrl = `${window.location.origin}/login`;

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.show(t.copied);
    } catch {
      toast.show(t.genericError, 'error');
    }
  }

  async function makeNew() {
    setBusy(true);
    setError(null);
    try {
      setResult(await api.resetOwnerPassword(restaurant.id));
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  if (!result)
    return (
      <Modal open onClose={onClose} title={`${t.resetOwnerTitle}: ${restaurant.name}`}>
        <div className="flex flex-col gap-4">
          <p className="m-0 text-[15px] leading-relaxed text-[#3A3E50]">{t.resetOwnerBody}</p>
          <ul className="m-0 flex list-none flex-col gap-2 rounded-[16px] bg-[#FAF7F1] p-4 text-sm font-semibold text-[#3A3E50]">
            <li>✓ {t.resetOwnerPoint1}</li>
            <li>✓ {t.resetOwnerPoint2}</li>
            <li>✓ {t.resetOwnerPoint3}</li>
          </ul>
          {error && (
            <p role="alert" className="m-0 text-sm font-bold text-[#B42318]">
              {error}
            </p>
          )}
          <Button block loading={busy} onClick={() => void makeNew()}>
            {t.resetOwnerConfirm}
          </Button>
        </div>
      </Modal>
    );

  const allDetails = `${t.resetWhatsAppIntro} (${restaurant.name})\n\n${t.loginLink}: ${loginUrl}\n${t.ownerEmail}: ${result.ownerEmail}\n${t.tempPassword}: ${result.tempPassword}`;
  return (
    <Modal open onClose={onClose} title={t.resetOwnerDone}>
      <div className="flex flex-col gap-4">
        <div className="rounded-[20px] border border-[#EFE8DB] bg-[#FAF7F1]">
          <dl className="m-0 flex flex-col gap-3 p-4">
            <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
              <dt className="text-xs font-black tracking-[0.06em] text-[#5B6072] uppercase">
                {t.ownerEmail}
              </dt>
              <dd className="m-0 text-sm font-bold break-all">{result.ownerEmail}</dd>
            </div>
          </dl>
          <div aria-hidden="true" className="mx-4 border-t-2 border-dashed border-[#E2D8C6]" />
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex min-w-0 flex-col gap-1.5">
              <span className="text-xs font-black tracking-[0.06em] text-[#8A3D06] uppercase">
                {t.tempPassword}
              </span>
              <span className="font-mono text-2xl font-semibold tracking-wider text-[#11121D] select-all">
                {result.tempPassword}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void copy(result.tempPassword)}
              className="inline-flex h-[46px] items-center gap-2 rounded-[13px] bg-[#11121D] px-4 text-sm font-extrabold text-white hover:bg-[#23253A]"
            >
              {t.copy}
            </button>
          </div>
        </div>
        <p className="m-0 rounded-[14px] bg-[#FFF4DB] px-3.5 py-3 text-sm leading-snug text-[#5C3B00]">
          {t.resetOwnerNote}
        </p>
        <div className="flex flex-wrap gap-2.5">
          <a
            href={`https://wa.me/?text=${encodeURIComponent(allDetails)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-[54px] flex-[1.4_1_200px] items-center justify-center gap-2.5 rounded-[15px] bg-[#FF7A1A] text-[15px] font-black text-[#11121D] no-underline shadow-[0_10px_24px_rgba(255,122,26,0.30)] hover:bg-[#FF8A33]"
          >
            {t.sendWhatsApp}
          </a>
          <button
            type="button"
            onClick={() => void copy(allDetails)}
            className="h-[54px] flex-[1_1_160px] rounded-[15px] border border-[#E4DDCF] bg-white text-sm font-extrabold text-[#151726] hover:bg-[#FAF7F1]"
          >
            {t.copyAll}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* ---------- my own password (admin) ---------- */

function MyPasswordModal({ email, onClose }: { email: string; onClose: () => void }) {
  return (
    <Modal open onClose={onClose} title={t.myPasswordTitle}>
      <div className="flex flex-col gap-4">
        <p className="m-0 text-sm font-semibold text-[#5B6072]">
          {t.loginEmail}: <b className="text-[#151726]">{email}</b>
        </p>
        <PasswordForm onDone={onClose} onCancel={onClose} />
      </div>
    </Modal>
  );
}
