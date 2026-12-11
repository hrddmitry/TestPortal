import { useEffect, useState } from "react";
import { apiRequest } from "../../api";
import { CurrencyIcon } from "./WalletUI";
import { formatAmount, walletError } from "./wallet";
import type { Currency, WalletTransaction } from "./wallet";

interface HistoryPage {
  currencies: Currency[];
  items: WalletTransaction[];
  next_before: string | null;
}

const dateFormat = new Intl.DateTimeFormat("ru", { dateStyle: "short", timeStyle: "short" });
const SOURCE_NAMES: Record<string, string> = {
  manual: "Ручная операция", store: "Покупка в магазине", achievements: "Награда за достижение",
};

export default function WalletHistory({ path, initialCurrency = null, onReverse }: {
  path: string;
  initialCurrency?: number | null;
  onReverse?: (record: WalletTransaction, currency: Currency) => void;
}) {
  const [currency, setCurrency] = useState(initialCurrency);
  const [before, setBefore] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryPage | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (currency !== null) params.set("currency_id", String(currency));
    if (before) params.set("before", before);
    apiRequest<HistoryPage>(`${path}?${params}`, { signal: controller.signal }).then((page) => {
      if (controller.signal.aborted) return;
      if (currency !== null && !page.currencies.some((item) => item.id === currency)) {
        setCurrency(null);
        setBefore(null);
        setHistory(null);
        return;
      }
      const visibleIds = new Set(page.currencies.map((item) => item.id));
      setHistory((previous) => {
        const items = before && previous ? [...previous.items, ...page.items] : page.items;
        return { ...page, items: items.filter((item) => visibleIds.has(item.currency_id)) };
      });
      setError("");
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(walletError(failure));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [path, currency, before]);

  function filter(id: number | null) {
    if (id === currency) return;
    setCurrency(id);
    setBefore(null);
    setHistory((previous) => previous && { ...previous, items: [], next_before: null });
    setLoading(true);
  }

  const currencies = new Map(history?.currencies.map((item) => [item.id, item]));
  return (
    <section className="card wallet-history" id="wallet-history">
      <h2>История валют</h2>
      {history && history.currencies.length > 0 && (
        <div className="row wallet-history-filters" aria-label="Фильтр по валюте">
          <button type="button" aria-pressed={currency === null} onClick={() => filter(null)}>Все валюты</button>
          {history.currencies.map((item) => (
            <button type="button" aria-pressed={currency === item.id} key={item.id} onClick={() => filter(item.id)}>
              <CurrencyIcon currency={item} /> {item.name}
            </button>
          ))}
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {loading && <p className="muted" role="status">Загрузка операций…</p>}
      {!loading && !error && !history?.items.length && <p className="muted">Операций пока нет.</p>}
      {Boolean(history?.items.length) && (
        <div className="wallet-history-scroll">
          <table>
            <thead>
              <tr><th>Дата</th><th>Валюта</th><th>До → после</th><th>Изменение</th><th>Причина</th>
                {onReverse && <th>Действие</th>}</tr>
            </thead>
            <tbody>
              {history?.items.map((item) => {
                const definition = currencies.get(item.currency_id);
                const positive = BigInt(item.amount) > 0n;
                return (
                  <tr key={item.id}>
                    <td>{dateFormat.format(new Date(item.created_at))}</td>
                    <td>{definition && <CurrencyIcon currency={definition} />} {definition?.name ?? item.currency_id}</td>
                    <td>{formatAmount(item.balance_before)} → {formatAmount(item.balance_after)}</td>
                    <td className={positive ? "wallet-credit" : "wallet-debit"}>{positive && "+"}{formatAmount(item.amount)}</td>
                    <td className="wallet-history-comment">
                      {item.comment}
                      <small className="muted">
                        {item.reversal_of_id ? `Отмена операции №${item.reversal_of_id}` : SOURCE_NAMES[item.source] ?? item.source}
                      </small>
                    </td>
                    {onReverse && <td>
                      {item.reversed ? "Отменена" : definition && item.source === "manual" && !item.reversal_of_id && (
                        <button type="button" onClick={() => onReverse(item, definition)}>Отменить</button>
                      )}
                    </td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {history?.next_before && (
        <button type="button" disabled={loading} onClick={() => {
          setLoading(true);
          setBefore(history.next_before);
        }}>Показать ещё</button>
      )}
    </section>
  );
}
