import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiRequest } from "../../api";
import ImageCropDialog from "../../components/ImageCropDialog";
import { drawImageCrop } from "../../components/image-crop";
import type { ImageCrop } from "../../components/image-crop";
import { useApiResource } from "../../components/useApiResource";
import { formatAmount } from "../wallet/wallet";
import { MAX_IMAGE_BYTES, MAX_STOCK, STORE_PATH } from "./store";
import type { DraftImage, ManagedProduct } from "./store";
import { StoreImage } from "./StoreUI";

const ACCEPT = "image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif";
const MAX_SOURCE_BYTES = 50_000_000;

async function prepareImage(image: ImageBitmap, crop: ImageCrop, background: string): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(768, Math.max(1, Math.round(crop.size)));
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Не удалось подготовить изображение.");
  drawImageCrop(context, image, crop, background);
  for (const quality of [0.86, 0.72, 0.58]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob?.type === "image/jpeg" && blob.size <= MAX_IMAGE_BYTES) return blob;
  }
  throw new Error("Не удалось уменьшить изображение до 500 КБ.");
}

function encodeImage(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(new Error("Не удалось прочитать изображение."));
    reader.readAsDataURL(blob);
  });
}

function ImagePicker({ slot, image, disabled, onPick, onRemove }: {
  slot: number;
  image?: DraftImage;
  disabled: boolean;
  onPick: (file: File, slot: number) => void;
  onRemove: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const label = slot === 0 ? "обложку" : "дополнительное фото";
  return <div className="store-picker" onDragOver={(event) => {
    if (!disabled) event.preventDefault();
  }} onDrop={(event) => {
    event.preventDefault();
    if (!disabled && event.dataTransfer.files[0]) onPick(event.dataTransfer.files[0], slot);
  }}>
    <input ref={input} hidden type="file" accept={ACCEPT} onChange={(event) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) onPick(file, slot);
    }} />
    {image && <StoreImage id={image.id} file={image.file} />}
    <div className="store-actions">
      <button type="button" disabled={disabled} onClick={() => input.current?.click()}>
        {image ? `Заменить ${label}` : `Добавить ${label}`}
      </button>
      {image && <button type="button" disabled={disabled} onClick={onRemove}>Удалить</button>}
    </div>
  </div>;
}

export default function ProductEditor({ product, onClose, onSaved }: {
  product: ManagedProduct | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [key] = useState(() => crypto.randomUUID());
  const [title, setTitle] = useState(product?.title ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [extra, setExtra] = useState(product?.extra_description ?? "");
  const [notice, setNotice] = useState(product?.purchase_notice ?? "");
  const [currency, setCurrency] = useState(product ? String(product.currency_id) : "");
  const [price, setPrice] = useState(product?.price ?? "");
  const [stock, setStock] = useState(String(product?.stock ?? 0));
  const [automatic, setAutomatic] = useState(product?.automatic ?? false);
  const [published, setPublished] = useState(product?.published ?? false);
  const [images, setImages] = useState<DraftImage[]>(product?.images ?? []);
  const [cropDraft, setCropDraft] = useState<{ image: ImageBitmap; slot: number }>();
  const [openingImage, setOpeningImage] = useState(false);
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const options = useApiResource<Record<string, string>>(`${STORE_PATH}/currencies`, revision);
  const currencies = Object.entries(options.data ?? {}).sort((left, right) => left[1].localeCompare(right[1], "ru"));
  const existingCurrency = product && !options.data?.[product.currency_id];
  const cover = images.find((image) => image.slot === 0);
  const additional = images.filter((image) => image.slot !== 0).sort((a, b) => a.slot - b.slot);
  const nextSlot = [1, 2, 3, 4, 5].find((slot) => !additional.some((image) => image.slot === slot));
  const preview = cover ?? additional[0];
  const locked = saving || openingImage || cropDraft !== undefined;
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => () => cropDraft?.image.close(), [cropDraft]);

  async function pickImage(file: File, slot: number) {
    if (locked) return;
    setError(undefined);
    setOpeningImage(true);
    try {
      if (file.size > MAX_SOURCE_BYTES) throw new Error("Выберите изображение размером до 50 МБ.");
      if (!/\.(jpe?g|png|gif|webp)$/i.test(file.name) && !/^image\/(jpeg|png|gif|webp)$/.test(file.type)) {
        throw new Error("Выберите изображение JPEG, PNG, GIF или WebP.");
      }
      const image = await createImageBitmap(file).catch(() => { throw new Error("Не удалось открыть изображение."); });
      if (mounted.current) setCropDraft({ image, slot });
      else image.close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Не удалось открыть изображение.");
    } finally {
      setOpeningImage(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked) return;
    setSaving(true);
    setError(undefined);
    try {
      await apiRequest(product ? `${STORE_PATH}/products/${product.id}` : `${STORE_PATH}/products`, {
        method: product ? "PUT" : "POST",
        headers: product ? undefined : { "Idempotency-Key": key },
        body: JSON.stringify({
          title, description, extra_description: extra, purchase_notice: notice,
          currency_id: Number(currency), price, stock: Number(stock), automatic, published, version: product?.version,
          images: images.map(({ slot, id, data }) => ({ slot, id, data })),
        }),
      });
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Не удалось сохранить товар.");
    } finally {
      setSaving(false);
    }
  }

  return <>
    <form className="store-editor" onSubmit={(event) => void save(event)}>
      <div className="store-editor-heading">
        <div><h2>{title || (product ? "Изменить товар" : "Новый товар")}</h2>
          <span className="store-secondary">{published ? "Опубликован" : "Черновик"}</span></div>
        <div className="store-actions">
          <button type="button" disabled={locked} onClick={onClose}>Отмена</button>
          <button className="primary" type="submit" disabled={locked || !currency}>Сохранить</button>
        </div>
      </div>
      <div className="store-editor-layout">
        <fieldset className="store-editor-fields" disabled={locked}>
          <section aria-labelledby="store-editor-main" className="store-editor-section">
            <h3 id="store-editor-main">Основное</h3>
            <label className="field">Название<input value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={160} /></label>
            <label className="field">Описание<textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={2000} rows={4} /></label>
          </section>
          <section aria-labelledby="store-editor-price" className="store-editor-section">
            <h3 id="store-editor-price">Цена и наличие</h3>
            <div className="store-fields">
              <label className="field">Валюта<select value={currency} required onChange={(event) => setCurrency(event.target.value)}>
                <option value="">Выберите валюту</option>
                {existingCurrency && <option value={product.currency_id}>{product.currency_name ?? `Валюта №${product.currency_id}`}</option>}
                {currencies.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select></label>
              <label className="field">Цена<input inputMode="numeric" pattern="[0-9]+" maxLength={19}
                value={price} onChange={(event) => setPrice(event.target.value)} required /></label>
              <label className="field">Остаток<input type="number" min={0} step={1} max={MAX_STOCK}
                value={stock} onChange={(event) => setStock(event.target.value)} required /></label>
            </div>
            {options.error && <p className="error">{options.error} <button type="button"
              onClick={() => setRevision((value) => value + 1)}>Повторить</button></p>}
            {options.data && !currencies.length && !product &&
              <p>Разрешите использование опубликованной валюты в магазине в настройках портала.</p>}
          </section>
          <section aria-labelledby="store-editor-gallery" className="store-editor-section">
            <h3 id="store-editor-gallery">Галерея</h3>
            <p className="store-secondary">JPEG, PNG, GIF или WebP до 50 МБ. До пяти дополнительных фото.</p>
            <div className="store-editor-gallery">
              <ImagePicker slot={0} image={cover} disabled={locked} onPick={(file, slot) => void pickImage(file, slot)}
                onRemove={() => setImages((values) => values.filter((image) => image.slot !== 0))} />
              {additional.map((image) => <ImagePicker key={image.slot} slot={image.slot} image={image}
                disabled={locked} onPick={(file, slot) => void pickImage(file, slot)}
                onRemove={() => setImages((values) => values.filter(({ slot }) => slot !== image.slot))} />)}
              {nextSlot !== undefined && <ImagePicker slot={nextSlot} disabled={locked}
                onPick={(file, slot) => void pickImage(file, slot)} onRemove={() => {}} />}
            </div>
          </section>
          <section aria-labelledby="store-editor-extra" className="store-editor-section">
            <h3 id="store-editor-extra">Дополнительно</h3>
            <label className="field">Завершение заказа<select value={automatic ? "auto" : "manual"}
              onChange={(event) => setAutomatic(event.target.value === "auto")}>
              <option value="manual">Вручную</option>
              <option value="auto">Автоматически</option>
            </select></label>
            <label className="field">Дополнительное описание в форме заказа
              <textarea value={extra} onChange={(event) => setExtra(event.target.value)} maxLength={2000} rows={3} />
            </label>
            <label className="field">Уведомление о покупке
              <textarea value={notice} onChange={(event) => setNotice(event.target.value)} maxLength={500} rows={2} />
            </label>
            <label className="field">Достижение при получении
              <select disabled><option>Будет доступно после подключения достижений</option></select>
            </label>
            <label><input type="checkbox" checked={published} onChange={(event) => setPublished(event.target.checked)} /> Опубликовать</label>
          </section>
        </fieldset>
        <aside className="store-preview" aria-label="Превью карточки">
          <h3>Превью карточки</h3>
          <article className="store-product">
            <StoreImage id={preview?.id} file={preview?.file} />
            <div className="store-product-body">
              <div className="store-card-meta">
                <strong>{/^[0-9]+$/.test(price) ? formatAmount(price) : "0"} {options.data?.[currency] ?? (existingCurrency ? product.currency_name : "")}</strong>
                <span className={Number(stock) > 0 ? "store-in-stock" : "store-out-of-stock"}>{Number(stock) > 0 ? "В наличии" : "Нет в наличии"}</span>
              </div>
              <h3>{title || "Без названия"}</h3>
              {description && <p className="store-preview-description">{description}</p>}
              <button type="button" className="store-order-button" disabled>Заказать</button>
            </div>
          </article>
        </aside>
      </div>
      {error && <div className="error store-editor-error" role="alert">{error}</div>}
    </form>
    {cropDraft && <ImageCropDialog variant="product" image={cropDraft.image} onClose={() => setCropDraft(undefined)}
      onSave={async (crop, background) => {
        const file = await prepareImage(cropDraft.image, crop, background);
        const data = await encodeImage(file);
        setImages((values) => [...values.filter((item) => item.slot !== cropDraft.slot), { slot: cropDraft.slot, file, data }]);
        setCropDraft(undefined);
      }} />}
  </>;
}
