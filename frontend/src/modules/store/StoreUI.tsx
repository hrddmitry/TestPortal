import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import AuthenticatedImage from "../../components/AuthenticatedImage";
import { CurrencyIcon } from "../wallet/WalletUI";
import { formatAmount } from "../wallet/wallet";
import { STORE_PATH } from "./store";

export function StoreCardPrice({ price, currencyName, iconPng }: {
  price: string;
  currencyName: string | null;
  iconPng?: string | null;
}) {
  return <strong className="store-card-price" title={currencyName ?? undefined}>
    {formatAmount(price)}
    <CurrencyIcon currency={{ icon_png: iconPng ?? null }} alt={currencyName ?? ""} />
  </strong>;
}

export function StoreImage({ id, file, lazy = false, className = "" }: {
  id?: number | null;
  file?: Blob;
  lazy?: boolean;
  className?: string;
}) {
  return <AuthenticatedImage path={id ? `${STORE_PATH}/images/${id}` : null} file={file} lazy={lazy}
    className={`store-image ${className}`} placeholderClass="store-image-placeholder" />;
}

export function StoreDialog({ title, children, onClose, busy = false, wide = false }: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} className={`store-dialog${wide ? " store-dialog-wide" : ""}`} aria-label={title}
    onCancel={(event) => {
      event.preventDefault();
      if (!busy) onClose();
    }}>
    <header className="store-dialog-heading">
      <h2>{title}</h2>
      <button type="button" aria-label="Закрыть" onClick={onClose} disabled={busy}>×</button>
    </header>
    {children}
  </dialog>;
}

export function StoreSearch({ value, onChange, label }: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  return <div className="store-search">
    <input type="search" aria-label={label} placeholder={label} value={value}
      maxLength={100} onChange={(event) => onChange(event.target.value)} />
  </div>;
}

export function StorePager({ back, forward }: { back?: () => void; forward?: () => void }) {
  if (!back && !forward) return null;
  return <nav className="store-actions" aria-label="Страницы">
    {back && <button type="button" onClick={back}>Назад</button>}
    {forward && <button type="button" onClick={forward}>Далее</button>}
  </nav>;
}
