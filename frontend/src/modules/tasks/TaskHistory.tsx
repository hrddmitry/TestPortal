import { useState } from "react";
import DateRangeExportDialog from "../../components/DateRangeExportDialog";
import { AttemptHistory, LoadState, TaskPagination } from "./TaskComponents";
import { PATH, TASK_PAGE_SIZE, useTaskPager, useTaskResource, useTaskSearch } from "./tasks";
import type { Attempt, Person, TaskPage } from "./tasks";

type HistoryTask = { id: number; title: string };

export default function TaskHistory() {
  const [task, setTask] = useState<HistoryTask | null>(null);
  const [taskQuery, setTaskQuery] = useState("");
  const [person, setPerson] = useState<Person | null>(null);
  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  const [exportOpen, setExportOpen] = useState(false);
  const taskSearch = useTaskSearch(taskQuery);
  const search = useTaskSearch(query);
  const taskPager = useTaskPager(taskSearch);
  const peoplePager = useTaskPager(`${task?.id ?? ""}:${search}`);
  const attemptPager = useTaskPager(`${task?.id ?? ""}:${person?.id ?? ""}`);
  const tasks = useTaskResource<TaskPage<HistoryTask>>(
    `${PATH}/history/tasks?limit=${TASK_PAGE_SIZE}&offset=${taskPager.cursor ?? 0}&q=${encodeURIComponent(taskSearch)}`, revision);
  const people = useTaskResource<TaskPage<Person>>(task === null ? null :
    `${PATH}/history/${task.id}/people?limit=${TASK_PAGE_SIZE}&offset=${peoplePager.cursor ?? 0}&q=${encodeURIComponent(search)}`, revision);
  const attempts = useTaskResource<TaskPage<Attempt>>(task === null || person === null ? null :
    `${PATH}/history/${task.id}/people/${person.id}?limit=${TASK_PAGE_SIZE}${attemptPager.cursor ? `&before=${attemptPager.cursor}` : ""}`, revision);
  const choices = tasks.data?.items ?? [];

  function reload() { setRevision((value) => value + 1); }

  return <section>
    <div className="task-heading">
      <h2>История выполнения</h2>
      <button onClick={() => setExportOpen(true)}>Выгрузить в Excel</button>
    </div>
    {exportOpen && <DateRangeExportDialog className="task-dialog" title="Выгрузить историю в Excel"
      periodHint="Период по дате взятия задания в работу, включая обе даты." endpoint={`${PATH}/history/export`}
      filenamePrefix="tasks" failureMessage="Не удалось выгрузить историю." onClose={() => setExportOpen(false)} />}
    <LoadState loading={tasks.loading} error={tasks.error} onRetry={reload} />
    <label className="field">
      Поиск задания
      <input type="search" maxLength={150} value={taskQuery} onChange={(event) => {
        taskPager.reset();
        setTaskQuery(event.target.value);
      }} />
    </label>
    {tasks.data?.items.length === 0 && <p className="muted">{taskSearch ? "Задания не найдены." : "История пока пуста."}</p>}
    {(task || choices.length > 0) && <>
      <div className="task-fields-pair task-history-filters">
        <label className="field">
          Задание
          <select value={task?.id ?? ""} onChange={(event) => {
            setTask(choices.find((item) => item.id === Number(event.target.value)) ?? null);
            peoplePager.reset();
            attemptPager.reset();
            setPerson(null);
            setQuery("");
          }}>
            <option value="">Выберите задание</option>
            {task && !choices.some(({ id }) => id === task.id) && <option value={task.id}>{task.title}</option>}
            {choices.map(({ id, title }) => <option value={id} key={id}>{title}</option>)}
          </select>
        </label>
        {task && <label className="field">
          Сотрудник
          <input type="search" maxLength={150} value={query} placeholder="Имя или фамилия" onChange={(event) => {
            setQuery(event.target.value);
            peoplePager.reset();
            attemptPager.reset();
            setPerson(null);
          }} />
        </label>}
      </div>
      <LoadState loading={people.loading || attempts.loading} error={people.error || attempts.error} onRetry={reload} />
      <TaskPagination pager={taskPager} next={tasks.data?.next ?? null} />
      {people.data?.items.length === 0 && <p className="muted">Сотрудники не найдены.</p>}
      {people.data && people.data.items.length > 0 && <ul className="task-people">
        {people.data.items.map((item) => <li key={item.id}>
          <button aria-pressed={person?.id === item.id} onClick={() => {
            if (person?.id === item.id) return;
            attemptPager.reset();
            setPerson(item);
          }}>{item.name}</button>
        </li>)}
      </ul>}
      {task && <TaskPagination pager={peoplePager} next={people.data?.next ?? null} />}
      {person && attempts.data && <section className="task-panel">
        <h3>{person.name}</h3>
        <AttemptHistory attempts={attempts.data.items} />
        <TaskPagination pager={attemptPager} next={attempts.data.next} />
      </section>}
    </>}
    {!task && choices.length === 0 && <TaskPagination pager={taskPager} next={tasks.data?.next ?? null} />}
  </section>;
}
