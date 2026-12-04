import { useEffect, useRef, useState } from "react";
import { apiRequest, REFRESH_INTERVAL_MS } from "../../api";
import type { Subject } from "../../components/SubjectPicker";

export const PATH = "/api/tasks";
export const MAX_FILES_BYTES = 50_000_000;

export type AudienceKind = Subject;
export type Audience = Record<AudienceKind, number[]>;

export const STATUS = {
  available: "Можно взять",
  in_progress: "В работе",
  in_review: "На проверке",
  submitted: "Сдано на проверку",
  revision: "На доработке",
  approved: "Выполнено",
  failed: "Провалено",
  abandoned: "Отказ",
  expired: "Закрыто по сроку",
  cooldown: "Пауза до повтора",
  inactive: "Неактивно",
} as const;
export type TaskStatus = keyof typeof STATUS;

export type Task = {
  id: number;
  title: string;
  description: string;
  version: number;
  published: boolean;
  archived_at: string | null;
  deadline: string | null;
  expired: boolean;
  responsible_id: number | null;
  all_users: boolean;
  repeatable: boolean;
  cooldown_value: number | null;
  cooldown_unit: "hours" | "days" | null;
  reward: { currency_id: number; name: string | null; amount: string } | null;
  cover_id: number | null;
};

export type TaskFile = { id: number; name: string; size: number; expires_at: string | null; expired: boolean; preview: boolean };
export type Event = {
  id: number; kind: TaskStatus; comment: string; occurred_at: string; actor_id: number | null; files: TaskFile[];
};
export type Attempt = {
  id: number; user_id: number; status: TaskStatus; started_at: string; changed_at: string;
  wallet_transaction_id: number | null; events: Event[];
};
export type Mine = { status: TaskStatus; can_start: boolean; next_at: string | null; attempt_id: number | null };
export type MyTask = Task & { mine: Mine };
export type TaskDetail = Task & { materials: TaskFile[] };
export type MyTaskDetail = TaskDetail & { mine: Mine; history: Attempt[] };
export type ManagedTask = TaskDetail & { audience: Audience };
export type TaskPage<T> = { items: T[]; next: number | null };
export const TASK_PAGE_SIZE = 25;

export function useTaskPager(scope = "") {
  const [state, setState] = useState<{ scope: string; cursors: number[] }>({ scope, cursors: [] });
  const cursors = state.scope === scope ? state.cursors : [];
  return {
    cursor: cursors.at(-1),
    index: cursors.length,
    back: () => setState({ scope, cursors: cursors.slice(0, -1) }),
    forward: (cursor: number) => setState({ scope, cursors: [...cursors, cursor] }),
    reset: () => setState({ scope, cursors: [] }),
  };
}

export function useTaskSearch(query: string) {
  const [search, setSearch] = useState(query.trim());
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);
  return search;
}
export type Person = { id: number; name: string };
export type EditOptions = Record<AudienceKind, Record<string, string>> & {
  currencies: Person[];
  wallet_enabled: boolean;
};

export function errorText(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export function useTaskResource<T>(path: string | null, revision = 0, refreshOnFocus = false) {
  const [response, setResponse] = useState<{ path: string; revision: number; data?: T; error?: string }>();
  const [focusRevision, setFocusRevision] = useState(0);
  const inFlight = useRef(false);
  const attemptedAt = useRef(0);
  const current = response?.path === path ? response : null;

  useEffect(() => {
    if (!path) return;
    const request = new AbortController();
    attemptedAt.current = Date.now();
    inFlight.current = true;
    apiRequest<T>(path, { signal: request.signal }).then((data) => {
      if (!request.signal.aborted) setResponse({ path, revision, data });
    }).catch((failure) => {
      if (!request.signal.aborted) setResponse((previous) => ({
        path, revision, data: previous?.path === path ? previous.data : undefined,
        error: errorText(failure, "Не удалось загрузить данные."),
      }));
    }).finally(() => {
      if (!request.signal.aborted) inFlight.current = false;
    });
    return () => {
      inFlight.current = false;
      request.abort();
    };
  }, [path, revision, focusRevision]);

  useEffect(() => {
    if (!path || !refreshOnFocus) return;
    function reload() {
      if (inFlight.current || Date.now() - attemptedAt.current < REFRESH_INTERVAL_MS) return;
      attemptedAt.current = Date.now();
      setFocusRevision((value) => value + 1);
    }
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [path, refreshOnFocus]);

  const error = current?.revision === revision ? current?.error : undefined;
  return { data: current?.data, error, loading: path !== null && current?.data === undefined && !error };
}

const DATE = new Intl.DateTimeFormat("ru", { dateStyle: "medium", timeStyle: "short" });
export const displayDate = (value: string) => DATE.format(new Date(value));

export function displaySize(size: number) {
  if (size >= 1_000_000) return `${(size / 1_000_000).toLocaleString("ru", { maximumFractionDigits: 1 })} МБ`;
  if (size >= 1_000) return `${Math.ceil(size / 1_000)} КБ`;
  return `${size} Б`;
}

export function taskForm(data: unknown, files: File[] = [], cover?: File | null) {
  const form = new FormData();
  form.append("data", JSON.stringify(data));
  if (cover) form.append("cover", cover);
  files.forEach((file) => form.append("files", file));
  return form;
}

export function downloadObjectUrl(url: string, name: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
