import { useState } from "react";
import { ApiError, apiRequest } from "../../api";
import { useApiResource } from "../../components/useApiResource";
import { formatAmount } from "../wallet/wallet";
import { STORE_PATH, purchaseStorageKey } from "./store";
import type { Order, PendingPurchase } from "./store";
import { StoreDialog, StoreImage } from "./StoreUI";

export default function Checkout({ product, pending, userId, onClose, onPurchased }: {
  product: PendingPurchase["product"];
  pending: PendingPurchase | null;
  userId: number;
  onClose: () => void;
  onPurchased: (order: Order) => void;
}) {
  const [key] = useState(() => pending?.key ?? crypto.randomUUID());
  const [comment, setComment] = useState(pending?.comment ?? "");
  const [uncertain, setUncertain] = useState(pending !== null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [selectedImage, setSelectedImage] = useState(product.images[0]?.id);
  const balance = useApiResource<{ amount: string }>(
    uncertain ? null : `${STORE_PATH}/balance/${product.currency_id}`, revision, true,
  );
  const currentBalance = !uncertain && !balance.error ? balance.data : undefined;
  const affordable = currentBalance !== undefined && BigInt(currentBalance.amount) >= BigInt(product.price);

  return <StoreDialog title={product.title} onClose={onClose} busy={saving} wide>
    <div className="store-checkout-layout">
      <div className="store-checkout-gallery">
        <StoreImage id={selectedImage} />
        {product.images.length > 1 && <div className="store-gallery-thumbs">
          {product.images.map((image, index) => <button key={image.id} type="button" aria-label={`Фото ${index + 1}`}
            aria-pressed={image.id === selectedImage} onClick={() => setSelectedImage(image.id)}>
            <StoreImage id={image.id} />
          </button>)}
        </div>}
      </div>
      <form className="store-checkout-details" onSubmit={async (event) => {
        event.preventDefault();
        if (saving || (!uncertain && !affordable)) return;
        setError(undefined);
        setSaving(true);
        try {
          sessionStorage.setItem(purchaseStorageKey(userId), JSON.stringify({ key, product, comment }));
          const order = await apiRequest<Order>(`${STORE_PATH}/orders`, {
            method: "POST",
            headers: { "Idempotency-Key": key },
            body: JSON.stringify({
              product_id: product.id, currency_id: product.currency_id, unit_price: product.price, comment,
            }),
          });
          sessionStorage.removeItem(purchaseStorageKey(userId));
          onPurchased(order);
        } catch (failure) {
          const definitive = failure instanceof ApiError && [409, 422].includes(failure.status);
          setUncertain(!definitive);
          if (definitive) {
            sessionStorage.removeItem(purchaseStorageKey(userId));
            setRevision((value) => value + 1);
          }
          setError(failure instanceof Error ? failure.message : "Не удалось подтвердить покупку.");
        } finally {
          setSaving(false);
        }
      }}>
        {currentBalance && <strong className="store-price">{formatAmount(product.price)} {product.currency_name}</strong>}
        {product.description && <p className="store-text">{product.description}</p>}
        {product.extra_description && <p className="store-text">{product.extra_description}</p>}
        <label className="field">Комментарий к заказу <span className="store-secondary">Необязательно</span>
          <textarea maxLength={2000} rows={3} value={comment} readOnly={saving || uncertain}
            onChange={(event) => setComment(event.target.value)} />
        </label>
        <button type="submit" className="primary store-order-button"
          disabled={saving || (!uncertain && !affordable)}>
          {uncertain ? "Повторить запрос" : "Подтвердить заказ"}
        </button>
        {uncertain && <p role="status">Повторите запрос, чтобы проверить результат покупки.</p>}
        {balance.loading && <p role="status">Проверяем баланс…</p>}
        {currentBalance && !affordable && <p className="error" role="alert">
          Недостаточно средств. Доступно {formatAmount(currentBalance.amount)} {product.currency_name}.
        </p>}
        {balance.error && <div className="error" role="alert">{balance.error}{" "}
          <button type="button" onClick={() => setRevision((value) => value + 1)}>Обновить баланс</button>
        </div>}
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </div>
  </StoreDialog>;
}
