import RequiredMark from "../../components/RequiredMark";
import { useEffect, useId, useRef, useState } from "react";
import { apiRequest } from "../../api";
import ImageCropDialog from "../../components/ImageCropDialog";
import { drawImageCrop } from "../../components/image-crop";
import type { ImageCrop } from "../../components/image-crop";
import SubjectPicker from "../../components/SubjectPicker";
import { FileDrop, LoadState, TaskCard, TaskCover, TaskPagination } from "./TaskComponents";
import {
  MAX_FILES_BYTES, PATH, TASK_PAGE_SIZE, displayDate, errorText, taskForm, useTaskPager, useTaskResource, useTaskSearch,
} from "./tasks";
import type { Audience, AudienceKind, EditOptions, ManagedTask, Task, TaskPage } from "./tasks";

type EditorTab = "form" | "settings" | "participants";
const EDITOR_TABS: [EditorTab, string][] = [["form", "Форма"], ["settings", "Настройки"], ["participants", "Участники"]];
const EMPTY_AUDIENCE: Audience = { users: [], groups: [], departments: [], positions: [] };
const COVER_TYPES = ["image/jpeg", "image/gif", "image/png", "image/webp"];
const MAX_ASSIGNED_USERS = 2000;

async function prepareCover(image: ImageBitmap, crop: ImageCrop, filename: string): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(768, Math.max(1, Math.round(crop.size)));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Не удалось подготовить обложку.");
  drawImageCrop(context, image, crop);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Не удалось подготовить обложку.");
  return new File([blob], `${filename.replace(/\.[^.]+$/, "")}.png`, { type: blob.type });
}

function CoverUpload({ id, file, onChoose, onRemove, disabled, preparing }: {
  id: number | null; file: File | null; onChoose: (file: File) => void; onRemove: () => void;
  disabled: boolean; preparing: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const hint = useId();
  const [over, setOver] = useState(false);
  const [error, setError] = useState("");
  const hasCover = id !== null || file !== null;

  function choose(files: FileList | null) {
    if (disabled || !files?.length) return;
    if (files.length > 1) {
      setError("Выберите одно изображение.");
      return;
    }

    const image = files[0];
    if (!COVER_TYPES.includes(image.type) && !/\.(jpe?g|gif|png|webp)$/i.test(image.name)) {
      setError("Выберите изображение в формате JPEG, GIF, PNG или WebP.");
      return;
    }
    if (image.size > MAX_FILES_BYTES) {
      setError("Выберите изображение размером до 50 МБ.");
      return;
    }

    setError("");
    onChoose(image);
  }

  return <div className="task-image-field">
    <span className="task-image-label">Изображение</span>
    <button type="button" className={`task-cover-upload${over ? " task-cover-upload-over" : ""}`}
      aria-label={hasCover ? "Заменить изображение задания" : "Загрузить изображение задания"}
      aria-describedby={hint} disabled={disabled} onClick={() => input.current?.click()}
      onDragOver={(event) => {
        event.preventDefault();
        if (!disabled && event.dataTransfer.types.includes("Files")) {
          event.dataTransfer.dropEffect = "copy";
          setOver(true);
        }
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
          setOver(false);
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        choose(event.dataTransfer.files);
      }}>
      {hasCover ? <TaskCover id={id} file={file} large /> : <span className="task-cover-upload-icon">
        <svg aria-hidden="true" width="38" height="38" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M7 18H6a5 5 0 0 1-1-9.9 6.5 6.5 0 0 1 12.6 1.4A4.3 4.3 0 0 1 18 18h-1" />
          <path d="M12 21v-9m-3 3 3-3 3 3" />
        </svg>
      </span>}
      <span className="task-cover-upload-copy">
        <span>Перетащите изображение сюда</span>
        <span className="task-cover-upload-action">{hasCover ? "или нажмите, чтобы заменить" : "или нажмите для загрузки"}</span>
        <span id={hint}>До 50 МБ · JPEG, GIF, PNG, WebP</span>
      </span>
    </button>
    <input hidden ref={input} type="file" accept={COVER_TYPES.join(",")} disabled={disabled}
      onChange={(event) => {
        choose(event.currentTarget.files);
        event.currentTarget.value = "";
      }} />
    {file && <p className="task-image-name">{file.name}</p>}
    {preparing && <p className="task-image-name muted" role="status">Подготовка изображения…</p>}
    {error && <p className="error task-image-name" role="alert">{error}</p>}
    {hasCover && <button type="button" onClick={() => { onRemove(); setError(""); }}
      disabled={disabled}>Убрать изображение</button>}
  </div>;
}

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
    bulkSelection={kind === "users" ? {
      limit: MAX_ASSIGNED_USERS,
      onChange: (users) => onChange({ ...audience, users }),
    } : undefined}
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
  const [preparingCover, setPreparingCover] = useState(false);
  const [coverDraft, setCoverDraft] = useState<{ image: ImageBitmap; filename: string } | null>(null);
  const pendingCover = useRef<AbortController | null>(null);
  const [materials, setMaterials] = useState<File[]>([]);
  const creation = useRef<{ key: string; details: string; materials: File[]; cover: File | null } | null>(null);
  const [removed, setRemoved] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const kept = (task?.materials ?? []).filter(({ id }) => !removed.includes(id));
  const savingBlocked = busy || preparingCover || coverDraft !== null;
  const currencyField = useId();
  const currencyHint = options.currencies.length > 0
    ? null
    : options.wallet_enabled === false
      ? "Модуль кошелька отключён."
      : "Для награды откройте «Настройки портала» → «Валюты», опубликуйте валюту и включите «Доступно в качестве награды».";

  useEffect(() => () => pendingCover.current?.abort(), []);
  useEffect(() => () => coverDraft?.image.close(), [coverDraft]);

  async function openCoverCrop(file: File) {
    pendingCover.current?.abort();
    const request = new AbortController();
    pendingCover.current = request;
    setPreparingCover(true);
    setError("");
    try {
      const image = await createImageBitmap(file);
      if (request.signal.aborted) {
        image.close();
        return;
      }
      setCoverDraft({ image, filename: file.name });
    } catch {
      if (!request.signal.aborted) setError("Не удалось открыть выбранное изображение.");
    } finally {
      if (!request.signal.aborted) setPreparingCover(false);
    }
  }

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
      const payload = {
        version: task?.version,
        title, description, responsible_id: responsible, published,
        deadline: deadline ? (task?.deadline && localDate(task.deadline) === deadline ? task.deadline : new Date(deadline).toISOString()) : null,
        repeatable, cooldown_value: repeatable && cooldown ? Number(cooldown) : null,
        cooldown_unit: repeatable && cooldown ? unit : null,
        all_users: allUsers, audience,
        currency_id: currency, reward_amount: currency ? amount : null, remove_cover: removeCover, remove_materials: removed,
      };
      let headers: HeadersInit | undefined;
      if (!task) {
        const details = JSON.stringify(payload);
        const previous = creation.current;
        const key = previous?.details === details && previous.materials === materials && previous.cover === cover
          ? previous.key : crypto.randomUUID();
        creation.current = { key, details, materials, cover };
        headers = { "Idempotency-Key": key };
      }
      await apiRequest<Task>(task ? `${PATH}/manage/${task.id}` : `${PATH}/manage`, {
        method: task ? "PUT" : "POST", body: taskForm(payload, materials, cover), headers, timeoutMs: 120_000,
      });
      onSaved();
    } catch (failure) {
      setError(errorText(failure, "Не удалось сохранить задание."));
    } finally {
      setBusy(false);
    }
  }

  const form = <form className="task-panel task-editor" onSubmit={(event) => { event.preventDefault(); if (!savingBlocked) void save(); }}>
    <button className="task-back" type="button" disabled={busy || preparingCover} onClick={onClose}>← К списку заданий</button>
    <div className="task-heading">
      <h2>{task ? "Редактирование задания" : "Создать задание"}</h2>
      <div className="task-actions">
        <button type="button" disabled={busy || preparingCover} onClick={onClose}>Отмена</button>
        <button className="primary" type="submit" disabled={savingBlocked}>{busy ? "Сохранение…" : "Сохранить"}</button>
      </div>
    </div>
    <div className="task-segments" aria-label="Разделы формы">
      {EDITOR_TABS.map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key}
        disabled={busy || preparingCover} onClick={() => setTab(key)}>{label}</button>)}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    <fieldset className="task-fields" disabled={busy || preparingCover}>
      {tab === "form" && <>
        <div className="task-editor-main">
          <CoverUpload id={removeCover ? null : task?.cover_id ?? null} file={cover}
            disabled={busy || preparingCover} preparing={preparingCover}
            onChoose={(file) => void openCoverCrop(file)}
            onRemove={() => { setCover(null); setRemoveCover(true); }} />
          <div className="task-fields">
            <label className="field">
              <span className="field-title">Название<RequiredMark /></span>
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
              <div className="field">
                <label htmlFor={currencyField}>Валюта награды</label>
                <select id={currencyField} aria-describedby={currencyHint ? `${currencyField}-hint` : undefined}
                  value={currency ?? ""} onChange={(event) => setCurrency(Number(event.target.value) || null)}>
                  <option value="">Без награды</option>
                  {currency && !options.currencies.some(({ id }) => id === currency) && (
                    <option value={currency}>{task?.reward?.name ?? "Недоступная валюта"}</option>
                  )}
                  {options.currencies.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
                </select>
                {currencyHint && <p className="muted task-field-note" id={`${currencyField}-hint`}>{currencyHint}</p>}
              </div>
              {currency !== null && <label className="field">
                <span className="field-title">Сумма<RequiredMark /></span>
                <input value={amount} aria-required="true" inputMode="numeric" maxLength={19} onChange={(event) => setAmount(event.target.value)} />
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

  return <>
    {form}
    {coverDraft && <ImageCropDialog variant="cover" image={coverDraft.image}
      onClose={() => setCoverDraft(null)}
      onSave={async (crop) => {
        setCover(await prepareCover(coverDraft.image, crop, coverDraft.filename));
        setRemoveCover(false);
      }} />}
  </>;
}

export default function ManageTasks() {
  const [archived, setArchived] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [revision, setRevision] = useState(0);
  const [archiving, setArchiving] = useState(false);
  const [failure, setFailure] = useState("");
  const search = useTaskSearch(query);
  const pager = useTaskPager(`${archived}:${search}`);
  const catalog = useTaskResource<TaskPage<Task>>(!editing && selected === null ?
    `${PATH}/manage?archived=${archived}&limit=${TASK_PAGE_SIZE}&q=${encodeURIComponent(search)}${pager.cursor ? `&before=${pager.cursor}` : ""}` :
    null, revision);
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
      return <TaskEditor task={details.data ?? null} options={options.data} onClose={close}
        onSaved={() => { if (selected === null) pager.reset(); close(); }} />;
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

  const tasks = catalog.data?.items;
  return <section>
    <div className="task-heading">
      <h2>{archived ? "Архив заданий" : "Все задания"}</h2>
      <button onClick={() => { pager.reset(); setArchived(!archived); setQuery(""); }}>{archived ? "К действующим заданиям" : "Архив"}</button>
    </div>
    <div className="task-toolbar">
      {!archived && <button className="primary" onClick={() => setEditing(true)}>Создать задание</button>}
      <input type="search" aria-label="Поиск по названию" placeholder="Поиск по названию" value={query} maxLength={150}
        onChange={(event) => { pager.reset(); setQuery(event.target.value); }} />
    </div>
    <LoadState loading={catalog.loading} error={catalog.error} onRetry={reload} />
    {tasks?.length === 0 && <p className="muted">{query.trim() ? "Задания не найдены." : "Заданий пока нет."}</p>}
    {tasks && <div className="task-grid">{tasks.map((task) => <TaskCard task={task} key={task.id}
      onOpen={() => setSelected(task.id)} aside={<span className="task-status">
        {task.archived_at ? "В архиве" : !task.published ? "Снято с публикации" : task.expired ? "Неактивно" : "Опубликовано"}
      </span>} />)}</div>}
    <TaskPagination pager={pager} next={catalog.data?.next ?? null} />
  </section>;
}
