import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../../api";
import ImageCropDialog from "../../components/ImageCropDialog";
import { drawImageCrop } from "../../components/image-crop";
import type { ImageCrop } from "../../components/image-crop";
import { CurrencyIcon, WalletDialog } from "./WalletUI";
import RequiredMark from "../../components/RequiredMark";
import { walletError } from "./wallet";
import type { Currency, CurrencyForm } from "./wallet";

const EMPTY: CurrencyForm = {
  name: "", description: "", icon_png: null, published: false,
  allow_rewards: false, allow_store: false, allow_gifts: false, show_in_toolbar: true,
};

const OPTIONS = [
  ["published", "Опубликовать"],
  ["allow_rewards", "Доступно в качестве награды"],
  ["allow_store", "Доступно для оплаты в магазине"],
  ["allow_gifts", "Доступно для дарения сотрудникам"],
  ["show_in_toolbar", "Показывать в верхней панели"],
] as const;

function decodeIcon(file: File): Promise<ImageBitmap> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5_000_000) {
    throw new Error("Выберите PNG, JPEG или WebP размером до 5 МБ.");
  }
  return createImageBitmap(file).catch(() => {
    throw new Error("Не удалось открыть выбранное изображение.");
  });
}

function prepareIcon(image: ImageBitmap, crop: ImageCrop): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 96;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Не удалось подготовить иконку.");
  drawImageCrop(context, image, crop);
  const png = canvas.toDataURL("image/png").split(",")[1];
  if (!png) throw new Error("Не удалось подготовить иконку.");
  return png;
}

function CurrencyEditor({ currency, onClose, onSaved }: {
  currency: Currency | null; onClose: () => void; onSaved: (currency: Currency) => void;
}) {
  const [form, setForm] = useState<CurrencyForm>(currency ?? EMPTY);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [cropImage, setCropImage] = useState<ImageBitmap | null>(null);
  const [error, setError] = useState("");
  const pendingImage = useRef<AbortController | null>(null);

  useEffect(() => () => pendingImage.current?.abort(), []);
  useEffect(() => () => cropImage?.close(), [cropImage]);

  async function save() {
    setBusy(true);
    setError("");
    try {
      const path = currency ? `/api/wallet/currencies/${currency.id}` : "/api/wallet/currencies";
      onSaved(await apiRequest<Currency>(path, { method: currency ? "PUT" : "POST", body: JSON.stringify(form) }));
    } catch (failure) {
      setError(walletError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function openCrop(file: File) {
    pendingImage.current?.abort();
    const request = new AbortController();
    pendingImage.current = request;
    setUploading(true);
    setError("");
    try {
      const image = await decodeIcon(file);
      if (request.signal.aborted) {
        image.close();
        return;
      }
      setCropImage(image);
    } catch (failure) {
      if (!request.signal.aborted) setError(walletError(failure));
    } finally {
      if (!request.signal.aborted) setUploading(false);
    }
  }

  const editingLocked = busy || uploading || cropImage !== null;
  const canSave = !editingLocked && Boolean(form.name.trim() && form.icon_png);

  return (
    <>
      <WalletDialog title={currency ? "Изменить валюту" : "Создать валюту"} onClose={onClose} busy={editingLocked}>
        <form className="wallet-form" onSubmit={(event) => { event.preventDefault(); if (canSave) void save(); }}>
          <label className="field">
            <span className="field-title">Название<RequiredMark /></span>
            <input required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <label className="field">
            Описание
            <textarea maxLength={1000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </label>
          <div className="currency-editor-icon">
            <CurrencyIcon currency={form} />
            <label className="field">
              <span className="field-title">Иконка валюты<RequiredMark /></span>
              <input type="file" accept="image/png,image/jpeg,image/webp" required={!form.icon_png} disabled={editingLocked}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void openCrop(file);
                }} />
            </label>
          </div>
          <fieldset className="wallet-options">
            <legend>Доступность</legend>
            {OPTIONS.map(([key, label]) => (
              <label key={key}>
                <input type="checkbox" checked={form[key]} disabled={key === "published" && Boolean(currency?.archived_at)}
                  onChange={(e) => setForm({ ...form, [key]: e.target.checked })} />
                {label}
              </label>
            ))}
          </fieldset>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="row wallet-actions">
            <button className="primary" disabled={!canSave}>Сохранить</button>
            <button type="button" disabled={editingLocked} onClick={onClose}>Отмена</button>
          </div>
        </form>
      </WalletDialog>
      {cropImage && <ImageCropDialog
        variant="currency"
        image={cropImage}
        onClose={() => setCropImage(null)}
        onSave={(crop) => {
          const icon = prepareIcon(cropImage, crop);
          setForm((current) => ({ ...current, icon_png: icon }));
        }}
      />}
    </>
  );
}

export default function CurrenciesPage({ onChanged }: { onChanged: () => void }) {
  const [catalog, setCatalog] = useState<Currency[] | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [editor, setEditor] = useState<{ currency: Currency | null } | null>(null);
  const [error, setError] = useState("");
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<Currency[]>("/api/wallet/currencies", { signal: controller.signal }).then(setCatalog).catch((failure) => {
      if (!controller.signal.aborted) setError(walletError(failure));
    });
    return () => controller.abort();
  }, []);

  function saveLocally(currency: Currency) {
    setCatalog((current) => [...(current ?? []).filter(({ id }) => id !== currency.id), currency]
      .sort((a, b) => a.name.localeCompare(b.name, "ru")));
    setEditor(null);
    onChanged();
  }

  async function toggleArchive(currency: Currency) {
    setError("");
    setUpdating(true);
    try {
      saveLocally(await apiRequest<Currency>(
        `/api/wallet/currencies/${currency.id}/archive?archived=${!currency.archived_at}`, { method: "PUT" },
      ));
    } catch (failure) {
      setError(walletError(failure));
    } finally {
      setUpdating(false);
    }
  }

  const visibleCurrencies = catalog?.filter((currency) => Boolean(currency.archived_at) === showArchived);

  return (
    <section className="wallet-section">
      <div className="wallet-section-heading">
        <h2>Валюты</h2>
        <select className="currency-filter" aria-label="Статус валют"
          value={showArchived ? "archived" : "current"} onChange={(event) => setShowArchived(event.target.value === "archived")}>
          <option value="current">Актуальные</option>
          <option value="archived">В архиве</option>
        </select>
        <button className="primary" disabled={!catalog} onClick={() => setEditor({ currency: null })}>Создать валюту</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!catalog && !error && <p className="muted" role="status">Загрузка валют…</p>}
      {visibleCurrencies?.length === 0 && <p className="muted">
        {showArchived ? "В архиве пока нет валют." : "Актуальных валют пока нет."}
      </p>}
      {visibleCurrencies?.map((currency) => (
        <article className="currency-row" key={currency.id}>
          <CurrencyIcon currency={currency} />
          <div className="currency-row-detail">
            <strong>{currency.name}</strong>
            {currency.description && <span>{currency.description}</span>}
          </div>
          <span className="muted">{currency.archived_at ? "В архиве" : currency.published ? "Опубликована" : "Черновик"}</span>
          <div className="row wallet-actions">
            <button disabled={updating} onClick={() => setEditor({ currency })}>Изменить</button>
            <button disabled={updating} onClick={() => void toggleArchive(currency)}>
              {currency.archived_at ? "Вернуть из архива" : "В архив"}
            </button>
          </div>
        </article>
      ))}
      {editor && <CurrencyEditor currency={editor.currency} onClose={() => setEditor(null)} onSaved={saveLocally} />}
    </section>
  );
}
