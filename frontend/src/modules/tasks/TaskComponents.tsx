import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { apiResponse, getSessionVersion } from "../../api";
import {
  MAX_FILES_BYTES, PATH, STATUS, displayDate, displaySize, downloadObjectUrl, errorText,
} from "./tasks";
import type { Attempt, Task, TaskFile, TaskStatus } from "./tasks";

export function LoadState({ loading, error, onRetry }: { loading: boolean; error?: string; onRetry?: () => void }) {
  if (error) return <div className="task-notice">
    <p className="error" role="alert">{error}</p>
    {onRetry && <button onClick={onRetry}>Повторить загрузку</button>}
  </div>;
  return loading ? <p className="muted" role="status">Загрузка…</p> : null;
}

const COVER_CACHE_BYTES = 12 * 1024 * 1024;
const COVER_CACHE_ENTRIES = 48;
const COVER_CACHE_TTL = 5 * 60_000;
let coverCacheSession = -1;
const coverCache = new Map<number, { blob: Blob; expires: number }>();
const coverRequests = new Map<number, Promise<Blob>>();

function fetchCover(id: number): Promise<Blob> {
  const session = getSessionVersion();
  if (coverCacheSession !== session) {
    coverCache.clear();
    coverRequests.clear();
    coverCacheSession = session;
  }
  const cached = coverCache.get(id);
  if (cached) {
    coverCache.delete(id);
    if (cached.expires > Date.now()) {
      coverCache.set(id, cached);
      return Promise.resolve(cached.blob);
    }
  }
  const pending = coverRequests.get(id);
  if (pending) return pending;
  const request = apiResponse(`${PATH}/files/${id}`, { timeoutMs: 120_000 }).then((response) => response.blob()).then((blob) => {
    if (getSessionVersion() === session && blob.size <= COVER_CACHE_BYTES) {
      coverCache.set(id, { blob, expires: Date.now() + COVER_CACHE_TTL });
      let total = [...coverCache.values()].reduce((sum, item) => sum + item.blob.size, 0);
      for (const [key, item] of coverCache) {
        if (coverCache.size <= COVER_CACHE_ENTRIES && total <= COVER_CACHE_BYTES) break;
        coverCache.delete(key);
        total -= item.blob.size;
      }
    }
    return blob;
  }).finally(() => {
    if (coverRequests.get(id) === request) coverRequests.delete(id);
  });
  coverRequests.set(id, request);
  return request;
}

export function TaskCover({ id, large = false, file = null, lazy = false }: {
  id: number | null; large?: boolean; file?: File | null; lazy?: boolean;
}) {
  const [source, setSource] = useState<{ id: number | null; file: File | null; url: string } | null>(null);
  const [visible, setVisible] = useState(!lazy || typeof IntersectionObserver === "undefined");
  const placeholder = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (visible || id === null || !placeholder.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setVisible(true);
    }, { rootMargin: "200px" });
    observer.observe(placeholder.current);
    return () => observer.disconnect();
  }, [id, visible]);

  useEffect(() => {
    if (!visible) return;
    const image = file ? Promise.resolve(file) : id !== null ? fetchCover(id) : null;
    if (!image) return;
    let active = true;
    let url: string | undefined;
    image.then((blob) => {
      if (!active) return;
      url = URL.createObjectURL(blob);
      setSource({ id, file, url });
    }).catch(() => {});
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, file, visible]);

  const className = `task-cover${large ? " task-cover-large" : ""}`;
  if (source && source.id === id && source.file === file) return <img className={className} src={source.url} alt="" />;
  return <span ref={placeholder} className={`${className} task-cover-placeholder`} aria-hidden="true">
    <span />
  </span>;
}

export function TaskStatusLabel({ status }: { status: TaskStatus }) {
  return <span className={`task-status task-status-${status}`}>{STATUS[status]}</span>;
}

export function TaskFacts({ task }: { task: Task }) {
  return <span className="task-facts">
    {task.repeatable && <span>Повторяемое</span>}
    {task.deadline && <span>До {displayDate(task.deadline)}</span>}
    {task.reward && <span className="task-reward">{task.reward.amount} · {task.reward.name ?? "Валюта"}</span>}
  </span>;
}

export function TaskCard({ task, onOpen, aside, details, actionLabel }: {
  task: Task; onOpen: () => void; aside?: ReactNode; details?: ReactNode; actionLabel?: string;
}) {
  return <button type="button" className="task-card" onClick={onOpen}>
    <TaskCover id={task.cover_id} lazy />
    <span className="task-card-main">
      <strong>{task.title}</strong>
      {details}
      <TaskFacts task={task} />
    </span>
    {(aside || actionLabel) && <span className="task-card-aside">
      {aside}
      {actionLabel && <span className="task-card-action">{actionLabel}</span>}
    </span>}
  </button>;
}

type FileMode = "download" | "preview";

export function TaskFileList({ files, mode = "download" }: { files: TaskFile[]; mode?: FileMode }) {
  const [loadingFile, setLoadingFile] = useState<number | null>(null);
  const [error, setError] = useState("");

  async function openFile(file: TaskFile) {
    const pdfSupported = !file.name.toLowerCase().endsWith(".pdf") || navigator.pdfViewerEnabled;
    const tab = mode === "preview" && file.preview && pdfSupported ? window.open("", "_blank") : null;
    if (tab) tab.opener = null;
    setLoadingFile(file.id);
    setError("");
    try {
      const response = await apiResponse(`${PATH}/files/${file.id}`, { timeoutMs: 120_000 });
      const url = URL.createObjectURL(await response.blob());
      if (tab && !tab.closed && response.headers.get("Content-Disposition")?.startsWith("inline;")) {
        tab.location.replace(url);
        const timer = window.setInterval(() => {
          if (!tab.closed) return;
          URL.revokeObjectURL(url);
          window.clearInterval(timer);
        }, 1_000);
        return;
      }
      tab?.close();
      downloadObjectUrl(url, file.name);
    } catch (failure) {
      tab?.close();
      setError(errorText(failure, "Не удалось открыть файл."));
    } finally {
      setLoadingFile(null);
    }
  }

  if (!files.length) return null;
  return <>
    <ul className="task-files">
      {files.map((file) => <li key={file.id}>
        {file.expired
          ? <span>{file.name} <span className="muted">· Срок хранения истёк</span></span>
          : <button type="button" disabled={loadingFile !== null} onClick={() => void openFile(file)}>
            {loadingFile === file.id ? "Открытие…" : file.name} <span className="muted">· {displaySize(file.size)}</span>
          </button>}
      </li>)}
    </ul>
    {error && <p className="error" role="alert">{error}</p>}
  </>;
}

export function FileDrop({ files, onChange, disabled, kept = [], onRemove }: {
  files: File[]; onChange: (files: File[]) => void; disabled?: boolean;
  kept?: TaskFile[]; onRemove?: (id: number) => void;
}) {
  const [over, setOver] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const hint = useId();

  function add(incoming: FileList | null) {
    if (disabled || !incoming?.length) return;
    const next = [...files, ...incoming];
    const total = next.reduce((sum, file) => sum + file.size, 0) + kept.reduce((sum, file) => sum + file.size, 0);
    if (total > MAX_FILES_BYTES) {
      setError("Суммарный размер файлов не может превышать 50 МБ.");
      return;
    }
    onChange(next);
    setError("");
  }

  return <div className="task-upload" onDragOver={(event) => {
    event.preventDefault();
    if (!disabled) setOver(true);
  }} onDragLeave={() => setOver(false)} onDrop={(event) => {
    event.preventDefault();
    setOver(false);
    add(event.dataTransfer.files);
  }}>
    <button type="button" className={`task-drop${over ? " task-drop-over" : ""}`}
      disabled={disabled} aria-describedby={hint} onClick={() => input.current?.click()}>
      Выбрать файлы или перетащить сюда
      <span className="muted" id={hint}>До 50 МБ на все файлы</span>
    </button>
    <input hidden ref={input} type="file" multiple onChange={(event) => {
      add(event.target.files);
      event.target.value = "";
    }} />
    {error && <p className="error" role="alert">{error}</p>}
    {(files.length > 0 || kept.length > 0) && <ul className="task-upload-list">
      {kept.map((file) => <li key={`saved-${file.id}`}>
        <span>{file.name} · {displaySize(file.size)}</span>
        <button type="button" disabled={disabled} onClick={() => { onRemove?.(file.id); setError(""); }}
          aria-label={`Удалить ${file.name}`}>Убрать</button>
      </li>)}
      {files.map((file, index) => <li key={`new-${index}-${file.name}`}>
        <span>{file.name} · {displaySize(file.size)}</span>
        <button type="button" disabled={disabled} onClick={() => {
          onChange(files.filter((_, position) => position !== index));
          setError("");
        }} aria-label={`Удалить ${file.name}`}>Убрать</button>
      </li>)}
    </ul>}
  </div>;
}

export function AttemptHistory({ attempts }: { attempts: Attempt[] }) {
  if (attempts.length === 0) return <p className="muted">Попыток пока нет.</p>;
  return <div className="task-history">
    {attempts.map((attempt) => <details className="task-attempt" key={attempt.id} open>
      <summary><span>Попытка от {displayDate(attempt.started_at)}</span> <TaskStatusLabel status={attempt.status} /></summary>
      <ol className="task-timeline">
        {attempt.events.map((event) => <li key={event.id}>
          <div className="task-timeline-heading">
            <strong>{STATUS[event.kind]}</strong>
            <time className="muted" dateTime={event.occurred_at}>{displayDate(event.occurred_at)}</time>
          </div>
          {event.comment && <p className="task-description">{event.comment}</p>}
          <TaskFileList files={event.files} mode="preview" />
        </li>)}
      </ol>
    </details>)}
  </div>;
}
export function TaskPagination({ pager, next }: {
  pager: { index: number; back: () => void; forward: (cursor: number) => void };
  next: number | null;
}) {
  if (pager.index === 0 && next === null) return null;
  return <div className="task-actions task-pagination" aria-label="Страницы списка">
    <button disabled={pager.index === 0} onClick={pager.back}>Назад</button>
    <span className="muted">Страница {pager.index + 1}</span>
    <button disabled={next === null} onClick={() => { if (next !== null) pager.forward(next); }}>Далее</button>
  </div>;
}
