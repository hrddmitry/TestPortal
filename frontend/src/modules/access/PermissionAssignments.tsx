import { useEffect, useState } from "react";
import { apiRequest } from "../../api";
import "./permission-assignments.css";

const ENDPOINT = "/api/access-assignments";
const SUBJECTS = [
  ["departments", "Отделы"],
  ["groups", "Группы"],
  ["positions", "Должности"],
  ["users", "Пользователи"],
] as const;

type Subject = typeof SUBJECTS[number][0];
const SUBJECT_WORDING: Record<Subject, { pick: string; selected: string; one: string; many: string }> = {
  departments: { pick: "один или несколько отделов", selected: "отмеченным отделам", one: "отдела", many: "отделов" },
  groups: { pick: "одну или несколько групп", selected: "отмеченным группам", one: "группы", many: "групп" },
  positions: { pick: "одну или несколько должностей", selected: "отмеченным должностям", one: "должности", many: "должностей" },
  users: { pick: "одного или нескольких пользователей", selected: "отмеченным пользователям", one: "пользователя", many: "пользователей" },
};
type Level = "inherit" | "deny" | "view" | "manage";
type State = Level | "allow";
type Saved = Record<string, State | "mixed">;

interface Catalog {
  subjects: Partial<Record<Subject, { id: number; name: string }[]>>;
  sections: { key: string; name: string; rights: { code: string; name: string }[] }[];
}

const LEVELS: readonly [Level, string][] = [
  ["inherit", "Наследовать"],
  ["deny", "Доступ запрещён"],
  ["view", "Просмотр"],
  ["manage", "Управление"],
];

const normalized = (value: string) => value.trim().toLocaleLowerCase("ru").replaceAll("ё", "е");
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Ошибка запроса";

export default function PermissionAssignments({ onProfileChanged }: {
  onProfileChanged: () => Promise<void>;
}) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    apiRequest<Catalog>(ENDPOINT, { signal }).then((data) => {
      if (!signal.aborted) setCatalog(data);
    }).catch((failure: unknown) => {
      if (!signal.aborted) setLoadError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [attempt]);

  if (loadError) return (
    <>
      <p className="error" role="alert">{loadError}</p>
      <button type="button" onClick={() => { setLoadError(null); setAttempt((value) => value + 1); }}>Повторить</button>
    </>
  );
  if (!catalog) return <p className="muted" role="status">Загрузка назначений…</p>;
  return <AssignmentEditor catalog={catalog} onProfileChanged={onProfileChanged} />;
}

function AssignmentEditor({ catalog, onProfileChanged }: {
  catalog: Catalog;
  onProfileChanged: () => Promise<void>;
}) {
  const [subject, setSubject] = useState<Subject>("users");
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [draft, setDraft] = useState<Partial<Record<string, State>>>({});
  const [snapshot, setSnapshot] = useState<{ key: string; values: Saved } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);

  const count = selectedIds.length;
  const wording = SUBJECT_WORDING[subject];
  const targets = { [subject]: selectedIds };
  const targetKey = JSON.stringify({ targets });
  const saved = snapshot?.key === targetKey ? snapshot.values : null;
  const subjectSelection = new Set(selectedIds);
  const searchTerms = normalized(query).split(/\s+/);
  const options = (catalog.subjects[subject] ?? [])
    .filter(({ name }) => {
      const text = normalized(name);
      return searchTerms.every((term) => text.includes(term));
    })
    .sort((left, right) => Number(subjectSelection.has(right.id)) - Number(subjectSelection.has(left.id)));
  const changes = Object.fromEntries(
    Object.entries(draft).filter(([key, value]) => value !== (saved?.[key] ?? "inherit")),
  );

  useEffect(() => {
    if (!count) return;
    const controller = new AbortController();
    const { signal } = controller;
    apiRequest<Saved>(`${ENDPOINT}/preview`, { method: "POST", body: targetKey, signal }).then((values) => {
      if (!signal.aborted) setSnapshot({ key: targetKey, values });
    }).catch((failure: unknown) => {
      if (!signal.aborted) setPreviewError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [count, targetKey, previewAttempt]);

  function toggle(id: number) {
    setSnapshot(null);
    setPreviewError(null);
    setError(null);
    setStatus("");
    if (count === 1 && subjectSelection.has(id)) setDraft({});
    setSelectedIds((ids) => ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]);
  }

  function changeSubject(next: Subject) {
    setSubject(next);
    setQuery("");
    setSelectedIds([]);
    setDraft({});
    setSnapshot(null);
    setPreviewError(null);
    setError(null);
    setStatus("");
  }

  function change(key: string, value: State) {
    setDraft((current) => ({ ...current, [key]: value }));
    setError(null);
    setStatus("");
  }

  async function save() {
    if (!saved || saving || !Object.keys(changes).length) return;
    setSaving(true);
    setError(null);
    setStatus("");
    try {
      const values = await apiRequest<Saved>(ENDPOINT, {
        method: "PATCH",
        body: JSON.stringify({ targets, changes }),
      });
      setSnapshot({ key: targetKey, values });
      setDraft({});
      setStatus(`Права сохранены для ${count} ${count === 1 ? wording.one : wording.many}.`);
      try {
        await onProfileChanged();
      } catch {
        setError("Назначения сохранены. Обновите страницу, чтобы увидеть изменения своего доступа.");
      }
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="permission-assignments">
      <fieldset className="assignment-targets" disabled={saving}>
        <legend>Кому назначить</legend>
        <select aria-label="Кому назначить" value={subject} onChange={(event) => changeSubject(event.target.value as Subject)}>
          {SUBJECTS.filter(([key]) => catalog.subjects[key]).map(([key, label]) => (
            <option key={key} value={key}>{label}</option>
          ))}
        </select>
        <label className="field">
          <span>Поиск</span>
          <input type="search" placeholder="По названию или имени" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <span role="status">Выбрано {wording.many} - {count}</span>
        <div className="assignment-options">
          {options.map(({ id, name }) => (
            <label key={id}><input type="checkbox" checked={subjectSelection.has(id)} onChange={() => toggle(id)} />{name}</label>
          ))}
          {!options.length && <span className="muted">{query.trim() ? "Совпадений нет." : "Список пуст."}</span>}
        </div>
      </fieldset>

      <form className="assignment-matrix" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <div className="assignment-heading">
          <h3>Доступ к разделам</h3>
          <button className="primary" disabled={!saved || saving || !Object.keys(changes).length}>
            {saving ? "Сохранение…" : "Сохранить назначения"}
          </button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {status && <p className="muted" role="status">{status}</p>}
        {!count && <p className="muted">Отметьте {wording.pick} слева.</p>}
        {saved && count > 1 && <p className="muted">Изменённые права будут применены ко всем {wording.selected}.</p>}
        {!saved && count > 0 && !previewError && <p className="muted" role="status">Загрузка назначенных прав…</p>}
        {previewError && (
          <div className="row">
            <p className="error" role="alert">{previewError}</p>
            <button type="button" onClick={() => { setPreviewError(null); setPreviewAttempt((value) => value + 1); }}>Повторить</button>
          </div>
        )}
        {catalog.sections.map(({ key, name, rights }) => {
          const value = draft[key] ?? (saved ? saved[key] ?? "inherit" : "");
          return (
            <fieldset key={key} className="assignment-section" disabled={!saved || saving}>
              <legend>{name}{value === "mixed" && <small className="muted">Разные уровни</small>}</legend>
              <div className="assignment-levels">
                {LEVELS.map(([level, label]) => (
                  <label key={level}>
                    <input type="radio" name={key} value={level} checked={value === level} onChange={() => change(key, level)} />
                    {label}
                  </label>
                ))}
              </div>
              {rights.length > 0 && (
                <div className="assignment-extras">
                  {rights.map(({ code, name: rightName }) => {
                    const rightState = draft[code] ?? (saved ? saved[code] ?? "inherit" : "");
                    return code.endsWith(".review") ? (
                      <label className="assignment-check" key={code}>
                        <input
                          type="checkbox"
                          checked={rightState === "allow"}
                          ref={(input) => { if (input) input.indeterminate = rightState === "mixed"; }}
                          onChange={(event) => change(code, event.target.checked ? "allow" : "inherit")}
                        />
                        {rightName}
                      </label>
                    ) : (
                      <label className="field" key={code}>
                        <span>{rightName}</span>
                        <select value={rightState} onChange={(event) => change(code, event.target.value as State)}>
                          <option value="" disabled>-</option>
                          <option value="mixed" disabled>Разные права</option>
                          <option value="inherit">Наследовать</option>
                          <option value="allow">Разрешить</option>
                          <option value="deny">Запретить</option>
                        </select>
                      </label>
                    );
                  })}
                </div>
              )}
            </fieldset>
          );
        })}
      </form>
    </div>
  );
}
