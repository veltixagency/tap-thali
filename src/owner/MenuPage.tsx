import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import * as api from '../lib/api';
import { friendlyError } from '../lib/errors';
import { t } from '../lib/strings';
import type { Category, MenuData, MenuItem } from '../lib/types';
import { useAsync } from '../lib/useAsync';
import { categorySchema } from '../lib/validation';
import { formatRupees } from '../lib/format';
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  IconButton,
  IconDown,
  IconEdit,
  IconPlus,
  IconTrash,
  IconUp,
  Input,
  Modal,
  SkeletonList,
  useToast,
  VegMark,
} from '../ui';
import { CategoryIcon, MenuArt, MENU_DOODLES } from './menuArt';
import { ItemEditor } from './ItemEditor';
import { useOwner } from './OwnerLayout';

export function MenuPage() {
  const { restaurant, isOwner } = useOwner();
  const toast = useToast();
  const { data, error, loading, reload, setData } = useAsync(
    () => api.fetchMenu(restaurant.id),
    [restaurant.id],
  );
  const [categoryModal, setCategoryModal] = useState<
    { mode: 'add' } | { mode: 'rename'; category: Category } | null
  >(null);
  const [editing, setEditing] = useState<{
    categoryId: string | null;
    item: MenuItem | null;
  } | null>(null);
  const [deleteCategory, setDeleteCategory] = useState<Category | null>(null);
  const [filter, setFilter] = useState<string | 'all'>('all');
  const location = useLocation();
  const navigate = useNavigate();

  // The round "+" in the owner bar opens "Add item" here (category chosen in the form).
  const addRequest = (location.state as { addItem?: number } | null)?.addItem;
  useEffect(() => {
    if (addRequest && isOwner && data) {
      setEditing({ categoryId: null, item: null });
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [addRequest, isOwner, data, navigate, location.pathname]);

  if (loading && !data) return <SkeletonList rows={5} />;
  if (error || !data) return <ErrorState onRetry={() => void reload()} />;
  const menu: MenuData = data;

  async function run(action: () => Promise<unknown>, success?: string) {
    try {
      await action();
      if (success) toast.show(success);
      await reload();
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    }
  }

  async function move(index: number, dir: -1 | 1) {
    const a = menu.categories[index];
    const b = menu.categories[index + dir];
    if (!a || !b) return;
    // write distinct positions so ties never get stuck
    await run(async () => {
      await api.updateCategory(a.id, { sort_order: index + dir });
      await api.updateCategory(b.id, { sort_order: index });
    });
  }

  async function toggleAvailable(item: MenuItem, next: boolean) {
    try {
      const updated = await api.updateItem(item.id, { is_available: next });
      setData({ ...menu, items: menu.items.map((i) => (i.id === item.id ? updated : i)) });
      toast.show(next ? `${item.name}: ${t.available}` : `${item.name}: ${t.outOfStock}`);
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    }
  }

  const outCount = menu.items.filter((i) => !i.is_available).length;
  const vegCount = menu.items.filter((i) => i.is_veg).length;
  const addCategoryButton = isOwner && (
    <button
      type="button"
      onClick={() => setCategoryModal({ mode: 'add' })}
      className="inline-flex min-h-12 items-center gap-2 whitespace-nowrap rounded-2xl bg-[#1b1b23] px-5 font-extrabold text-white shadow-card transition hover:bg-black"
    >
      + {t.addCategory}
    </button>
  );

  return (
    <>
      {/* ---------- hero with illustration ---------- */}
      <section className="owner-hero relative mb-4 overflow-hidden rounded-[1.75rem] px-5 py-5 shadow-card md:mb-5 md:px-8 md:py-7">
        <span
          aria-hidden
          className="pointer-events-none absolute -left-10 -top-14 h-40 w-40 rounded-full border-[18px] border-white/20"
        />
        <MenuArt />
        <div className="relative md:pr-64 lg:pr-72">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="max-w-md">
              <h1 className="text-2xl font-extrabold text-[#1b1b23] md:text-[2rem]">
                {t.menuTitle}
              </h1>
              <p className="mt-1 text-sm font-medium text-[#1b1b23]/80 md:text-[15px]">
                {t.menuHero}
              </p>
            </div>
            {addCategoryButton}
          </div>
          <dl className="mt-4 grid grid-cols-4 gap-2">
            {(
              [
                [t.statItems, menu.items.length],
                [t.statCategories, menu.categories.length],
                [t.statVegItems, vegCount],
                [t.statOutOfStock, outCount],
              ] as const
            ).map(([label, value]) => (
              <div
                key={label}
                className="flex min-w-0 flex-col justify-between rounded-2xl bg-white/85 px-2 py-2 shadow-sm md:px-2.5"
              >
                <dt className="text-[11px] font-bold leading-tight text-[#5b5b66] md:text-[11px] md:uppercase md:tracking-wide">
                  {label}
                </dt>
                <dd className="text-lg font-extrabold tabular-nums text-[#1b1b23] md:text-xl">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {menu.categories.length === 0 ? (
        <EmptyState
          title={t.noCategories}
          body={t.noCategoriesBody}
          action={
            isOwner && (
              <Button onClick={() => setCategoryModal({ mode: 'add' })}>+ {t.addCategory}</Button>
            )
          }
        />
      ) : (
        <>
          <h2 className="mb-2 text-lg font-extrabold md:text-xl">{t.category}</h2>
          <div
            role="group"
            aria-label={t.filterByCategory}
            className="-mx-3 mb-5 flex gap-3 overflow-x-auto px-3 pb-3 pt-1 md:-mx-1 md:px-1"
          >
            {[{ id: 'all', name: t.allCategories }, ...menu.categories].map((c) => {
              const count =
                c.id === 'all'
                  ? menu.items.length
                  : menu.items.filter((i) => i.category_id === c.id).length;
              const active = filter === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(c.id)}
                  className={`relative isolate flex min-h-[7rem] w-28 shrink-0 flex-col items-center justify-center gap-1.5 overflow-hidden rounded-3xl px-2 text-center transition-all md:w-32 ${
                    active
                      ? 'bg-primary text-[#1b1b23] shadow-[0_12px_26px_-10px_rgb(255_178_30/0.85)]'
                      : 'border border-line/70 bg-surface text-ink-2 shadow-card hover:-translate-y-0.5'
                  }`}
                >
                  {/* corner doodle: dots + sparkle */}
                  <svg
                    aria-hidden
                    viewBox="0 0 40 24"
                    className={`pointer-events-none absolute right-2 top-2 -z-10 h-5 w-9 ${active ? 'text-white/70' : 'text-[#ffb21e]/40'}`}
                    fill="currentColor"
                  >
                    <circle cx="4" cy="4" r="1.6" />
                    <circle cx="11" cy="4" r="1.6" />
                    <circle cx="4" cy="11" r="1.6" />
                    <path d="M30 2l1.6 4.4L36 8l-4.4 1.6L30 14l-1.6-4.4L24 8l4.4-1.6z" />
                  </svg>
                  <span
                    aria-hidden
                    className={`grid h-12 w-12 place-items-center rounded-2xl ${
                      active
                        ? 'bg-white/70 text-[#1b1b23]'
                        : 'bg-linear-to-br from-primary-soft to-chip text-accent-text'
                    }`}
                  >
                    <CategoryIcon
                      name={c.id === 'all' ? '' : c.name}
                      all={c.id === 'all'}
                      size={26}
                    />
                  </span>
                  <span className="line-clamp-1 text-sm font-extrabold">{c.name}</span>
                  <span
                    className={`rounded-full px-2 text-[11px] font-bold ${
                      active ? 'bg-white/60 text-[#1b1b23]' : 'bg-surface-2 text-muted'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col gap-5">
            {menu.categories.map((cat, index) => {
              if (filter !== 'all' && filter !== cat.id) return null;
              const items = menu.items.filter((i) => i.category_id === cat.id);
              return (
                <section
                  key={cat.id}
                  aria-labelledby={`cat-${cat.id}`}
                  className="relative isolate overflow-hidden rounded-[1.75rem] border border-line/70 bg-surface shadow-card"
                  style={{ backgroundImage: MENU_DOODLES, backgroundSize: '170px 170px' }}
                >
                  <span
                    aria-hidden
                    className="pointer-events-none absolute -right-6 -top-8 -z-10 rotate-12 text-[#ffb21e]/10"
                  >
                    <CategoryIcon name={cat.name} size={150} />
                  </span>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2 pt-3 md:px-5 md:pb-3 md:pt-5">
                    <div className="flex items-center gap-3">
                      <span
                        aria-hidden
                        className="grid h-11 w-11 place-items-center rounded-2xl bg-linear-to-br from-[#ffc547] to-[#ff9f0a] text-[#1b1b23] shadow-[0_8px_18px_-8px_rgb(255_159_10/0.9)]"
                      >
                        <CategoryIcon name={cat.name} size={22} />
                      </span>
                      <h2 id={`cat-${cat.id}`} className="text-xl font-extrabold">
                        {cat.name}
                      </h2>
                      <span className="rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-extrabold text-accent-text">
                        {items.length}
                      </span>
                      {!cat.is_active && <Badge>{t.hiddenBadge}</Badge>}
                    </div>
                    {isOwner && (
                      <div className="flex items-center gap-1 rounded-full bg-surface-2/80 p-1 backdrop-blur">
                        <IconButton
                          label={`${t.moveUp}: ${cat.name}`}
                          disabled={index === 0}
                          onClick={() => void move(index, -1)}
                          className="rounded-full hover:bg-surface"
                        >
                          <IconUp size={18} />
                        </IconButton>
                        <IconButton
                          label={`${t.moveDown}: ${cat.name}`}
                          disabled={index === menu.categories.length - 1}
                          onClick={() => void move(index, 1)}
                          className="rounded-full hover:bg-surface"
                        >
                          <IconDown size={18} />
                        </IconButton>
                        <IconButton
                          label={`${t.renameCategory}: ${cat.name}`}
                          onClick={() => setCategoryModal({ mode: 'rename', category: cat })}
                          className="rounded-full hover:bg-surface"
                        >
                          <IconEdit size={18} />
                        </IconButton>
                        <button
                          type="button"
                          className="min-h-11 whitespace-nowrap rounded-full px-3 text-sm font-bold text-accent-text hover:bg-primary-soft"
                          aria-label={`${cat.is_active ? t.hideCategory : t.showCategory}: ${cat.name}`}
                          onClick={() =>
                            void run(
                              () => api.updateCategory(cat.id, { is_active: !cat.is_active }),
                              t.saved,
                            )
                          }
                        >
                          {cat.is_active ? t.hide : t.show}
                        </button>
                        <IconButton
                          label={`${t.delete}: ${cat.name}`}
                          onClick={() => setDeleteCategory(cat)}
                          className="rounded-full text-danger hover:bg-surface"
                        >
                          <IconTrash size={18} />
                        </IconButton>
                      </div>
                    )}
                  </div>

                  {items.length === 0 ? (
                    <p className="px-5 py-4 text-base text-muted">{t.noItems}</p>
                  ) : (
                    <ul className="grid gap-2.5 px-2.5 pb-1 sm:grid-cols-2 md:gap-3 md:px-5 xl:grid-cols-3">
                      {items.map((item) => (
                        <li
                          key={item.id}
                          className={`group flex flex-col gap-2.5 rounded-3xl border bg-surface p-2.5 shadow-sm transition hover:-translate-y-0.5 hover:border-primary hover:shadow-card md:p-3 ${
                            item.is_available ? 'border-line/70' : 'border-dashed border-line'
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            {item.image_url ? (
                              <img
                                src={item.image_url}
                                alt=""
                                loading="lazy"
                                className={`h-20 w-20 shrink-0 rounded-2xl object-cover shadow-sm ${item.is_available ? '' : 'grayscale'}`}
                              />
                            ) : (
                              <span
                                aria-hidden
                                className={`relative grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-2xl bg-linear-to-br ${
                                  item.is_veg
                                    ? 'from-success-soft to-primary-soft text-success'
                                    : 'from-coral-soft to-primary-soft text-[#c2382f]'
                                } ${item.is_available ? '' : 'grayscale'}`}
                              >
                                <span className="absolute -bottom-3 -right-3 h-10 w-10 rounded-full bg-white/50 dark:bg-white/10" />
                                <svg
                                  viewBox="0 0 20 20"
                                  className="absolute left-1.5 top-1.5 h-3.5 w-3.5 text-[#ffb21e]"
                                  fill="currentColor"
                                >
                                  <path d="M10 1l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" />
                                </svg>
                                <CategoryIcon name={cat.name} size={34} />
                              </span>
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-accent-text">#{cat.name}</p>
                              <div className="mt-0.5 flex items-center gap-2">
                                <VegMark veg={item.is_veg} />
                                <p
                                  className={`break-words text-base font-extrabold leading-snug ${item.is_available ? '' : 'text-muted line-through'}`}
                                >
                                  {item.name}
                                </p>
                              </div>
                              <p className="mt-1 text-[15px] font-extrabold text-accent-text">
                                {formatRupees(item.price)}
                                {!item.is_available && (
                                  <span className="font-medium text-muted"> · {t.outOfStock}</span>
                                )}
                              </p>
                            </div>
                          </div>
                          {isOwner ? (
                            <div className="flex items-center justify-between gap-2 border-t border-dashed border-line pt-2.5">
                              <button
                                type="button"
                                role="switch"
                                aria-checked={item.is_available}
                                aria-label={`${t.available}: ${item.name}`}
                                onClick={() => void toggleAvailable(item, !item.is_available)}
                                className={`inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-full py-1 pl-1 pr-3.5 text-sm font-bold transition ${
                                  item.is_available
                                    ? 'bg-success-soft text-success'
                                    : 'bg-danger-soft text-danger'
                                }`}
                              >
                                <span
                                  aria-hidden
                                  className={`relative h-6 w-10 rounded-full transition ${item.is_available ? 'bg-success' : 'bg-line'}`}
                                >
                                  <span
                                    className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${item.is_available ? 'left-[1.125rem]' : 'left-0.5'}`}
                                  />
                                </span>
                                {item.is_available ? t.available : t.outOfStock}
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditing({ categoryId: cat.id, item })}
                                aria-label={`${t.edit}: ${item.name}`}
                                className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-surface-2 px-4 text-sm font-extrabold text-ink transition hover:bg-primary hover:text-[#1b1b23]"
                              >
                                <IconEdit size={16} />
                                {t.edit}
                              </button>
                            </div>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                  {isOwner && (
                    <div className="px-2.5 pb-3 pt-2.5 md:px-5 md:pb-5 md:pt-3">
                      <button
                        type="button"
                        onClick={() => setEditing({ categoryId: cat.id, item: null })}
                        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-primary/50 bg-primary-soft/40 font-extrabold text-accent-text transition hover:bg-primary-soft"
                      >
                        <IconPlus size={18} />
                        {t.addItem}
                      </button>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}

      <CategoryModal
        state={categoryModal}
        onClose={() => setCategoryModal(null)}
        onSave={async (name) => {
          if (categoryModal?.mode === 'rename') {
            await api.updateCategory(categoryModal.category.id, { name });
          } else {
            await api.createCategory(restaurant.id, name, menu.categories.length);
          }
          toast.show(t.saved);
          setCategoryModal(null);
          await reload();
        }}
      />

      <ConfirmDialog
        open={deleteCategory !== null}
        title={`${t.delete}: ${deleteCategory?.name ?? ''}`}
        body={t.confirmDeleteItem}
        confirmLabel={t.delete}
        danger
        onCancel={() => setDeleteCategory(null)}
        onConfirm={() => {
          const cat = deleteCategory;
          setDeleteCategory(null);
          if (!cat) return;
          void run(async () => {
            await api.updateCategory(cat.id, { deleted_at: new Date().toISOString() });
            toast.show(t.deleted, 'success', {
              label: t.undo,
              onClick: () => void run(() => api.updateCategory(cat.id, { deleted_at: null })),
            });
          });
        }}
      />

      {editing && (
        <ItemEditor
          restaurantId={restaurant.id}
          categoryId={editing.categoryId}
          item={editing.item}
          menu={menu}
          sortOrder={menu.items.length}
          onClose={() => setEditing(null)}
          onChanged={reload}
          onDeleted={(item) => {
            setEditing(null);
            toast.show(t.itemDeleted, 'success', {
              label: t.undo,
              onClick: () => void run(() => api.updateItem(item.id, { deleted_at: null })),
            });
            void reload();
          }}
        />
      )}
    </>
  );
}

function CategoryModal({
  state,
  onClose,
  onSave,
}: {
  state: { mode: 'add' } | { mode: 'rename'; category: Category } | null;
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastState, setLastState] = useState(state);
  if (state !== lastState) {
    setLastState(state);
    setName(state?.mode === 'rename' ? state.category.name : '');
    setError(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = categorySchema.safeParse({ name });
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    setBusy(true);
    try {
      await onSave(parsed.data.name);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={state !== null}
      onClose={onClose}
      title={state?.mode === 'rename' ? t.renameCategory : t.addCategory}
    >
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Input
          label={t.categoryName}
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={error}
          maxLength={60}
          autoFocus
        />
        <Button type="submit" block loading={busy}>
          {t.save}
        </Button>
      </form>
    </Modal>
  );
}
