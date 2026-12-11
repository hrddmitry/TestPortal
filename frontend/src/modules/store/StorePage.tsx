import { useEffect, useState } from "react";
import { apiRequest } from "../../api";
import { useApiResource } from "../../components/useApiResource";
import { formatAmount } from "../wallet/wallet";
import Checkout from "./Checkout";
import ProductEditor from "./ProductEditor";
import StoreOrders from "./StoreOrders";
import { StoreCardPrice, StoreImage, StorePager, StoreSearch } from "./StoreUI";
import { STORE_PATH, readPendingPurchase } from "./store";
import type { ManagedProduct, Order, Page, PendingPurchase, Product } from "./store";
import "./store.css";

type Tab = "catalog" | "mine" | "manage" | "orders";

function ProductCard({ product, iconPng, onOrder }: { product: Product; iconPng?: string; onOrder: () => void }) {
  return <article className="store-product">
    <button className="store-image-button" type="button" aria-label={`Открыть товар «${product.title}»`} onClick={onOrder}>
      <StoreImage id={product.images[0]?.id} lazy />
    </button>
    <div className="store-product-body">
      <div className="store-card-meta">
        <StoreCardPrice price={product.price} currencyName={product.currency_name} iconPng={iconPng} />
        <span className="store-in-stock">В наличии</span>
      </div>
      <h3>{product.title}</h3>
      <button type="button" className="primary store-order-button" onClick={onOrder}>Заказать</button>
    </div>
  </article>;
}

function Products({ manage, refresh, onOrder, hasAchievements }: {
  manage: boolean;
  hasAchievements: boolean;
  refresh: number;
  onOrder: (product: Product) => void;
}) {
  const [query, setQuery] = useState("");
  const [cursors, setCursors] = useState<number[]>([]);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<ManagedProduct | null>();
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState<string>();
  const params = new URLSearchParams();
  if (query.trim()) params.set("q", query.trim());
  if (cursors.length) params.set("before", String(cursors.at(-1)));
  const path = `${STORE_PATH}/${manage ? "products" : "catalog"}?${params}`;
  const resource = useApiResource<Page<Product | ManagedProduct> & { currency_icons?: Record<number, string> }>(
    path, revision + refresh, true,
  );

  async function move(product: ManagedProduct, direction: "up" | "down") {
    setMoving(true);
    setMoveError(undefined);
    try {
      await apiRequest(`${STORE_PATH}/products/${product.id}/position`, {
        method: "PUT",
        body: JSON.stringify({ direction, version: product.version }),
      });
    } catch (error) {
      setMoveError(error instanceof Error ? error.message : "Не удалось изменить порядок.");
    } finally {
      setRevision((value) => value + 1);
      setMoving(false);
    }
  }

  if (manage && editing !== undefined) return <ProductEditor key={editing?.id ?? "new"} product={editing}
    hasAchievements={hasAchievements}
    onClose={() => {
      setEditing(undefined);
      setRevision((value) => value + 1);
    }} onSaved={() => {
      setEditing(undefined);
      setCursors([]);
      setQuery("");
      setRevision((value) => value + 1);
    }} />;

  const next = resource.data?.next;
  const products = resource.data?.items ?? [];
  return <section className="store-list">
    <div className="store-toolbar">
      {manage && <button type="button" className="primary" onClick={() => setEditing(null)}>Добавить товар</button>}
      <StoreSearch value={query} label="Поиск товаров" onChange={(value) => {
        setCursors([]);
        setQuery(value);
        setMoveError(undefined);
      }} />
    </div>
    {moveError && <p className="error" role="alert">{moveError}</p>}
    {resource.loading && <p role="status">Загружаем товары…</p>}
    {resource.error && <p className="error" role="alert">{resource.error}{" "}
      <button type="button" onClick={() => setRevision((value) => value + 1)}>Повторить</button></p>}
    {resource.data?.items.length === 0 && <p>Товары не найдены.</p>}
    {manage && products.length > 0 && <div className="store-inventory">
      <div className="store-inventory-row store-inventory-heading" aria-hidden="true">
        <span>Позиция</span><span>Товар</span><span>Цена</span><span>Остаток</span><span />
      </div>
      {products.map((product, index) => "stock" in product && <article className="store-inventory-row" key={product.id}>
        <div className="store-inventory-move">
          <button type="button" aria-label={`Поднять «${product.title}»`}
            disabled={moving || (index === 0 && cursors.length === 0 && !query.trim())}
            onClick={() => void move(product, "up")}>↑</button>
          <button type="button" aria-label={`Опустить «${product.title}»`}
            disabled={moving || (index === products.length - 1 && next == null && !query.trim())}
            onClick={() => void move(product, "down")}>↓</button>
        </div>
        <div className="store-order-item">
          <StoreImage id={product.images[0]?.id} lazy />
          <div className="store-row-copy">
            <h3>{product.title}</h3>
            <p className="store-secondary">{product.description || (product.published ? "Опубликован" : "Черновик")}</p>
          </div>
        </div>
        <div>{product.currency_name ? `${formatAmount(product.price)} ${product.currency_name}` : "Цена недоступна"}</div>
        <span className="store-stock-count" aria-label={`Остаток ${product.stock} шт.`}>{product.stock}</span>
        <button type="button" onClick={() => setEditing(product)}>Изменить</button>
      </article>)}
    </div>}
    {!manage && <div className="store-products">
      {products.map((product) => product.currency_name &&
        <ProductCard key={product.id} product={product} iconPng={resource.data?.currency_icons?.[product.currency_id]}
          onOrder={() => onOrder(product)} />)}
    </div>}
    <StorePager back={cursors.length ? () => setCursors((values) => values.slice(0, -1)) : undefined}
      forward={next == null ? undefined : () => setCursors((values) => [...values, next])} />
  </section>;
}

export default function StorePage({ canManage, userId, onWalletChanged, hasAchievements, onPurchaseCompleted }: {
  canManage: boolean;
  userId: number;
  onWalletChanged: () => void;
  hasAchievements: boolean;
  onPurchaseCompleted: () => void;
}) {
  const [selected, setSelected] = useState<Tab>("catalog");
  const [checkout, setCheckout] = useState<{ product: Product; pending: PendingPurchase | null } | null>(() => {
    const pending = readPendingPurchase(userId);
    return pending ? { product: pending.product, pending } : null;
  });
  const [refresh, setRefresh] = useState(0);
  const [toast, setToast] = useState<{ id: number; text: string }>();
  const tabs: { key: Tab; label: string }[] = [
    { key: "catalog", label: "Магазин" },
    { key: "mine", label: "Мои заказы" },
  ];
  if (canManage) tabs.push(
    { key: "orders", label: "Управление заказами" },
    { key: "manage", label: "Управление магазином" },
  );
  const current = tabs.some((tab) => tab.key === selected) ? selected : "catalog";

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(undefined), 6500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function startPurchase(product: Product) {
    const pending = readPendingPurchase(userId);
    setCheckout({ product: pending?.product ?? product, pending });
  }

  function purchased(order: Order) {
    onWalletChanged();
    if (order.status === "fulfilled") onPurchaseCompleted();
    setCheckout(null);
    setToast({ id: order.id, text: order.purchase_notice || `Заказ №${order.id} оформлен` });
    setSelected("mine");
  }

  return <div className="store-page">
    <nav className="store-tabs" aria-label="Вкладки магазина">
      {tabs.map(({ key, label }) => <button key={key} type="button" aria-current={current === key ? "page" : undefined}
        onClick={() => setSelected(key)}>{label}</button>)}
    </nav>
    {checkout && <Checkout product={checkout.product} pending={checkout.pending} userId={userId} onClose={() => {
      setCheckout(null);
      setRefresh((value) => value + 1);
    }} onPurchased={purchased} />}
    {!checkout && current === "catalog" && readPendingPurchase(userId) &&
      <button type="button" onClick={() => {
        const pending = readPendingPurchase(userId);
        if (pending) setCheckout({ product: pending.product, pending });
      }}>Проверить предыдущую покупку</button>}
    {(current === "catalog" || current === "manage") &&
      <Products key={current} manage={current === "manage"} refresh={refresh} onOrder={startPurchase} hasAchievements={hasAchievements} />}
    {(current === "mine" || current === "orders") &&
      <StoreOrders key={current} manage={current === "orders"} onRefund={onWalletChanged} />}
    {toast && <aside key={toast.id} className="store-toast" role="status">
      <span>{toast.text}</span><button type="button" aria-label="Закрыть уведомление" onClick={() => setToast(undefined)}>×</button>
    </aside>}
  </div>;
}
