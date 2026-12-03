import { useState } from "react";
import { apiRequest } from "../../api";
import SubjectPicker from "../../components/SubjectPicker";
import { FileDrop, LoadState, TaskCard, TaskCover } from "./TaskComponents";
import {
  MAX_FILES_BYTES, PATH, displayDate, errorText, taskForm, useTaskResource,
} from "./tasks";
import type { Audience, AudienceKind, EditOptions, ManagedTask, Task } from "./tasks";

type EditorTab = "form" | "settings" | "participants";
const EDITOR_TABS: [EditorTab, string][] = [["form", "Форма"], ["settings", "Настройки"], ["participants", "Участники"]];
const EMPTY_AUDIENCE: Audience = { users: [], groups: [], departments: [], positions: [] };

function localDate(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function AudienceEditor({ audience, options, onChange, disabled }: {
  audience: Audience; options: EditOptions; onChange: (audience: Audience) => void; disabled: boolean;
}) {
  const [kind, setKind] = useState<AudienceKind>("users");
  function choices(type: AudienceKind) {
    const subjects = new Map(Object.entries(options[type]).map(([id, name]) => [Number(id), name]));
    audience[type].forEach((id) => {
      if (!subjects.has(id)) subjects.set(id, `Недоступная запись №${id}`);
    });
    return [...subjects].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "ru"));
  }
  return <SubjectPicker
    subjects={{ users: choices("users"), departments: choices("departments"), positions: choices("positions"), groups: choices("groups") }}
    subject={kind} selectedIds={audience[kind]} onSubjectChange={setKind} disabled={disabled}
    onToggle={(id) => {
      const selected = audience[kind];
      onChange({ ...audience, [kind]: selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id] });
    }}
  />;
}

function TaskEditor({ task, options, onClose, onSaved }: {
  task: ManagedTask | null; options: EditOptions; onClose: () => void; onSaved: () => void;
}) {
  const [tab, setTab] = useState<EditorTab>("form");
  const [title, setTitle] = useState(task?.title ?? "");
  const [description, setDescription] = useState(task?.description ?? "");
  const [responsible, setResponsible] = useState(task?.responsible_id ?? null);
  const [published, setPublished] = useState(task?.published ?? false);
  const [deadline, setDeadline] = useState(localDate(task?.deadline));
  const [repeatable, setRepeatable] = useState(task?.repeatable ?? false);
  const [cooldown, setCooldown] = useState(task?.cooldown_value?.toString() ?? "");
  const [unit, setUnit] = useState(task?.cooldown_unit ?? "hours");
  const [allUsers, setAllUsers] = useState(task?.all_users ?? false);
  const [audience, setAudience] = useState(task?.audience ?? EMPTY_AUDIENCE);
  const [currency, setCurrency] = useState(task?.reward?.currency_id ?? null);
  const [amount, setAmount] = useState(task?.reward?.amount ?? "");
  const [cover, setCover] = useState<File | null>(null);
  const [removeCover, setRemoveCover] = useState(false);
  const [materials, setMaterials] = useState<File[]>([]);
  const [removed, setRemoved] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const kept = (task?.materials ?? []).filter(({ id }) => !removed.includes(id));

  async function save() {
    setError("");
    if (!title.trim()) { setTab("form"); setError("Укажите название задания."); return; }
    if (currency && (!/^\d+$/.test(amount) || /^0+$/.test(amount))) {
      setTab("form"); setError("Укажите положительную целую сумму награды."); return;
    }
    if (published && !allUsers && !Object.values(audience).some((ids) => ids.length)) {
      setTab("participants"); setError("Выберите, кому будет доступно задание."); return;
    }
    if (repeatable && cooldown && (!/^\d+$/.test(cooldown) || Number(cooldown) < 1 || Number(cooldown) > 3650)) {
      setTab("settings"); setError("Укажите целый интервал от 1 до 3650."); return;
    }
    setBusy(true);
    try {
      const body = taskForm({
        version: task?.version,
        title, description, responsible_id: responsible, published,
        deadline: deadline ? (task?.deadline && localDate(task.deadline) === deadline ? task.deadline : new Date(deadline).toISOString()) : null,
        repeatable, cooldown_value: repeatable && cooldown ? Number(cooldown) : null,
        cooldown_unit: repeatable && cooldown ? unit : null,
        all_users: allUsers, audience,
        currency_id: currency, reward_amount: currency ? amount : null, remove_cover: removeCover, remove_materials: removed,
      }, materials, cover);
      await apiRequest<Task>(task ? `${PATH}/manage/${task.id}` : `${PATH}/manage`, { method: task ? "PUT" : "POST", body });
      onSaved();
    } catch (failure) {
      setError(errorText(failure, "Не удалось сохранить задание."));
    } finally {
      setBusy(false);
    }
  }

  return <form className="task-panel task-editor" onSubmit={(event) => { event.preventDefault(); if (!busy) void save(); }}>
    <button className="task-back" type="button" disabled={busy} onClick={onClose}>← К списку заданий</button>
    <div className="task-heading">
      <h2>{task ? "Редактирование задания" : "Создать задание"}</h2>
      <div className="task-actions">
        <button type="button" disabled={busy} onClick={onClose}>Отмена</button>
        <button className="primary" type="submit" disabled={busy}>{busy ? "Сохранение…" : "Сохранить"}</button>
      </div>
    </div>
    <div className="task-segments" aria-label="Разделы формы">
      {EDITOR_TABS.map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key}
        disabled={busy} onClick={() => setTab(key)}>{label}</button>)}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    <fieldset className="task-fields" disabled={busy}>
      {tab === "form" && <>
        <div className="task-editor-main">
          <div className="task-image-field">
            {!removeCover && <TaskCover id={task?.cover_id ?? null} file={cover} large />}
            {cover && <p className="task-image-name">{cover.name}</p>}
            <label className="field">
              Изображение
              <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                if (file.size > MAX_FILES_BYTES) {
                  setError("Выберите изображение размером до 50 МБ.");
                } else {
                  setCover(file);
                  setRemoveCover(false);
                  setError("");
                }
                event.target.value = "";
              }} />
            </label>
            {(cover || (task?.cover_id && !removeCover)) && <button type="button" onClick={() => {
              setCover(null);
              setRemoveCover(true);
            }}>Убрать изображение</button>}
          </div>
          <div className="task-fields">
            <label className="field">
              Название
              <input value={title} aria-required="true" maxLength={120} onChange={(event) => setTitle(event.target.value)} />
            </label>
            <label className="field">
              Ответственный
              <select value={responsible ?? ""} onChange={(event) => setResponsible(Number(event.target.value) || null)}>
                <option value="">Не назначен</option>
                {responsible && !options.users[responsible] && <option value={responsible}>Недоступный сотрудник</option>}
                {Object.entries(options.users).sort((a, b) => a[1].localeCompare(b[1], "ru")).map(([id, name]) => (
                  <option value={id} key={id}>{name}</option>
                ))}
              </select>
            </label>
            <div className="task-fields-pair">
              <label className="field">
                Валюта награды
                <select value={currency ?? ""} onChange={(event) => setCurrency(Number(event.target.value) || null)}>
                  <option value="">Без награды</option>
                  {currency && !options.currencies.some(({ id }) => id === currency) && (
                    <option value={currency}>{task?.reward?.name ?? "Недоступная валюта"}</option>
                  )}
                  {options.currencies.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
                </select>
              </label>
              {currency !== null && <label className="field">
                Сумма
                <input value={amount} inputMode="numeric" maxLength={19} onChange={(event) => setAmount(event.target.value)} />
              </label>}
            </div>
          </div>
        </div>
        <label className="field">
          Описание
          <textarea value={description} rows={7} maxLength={4000} onChange={(event) => setDescription(event.target.value)} />
        </label>
        <div>
          <h3>Материалы задания</h3>
          <FileDrop files={materials} kept={kept} onChange={setMaterials} disabled={busy}
            onRemove={(id) => setRemoved((current) => [...current, id])} />
        </div>
      </>}
      {tab === "settings" && <>
        <label className="task-check">
          <input type="checkbox" checked={published} onChange={(event) => setPublished(event.target.checked)} />
          Опубликовано
        </label>
        <label className="field">
          Задание доступно до
          <input type="datetime-local" value={deadline} onChange={(event) => setDeadline(event.target.value)} />
        </label>
        <p className="muted task-hint">Оставьте поле пустым, если срок не ограничен.</p>
        <label className="task-check">
          <input type="checkbox" checked={repeatable} onChange={(event) => setRepeatable(event.target.checked)} />
          Повторяемое задание
        </label>
        {repeatable && <div className="task-fields-pair">
          <label className="field">
            Пауза после успешного выполнения
            <input inputMode="numeric" value={cooldown} placeholder="Без паузы"
              onChange={(event) => setCooldown(event.target.value)} />
          </label>
          <label className="field">
            Единица времени
            <select value={unit} onChange={(event) => setUnit(event.target.value === "days" ? "days" : "hours")}>
              <option value="hours">Часы</option>
              <option value="days">Дни</option>
            </select>
          </label>
        </div>}
      </>}
      {tab === "participants" && <>
        <label className="task-check">
          <input type="checkbox" checked={allUsers} onChange={(event) => setAllUsers(event.target.checked)} />
          Все сотрудники с доступом к заданиям
        </label>
        {!allUsers && <AudienceEditor audience={audience} options={options} disabled={busy} onChange={setAudience} />}
      </>}
    </fieldset>
  </form>;
}

export default function ManageTasks() {
  const [archived, setArchived] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [revision, setRevision] = useState(0);
  const [archiving, setArchiving] = useState(false);
  const [failure, setFailure] = useState("");
  const catalog = useTaskResource<Task[]>(!editing && selected === null ? `${PATH}/manage?archived=${archived}` : null, revision);
  const details = useTaskResource<ManagedTask>(selected !== null ? `${PATH}/manage/${selected}` : null, revision);
  const options = useTaskResource<EditOptions>(editing ? `${PATH}/manage/options` : null, revision);

  function reload() { setRevision((value) => value + 1); }
  function close() { setSelected(null); setEditing(false); setFailure(""); reload(); }

  async function setArchive(value: boolean) {
    setArchiving(true);
    setFailure("");
    try {
      await apiRequest(`${PATH}/manage/${selected}/archive`, { method: "PUT", body: JSON.stringify({ archived: value }) });
      close();
    } catch (error) {
      setFailure(errorText(error, "Не удалось обновить архив."));
    } finally {
      setArchiving(false);
    }
  }

  if (editing) {
    if (options.data && (selected === null || details.data)) {
      return <TaskEditor task={details.data ?? null} options={options.data} onClose={close} onSaved={close} />;
    }
    return <><button className="task-back" onClick={close}>← К списку заданий</button>
      <LoadState loading={options.loading || details.loading} error={options.error || details.error} onRetry={reload} /></>;
  }

  if (selected !== null) {
    const task = details.data;
    return <>
      <button className="task-back" onClick={close}>← К списку заданий</button>
      <LoadState loading={details.loading} error={details.error} onRetry={reload} />
      {task && <div className="task-panel">
        <div className="task-heading">
          <h2>{task.title}</h2>
          <div className="task-actions">
            {!task.archived_at && <button className="primary" disabled={archiving} onClick={() => setEditing(true)}>Изменить</button>}
            <button disabled={archiving} onClick={() => void setArchive(!task.archived_at)}>
              {task.archived_at ? "Восстановить" : "В архив"}
            </button>
          </div>
        </div>
        {failure && <p className="error" role="alert">{failure}</p>}
        <p className="task-description">{task.description}</p>
        {task.archived_at && <p className="muted">В архиве с {displayDate(task.archived_at)}</p>}
      </div>}
    </>;
  }

  const search = query.trim().toLocaleLowerCase("ru");
  const tasks = catalog.data?.filter((task) => task.title.toLocaleLowerCase("ru").includes(search));
  return <section>
    <div className="task-heading">
      <h2>{archived ? "Архив заданий" : "Все задания"}</h2>
      <button onClick={() => { setArchived(!archived); setQuery(""); }}>{archived ? "К действующим заданиям" : "Архив"}</button>
    </div>
    <div className="task-toolbar">
      {!archived && <button className="primary" onClick={() => setEditing(true)}>Создать задание</button>}
      <input type="search" aria-label="Поиск по названию" placeholder="Поиск по названию" value={query}
        onChange={(event) => setQuery(event.target.value)} />
    </div>
    <LoadState loading={catalog.loading} error={catalog.error} onRetry={reload} />
    {tasks?.length === 0 && <p className="muted">{query.trim() ? "Задания не найдены." : "Заданий пока нет."}</p>}
    {tasks && <div className="task-grid">{tasks.map((task) => <TaskCard task={task} key={task.id}
      onOpen={() => setSelected(task.id)} aside={<span className="task-status">
        {task.archived_at ? "В архиве" : !task.published ? "Снято с публикации" : task.expired ? "Неактивно" : "Опубликовано"}
      </span>} />)}</div>}
  </section>;
}
