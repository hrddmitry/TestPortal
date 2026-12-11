import RequiredMark from "../components/RequiredMark";
import { useEffect, useState } from "react";
import { apiRequest } from "../api";
import type { Group, Member } from "../types";
import "./groups-page.css";

interface DirectoryOption {
  id: number;
  name: string;
}

interface GroupOptions {
  users: Member[];
  departments: DirectoryOption[];
  positions: DirectoryOption[];
}

interface GroupRules {
  department_ids: number[];
  position_ids: number[];
}

interface GroupMember extends Member {
  manual: boolean;
  via_department: boolean;
  via_position: boolean;
}

const memberLabel = (member: Member) => {
  const name = [member.last_name, member.first_name].filter(Boolean).join(" ");
  return name ? `${name} - ${member.email}` : member.email;
};

const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Ошибка запроса";

export default function GroupsPage({ canManage, onMembershipChanged }: {
  canManage: boolean;
  onMembershipChanged: () => Promise<void>;
}) {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [options, setOptions] = useState<GroupOptions | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([
      apiRequest<Group[]>("/api/groups", { signal }),
      canManage ? apiRequest<GroupOptions>("/api/groups/options", { signal }) : null,
    ]).then(([availableGroups, availableOptions]) => {
      if (signal.aborted) return;
      setGroups(availableGroups);
      setOptions(availableOptions);
    }).catch((failure: unknown) => {
      if (!signal.aborted) setError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [canManage]);

  async function run(action: () => Promise<void>) {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  const createGroup = () => run(async () => {
    const group = await apiRequest<Group>("/api/groups", {
      method: "POST",
      body: JSON.stringify({ name: name.trim(), description: description.trim() || null }),
    });
    setGroups(await apiRequest<Group[]>("/api/groups"));
    setName("");
    setDescription("");
    setSelectedId(group.id);
  });

  const deleteGroup = (group: Group) => run(async () => {
    await apiRequest<Group>(`/api/groups/${group.id}`, { method: "DELETE" });
    setGroups((current) => current?.filter(({ id }) => id !== group.id) ?? null);
    setSelectedId((id) => id === group.id ? null : id);
    void onMembershipChanged().catch(() => {});
  });

  const selected = groups?.find(({ id }) => id === selectedId);

  return (
    <div className="grid-2 groups-page">
      <div className="card">
        <h2>Группы</h2>
        {error && <p className="error" role="alert">{error}</p>}
        {canManage && <form className="row group-fields" onSubmit={(event) => { event.preventDefault(); void createGroup(); }}>
          <label className="field">
            <span className="field-title">Название группы<RequiredMark /></span>
            <input required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-title">Описание группы</span>
            <input value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <button className="primary" disabled={saving || !options || !name.trim()}>Создать группу</button>
        </form>}
        {groups ? (
          groups.length ? (
            <ul className="list">
              {groups.map((group) => (
                <li key={group.id} className={selectedId === group.id ? "active" : ""}>
                  <button
                    type="button"
                    className="grow group-select-button"
                    aria-current={selectedId === group.id ? "true" : undefined}
                    onClick={() => setSelectedId(group.id)}
                  >
                    <strong>{group.name}</strong>
                    {group.description && <span>{group.description}</span>}
                  </button>
                  {canManage && <button type="button" disabled={saving} onClick={() => void deleteGroup(group)}>Удалить</button>}
                </li>
              ))}
            </ul>
          ) : <p className="muted">Групп пока нет.</p>
        ) : !error && <p className="muted" role="status">Загрузка групп…</p>}
      </div>

      <div className="card">
        {selected ? (
          <GroupMembership key={selected.id} group={selected} options={options} onMembershipChanged={onMembershipChanged} />
        ) : (
          <>
            <h2>Участники</h2>
            <p className="muted">Выберите группу.</p>
          </>
        )}
      </div>
    </div>
  );
}

function GroupMembership({ group, options, onMembershipChanged }: {
  group: Group;
  options: GroupOptions | null;
  onMembershipChanged: () => Promise<void>;
}) {
  const [members, setMembers] = useState<GroupMember[] | null>(null);
  const [rules, setRules] = useState<GroupRules | null>(null);
  const [draft, setDraft] = useState<GroupRules | null>(null);
  const [userId, setUserId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const endpoint = `/api/groups/${group.id}`;
  const canManage = options !== null;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([
      apiRequest<GroupMember[]>(`${endpoint}/members`, { signal }),
      canManage ? apiRequest<GroupRules>(`${endpoint}/rules`, { signal }) : null,
    ]).then(([currentMembers, currentRules]) => {
      if (signal.aborted) return;
      setMembers(currentMembers);
      setRules(currentRules);
      setDraft(currentRules);
    }).catch((failure: unknown) => {
      if (!signal.aborted) setError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [endpoint, canManage]);

  async function run(action: () => Promise<void>) {
    if (saving) return;
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      await action();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  const addMember = () => run(async () => {
    setMembers(await apiRequest<GroupMember[]>(`${endpoint}/members/${userId}`, { method: "POST" }));
    setUserId("");
    void onMembershipChanged().catch(() => {});
  });

  const removeMember = (member: GroupMember) => run(async () => {
    setMembers(await apiRequest<GroupMember[]>(`${endpoint}/members/${member.id}`, { method: "DELETE" }));
    void onMembershipChanged().catch(() => {});
  });

  function toggle(field: keyof GroupRules, id: number) {
    setStatus(null);
    setDraft((current) => current && {
      ...current,
      [field]: current[field].includes(id) ? current[field].filter((value) => value !== id) : [...current[field], id],
    });
  }

  const saveRules = () => run(async () => {
    const updated = await apiRequest<GroupRules>(`${endpoint}/rules`, {
      method: "PUT",
      body: JSON.stringify(draft),
    });
    setRules(updated);
    setDraft(updated);
    setMembers(await apiRequest<GroupMember[]>(`${endpoint}/members`));
    setStatus("Правила сохранены.");
    void onMembershipChanged().catch(() => {});
  });

  if (!members || (canManage && (!rules || !draft))) {
    return (
      <>
        <h2>Участники: {group.name}</h2>
        {error ? <p className="error" role="alert">{error}</p> : <p className="muted" role="status">Загрузка состава…</p>}
      </>
    );
  }

  const candidates = options?.users.filter((user) => !members.some((member) => member.id === user.id && member.manual)) ?? [];
  const rulesChanged = rules && draft && (["department_ids", "position_ids"] as const).some((field) => (
    rules[field].length !== draft[field].length || draft[field].some((id) => !rules[field].includes(id))
  ));

  return (
    <>
      <h2>Участники: {group.name}</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {options && draft && <form className="group-rules" onSubmit={(event) => { event.preventDefault(); void saveRules(); }}>
        <h3>Автоматический состав</h3>
        <p className="muted">Активный сотрудник попадает в группу, если подходит отдел или должность.</p>
        <div className="group-rule-options">
          <RulePicker label="Отделы" options={options.departments} selected={draft.department_ids} disabled={saving} onToggle={(id) => toggle("department_ids", id)} />
          <RulePicker label="Должности" options={options.positions} selected={draft.position_ids} disabled={saving} onToggle={(id) => toggle("position_ids", id)} />
        </div>
        <div className="row">
          <button className="primary" disabled={saving || !rulesChanged}>Сохранить правила</button>
          {status && <span className="muted" role="status">{status}</span>}
        </div>
      </form>}

      {canManage && <form className="row group-fields" onSubmit={(event) => { event.preventDefault(); void addMember(); }}>
        <label className="field">
          <span className="field-title">Коллега<RequiredMark /></span>
          <select required value={userId} disabled={saving} onChange={(event) => setUserId(event.target.value)}>
            <option value="">Выберите коллегу</option>
            {candidates.map((user) => <option key={user.id} value={user.id}>{memberLabel(user)}</option>)}
          </select>
        </label>
        <button className="primary" disabled={saving || !userId}>Добавить вручную</button>
      </form>}

      {members.length ? (
        <ul className="list group-member-list">
          {members.map((member) => (
            <li key={member.id}>
              <span className="grow">
                <strong>{memberLabel(member)}</strong>
                <small className="muted">
                  {[
                    member.manual && "Вручную",
                    member.via_department && "По отделу",
                    member.via_position && "По должности",
                  ].filter(Boolean).join(" · ")}
                </small>
              </span>
              {canManage && member.manual && (
                <button type="button" disabled={saving} onClick={() => void removeMember(member)}>
                  Снять ручное добавление
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="muted">В группе пока нет участников.</p>}
    </>
  );
}

function RulePicker({ label, options, selected, disabled, onToggle }: {
  label: string;
  options: DirectoryOption[];
  selected: number[];
  disabled: boolean;
  onToggle: (id: number) => void;
}) {
  return (
    <fieldset className="group-rule-picker" disabled={disabled}>
      <legend>{label}</legend>
      {options.length ? (
        <div className="group-rule-items">
          {options.map((option) => (
            <label key={option.id}>
              <input type="checkbox" checked={selected.includes(option.id)} onChange={() => onToggle(option.id)} />
              {option.name}
            </label>
          ))}
        </div>
      ) : <span className="muted">Список пуст.</span>}
    </fieldset>
  );
}
