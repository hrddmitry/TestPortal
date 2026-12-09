import { useRef, useState } from "react";
import { apiRequest } from "../../api";
import SubjectPicker from "../../components/SubjectPicker";
import type { Subject } from "../../components/SubjectPicker";
import { useApiResource } from "../../components/useApiResource";
import { Dialog, Pager, Search } from "./AchievementUI";
import { PATH, displayDate, emptyAudience, listPath } from "./achievements";
import type { Audience, Definition, Holder, Options, Page } from "./achievements";

export default function AchievementHolders({ definition, options, onChanged, onRule }: {
  definition: Definition; options: Options; onChanged: () => void; onRule: () => void;
}) {
  const [subject, setSubject] = useState<Subject>("users");
  const [selected, setSelected] = useState<Audience>(emptyAudience);
  const [search, setSearch] = useState("");
  const [cursors, setCursors] = useState<number[]>([]);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Holder | number>();
  const [message, setMessage] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const pending = useRef<{ body: string; key: string } | null>(null);
  const path = `${PATH}/manage/${definition.id}/grants`;
  const resource = useApiResource<Page<Holder> & { latest: number | null }>(listPath(path, search, cursors.at(-1)), revision, true);

  function changed() {
    setCursors([]);
    setRevision((value) => value + 1);
    onChanged();
  }

  async function give() {
    if (busy) return;
    const body = JSON.stringify(selected);
    if (pending.current?.body !== body) pending.current = { body, key: crypto.randomUUID() };
    setBusy(true);
    setFailure(undefined);
    setMessage(undefined);
    try {
      const result = await apiRequest<{ issued: number; skipped: number }>(path, {
        method: "POST", headers: { "Idempotency-Key": pending.current.key }, body: pending.current.body,
      });
      pending.current = null;
      setSelected(emptyAudience());
      setMessage(`Выдано: ${result.issued}. Пропущено: ${result.skipped}.`);
      changed();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Не удалось выдать достижение.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    if (!confirm || busy) return;
    setBusy(true);
    setFailure(undefined);
    setMessage(undefined);
    try {
      await apiRequest(typeof confirm === "number" ? `${path}?through=${confirm}` : `${path}/${confirm.id}`, { method: "DELETE" });
      setConfirm(undefined);
      changed();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Не удалось отозвать достижение.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="achievement-holders">
    <SubjectPicker subjects={options.subjects} subject={subject} selectedIds={selected[subject]}
      onSubjectChange={setSubject} label="Получатели достижения" disabled={busy || definition.archived}
      onToggle={(id) => setSelected((current) => ({
        ...current, [subject]: current[subject].includes(id)
          ? current[subject].filter((value) => value !== id) : [...current[subject], id],
      }))} />
    <div className="achievement-actions">
      <button type="button" className="primary" onClick={() => void give()}
        disabled={busy || definition.archived || !Object.values(selected).some((ids) => ids.length)}>Присвоить</button>
      <button type="button" onClick={onRule} disabled={busy}>Автоприсвоение</button>
    </div>
    {message && <p role="status">{message}</p>}
    {failure && !confirm && <p role="alert" className="error">{failure}</p>}
    <h3>Список обладателей</h3>
    <div className="achievement-toolbar">
      <Search value={search} label="Поиск обладателей" onChange={(value) => { setSearch(value); setCursors([]); }} />
      <button type="button" className="achievement-danger" disabled={busy || !resource.data?.latest}
        onClick={() => { setFailure(undefined); setConfirm(resource.data?.latest ?? undefined); }}>Отозвать у всех</button>
    </div>
    {resource.loading && <p role="status">Загрузка…</p>}
    {resource.error && <p className="error" role="alert">{resource.error}{" "}
      <button type="button" onClick={() => setRevision((value) => value + 1)}>Повторить</button></p>}
    {resource.data?.items.map((holder) => <div key={holder.id} className="achievement-holder">
      <strong>{holder.name}</strong>
      <span className="achievement-date">Получено {displayDate(holder.received_at)}</span>
      <button type="button" disabled={busy} onClick={() => { setFailure(undefined); setConfirm(holder); }}>Отозвать выдачу</button>
    </div>)}
    {resource.data?.items.length === 0 && <p className="muted">Обладатели не найдены.</p>}
    <Pager next={resource.data?.next} previous={cursors.length > 0}
      onNext={(id) => setCursors((value) => [...value, id])} onPrevious={() => setCursors((value) => value.slice(0, -1))} />
    {confirm && <Dialog label="Отозвать достижение" onClose={() => setConfirm(undefined)} busy={busy}>
      <h2>Отозвать достижение?</h2>
      <p>{typeof confirm === "number" ? "Будут отозваны все текущие выдачи этого достижения, включая результаты вне поиска."
        : `Будет отозвана выдача сотруднику «${confirm.name}».`} Начисленные награды сохранятся.</p>
      {failure && <p role="alert" className="error">{failure}</p>}
      <div className="achievement-actions">
        <button type="button" disabled={busy} onClick={() => setConfirm(undefined)}>Отмена</button>
        <button type="button" className="achievement-danger" disabled={busy} onClick={() => void revoke()}>Отозвать</button>
      </div>
    </Dialog>}
  </section>;
}
