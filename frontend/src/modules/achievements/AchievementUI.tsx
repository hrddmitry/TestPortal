import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import AuthenticatedImage from "../../components/AuthenticatedImage";
import { PATH, displayDate } from "./achievements";
import type { Card, Notification } from "./achievements";
import "./achievements.css";

export function BadgeImage({ card, file, lazy, grey }: {
  card?: Pick<Card, "id" | "image_version">;
  file?: Blob;
  lazy?: boolean;
  grey?: boolean;
}) {
  return <AuthenticatedImage path={card ? `${PATH}/images/${card.id}?v=${card.image_version}` : null}
    file={file} lazy={lazy} className={`achievement-image${grey ? " achievement-image-unearned" : ""}`}
    placeholderClass="achievement-image-placeholder" />;
}

export function BadgeCard({ card, manage, onOpen }: { card: Card; manage?: boolean; onOpen: () => void }) {
  return <button type="button" className={`achievement-tile${card.count ? " achievement-tile-earned" : ""}`} onClick={onOpen}>
    {card.count > 1 && <span className="achievement-count" aria-label={`Получено ${card.count} раз`}>×{card.count}</span>}
    <BadgeImage card={card} lazy grey={!manage && !card.count} />
    <strong>{card.title}</strong>
    <span className="achievement-tile-description">{card.description}</span>
  </button>;
}

export function Dialog({ label, children, className = "", busy, onClose }: {
  label: string;
  children: ReactNode;
  className?: string;
  busy?: boolean;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} aria-label={label} className={`achievement-dialog ${className}`}
    onCancel={(event) => {
      event.preventDefault();
      if (!busy) onClose();
    }}>{children}</dialog>;
}

export function BadgeDialog({ card, notice, onClose, busy, error }: {
  card: Card;
  notice?: Notification;
  onClose: () => void;
  busy?: boolean;
  error?: string;
}) {
  return <Dialog label={card.title} onClose={onClose} busy={busy} className="achievement-detail">
    <article>
      {!notice && <button className="achievement-detail-close" type="button" aria-label="Закрыть" onClick={onClose}>×</button>}
      <BadgeImage card={card} grey={!card.count} />
      <h2>{card.title}</h2>
      <p>{notice?.text ?? (card.hint || card.description)}</p>
      {notice?.comment && <p className="achievement-detail-comment">{notice.comment}</p>}
      {card.received_at && <span className="achievement-date">Получено {displayDate(card.received_at)}</span>}
      {error && <p className="error" role="alert">{error}</p>}
    </article>
    {notice && <button type="button" className="primary achievement-acknowledge"
      aria-label="Закрыть уведомление о достижении" disabled={busy} onClick={onClose}>✓</button>}
  </Dialog>;
}

export function Search({ value, onChange, label = "Название" }: {
  value: string; onChange: (value: string) => void; label?: string;
}) {
  return <input className="achievement-search" type="search" value={value} maxLength={160} aria-label={label}
    placeholder={label} onChange={(event) => onChange(event.target.value)} />;
}

export function Pager({ next, previous, onNext, onPrevious }: {
  next?: number | null; previous: boolean; onNext: (next: number) => void; onPrevious: () => void;
}) {
  if (!previous && !next) return null;
  return <nav className="achievement-actions" aria-label="Страницы">
    {previous && <button type="button" onClick={onPrevious}>Назад</button>}
    {next && <button type="button" onClick={() => onNext(next)}>Далее</button>}
  </nav>;
}
