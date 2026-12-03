import { useDeferredValue, useEffect, useRef, useState } from "react";
import { apiResponse } from "../../api";
import { AttemptHistory, LoadState } from "./TaskComponents";
import { PATH, downloadObjectUrl, errorText, useTaskResource } from "./tasks";
import type { Attempt, Person } from "./tasks";

function ExportDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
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

  async function exportHistory() {
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Astrakhan";
      const params = new URLSearchParams({ start, end, tz });
      const response = await apiResponse(`${PATH}/history/export?${params}`);
      downloadObjectUrl(URL.createObjectURL(await response.blob()), `tasks-${start}-${end}.xlsx`);
      onClose();
    } catch (failure) {
      setError(errorText(failure, "Не удалось выгрузить историю."));
    } finally {
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className="task-dialog" aria-labelledby="task-export-title" onCancel={(event) => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    if (!busy) onClose();
  }}>
    <h2 id="task-export-title">Выгрузить историю в Excel</h2>
    <form className="task-fields" onSubmit={(event) => { event.preventDefault(); void exportHistory(); }}>
      <p className="muted task-hint">Период по дате взятия задания в работу, включая обе даты.</p>
      <div className="task-fields-pair">
        <label className="field">
          Дата начала
          <input required type="date" value={start} max={end || undefined} disabled={busy} onChange={(event) => setStart(event.target.value)} />
        </label>
        <label className="field">
          Дата окончания
          <input required type="date" value={end} min={start || undefined} disabled={busy} onChange={(event) => setEnd(event.target.value)} />
        </label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="task-actions">
        <button className="primary" type="submit" disabled={!valid || busy}>{busy ? "Подготовка…" : "Выгрузить"}</button>
        <button type="button" disabled={busy} onClick={onClose}>Отмена</button>
      </div>
    </form>
  </dialog>;
}

export default function TaskHistory() {
  const [task, setTask] = useState<number | null>(null);
  const [person, setPerson] = useState<Person | null>(null);
  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  const [exportOpen, setExportOpen] = useState(false);
  const search = useDeferredValue(query);
  const tasks = useTaskResource<{ id: number; title: string }[]>(`${PATH}/history/tasks`, revision);
  const people = useTaskResource<Person[]>(task === null ? null : `${PATH}/history/${task}/people?q=${encodeURIComponent(search)}`, revision);
  const attempts = useTaskResource<Attempt[]>(task === null || person === null ? null : `${PATH}/history/${task}/people/${person.id}`, revision);

  function reload() { setRevision((value) => value + 1); }

  return <section>
    <div className="task-heading">
      <h2>История выполнения</h2>
      <button onClick={() => setExportOpen(true)}>Выгрузить в Excel</button>
    </div>
    {exportOpen && <ExportDialog onClose={() => setExportOpen(false)} />}
    <LoadState loading={tasks.loading} error={tasks.error} onRetry={reload} />
    {tasks.data?.length === 0 && <p className="muted">История пока пуста.</p>}
    {tasks.data && tasks.data.length > 0 && <>
      <div className="task-fields-pair task-history-filters">
        <label className="field">
          Задание
          <select value={task ?? ""} onChange={(event) => {
            setTask(Number(event.target.value) || null);
            setPerson(null);
            setQuery("");
          }}>
            <option value="">Выберите задание</option>
            {tasks.data.map(({ id, title }) => <option value={id} key={id}>{title}</option>)}
          </select>
        </label>
        {task && <label className="field">
          Сотрудник
          <input type="search" maxLength={150} value={query} placeholder="Имя или фамилия" onChange={(event) => {
            setQuery(event.target.value);
            setPerson(null);
          }} />
        </label>}
      </div>
      <LoadState loading={people.loading || attempts.loading} error={people.error || attempts.error} onRetry={reload} />
      {people.data?.length === 0 && <p className="muted">Сотрудники не найдены.</p>}
      {people.data && people.data.length > 0 && <ul className="task-people">
        {people.data.map((item) => <li key={item.id}>
          <button aria-pressed={person?.id === item.id} onClick={() => setPerson(item)}>{item.name}</button>
        </li>)}
      </ul>}
      {person && attempts.data && <section className="task-panel">
        <h3>{person.name}</h3>
        <AttemptHistory attempts={attempts.data} />
      </section>}
    </>}
  </section>;
}
