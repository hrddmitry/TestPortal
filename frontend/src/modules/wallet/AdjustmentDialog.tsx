import RequiredMark from "../../components/RequiredMark";
import { useState } from "react";
import { apiRequest } from "../../api";
import { CurrencyIcon, WalletDialog } from "./WalletUI";
import { formatAmount, MAX_AMOUNT, walletError } from "./wallet";
import type { Currency, WalletTransaction } from "./wallet";

export type AdjustmentTarget = {
  userId: number;
  name: string;
  currency: Currency;
} & ({ balance: string; reversal?: never } | { reversal: WalletTransaction; balance?: never });

export default function AdjustmentDialog({ target, onClose, onSaved }: {
  target: AdjustmentTarget; onClose: () => void; onSaved: () => void;
}) {
  const [direction, setDirection] = useState<"credit" | "debit">("credit");
  const [quantity, setQuantity] = useState("");
  const [comment, setComment] = useState("");
  const [operationKey, setOperationKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const amount = /^[0-9]{1,19}$/.test(quantity) ? BigInt(quantity) : 0n;
  const delta = direction === "credit" ? amount : -amount;
  const after = target.balance === undefined ? null : BigInt(target.balance) + delta;
  const valid = target.reversal || (amount > 0n && amount <= MAX_AMOUNT && after !== null && after >= 0n && after <= MAX_AMOUNT);
  const action = target.reversal ? "Отменить операцию" : direction === "credit" ? "Начислить" : "Списать";

  async function save() {
    setBusy(true);
    setError("");
    try {
      const base = `/api/wallet/colleagues/${target.userId}/transactions`;
      const path = target.reversal ? `${base}/${target.reversal.id}/reverse` : base;
      const details = target.reversal ? {} : { currency_id: target.currency.id, amount: delta.toString() };
      await apiRequest(path, {
        method: "POST",
        body: JSON.stringify({ ...details, operation_key: operationKey, comment: comment.trim() }),
      });
      onSaved();
    } catch (failure) {
      setError(walletError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <WalletDialog title={target.reversal ? "Отмена операции" : "Операция с валютой"} onClose={onClose} busy={busy}>
      <form className="wallet-form" onSubmit={(event) => { event.preventDefault(); if (valid && !busy) void save(); }}>
        <div className="wallet-adjustment-target">
          <CurrencyIcon currency={target.currency} />
          <div>
            <strong>{target.name}</strong>
            <div className="muted">{target.currency.name}</div>
          </div>
        </div>
        {target.reversal ? (
          <p>Изменение остатка при отмене: {formatAmount(-BigInt(target.reversal.amount))}</p>
        ) : (
          <>
            <label className="field">
              Действие
              <select value={direction} disabled={busy} onChange={(e) => {
                setDirection(e.target.value === "debit" ? "debit" : "credit");
                setOperationKey(crypto.randomUUID());
              }}>
                <option value="credit">Начислить</option>
                <option value="debit">Списать</option>
              </select>
            </label>
            <label className="field">
              <span className="field-title">Количество<RequiredMark /></span>
              <input required inputMode="numeric" pattern="[0-9]+" maxLength={19}
                value={quantity} disabled={busy} onChange={(e) => {
                  setQuantity(e.target.value);
                  setOperationKey(crypto.randomUUID());
                }} />
            </label>
            <div className="wallet-preview" aria-live="polite">
              Остаток: {formatAmount(target.balance ?? "0")}
              {amount > 0n && after !== null && <> → {formatAmount(after)}</>}
            </div>
            {after !== null && after < 0n && <p className="error">Недостаточно валюты для списания.</p>}
            {after !== null && after > MAX_AMOUNT && <p className="error">Операция превышает допустимый остаток.</p>}
          </>
        )}
        <label className="field">
          <span className="field-title">Причина<RequiredMark /></span>
          <textarea required maxLength={500} value={comment} disabled={busy} onChange={(e) => {
            setComment(e.target.value);
            setOperationKey(crypto.randomUUID());
          }} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row wallet-actions">
          <button className="primary" disabled={!valid || !comment.trim() || busy}>{action}</button>
          <button type="button" disabled={busy} onClick={onClose}>Отмена</button>
        </div>
      </form>
    </WalletDialog>
  );
}
