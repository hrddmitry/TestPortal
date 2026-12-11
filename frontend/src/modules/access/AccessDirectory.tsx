import RequiredMark from "../../components/RequiredMark";
import { Fragment, useEffect, useState, type FormEvent } from "react";
import { ApiError, apiRequest } from "../../api";
import "./access.css";

export type Directory = "departments" | "positions";

interface Entry {
  id: number;
  name: string;
  description: string | null;
}

interface Candidate {
  id: number;
  first_name: string | null;
  last_name: string | null;
  is_active: boolean;
  assignment_id: number | null;
  assignment_name: string | null;
  position_name: string | null;
}

function candidateName(candidate: Candidate) {
  return [candidate.last_name, candidate.first_name].filter(Boolean).join(" ") || `Сотрудник №${candidate.id}`;
}

const unassignedPosition = "Должность не присвоена";

const labels = {
  departments: { add: "Добавить отдел", empty: "Отделов пока нет." },
  positions: { add: "Добавить должность", empty: "Должностей пока нет." },
};

function DirectoryMembers({ path }: { path: string }) {
  const [members, setMembers] = useState<Candidate[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<Candidate[]>(path, { signal: controller.signal })
      .then(setMembers)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [path, retry]);

  if (failed) {
    return (
      <>
        <p className="error" role="alert">Не удалось загрузить состав.</p>
        <button type="button" onClick={() => { setFailed(false); setRetry(retry + 1); }}>Повторить</button>
      </>
    );
  }
  if (members === null) return <p className="muted" role="status">Загрузка состава…</p>;
  if (members.length === 0) return <p className="muted">Сотрудников пока нет.</p>;

  return (
    <ul className="access-members-list" aria-label="Состав">
      {members.map((person) => (
        <li key={person.id}>
          <strong>{candidateName(person)}</strong>
          <small>{person.position_name ?? unassignedPosition}</small>
          {!person.is_active && <small>Неактивный сотрудник</small>}
        </li>
      ))}
    </ul>
  );
}

export default function AccessDirectory({ directory, onMembershipChanged }: {
  directory: Directory;
  onMembershipChanged: () => Promise<void>;
}) {
  const path = `/api/access/${directory}`;
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState("");
  const [form, setForm] = useState<{ id?: number; name: string; description: string } | null>(null);
  const [deleting, setDeleting] = useState<Entry | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [peopleQuery, setPeopleQuery] = useState("");
  const [peopleError, setPeopleError] = useState(false);
  const [peopleRetry, setPeopleRetry] = useState(0);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [membersRevision, setMembersRevision] = useState(0);
  const editingId = form?.id;

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<Entry[]>(path, { signal: controller.signal })
      .then(setEntries)
      .catch(() => {
        if (!controller.signal.aborted) setError("Не удалось загрузить список.");
      });
    return () => controller.abort();
  }, [path, retry]);

  useEffect(() => {
    if (editingId === undefined) return;
    const controller = new AbortController();
    apiRequest<Candidate[]>(`${path}/${editingId}/candidates`, { signal: controller.signal })
      .then((people) => {
        if (controller.signal.aborted) return;
        setCandidates(people);
        setChecked(new Set(people.filter((person) => person.assignment_id === editingId).map(({ id }) => id)));
      })
      .catch(() => {
        if (!controller.signal.aborted) setPeopleError(true);
      });
    return () => controller.abort();
  }, [path, editingId, peopleRetry]);

  const normalizedQuery = query.trim().toLocaleLowerCase("ru");
  const visible = (entries ?? [])
    .filter(({ name, description }) => [name, description ?? ""]
      .some((value) => value.toLocaleLowerCase("ru").includes(normalizedQuery)))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));

  function chooseForm(entry?: Entry) {
    setError("");
    setNotice("");
    setDeleting(null);
    setCandidates(null);
    setChecked(new Set());
    setPeopleQuery("");
    setPeopleError(false);
    setForm({ id: entry?.id, name: entry?.name ?? "", description: entry?.description ?? "" });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = form?.name.trim();
    if (!form || !name || busy || (editingId !== undefined && candidates === null)) return;

    const { id } = form;
    const addUsers: Record<number, number | null> = {};
    const removeUsers: number[] = [];
    for (const person of candidates ?? []) {
      if (checked.has(person.id) && person.assignment_id !== id) {
        addUsers[person.id] = person.assignment_id;
      } else if (!checked.has(person.id) && person.assignment_id === id) {
        removeUsers.push(person.id);
      }
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await apiRequest<Entry>(id === undefined ? path : `${path}/${id}`, {
        method: id === undefined ? "POST" : "PATCH",
        body: JSON.stringify({
          name,
          description: form.description.trim() || null,
          ...(id === undefined ? {} : { add_users: addUsers, remove_users: removeUsers }),
        }),
      });
      setEntries((current) => [...(current ?? []).filter((entry) => entry.id !== saved.id), saved]);
      setMembersRevision((current) => current + 1);
      setQuery("");
      setForm(null);
      setNotice(id === undefined ? "Запись добавлена." : "Изменения сохранены.");
      if (Object.keys(addUsers).length || removeUsers.length) void onMembershipChanged().catch(() => {});
    } catch (failure) {
      if (failure instanceof ApiError && failure.message === "assignment_conflict") {
        setError("Назначения изменились. Закройте форму и откройте её снова.");
      } else {
        setError(failure instanceof ApiError && failure.status === 409
          ? "Это название уже занято, в том числе если запись была удалена."
          : failure instanceof ApiError && failure.status === 403
            ? failure.message
            : "Не удалось сохранить запись.");
      }
    } finally {
      setBusy(false);
    }
  }

  function toggleMembers(id: number) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const peopleSearch = peopleQuery.trim().toLocaleLowerCase("ru");
  const searchTerms = peopleSearch.split(/\s+/);
  const visiblePeople = (candidates ?? []).filter((person) => {
    const text = `${candidateName(person)} ${person.position_name ?? unassignedPosition}`.toLocaleLowerCase("ru");
    return searchTerms.every((term) => text.includes(term));
  });
  const movedPeople = (candidates ?? []).filter((person) =>
    checked.has(person.id) && person.assignment_id !== null && person.assignment_id !== editingId);

  async function remove(entry: Entry) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await apiRequest<Entry>(`${path}/${entry.id}`, { method: "DELETE" });
      setEntries((current) => (current ?? []).filter(({ id }) => id !== entry.id));
      setDeleting(null);
      setNotice("Запись удалена.");
      void onMembershipChanged().catch(() => {});
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status === 403 ? failure.message : "Не удалось удалить запись.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="access-directory">
      <div className="access-toolbar">
        <input
          type="search"
          aria-label="Поиск по названию или описанию"
          placeholder="Поиск по названию или описанию"
          value={query}
          disabled={deleting !== null}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button className="primary" disabled={entries === null || busy || form !== null || deleting !== null} onClick={() => chooseForm()}>
          {labels[directory].add}
        </button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="muted" role="status">{notice}</p>}
      {form && (
        <form className="access-form" onSubmit={save}>
          <h2>{form.id === undefined ? labels[directory].add : "Редактирование"}</h2>
          <label>
            <span>Название<RequiredMark /></span>
            <input
              autoFocus
              value={form.name}
              maxLength={255}
              required
              disabled={busy}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </label>
          <label>
            Описание
            <textarea
              rows={3}
              value={form.description}
              disabled={busy}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </label>
          {editingId !== undefined && (
            <fieldset className="access-people" disabled={busy}>
              <legend>Сотрудники</legend>
              {peopleError ? (
                <>
                  <p className="error" role="alert">Не удалось загрузить сотрудников.</p>
                  <button type="button" onClick={() => { setPeopleError(false); setPeopleRetry(peopleRetry + 1); }}>Повторить</button>
                </>
              ) : candidates === null ? <p role="status">Загрузка…</p> : (
                <>
                  <input
                    type="search"
                    aria-label="Поиск сотрудников"
                    placeholder="Поиск по имени, фамилии или должности"
                    value={peopleQuery}
                    onChange={(event) => setPeopleQuery(event.target.value)}
                  />
                  <p className="muted" aria-live="polite">Выбрано: {checked.size}</p>
                  {visiblePeople.length === 0
                    ? <p className="muted">{peopleSearch ? "Сотрудники не найдены." : "Нет доступных сотрудников."}</p>
                    : (
                      <ul className="access-people-list">
                        {visiblePeople.map((person) => (
                          <li key={person.id}>
                            <label>
                              <input
                                type="checkbox"
                                checked={checked.has(person.id)}
                                onChange={(event) => {
                                  const selected = event.target.checked;
                                  setChecked((current) => {
                                    const next = new Set(current);
                                    if (selected) next.add(person.id);
                                    else next.delete(person.id);
                                    return next;
                                  });
                                }}
                              />
                              <span>
                                <strong>{candidateName(person)}</strong>
                                <small>{person.position_name ?? unassignedPosition}</small>
                                {!person.is_active && <small>Неактивный сотрудник</small>}
                                {directory === "departments" && person.assignment_id !== editingId && person.assignment_name && (
                                  <small>Текущий отдел: {person.assignment_name}</small>
                                )}
                              </span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    )}
                  {movedPeople.length > 0 && (
                    <p role="status">Будет заменено прежнее назначение у {movedPeople.length} чел.</p>
                  )}
                </>
              )}
            </fieldset>
          )}
          <div className="access-actions">
            <button className="primary" disabled={busy || !form.name.trim() || (editingId !== undefined && candidates === null)} type="submit">Сохранить</button>
            <button disabled={busy} type="button" onClick={() => { setForm(null); setError(""); }}>Отмена</button>
          </div>
        </form>
      )}
      {entries === null && (error
        ? <button onClick={() => { setError(""); setRetry(retry + 1); }}>Повторить</button>
        : <p className="muted" role="status">Загрузка…</p>)}
      {entries !== null && visible.length === 0 && (
        <p className="muted">{normalizedQuery ? "Ничего не найдено." : labels[directory].empty}</p>
      )}
      {visible.length > 0 && (
        <div className="access-table-wrap">
          <table aria-label={directory === "departments" ? "Отделы" : "Должности"}>
            <thead>
              <tr><th scope="col">Название</th><th scope="col">Описание</th><th scope="col">Действия</th></tr>
            </thead>
            <tbody>
              {visible.map((entry) => (
                <Fragment key={entry.id}>
                  <tr>
                    <th scope="row">
                      <button
                        type="button"
                        className="access-disclosure"
                        aria-expanded={expanded.has(entry.id)}
                        aria-controls={expanded.has(entry.id) ? `members-${directory}-${entry.id}` : undefined}
                        onClick={() => toggleMembers(entry.id)}
                      >
                        <span aria-hidden="true">{expanded.has(entry.id) ? "▾" : "▸"}</span>
                        {entry.name}
                      </button>
                    </th>
                    <td>{entry.description || "-"}</td>
                    <td>
                      {deleting?.id === entry.id ? (
                        <>
                          <p className="access-delete-prompt">Удалить «{entry.name}»?</p>
                          <p className="access-delete-prompt muted">Назначения сотрудников будут сняты.</p>
                          <div className="access-actions">
                            <button disabled={busy} onClick={() => void remove(entry)}>Удалить</button>
                            <button disabled={busy} onClick={() => { setDeleting(null); setError(""); }}>Отмена</button>
                          </div>
                        </>
                      ) : (
                        <div className="access-actions">
                          <button disabled={busy || form !== null || deleting !== null} onClick={() => chooseForm(entry)}>Изменить</button>
                          <button
                            disabled={busy || form !== null || deleting !== null}
                            onClick={() => { setError(""); setNotice(""); setDeleting(entry); }}
                          >Удалить</button>
                        </div>
                      )}
                    </td>
                  </tr>
                  {expanded.has(entry.id) && (
                    <tr className="access-members-row">
                      <td colSpan={3} id={`members-${directory}-${entry.id}`}>
                        <DirectoryMembers
                          key={membersRevision}
                          path={`${path}/${entry.id}/members`}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
