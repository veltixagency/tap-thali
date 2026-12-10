import { useState, type FormEvent } from 'react';
import * as api from '../lib/api';
import { friendlyError } from '../lib/errors';
import { t } from '../lib/strings';
import type { MenuData, MenuItem, ModifierGroup } from '../lib/types';
import { fieldErrors, groupSchema, optionSchema } from '../lib/validation';
import { Badge, Button, IconButton, Input, useToast } from '../ui';
import { formatRupees } from '../lib/format';

/** Add-on groups ("Extra", "Spice level") and their options for one item. */
export function AddOnsEditor({
  restaurantId,
  item,
  menu,
  onChanged,
}: {
  restaurantId: string;
  item: MenuItem;
  menu: MenuData;
  onChanged: () => Promise<void>;
}) {
  const toast = useToast();
  const groups = menu.groups.filter((g) => g.item_id === item.id);
  const [name, setName] = useState('');
  const [min, setMin] = useState('0');
  const [max, setMax] = useState('1');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function addGroup(e: FormEvent) {
    e.preventDefault();
    const parsed = groupSchema.safeParse({ name, min_select: min, max_select: max });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await api.createGroup(restaurantId, item.id, parsed.data, groups.length);
      setName('');
      setMin('0');
      setMax('1');
      toast.show(t.saved);
      await onChanged();
    } catch (err) {
      setErrors({ name: friendlyError(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {groups.map((group) => (
        <GroupCard
          key={group.id}
          restaurantId={restaurantId}
          group={group}
          menu={menu}
          onChanged={onChanged}
        />
      ))}

      <form
        onSubmit={addGroup}
        className="flex flex-col gap-3 rounded-2xl border border-dashed border-line p-3"
        noValidate
      >
        <Input
          label={t.groupName}
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={errors.name}
          maxLength={60}
        />
        <div className="grid grid-cols-2 gap-3">
          <Input
            label={t.minSelect}
            inputMode="numeric"
            value={min}
            onChange={(e) => setMin(e.target.value)}
            error={errors.min_select}
          />
          <Input
            label={t.maxSelect}
            inputMode="numeric"
            value={max}
            onChange={(e) => setMax(e.target.value)}
            error={errors.max_select}
          />
        </div>
        <Button type="submit" variant="secondary" loading={busy}>
          + {t.addGroup}
        </Button>
      </form>
    </div>
  );
}

function GroupCard({
  restaurantId,
  group,
  menu,
  onChanged,
}: {
  restaurantId: string;
  group: ModifierGroup;
  menu: MenuData;
  onChanged: () => Promise<void>;
}) {
  const toast = useToast();
  const options = menu.options.filter((o) => o.group_id === group.id);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('0');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function act(fn: () => Promise<unknown>) {
    try {
      await fn();
      await onChanged();
    } catch (err) {
      toast.show(friendlyError(err), 'error');
    }
  }

  async function addOption(e: FormEvent) {
    e.preventDefault();
    const parsed = optionSchema.safeParse({ name, price });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await api.createOption(restaurantId, group.id, parsed.data, options.length);
      setName('');
      setPrice('0');
      await onChanged();
    } catch (err) {
      setErrors({ name: friendlyError(err) });
    } finally {
      setBusy(false);
    }
  }

  const rule =
    group.min_select > 0
      ? `${t.required} · ${group.min_select === group.max_select ? group.max_select : `${group.min_select}–${group.max_select}`}`
      : `${t.optional} · max ${group.max_select}`;

  return (
    <section aria-label={group.name} className="rounded-2xl border border-line">
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
        <div className="flex items-center gap-2">
          <h4 className="font-semibold">{group.name}</h4>
          <Badge tone={group.min_select > 0 ? 'primary' : 'neutral'}>{rule}</Badge>
        </div>
        <IconButton
          label={`${t.deleteGroup}: ${group.name}`}
          onClick={() =>
            void act(() => api.updateGroup(group.id, { deleted_at: new Date().toISOString() }))
          }
        >
          🗑
        </IconButton>
      </div>
      <ul className="divide-y divide-line">
        {options.map((o) => (
          <li key={o.id} className="flex items-center justify-between gap-2 px-3 py-1">
            <span className={o.is_available ? '' : 'text-muted line-through'}>
              {o.name} <span className="text-muted">+{formatRupees(o.price)}</span>
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                role="switch"
                aria-checked={o.is_available}
                aria-label={`${t.available}: ${o.name}`}
                onClick={() =>
                  void act(() => api.updateOption(o.id, { is_available: !o.is_available }))
                }
                className={`min-h-11 rounded-lg px-2 text-sm font-semibold ${o.is_available ? 'text-success' : 'text-danger'}`}
              >
                {o.is_available ? t.available : t.outOfStock}
              </button>
              <IconButton
                label={`${t.deleteOption}: ${o.name}`}
                onClick={() =>
                  void act(() => api.updateOption(o.id, { deleted_at: new Date().toISOString() }))
                }
              >
                ×
              </IconButton>
            </div>
          </li>
        ))}
      </ul>
      <form
        onSubmit={addOption}
        className="grid grid-cols-[1fr_7rem] items-end gap-2 p-3"
        noValidate
      >
        <Input
          label={t.optionName}
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={errors.name}
          maxLength={60}
        />
        <Input
          label={t.optionPrice}
          inputMode="decimal"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          error={errors.price}
        />
        <Button type="submit" variant="ghost" className="col-span-2" loading={busy}>
          + {t.addOption}
        </Button>
      </form>
    </section>
  );
}
