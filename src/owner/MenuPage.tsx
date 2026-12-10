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
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  IconButton,
  IconDish,
  IconDown,
  IconEdit,
  IconPlus,
  IconTrash,
  IconUp,
  Input,
  Modal,
  PageHeader,
  SkeletonList,
  useToast,
  VegMark,
} from '../ui';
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

  return (
    <>
      <PageHeader
        title={t.menuTitle}
        subtitle={t.menuSubtitle}
        actions={
          isOwner && (
            <Button onClick={() => setCategoryModal({ mode: 'add' })}>+ {t.addCategory}</Button>
          )
        }
      />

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
          <div
            role="group"
            aria-label={t.filterByCategory}
            className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1"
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
                  className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-bold shadow-card transition-colors ${
                    active ? 'bg-accent text-on-accent' : 'bg-surface text-ink-2 hover:bg-surface-2'
                  }`}
                >
                  {c.name}
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs ${active ? 'bg-white/70' : 'bg-surface-2'}`}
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
                <Card key={cat.id} className="p-0">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-1 pt-3 md:px-5 md:pb-2 md:pt-4">
                    <div className="flex items-center gap-2">
                      <h2 className="text-xl font-extrabold">{cat.name}</h2>
                      {!cat.is_active && <Badge>{t.hiddenBadge}</Badge>}
                      <span className="text-sm font-bold text-muted">{items.length}</span>
                    </div>
                    {isOwner && (
                      <div className="flex items-center gap-1">
                        <IconButton
                          label={`${t.moveUp}: ${cat.name}`}
                          disabled={index === 0}
                          onClick={() => void move(index, -1)}
                          className="rounded-full bg-surface-2"
                        >
                          <IconUp size={18} />
                        </IconButton>
                        <IconButton
                          label={`${t.moveDown}: ${cat.name}`}
                          disabled={index === menu.categories.length - 1}
                          onClick={() => void move(index, 1)}
                          className="rounded-full bg-surface-2"
                        >
                          <IconDown size={18} />
                        </IconButton>
                        <IconButton
                          label={`${t.renameCategory}: ${cat.name}`}
                          onClick={() => setCategoryModal({ mode: 'rename', category: cat })}
                          className="rounded-full bg-surface-2"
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
                          className="rounded-full bg-surface-2"
                        >
                          <IconTrash size={18} />
                        </IconButton>
                      </div>
                    )}
                  </div>

                  {items.length === 0 ? (
                    <p className="px-5 py-4 text-base text-muted">{t.noItems}</p>
                  ) : (
                    <ul className="flex flex-col gap-1 px-2">
                      {items.map((item) => (
                        <li
                          key={item.id}
                          className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl px-2 py-2 hover:bg-surface-2/60 md:gap-x-4 md:px-3 md:py-3"
                        >
                          {item.image_url ? (
                            <img
                              src={item.image_url}
                              alt=""
                              loading="lazy"
                              className="h-14 w-14 shrink-0 rounded-2xl object-cover md:h-[72px] md:w-[72px]"
                            />
                          ) : (
                            <span
                              aria-hidden
                              className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-chip text-accent-text md:h-[72px] md:w-[72px]"
                            >
                              <IconDish size={24} />
                            </span>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-medium text-accent-text md:text-sm">
                              #{cat.name}
                            </p>
                            <div className="flex items-center gap-2">
                              <VegMark veg={item.is_veg} />
                              <p
                                className={`break-words text-base font-bold ${item.is_available ? '' : 'text-muted line-through'}`}
                              >
                                {item.name}
                              </p>
                            </div>
                            <p className="text-[15px] font-bold text-ink-2">
                              {formatRupees(item.price)}
                              {!item.is_available && (
                                <span className="font-medium text-muted"> · {t.outOfStock}</span>
                              )}
                            </p>
                          </div>
                          {isOwner ? (
                            <div className="flex w-full justify-end gap-2 pl-[68px] sm:w-auto sm:pl-0">
                              <button
                                type="button"
                                role="switch"
                                aria-checked={item.is_available}
                                aria-label={`${t.available}: ${item.name}`}
                                onClick={() => void toggleAvailable(item, !item.is_available)}
                                className={`min-h-11 whitespace-nowrap rounded-xl px-4 text-sm font-bold ${
                                  item.is_available
                                    ? 'bg-success-soft text-success'
                                    : 'border border-danger text-danger'
                                }`}
                              >
                                {item.is_available ? t.available : t.outOfStock}
                              </button>
                              <Button
                                variant="secondary"
                                onClick={() => setEditing({ categoryId: cat.id, item })}
                                aria-label={`${t.edit}: ${item.name}`}
                              >
                                {t.edit}
                              </Button>
                            </div>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                  {isOwner && (
                    <div className="px-3 pb-3 pt-1 md:px-5 md:pb-4 md:pt-2">
                      <button
                        type="button"
                        onClick={() => setEditing({ categoryId: cat.id, item: null })}
                        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-line font-bold text-accent-text hover:bg-primary-soft"
                      >
                        <IconPlus size={18} />
                        {t.addItem}
                      </button>
                    </div>
                  )}
                </Card>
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
