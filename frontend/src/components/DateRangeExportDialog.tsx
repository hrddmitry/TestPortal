import { useEffect, useId, useRef, useState } from "react";
import { apiResponse } from "../api";
import { downloadObjectUrl } from "./download";
import RequiredMark from "./RequiredMark";
import "./date-range-export.css";

export default function DateRangeExportDialog({
  className, title, periodHint, endpoint, filenamePrefix, query, failureMessage, onClose,
}: {
  className: string;
  title: string;
  periodHint: string;
  endpoint: string;
  filenamePrefix: string;
  query?: string;
  failureMessage: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid = start !== "" && end !== "" && start <= end;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function download() {
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Astrakhan";
      const params = new URLSearchParams({ start, end, tz });
      if (query?.trim()) params.set("q", query.trim());
      const response = await apiResponse(`${endpoint}?${params}`, { timeoutMs: 120_000 });
      downloadObjectUrl(URL.createObjectURL(await response.blob()), `${filenamePrefix}-${start}-${end}.xlsx`);
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : failureMessage);
    } finally {
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className={className} aria-labelledby={titleId} onCancel={(event) => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    if (!busy) onClose();
  }}>
    <h2 id={titleId}>{title}</h2>
    <form className="date-range-export" onSubmit={(event) => { event.preventDefault(); void download(); }}>
      <p className="muted date-range-export-hint">{periodHint}</p>
      <div className="date-range-export-fields">
        <label className="field">
          <span className="field-title">Дата начала<RequiredMark /></span>
          <input required type="date" value={start} max={end || undefined} disabled={busy} onChange={(event) => setStart(event.target.value)} />
        </label>
        <label className="field">
          <span className="field-title">Дата окончания<RequiredMark /></span>
          <input required type="date" value={end} min={start || undefined} disabled={busy} onChange={(event) => setEnd(event.target.value)} />
        </label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="date-range-export-actions">
        <button className="primary" type="submit" disabled={!valid || busy}>{busy ? "Подготовка…" : "Выгрузить"}</button>
        <button type="button" disabled={busy} onClick={onClose}>Отмена</button>
      </div>
    </form>
  </dialog>;
}
