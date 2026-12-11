import { useState } from "react";
import DateRangeExportDialog from "../../components/DateRangeExportDialog";
import { useApiResource } from "../../components/useApiResource";
import AchievementEditor from "./AchievementEditor";
import { BadgeCard, BadgeDialog, Pager, Search } from "./AchievementUI";
import { PATH, listPath } from "./achievements";
import type { Card, Catalog, Definition, Page, Statistics } from "./achievements";

type Tab = "catalog" | "manage" | "statistics";
const TABS: [Tab, string][] = [["catalog", "Достижения"], ["manage", "Управление достижениями"], ["statistics", "Статистика"]];

function AchievementList({ tab, onEdit, revision }: {
  tab: Tab; onEdit: (id: number | null) => void; revision: number;
}) {
  const [query, setQuery] = useState("");
  const [unearned, setUnearned] = useState(false);
  const [archived, setArchived] = useState(false);
  const [cursors, setCursors] = useState<number[]>([]);
  const [retry, setRetry] = useState(0);
  const [detail, setDetail] = useState<Card>();
  const [exportOpen, setExportOpen] = useState(false);
  const catalog = tab === "catalog";
  const manage = tab === "manage";
  const endpoint = catalog ? "catalog" : manage ? "manage" : "manage/statistics";
  const path = listPath(`${PATH}/${endpoint}`, query, cursors.at(-1), {
    ...(catalog ? { unearned: String(unearned) } : manage ? { archived: String(archived) } : {}),
  });
  const resource = useApiResource<Catalog | Page<Definition> | Page<Statistics>>(path, revision + retry, true);
  const progress = resource.data && "earned" in resource.data ? resource.data : undefined;
  const items = resource.data?.items ?? [];

  function filter(change: () => void) {
    setCursors([]);
    change();
  }

  return <section>
    <h2>{catalog ? "Ваши достижения" : manage ? "Все достижения" : "Статистика достижений"}</h2>
    <div className="achievement-toolbar">
      {catalog && progress && <div className="achievement-progress">
        <span>Получено {progress.earned} из {progress.total}</span>
        <progress value={progress.earned} max={Math.max(progress.total, 1)} aria-label="Получено достижений" />
      </div>}
      {manage && <button className="primary" type="button" onClick={() => onEdit(null)}>Добавить +</button>}
      <Search value={query} onChange={(value) => filter(() => setQuery(value))} />
      {tab === "statistics" && <button type="button" onClick={() => setExportOpen(true)}>Выгрузить в Excel</button>}
      {catalog && <div className="achievement-switch" aria-label="Фильтр достижений">
        <button type="button" aria-pressed={!unearned} onClick={() => filter(() => setUnearned(false))}>Все</button>
        <button type="button" aria-pressed={unearned} onClick={() => filter(() => setUnearned(true))}>Неполученные</button>
      </div>}
      {manage && <label className="achievement-inline-check">
        <input type="checkbox" checked={archived} onChange={(event) => filter(() => setArchived(event.target.checked))} /> Архив
      </label>}
    </div>
    {resource.loading && <p role="status">Загрузка…</p>}
    {resource.error && <p className="error" role="alert">{resource.error}{" "}
      <button type="button" onClick={() => setRetry((value) => value + 1)}>Повторить</button></p>}
    {resource.data && items.length === 0 && <p className="muted">Достижения не найдены.</p>}
    {tab === "statistics" ? items.length > 0 && <div className="achievement-statistics">
      <table>
        <thead><tr><th>Название</th><th>Обладатели</th><th>Выдачи</th></tr></thead>
        <tbody>{(items as Statistics[]).map((item) => <tr key={item.id}>
          <th scope="row">{item.title}</th><td>{item.holders}</td><td>{item.grants}</td>
        </tr>)}</tbody>
      </table>
    </div> : <div className="achievement-grid">{(items as Card[]).map((card) =>
      <BadgeCard key={card.id} card={card} manage={manage} onOpen={() => manage ? onEdit(card.id) : setDetail(card)} />)}</div>}
    <Pager next={resource.data?.next} previous={cursors.length > 0}
      onNext={(id) => setCursors((value) => [...value, id])} onPrevious={() => setCursors((value) => value.slice(0, -1))} />
    {detail && <BadgeDialog card={detail} onClose={() => setDetail(undefined)} />}
    {exportOpen && <DateRangeExportDialog className="achievement-dialog" title="Выгрузить присвоения в Excel"
      periodHint="Период по дате присвоения, включая обе даты. В выгрузку входят отозванные присвоения."
      endpoint={`${PATH}/manage/statistics/export`} filenamePrefix="achievements" query={query}
      failureMessage="Не удалось выгрузить присвоения." onClose={() => setExportOpen(false)} />}
  </section>;
}

export default function AchievementsPage({ canManage, revision, onChanged }: {
  canManage: boolean; revision: number; onChanged: () => void;
}) {
  const [tab, setTab] = useState<Tab>("catalog");
  const [editing, setEditing] = useState<number | null>();
  const [definitionsRevision, setDefinitionsRevision] = useState(0);
  const current = canManage ? tab : "catalog";
  return <section className="achievement-page">
    {current === "manage" && editing !== undefined ? <AchievementEditor key={editing ?? "new"} id={editing}
      onClose={() => setEditing(undefined)} onChanged={onChanged}
      onSaved={() => { setEditing(undefined); setDefinitionsRevision((value) => value + 1); }} /> : <>
      {canManage && <nav className="achievement-tabs" aria-label="Вкладки достижений">
        {TABS.map(([id, label]) => <button key={id} type="button" aria-current={current === id ? "page" : undefined}
          onClick={() => setTab(id)}>{label}</button>)}
      </nav>}
      <AchievementList key={current} tab={current} revision={revision + definitionsRevision} onEdit={setEditing} />
    </>}
  </section>;
}
