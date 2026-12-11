import { useState } from "react";
import { apiRequest } from "../../api";
import { AttemptHistory, LoadState, TaskCard, TaskCover, TaskFacts, TaskFileList, TaskStatusLabel } from "./TaskComponents";
import { PATH, displayDate, errorText, useTaskResource } from "./tasks";
import type { Attempt, Task, TaskDetail, TaskPage } from "./tasks";

type ReviewItem = { id: number; task: Task; participant: string; responsible: string | null; submitted_at: string };
type ReviewPage = TaskPage<ReviewItem>;
type ReviewDetail = {
  task: TaskDetail; attempt: Attempt; participant: string; responsible: string | null; can_decide: boolean;
};
type Decision = "approved" | "revision" | "failed";

function ReviewCard({ item, onSaved }: { item: ReviewDetail; onSaved: (decision: Decision) => void }) {
  const [comment, setComment] = useState("");
  const [pending, setPending] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [error, setError] = useState("");
  const { task, attempt } = item;
  const submission = attempt.events.findLast((event) => event.kind === "submitted");

  async function decide(decision: Decision) {
    if (!submission || pending) return;
    setPending(true);
    setError("");
    try {
      await apiRequest(`${PATH}/review/${task.id}/${attempt.id}`, {
        method: "POST", body: JSON.stringify({ decision, comment, submission_id: submission.id }),
      });
      onSaved(decision);
    } catch (failure) {
      setError(errorText(failure, "Не удалось сохранить решение."));
    } finally {
      setPending(false);
    }
  }

  return <article className="task-panel">
    <div className="task-detail-heading">
      <TaskCover id={task.cover_id} large />
      <div>
        <h2>{task.title}</h2>
        <p>Исполнитель: {item.participant}</p>
        {item.responsible && <p className="muted">Ответственный: {item.responsible}</p>}
        <TaskFacts task={task} />
      </div>
      <TaskStatusLabel status={attempt.status} />
    </div>
    {task.description && <p className="task-description">{task.description}</p>}
    {task.materials.length > 0 && <div>
      <h3>Материалы задания</h3>
      <TaskFileList files={task.materials} mode="preview" />
    </div>}
    {submission && <div className="task-submission">
      <div className="task-timeline-heading">
        <h3>Ответ исполнителя</h3>
        <time dateTime={submission.occurred_at}>{displayDate(submission.occurred_at)}</time>
      </div>
      {submission.comment && <p className="task-description">{submission.comment}</p>}
      <TaskFileList files={submission.files} mode="preview" />
    </div>}
    {item.can_decide && <label className="field">
      Комментарий исполнителю
      <textarea rows={3} value={comment} disabled={pending} maxLength={12000}
        placeholder="Необязательно" onChange={(event) => setComment(event.target.value)} />
    </label>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="task-actions">
      {item.can_decide && <>
        <button className="primary" disabled={pending} onClick={() => void decide("approved")}>Выполнено</button>
        <button disabled={pending} onClick={() => void decide("revision")}>На доработку</button>
        <button className="task-danger" disabled={pending} onClick={() => void decide("failed")}>Провалено</button>
      </>}
      <button aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}>История</button>
    </div>
    {showHistory && <AttemptHistory attempts={[attempt]} />}
  </article>;
}

export default function ReviewTasks({ onReward }: { onReward: () => void }) {
  const [selected, setSelected] = useState<ReviewItem | null>(null);
  const [revision, setRevision] = useState(0);
  const [pages, setPages] = useState<number[]>([]);
  const before = pages.at(-1);
  const list = useTaskResource<ReviewPage>(selected ? null : `${PATH}/review${before ? `?before=${before}` : ""}`, revision);
  const detail = useTaskResource<ReviewDetail>(selected ? `${PATH}/review/${selected.task.id}/${selected.id}` : null, revision);
  const next = list.data?.next;

  function reload() { setRevision((value) => value + 1); }

  if (selected) return <>
    <button className="task-back" onClick={() => { setSelected(null); reload(); }}>← К очереди проверки</button>
    <LoadState loading={detail.loading} error={detail.error} onRetry={reload} />
    {detail.data && <ReviewCard item={detail.data} onSaved={(decision) => {
      setSelected(null);
      setPages([]);
      reload();
      if (decision === "approved") onReward();
    }} />}
  </>;

  return <section>
    <div className="task-heading"><h2>На проверке</h2></div>
    <LoadState loading={list.loading} error={list.error} onRetry={reload} />
    {list.data?.items.length === 0 && <p className="muted">Нет работ на проверке.</p>}
    {list.data && <>
      <div className="task-grid">{list.data.items.map((item) => <TaskCard key={item.id} task={item.task} currencyIcons={list.data?.currency_icons}
        onOpen={() => setSelected(item)} actionLabel="Проверить"
        aside={<><TaskStatusLabel status="in_review" /><time>{displayDate(item.submitted_at)}</time></>}
        details={<><span className="task-card-secondary">Исполнитель: {item.participant}</span>
          {item.responsible && <span className="task-card-secondary">Ответственный: {item.responsible}</span>}</>} />)}</div>
      <div className="task-actions task-pagination">
        {before && <button onClick={() => setPages(pages.slice(0, -1))}>Предыдущие</button>}
        {next && <button onClick={() => setPages([...pages, next])}>Следующие</button>}
      </div>
    </>}
  </section>;
}
