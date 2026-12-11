import { useState } from "react";
import { apiRequest, apiResponse } from "../../api";
import { downloadObjectUrl } from "../../components/download";
import { useApiResource } from "../../components/useApiResource";
import { formatAmount } from "../wallet/wallet";
import { STORE_PATH } from "./store";
import type { Order, OrderStatus, Page } from "./store";
import { StoreDialog, StoreImage, StorePager, StoreSearch } from "./StoreUI";

const LABELS: Record<OrderStatus, string> = {
  new: "Новый", processing: "В обработке", fulfilled: "Выдан", cancelled: "Отменён",
};
const ACTIONS = { processing: "Взять в работу", fulfilled: "Отметить выданным", cancelled: "Отменить заказ" };
const dateFormat = new Intl.DateTimeFormat("ru", { dateStyle: "medium", timeStyle: "short" });
type ManagedOrder = Order & {
  buyer_id: number; buyer_name: string | null; buyer_avatar: string | null;
  buyer_department: string | null; buyer_position: string | null; comment: string;
};
type Action = { orderId: number; status: Exclude<OrderStatus, "new"> };

function Buyer({ order }: { order: ManagedOrder }) {
  const name = order.buyer_name ?? `Сотрудник №${order.buyer_id}`;
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  return <div className="store-buyer">
    {order.buyer_avatar
      ? <img className="store-buyer-avatar" src={order.buyer_avatar} alt="" loading="lazy" />
      : <span className="store-buyer-avatar" aria-hidden="true">{initials}</span>}
    <div><strong>{name}</strong>
      {order.buyer_position && <div className="store-secondary">{order.buyer_position}</div>}
      {order.buyer_department && <div className="store-secondary">{order.buyer_department}</div>}
    </div>
  </div>;
}

export default function StoreOrders({ manage, onRefund }: { manage: boolean; onRefund: () => void }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState(manage ? "in_work" : "");
  const [cursors, setCursors] = useState<number[]>([]);
  const [revision, setRevision] = useState(0);
  const [action, setAction] = useState<Action>();
  const [comment, setComment] = useState<{ orderId: number; text: string }>();
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
  const params = new URLSearchParams();
  if (query.trim()) params.set("q", query.trim());
  if (status) params.set("status", status);
  const exportParams = new URLSearchParams(params);
  if (cursors.length) params.set("before", String(cursors.at(-1)));
  const path = `${STORE_PATH}/orders${manage ? "" : "/me"}?${params}`;
  const resource = useApiResource<Page<Order | ManagedOrder>>(path, revision, true);

  async function exportOrders() {
    if (exporting) return;
    setExporting(true);
    setExportError(undefined);
    try {
      exportParams.set("tz", Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Astrakhan");
      const response = await apiResponse(`${STORE_PATH}/orders/export?${exportParams}`, { timeoutMs: 120_000 });
      downloadObjectUrl(URL.createObjectURL(await response.blob()), "orders.xlsx");
    } catch (failure) {
      setExportError(failure instanceof Error ? failure.message : "Не удалось выгрузить заказы.");
    } finally {
      setExporting(false);
    }
  }

  function chooseAction(orderId: number, status: Action["status"]) {
    setError(undefined);
    setAction({ orderId, status });
  }

  async function confirmAction() {
    if (!action || saving) return;
    setSaving(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const path = manage
        ? `${STORE_PATH}/orders/${action.orderId}/status`
        : `${STORE_PATH}/orders/me/${action.orderId}/cancel`;
      const order = await apiRequest<Order>(path, {
        method: "PUT",
        body: manage ? JSON.stringify({ status: action.status }) : undefined,
      });
      setNotice(`Заказ №${order.id} · ${LABELS[order.status]}`);
      if (action.status === "cancelled") onRefund();
      setAction(undefined);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Не удалось изменить заказ.");
    } finally {
      setRevision((value) => value + 1);
      setSaving(false);
    }
  }

  const next = resource.data?.next;
  return <section className="store-list">
    <div className="store-toolbar">
      <StoreSearch value={query} label={manage ? "Поиск по товару, покупателю или номеру" : "Поиск по товару или номеру заказа"}
        onChange={(value) => { setCursors([]); setQuery(value); }} />
      <select aria-label="Статус заказа" value={status} onChange={(event) => {
        setCursors([]);
        setStatus(event.target.value);
        setNotice(undefined);
      }}>
        {manage && <option value="in_work">В работе</option>}
        <option value="">Все статусы</option>
        {Object.entries(LABELS).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </select>
      {manage && <button type="button" disabled={exporting}
        onClick={() => void exportOrders()}>{exporting ? "Подготовка Excel…" : "Выгрузить Excel"}</button>}
    </div>
    {exportError && <p className="error" role="alert">{exportError}</p>}
    {notice && <div role="status">{notice}</div>}
    {resource.loading && <div role="status">Загружаем заказы…</div>}
    {resource.error && <div className="error" role="alert">{resource.error}{" "}
      <button type="button" onClick={() => setRevision((value) => value + 1)}>Повторить</button></div>}
    {resource.data?.items.length === 0 && <div>Заказы не найдены.</div>}
    <div className="store-order-list">
      {resource.data?.items.map((order) => <article className={`store-order-row${manage ? " store-order-managed" : ""}`} key={order.id}>
        <div className="store-order-item">
          <StoreImage id={order.image_id} lazy />
          <div className="store-row-copy">
            <h3><span className="store-secondary">№{order.id}</span> {order.product_title}</h3>
            {(order.currency_name || order.quantity > 1) && <p>
              {order.currency_name && <><span className="store-secondary">Стоимость</span>{" "}
                <strong>{formatAmount(order.total)} {order.currency_name}</strong></>}
              {order.quantity > 1 && <span className="store-secondary">{order.currency_name && " · "}{order.quantity} шт.</span>}
            </p>}
            {manage && "comment" in order && order.comment && <button className="store-text-button" type="button"
              onClick={() => setComment({ orderId: order.id, text: order.comment })}>Комментарий к заказу</button>}
          </div>
        </div>
        {manage && "buyer_id" in order && <Buyer order={order} />}
        <div className="store-order-state">
          <span className={`store-status store-status-${order.status}`}>{LABELS[order.status]}</span>
          <time className="store-secondary" dateTime={order.created_at}>{dateFormat.format(new Date(order.created_at))}</time>
        </div>
        {(order.status === "new" || (manage && order.status !== "cancelled")) && <div className="store-order-actions">
          {manage && order.status === "new" && <button type="button" onClick={() => chooseAction(order.id, "processing")}>Взять в работу</button>}
          {manage && order.status === "processing" && <button type="button" onClick={() => chooseAction(order.id, "fulfilled")}>Выдать</button>}
          <button type="button" className="store-cancel"
            onClick={() => chooseAction(order.id, "cancelled")}>Отменить</button>
        </div>}
      </article>)}
    </div>
    <StorePager back={cursors.length ? () => setCursors((values) => values.slice(0, -1)) : undefined}
      forward={next == null ? undefined : () => setCursors((values) => [...values, next])} />
    {comment && <StoreDialog title={`Комментарий к заказу №${comment.orderId}`} onClose={() => setComment(undefined)}>
      <p className="store-text">{comment.text}</p>
    </StoreDialog>}
    {action && <StoreDialog title={`${ACTIONS[action.status]} №${action.orderId}?`} busy={saving}
      onClose={() => setAction(undefined)}>
      {action.status === "cancelled" && <p>Валюта вернётся покупателю, товар вернётся в остаток.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="store-actions">
        <button type="button" disabled={saving} onClick={() => setAction(undefined)}>Назад</button>
        <button type="button" className="primary" disabled={saving} onClick={() => void confirmAction()}>Подтвердить</button>
      </div>
    </StoreDialog>}
  </section>;
}
