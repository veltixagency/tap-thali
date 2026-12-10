import { useRef, useState, type FormEvent } from 'react';
import * as api from '../lib/api';
import { friendlyError } from '../lib/errors';
import { compressImage, ACCEPTED_TYPES } from '../lib/image';
import { t } from '../lib/strings';
import type { MenuData, MenuItem } from '../lib/types';
import { fieldErrors, itemSchema } from '../lib/validation';
import { Button, ConfirmDialog, Input, Modal, Textarea, Toggle, useToast } from '../ui';
import { AddOnsEditor } from './AddOnsEditor';

export function ItemEditor({
  restaurantId,
  categoryId,
  item,
  menu,
  sortOrder,
  onClose,
  onChanged,
  onDeleted,
}: {
  restaurantId: string;
  categoryId: string;
  item: MenuItem | null;
  menu: MenuData;
  sortOrder: number;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onDeleted: (item: MenuItem) => void;
}) {
  const toast = useToast();
  const [saved, setSaved] = useState<MenuItem | null>(item);
  const [name, setName] = useState(item?.name ?? '');
  const [description, setDescription] = useState(item?.description ?? '');
  const [price, setPrice] = useState(item ? String(item.price) : '');
  const [costPrice, setCostPrice] = useState(
    item?.cost_price != null ? String(item.cost_price) : '',
  );
  const [isVeg, setIsVeg] = useState(item?.is_veg ?? true);
  const [isAvailable, setIsAvailable] = useState(item?.is_available ?? true);
  const [imageUrl, setImageUrl] = useState<string | null>(item?.image_url ?? null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  async function onPhoto(file: File | undefined) {
    if (!file) return;
    if (!ACCEPTED_TYPES.includes(file.type)) {
      setErrors((e) => ({ ...e, photo: t.photoWrongType }));
      return;
    }
    setUploading(true);
    setErrors((e) => ({ ...e, photo: '' }));
    try {
      const blob = await compressImage(file);
      const url = await api.uploadMenuImage(restaurantId, blob, name || 'item');
      setImageUrl(url);
    } catch (e) {
      const msg =
        e instanceof Error && e.message === 'PHOTO_TOO_BIG' ? t.photoTooBig : friendlyError(e);
      setErrors((prev) => ({ ...prev, photo: msg }));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = itemSchema.safeParse({
      name,
      description,
      price,
      cost_price: costPrice,
      is_veg: isVeg,
      is_available: isAvailable,
    });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const input = { ...parsed.data, image_url: imageUrl };
      const result = saved
        ? await api.updateItem(saved.id, input)
        : await api.createItem(restaurantId, categoryId, input, sortOrder);
      setSaved(result);
      toast.show(t.saved);
      await onChanged();
      if (saved) onClose();
    } catch (err) {
      setErrors({ name: friendlyError(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={saved ? t.editItem : t.addItem} sheet>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <div className="flex items-center gap-4">
          {imageUrl ? (
            <img src={imageUrl} alt="" className="h-20 w-20 rounded-2xl object-cover" />
          ) : (
            <span
              aria-hidden
              className="grid h-20 w-20 place-items-center rounded-2xl bg-surface-2 text-3xl text-muted"
            >
              🍽
            </span>
          )}
          <div className="flex flex-col gap-1">
            <span className="text-sm font-semibold">{t.photo}</span>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                loading={uploading}
                onClick={() => fileInput.current?.click()}
              >
                {imageUrl ? t.changePhoto : t.choosePhoto}
              </Button>
              {imageUrl && (
                <Button variant="ghost" onClick={() => setImageUrl(null)}>
                  {t.removePhoto}
                </Button>
              )}
            </div>
            <input
              ref={fileInput}
              type="file"
              accept={ACCEPTED_TYPES.join(',')}
              className="sr-only"
              aria-label={t.choosePhoto}
              tabIndex={-1}
              onChange={(e) => void onPhoto(e.target.files?.[0])}
            />
            {uploading && <span className="text-sm text-muted">{t.uploading}</span>}
            {errors.photo && (
              <span role="alert" className="text-sm font-medium text-danger">
                {errors.photo}
              </span>
            )}
          </div>
        </div>

        <Input
          label={t.itemName}
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={errors.name}
          maxLength={80}
        />
        <Textarea
          label={t.description}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          error={errors.description}
          maxLength={300}
        />
        <div className="grid grid-cols-2 gap-3">
          <Input
            label={t.price}
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            error={errors.price}
          />
          <Input
            label={t.costPrice}
            inputMode="decimal"
            value={costPrice}
            onChange={(e) => setCostPrice(e.target.value)}
            error={errors.cost_price}
            help={t.costPriceHelp}
          />
        </div>
        <Toggle label={t.vegLabel} checked={isVeg} onChange={setIsVeg} />
        <Toggle label={t.available} checked={isAvailable} onChange={setIsAvailable} />

        <div className="flex gap-3">
          {saved && (
            <Button variant="secondary" onClick={() => setConfirmDelete(true)}>
              {t.delete}
            </Button>
          )}
          <Button type="submit" block loading={busy}>
            {t.save}
          </Button>
        </div>
      </form>

      <div className="mt-6 border-t border-line pt-4">
        <h3 className="text-base font-bold">{t.addOns}</h3>
        <p className="mb-3 text-sm text-muted">{t.addOnsHelp}</p>
        {saved ? (
          <AddOnsEditor
            restaurantId={restaurantId}
            item={saved}
            menu={menu}
            onChanged={onChanged}
          />
        ) : (
          <p className="rounded-xl bg-surface-2 px-3 py-2 text-sm text-muted">{t.saveItemFirst}</p>
        )}
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title={`${t.delete}: ${saved?.name ?? ''}`}
        body={t.confirmDeleteItem}
        confirmLabel={t.delete}
        danger
        onCancel={() => setConfirmDelete(false)}
        onConfirm={async () => {
          if (!saved) return;
          try {
            await api.updateItem(saved.id, { deleted_at: new Date().toISOString() });
            setConfirmDelete(false);
            onDeleted(saved);
          } catch (err) {
            toast.show(friendlyError(err), 'error');
          }
        }}
      />
    </Modal>
  );
}
