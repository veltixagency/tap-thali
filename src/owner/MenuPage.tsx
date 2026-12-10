import { useState, type FormEvent } from 'react';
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
  const [editing, setEditing] = useState<{ categoryId: string; item: MenuItem | null } | null>(
    null,
  );
  const [deleteCategory, setDeleteCategory] = useState<Category | null>(null);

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
        <div className="flex flex-col gap-4">
          {menu.categories.map((cat, index) => {
            const items = menu.items.filter((i) => i.category_id === cat.id);
            return (
              <Card key={cat.id} className="p-0">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
                  <div className="flex items-center gap-2">
                    <h2 className="text-lg font-bold">{cat.name}</h2>
                    {!cat.is_active && <Badge>{t.hiddenBadge}</Badge>}
                    <span className="text-sm text-muted">· {items.length}</span>
                  </div>
                  {isOwner && (
                    <div className="flex items-center">
                      <IconButton
                        label={`${t.moveUp}: ${cat.name}`}
                        disabled={index === 0}
                        onClick={() => void move(index, -1)}
                      >
                        ↑
                      </IconButton>
                      <IconButton
                        label={`${t.moveDown}: ${cat.name}`}
                        disabled={index === menu.categories.length - 1}
                        onClick={() => void move(index, 1)}
                      >
                        ↓
                      </IconButton>
                      <IconButton
                        label={`${t.renameCategory}: ${cat.name}`}
                        onClick={() => setCategoryModal({ mode: 'rename', category: cat })}
                      >
                        ✎
                      </IconButton>
                      <Button
                        variant="ghost"
                        className="whitespace-nowrap px-2 text-sm"
                        aria-label={`${cat.is_active ? t.hideCategory : t.showCategory}: ${cat.name}`}
                        onClick={() =>
                          void run(
                            () => api.updateCategory(cat.id, { is_active: !cat.is_active }),
                            t.saved,
                          )
                        }
                      >
                        {cat.is_active ? t.hide : t.show}
                      </Button>
                      <IconButton
                        label={`${t.delete}: ${cat.name}`}
                        onClick={() => setDeleteCategory(cat)}
                      >
                        🗑
                      </IconButton>
                    </div>
                  )}
                </div>

                {items.length === 0 ? (
                  <p className="px-4 py-4 text-base text-muted">{t.noItems}</p>
                ) : (
                  <ul className="divide-y divide-line">
                    {items.map((item) => (
                      <li
                        key={item.id}
                        className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3"
                      >
                        {item.image_url ? (
                          <img
                            src={item.image_url}
                            alt=""
                            loading="lazy"
                            className="h-12 w-12 shrink-0 rounded-xl object-cover sm:h-14 sm:w-14"
                          />
                        ) : (
                          <span
                            aria-hidden
                            className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-surface-2 text-xl text-muted sm:h-14 sm:w-14"
                          >
                            🍽
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <VegMark veg={item.is_veg} />
                            <p
                              className={`text-base font-semibold break-words ${item.is_available ? '' : 'text-muted line-through'}`}
                            >
                              {item.name}
                            </p>
                          </div>
                          <p className="text-sm text-muted">
                            {formatRupees(item.price)}
                            {!item.is_available && ` · ${t.outOfStock}`}
                          </p>
                        </div>
                        {isOwner ? (
                          <div className="flex w-full justify-end gap-2 sm:w-auto">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={item.is_available}
                              aria-label={`${t.available}: ${item.name}`}
                              onClick={() => void toggleAvailable(item, !item.is_available)}
                              className={`min-h-11 whitespace-nowrap rounded-xl px-3 text-sm font-semibold ${item.is_available ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'}`}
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
                  <div className="border-t border-line px-4 py-2">
                    <Button
                      variant="ghost"
                      onClick={() => setEditing({ categoryId: cat.id, item: null })}
                    >
                      + {t.addItem}
                    </Button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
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
          sortOrder={menu.items.filter((i) => i.category_id === editing.categoryId).length}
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
