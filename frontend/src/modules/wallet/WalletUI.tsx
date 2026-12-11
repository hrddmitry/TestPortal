import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { formatAmount } from "./wallet";
import type { Currency, CurrencyForm } from "./wallet";
import "./wallet.css";

export function CurrencyIcon({ currency, alt = "" }: { currency: Pick<CurrencyForm, "icon_png">; alt?: string }) {
  return currency.icon_png
    ? <img className="currency-icon" src={`data:image/png;base64,${currency.icon_png}`} alt={alt} />
    : null;
}

export function CurrencyAmount({ currency, amount, onClick }: {
  currency: Currency; amount: string; onClick?: () => void;
}) {
  const label = `${currency.name}: ${formatAmount(amount)}`;
  const contents = <>
    {currency.icon_png ? <CurrencyIcon currency={currency} /> : <span>{currency.name}</span>}
    <span>{formatAmount(amount)}</span>
  </>;
  return onClick
    ? <button type="button" className="currency-amount" aria-label={label} title={label} onClick={onClick}>{contents}</button>
    : <span className="currency-amount" aria-label={label} title={label}>{contents}</span>;
}

export function WalletDialog({ title, children, onClose, busy = false }: {
  title: string; children: ReactNode; onClose: () => void; busy?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog} className="profile-dialog wallet-dialog" aria-label={title}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
    >
      <div className="profile-dialog-heading">
        <h2>{title}</h2>
        <button type="button" disabled={busy} onClick={onClose}>Закрыть</button>
      </div>
      {children}
    </dialog>
  );
}
