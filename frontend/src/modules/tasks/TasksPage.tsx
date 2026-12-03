import { useState } from "react";
import ManageTasks from "./ManageTasks";
import MyTasks from "./MyTasks";
import ReviewTasks from "./ReviewTasks";
import TaskHistory from "./TaskHistory";
import "./tasks.css";

type Tab = "my" | "manage" | "review" | "history";

export default function TasksPage({ canManage, canReview, onReward }: {
  canManage: boolean; canReview: boolean; onReward: () => void;
}) {
  const [selected, setSelected] = useState<Tab>("my");
  const tabs: { key: Tab; label: string }[] = [{ key: "my", label: "Мои задания" }];
  if (canManage) tabs.push({ key: "manage", label: "Управление заданиями" });
  if (canReview) tabs.push({ key: "review", label: "Проверка заданий" }, { key: "history", label: "История" });
  const current = tabs.some(({ key }) => key === selected) ? selected : "my";

  return <div className="tasks-page">
    <nav className="task-nav" aria-label="Вкладки заданий">
      {tabs.map(({ key, label }) => <button key={key} type="button" aria-current={current === key ? "page" : undefined}
        onClick={() => setSelected(key)}>{label}</button>)}
    </nav>
    {current === "my" && <MyTasks />}
    {current === "manage" && <ManageTasks />}
    {current === "review" && <ReviewTasks onReward={onReward} />}
    {current === "history" && <TaskHistory />}
  </div>;
}
