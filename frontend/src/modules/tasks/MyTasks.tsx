import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../../api";
import { AttemptHistory, FileDrop, LoadState, TaskCard, TaskCover, TaskFacts, TaskFileList, TaskStatusLabel } from "./TaskComponents";
import { PATH, displayDate, errorText, taskForm, useTaskResource } from "./tasks";
import type { MyTask, MyTaskDetail } from "./tasks";

function SubmitDialog({ path, onClose, onSaved }: { path: string; onClose: () => void; onSaved: () => void }) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function submit() {
    setSaving(true);
    setError("");
    try {
      await apiRequest(path, { method: "POST", body: taskForm({ text }, files) });
      onSaved();
    } catch (failure) {
      setError(errorText(failure, "Не удалось отправить работу."));
    } finally {
      setSaving(false);
    }
  }

  return <dialog ref={dialog} className="task-dialog" aria-labelledby="task-submit-title" onCancel={(event) => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    if (!saving) onClose();
  }}>
    <h2 id="task-submit-title">Отправить на проверку</h2>
    <form className="task-fields" onSubmit={(event) => {
      event.preventDefault();
      if (!saving && (text.trim() || files.length)) void submit();
    }}>
      <label className="field">
        Ответ
        <textarea rows={5} maxLength={12000} value={text} disabled={saving} onChange={(event) => setText(event.target.value)} />
      </label>
      <FileDrop files={files} onChange={setFiles} disabled={saving} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="task-actions">
        <button className="primary" type="submit" disabled={saving || (!text.trim() && !files.length)}>
          {saving ? "Отправка…" : "Отправить на проверку"}
        </button>
        <button type="button" disabled={saving} onClick={onClose}>Отмена</button>
      </div>
    </form>
  </dialog>;
}

function MyTaskView({ task, refresh }: { task: MyTaskDetail; refresh: () => void }) {
  const [submitting, setSubmitting] = useState(false);
  const [pending, setPending] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [error, setError] = useState("");
  const path = `${PATH}/mine/${task.id}`;
  const attempt = task.mine.attempt_id;
  const inWork = attempt !== null && (task.mine.status === "in_progress" || task.mine.status === "revision");
  const latest = task.history[0];
  const review = latest && (latest.status === "revision" || latest.status === "failed")
    ? latest.events.findLast((event) => event.kind === latest.status)
    : undefined;

  async function act(action: string) {
    setPending(true);
    setError("");
    try {
      await apiRequest(`${path}/${action}`, { method: "POST" });
      refresh();
    } catch (failure) {
      setError(errorText(failure, "Не удалось изменить задание."));
    } finally {
      setPending(false);
    }
  }

  return <div className="task-panel">
    <div className="task-detail-heading">
      <TaskCover id={task.cover_id} large />
      <div>
        <h2>{task.title}</h2>
        <TaskFacts task={task} />
      </div>
      <TaskStatusLabel status={task.mine.status} />
    </div>
    {task.description && <p className="task-description">{task.description}</p>}
    {task.materials.length > 0 && <div>
      <h3>Материалы задания</h3>
      <TaskFileList files={task.materials} />
    </div>}
    {task.mine.status === "cooldown" && task.mine.next_at && <p className="muted">
      Следующая попытка доступна с {displayDate(task.mine.next_at)}.
    </p>}
    {error && <p className="error" role="alert">{error}</p>}
    {review?.comment && <section className="task-submission" aria-label="Замечание проверяющего">
      <h3>Замечание проверяющего</h3>
      <p className="task-description">{review.comment}</p>
    </section>}
    <div className="task-actions">
      {task.mine.can_start && <button className="primary" disabled={pending} onClick={() => void act("take")}>Взять задание</button>}
      {inWork && <>
        {task.published && !task.archived_at && <button className="primary" disabled={pending}
          onClick={() => setSubmitting(true)}>Отправить на проверку</button>}
        <button disabled={pending} onClick={() => void act(`attempts/${attempt}/abandon`)}>Отказаться от задания</button>
      </>}
      <button aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}>История</button>
    </div>
    {showHistory && <AttemptHistory attempts={task.history} />}
    {submitting && inWork && <SubmitDialog path={`${path}/attempts/${attempt}/submit`}
      onClose={() => setSubmitting(false)} onSaved={() => { setSubmitting(false); refresh(); }} />}
  </div>;
}

export default function MyTasks() {
  const [selected, setSelected] = useState<number | null>(null);
  const [revision, setRevision] = useState(0);
  const list = useTaskResource<MyTask[]>(selected === null ? `${PATH}/mine` : null, revision);
  const detail = useTaskResource<MyTaskDetail>(selected !== null ? `${PATH}/mine/${selected}` : null, revision);

  function refresh() { setRevision((value) => value + 1); }

  useEffect(() => {
    if (selected !== null) return;
    function reload() { setRevision((value) => value + 1); }
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [selected]);

  useEffect(() => {
    if (!list.data) return;
    const now = Date.now();
    const upcoming = list.data.flatMap((task) => [task.deadline, task.mine.next_at])
      .filter((date): date is string => date !== null)
      .map((date) => Date.parse(date))
      .filter((timestamp) => timestamp > now);
    if (upcoming.length === 0) return;
    const delay = Math.min(Math.min(...upcoming) - now + 250, 2_147_483_647);
    const timer = window.setTimeout(() => setRevision((value) => value + 1), delay);
    return () => window.clearTimeout(timer);
  }, [list.data]);

  if (selected !== null) return <>
    <button className="task-back" onClick={() => { setSelected(null); refresh(); }}>← К моим заданиям</button>
    <LoadState loading={detail.loading} error={detail.error} onRetry={refresh} />
    {detail.data && <MyTaskView task={detail.data} refresh={refresh} />}
  </>;

  return <section>
    <div className="task-heading"><h2>Доступные задания</h2></div>
    <LoadState loading={list.loading} error={list.error} onRetry={refresh} />
    {list.data?.length === 0 && <p className="muted">Доступных заданий пока нет.</p>}
    {list.data && <div className="task-grid">{list.data.map((task) => (
      <TaskCard task={task} key={task.id} onOpen={() => setSelected(task.id)} aside={<TaskStatusLabel status={task.mine.status} />} />
    ))}</div>}
  </section>;
}
