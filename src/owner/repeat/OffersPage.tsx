import { useState, type FormEvent, type ReactNode } from 'react';
import { friendlyError } from '../../lib/errors';
import { formatRupees } from '../../lib/format';
import {
  addFestival,
  addReward,
  changeReward,
  dayMonth,
  parseAmount,
  removeFestival,
  saveSettings,
  todayIst,
  type RepeatSettings,
  type RepeatSetup,
} from '../../lib/repeat';
import { r, WEEKDAYS } from '../../lib/strings-repeat';
import { t } from '../../lib/strings';
import { Button, Input, PageHeader, Stepper, Toggle, useToast } from '../../ui';
import { Panel, useRepeat } from './RepeatLayout';

const HOURS = Array.from({ length: 17 }, (_, i) => i + 7); // 7 am – 11 pm
const hourName = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`;

export function RepeatOffersPage() {
  const { setup, setSetup } = useRepeat();
  const toast = useToast();
  const [form, setForm] = useState(setup.settings);
  const [minBill, setMinBill] = useState(String(setup.settings.offer_min_bill));
  const [max, setMax] = useState(String(setup.settings.offer_max));
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<RepeatSettings>) => setForm((f) => ({ ...f, ...patch }));
  const dirty =
    JSON.stringify(form) !== JSON.stringify(setup.settings) ||
    minBill !== String(setup.settings.offer_min_bill) ||
    max !== String(setup.settings.offer_max);
  const minN = minBill.trim() === '0' ? 0 : parseAmount(minBill);
  const maxN = parseAmount(max);
  const bad = minN === null || maxN === null || !Number.isInteger(minN) || !Number.isInteger(maxN);

  async function change(fn: () => Promise<RepeatSetup>, done: string = t.saved) {
    setBusy(true);
    try {
      const s = await fn();
      setSetup(s);
      toast.show(done);
      return s;
    } catch (e) {
      toast.show(friendlyError(e), 'error');
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (bad || (form.double_on && form.double_days.length === 0)) {
      toast.show(friendlyError('INPUT_INVALID'), 'error');
      return;
    }
    const s = await change(() =>
      saveSettings({
        offer_on: form.offer_on,
        offer_pct: form.offer_pct,
        offer_min_bill: minN,
        offer_max: maxN,
        offer_days: form.offer_days,
        one_claim: form.one_claim,
        stamps_on: form.stamps_on,
        visits_needed: form.visits_needed,
        gift_stamp: form.gift_stamp,
        double_on: form.double_on,
        double_days: form.double_days,
        double_from: form.double_from,
        double_to: form.double_to,
      }),
    );
    if (s) setForm(s.settings);
  }

  return (
    <>
      <PageHeader title={r.tabOffers} />
      <div className="grid items-start gap-4 pb-20 lg:grid-cols-2">
        <Panel title={r.nextOffer}>
          <Toggle
            label={r.nextOffer}
            checked={form.offer_on}
            onChange={(v) => set({ offer_on: v })}
          />
          {form.offer_on && (
            <>
              <Row label={r.pct}>
                <Stepper
                  label={r.pct}
                  value={form.offer_pct}
                  min={5}
                  max={90}
                  onChange={(v) => set({ offer_pct: v })}
                />
              </Row>
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label={r.minBill}
                  inputMode="numeric"
                  value={minBill}
                  maxLength={6}
                  onChange={(e) => setMinBill(e.target.value)}
                  error={minN === null ? friendlyError('INPUT_INVALID') : null}
                />
                <Input
                  label={r.maxOff}
                  inputMode="numeric"
                  value={max}
                  maxLength={6}
                  onChange={(e) => setMax(e.target.value)}
                  error={maxN === null ? friendlyError('INPUT_INVALID') : null}
                />
              </div>
              <Row label={r.validDays}>
                <Stepper
                  label={r.validDays}
                  value={form.offer_days}
                  min={7}
                  max={180}
                  onChange={(v) => set({ offer_days: v })}
                />
              </Row>
              <Toggle
                label={r.oneClaim}
                description={r.oneClaimHelp}
                checked={form.one_claim}
                onChange={(v) => set({ one_claim: v })}
              />
              <p className="text-[15px] text-lv-muted">{r.oldPromise}</p>
            </>
          )}
        </Panel>

        <Panel title={r.stampCard} help={r.ruleOneDay}>
          <Toggle
            label={r.stampCard}
            checked={form.stamps_on}
            onChange={(v) => set({ stamps_on: v })}
          />
          {form.stamps_on && (
            <>
              <Row label={r.visitsNeeded}>
                <Stepper
                  label={r.visitsNeeded}
                  value={form.visits_needed}
                  min={3}
                  max={12}
                  onChange={(v) => set({ visits_needed: v })}
                />
              </Row>
              <Toggle
                label={r.giftStamp}
                description={r.giftStampHelp}
                checked={form.gift_stamp}
                onChange={(v) => set({ gift_stamp: v })}
              />
              <Toggle
                label={r.double}
                description={r.doubleHelp}
                checked={form.double_on}
                onChange={(v) => set({ double_on: v })}
              />
              {form.double_on && (
                <>
                  <div role="group" aria-label={r.days} className="flex flex-wrap gap-2">
                    {WEEKDAYS.map((d, i) => {
                      const on = form.double_days.includes(i + 1);
                      return (
                        <button
                          key={d}
                          type="button"
                          aria-pressed={on}
                          onClick={() =>
                            set({
                              double_days: on
                                ? form.double_days.filter((x) => x !== i + 1)
                                : [...form.double_days, i + 1].sort(),
                            })
                          }
                          className={`min-h-11 min-w-13 rounded-xl px-2 font-bold ${
                            on ? 'bg-lv-deep text-white' : 'bg-surface-2 text-ink'
                          }`}
                        >
                          {d}
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Hour
                      label={r.from}
                      value={form.double_from}
                      onChange={(v) => set({ double_from: v })}
                    />
                    <Hour
                      label={r.to}
                      value={form.double_to}
                      onChange={(v) => set({ double_to: v })}
                    />
                  </div>
                </>
              )}
            </>
          )}
        </Panel>

        <Panel title={r.freeList} help={setup.rewards.length === 0 ? r.freeListNone : undefined}>
          {setup.rewards.length > 0 && (
            <ul className="divide-y divide-lv-line-2">
              {setup.rewards.map((w) => (
                <li key={w.id} className="flex items-center gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <Toggle
                      label={w.name}
                      description={w.price > 0 ? formatRupees(w.price) : undefined}
                      checked={w.is_active}
                      disabled={busy}
                      onChange={(v) => void change(() => changeReward(w, { active: v }))}
                    />
                  </div>
                  <DeleteButton
                    name={w.name}
                    disabled={busy}
                    onClick={() => void change(() => changeReward(w, { remove: true }))}
                  />
                </li>
              ))}
            </ul>
          )}
          <AddRow
            first={{ label: r.itemName, max: 40 }}
            second={{ label: r.price, inputMode: 'numeric' }}
            button={r.addItem}
            busy={busy}
            onAdd={async (name, price) => {
              const n = price.trim() === '' ? 0 : parseAmount(price);
              if (n === null || !Number.isInteger(n)) return false;
              return !!(await change(() => addReward(name, n)));
            }}
          />
        </Panel>

        <Panel title={r.festivals} help={r.festivalsHelp}>
          {setup.festivals.length > 0 && (
            <ul className="divide-y divide-lv-line-2">
              {setup.festivals.map((f) => (
                <li key={f.id} className="flex items-center gap-3 py-2">
                  <span className="min-w-0 flex-1 text-base text-lv-ink">
                    <b>{f.name}</b>, {dayMonth(f.on_date)}
                  </span>
                  <DeleteButton
                    name={f.name}
                    disabled={busy}
                    onClick={() => void change(() => removeFestival(f))}
                  />
                </li>
              ))}
            </ul>
          )}
          <AddRow
            first={{ label: r.festivalName, max: 40 }}
            second={{ label: r.date, type: 'date', min: todayIst() }}
            button={r.add}
            busy={busy}
            onAdd={async (name, date) =>
              date !== '' && !!(await change(() => addFestival(name, date)))
            }
          />
        </Panel>
      </div>
      {dirty && (
        <div className="fixed inset-x-3 bottom-[6.25rem] z-30 mx-auto flex max-w-xl items-center gap-3 rounded-2xl bg-[#1b1b23] p-2.5 pl-4 text-white shadow-lg">
          <p className="flex-1 text-base font-bold">{t.unsavedChanges}</p>
          <button
            type="button"
            onClick={() => {
              setForm(setup.settings);
              setMinBill(String(setup.settings.offer_min_bill));
              setMax(String(setup.settings.offer_max));
            }}
            className="min-h-11 rounded-xl px-3 text-base font-bold text-white"
          >
            {t.discard}
          </button>
          <Button loading={busy} onClick={() => void save()}>
            {t.save}
          </Button>
        </div>
      )}
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-3">
      <span className="text-base font-medium text-ink">{label}</span>
      {children}
    </div>
  );
}

function Hour({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-[15px] font-bold text-ink">
      {label}
      <select
        value={Number(value.slice(0, 2))}
        onChange={(e) => onChange(`${e.target.value.padStart(2, '0')}:00:00`)}
        className="min-h-12 rounded-xl bg-surface-2 px-3 text-base font-semibold text-ink"
      >
        {HOURS.map((h) => (
          <option key={h} value={h}>
            {hourName(h)}
          </option>
        ))}
      </select>
    </label>
  );
}

function DeleteButton(p: { name: string; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={`${r.delete}: ${p.name}`}
      disabled={p.disabled}
      onClick={p.onClick}
      className="grid size-11 shrink-0 place-items-center rounded-full bg-surface-2 text-2xl leading-none text-ink disabled:opacity-50"
    >
      ×
    </button>
  );
}

function AddRow({
  first,
  second,
  button,
  busy,
  onAdd,
}: {
  first: { label: string; max: number };
  second: { label: string; type?: string; inputMode?: 'numeric'; min?: string };
  button: string;
  busy: boolean;
  onAdd: (a: string, b: string) => Promise<boolean>;
}) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [bad, setBad] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (a.trim().length < 2) return setBad(true);
    const ok = await onAdd(a.trim(), b);
    setBad(!ok);
    if (ok) {
      setA('');
      setB('');
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-3">
      <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-3">
        <Input
          label={first.label}
          value={a}
          maxLength={first.max}
          onChange={(e) => setA(e.target.value)}
          error={bad ? friendlyError('INPUT_INVALID') : null}
        />
        <Input
          label={second.label}
          type={second.type ?? 'text'}
          inputMode={second.inputMode}
          min={second.min}
          value={b}
          onChange={(e) => setB(e.target.value)}
        />
      </div>
      <Button type="submit" variant="secondary" disabled={busy}>
        {button}
      </Button>
    </form>
  );
}
