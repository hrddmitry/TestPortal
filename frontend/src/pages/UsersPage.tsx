import { useEffect, useState } from "react";
import { apiRequest } from "../api";
import type { Member, User } from "../types";

type ColleagueProfile = Member & {
  avatar: string | null;
  location: string | null;
  about: string | null;
  hired_at: string | null;
  department: string | null;
  position: string | null;
};

type EditableUser = User & { can_edit: true };
type ManagedUser = EditableUser | (ColleagueProfile & { can_edit: false });

const nameOf = (user: Member) =>
  [user.last_name, user.first_name].filter(Boolean).join(" ") || user.email;

const errorMessage = (failure: unknown) =>
  failure instanceof Error ? failure.message : "Ошибка запроса";

function useRecord<T>(path: string) {
  const [record, setRecord] = useState<T | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    apiRequest<T>(path, { signal }).then((data) => {
      if (!signal.aborted) setRecord(data);
    }).catch((failure: unknown) => {
      if (!signal.aborted) setError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [path]);
  return { record, error };
}

function ColleagueList({ users, selected, onSelect }: {
  users: Member[];
  selected: number | null;
  onSelect: (id: number) => void;
}) {
  const [query, setQuery] = useState("");
  const terms = query.toLocaleLowerCase("ru").trim().split(/\s+/);
  const matches = users.filter((user) => {
    const nameAndEmail = `${nameOf(user)} ${user.email}`.toLocaleLowerCase("ru");
    return terms.every((term) => nameAndEmail.includes(term));
  });

  return (
    <>
      <label className="profile-field">
        <span>Поиск коллег</span>
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {matches.length ? (
        <ul className="list">
          {matches.map((user) => (
            <li key={user.id} className={selected === user.id ? "active" : ""}>
              <button type="button" className="grow" aria-pressed={selected === user.id} onClick={() => onSelect(user.id)}>
                <strong>{nameOf(user)}</strong>
                {nameOf(user) !== user.email ? ` - ${user.email}` : ""}
                {"is_active" in user && !user.is_active ? " (неактивен)" : ""}
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="muted">{query.trim() ? "Никого не нашли." : "Список коллег пуст."}</p>}
    </>
  );
}

function ProfileDetails({ fields }: { fields: [string, string | null][] }) {
  return (
    <dl className="profile-grid">
      {fields.map(([label, value]) => (
        <div className="profile-field" key={label}>
          <dt>{label}</dt>
          <dd style={{ margin: 0 }}>{value || "-"}</dd>
        </div>
      ))}
    </dl>
  );
}

function ReadOnlyProfile({ id }: { id: number }) {
  const { record: profile, error } = useRecord<ColleagueProfile>(`/api/users/directory/${id}`);
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!profile) return <p className="muted" role="status">Загрузка профиля…</p>;
  return <ColleagueProfileDetails profile={profile} />;
}

function ColleagueProfileDetails({ profile }: { profile: ColleagueProfile }) {
  return (
    <>
      {profile.avatar && <img className="colleague-avatar" src={profile.avatar} alt="" width="80" height="80" />}
      <h2>{nameOf(profile)}</h2>
      <ProfileDetails fields={[
        ["Email", profile.email],
        ["Город", profile.location],
        ["Отдел", profile.department],
        ["Должность", profile.position],
        ["В компании с", profile.hired_at],
        ["О себе", profile.about],
      ]} />
    </>
  );
}

export function ColleaguesDirectory() {
  const { record: colleagues, error } = useRecord<Member[]>("/api/users/directory");
  const [selected, setSelected] = useState<number | null>(null);
  return (
    <div className="grid-2 colleagues-layout">
      <div className="card">
        {error ? <p className="error" role="alert">{error}</p> : colleagues === null ? (
          <p className="muted" role="status">Загрузка коллег…</p>
        ) : <ColleagueList users={colleagues} selected={selected} onSelect={setSelected} />}
      </div>
      <div className="card">
        {selected === null ? <p className="muted">Выберите коллегу слева.</p> : (
          <ReadOnlyProfile key={selected} id={selected} />
        )}
      </div>
    </div>
  );
}

const EMPTY_FIELDS = {
  last_name: "",
  first_name: "",
  phone: "",
  location: "",
  birthday: "",
  hired_at: "",
  about: "",
};

const PROFILE_FIELDS: { key: keyof typeof EMPTY_FIELDS; label: string; type?: string }[] = [
  { key: "last_name", label: "Фамилия" },
  { key: "first_name", label: "Имя" },
  { key: "phone", label: "Телефон", type: "tel" },
  { key: "location", label: "Город" },
  { key: "birthday", label: "Дата рождения", type: "date" },
  { key: "hired_at", label: "Дата приёма", type: "date" },
  { key: "about", label: "О себе" },
];

function AccountFields({ fields, onChange }: {
  fields: typeof EMPTY_FIELDS;
  onChange: (field: keyof typeof EMPTY_FIELDS, value: string) => void;
}) {
  return PROFILE_FIELDS.map(({ key, label, type }) => (
    <label key={key} className={key === "about" ? "profile-field profile-field-wide" : "profile-field"}>
      <span>{label}</span>
      {key === "about" ? (
        <textarea value={fields[key]} onChange={(event) => onChange(key, event.target.value)} />
      ) : <input type={type ?? "text"} value={fields[key]} onChange={(event) => onChange(key, event.target.value)} />}
    </label>
  ));
}

function accountPayload(fields: typeof EMPTY_FIELDS) {
  return {
    ...fields,
    phone: fields.phone || null,
    location: fields.location || null,
    birthday: fields.birthday || null,
    hired_at: fields.hired_at || null,
    about: fields.about || null,
  };
}

function accountFields(user: User) {
  return {
    last_name: user.last_name ?? "",
    first_name: user.first_name ?? "",
    phone: user.phone ?? "",
    location: user.location ?? "",
    birthday: user.birthday ?? "",
    hired_at: user.hired_at ?? "",
    about: user.about ?? "",
  };
}

function CreateAccount({ onCreated }: { onCreated: (user: User) => void }) {
  const [fields, setFields] = useState(EMPTY_FIELDS);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function create() {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      const created = await apiRequest<User>("/api/users", {
        method: "POST",
        body: JSON.stringify({ ...accountPayload(fields), email, password }),
      });
      setFields(EMPTY_FIELDS);
      setEmail("");
      setPassword("");
      setMessage(`Пользователь ${created.email} создан.`);
      onCreated(created);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="profile-grid" onSubmit={(event) => { event.preventDefault(); void create(); }}>
      <label className="profile-field">
        <span>Email</span>
        <input required type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
      </label>
      <label className="profile-field">
        <span>Пароль</span>
        <input required type="password" autoComplete="new-password" minLength={8} placeholder="Не менее 8 символов"
          value={password} onChange={(event) => setPassword(event.target.value)} />
      </label>
      <AccountFields fields={fields} onChange={(field, value) => setFields((current) => ({ ...current, [field]: value }))} />
      <button className="primary" disabled={busy || !fields.first_name.trim() || !fields.last_name.trim()}>
        Создать пользователя
      </button>
      {error && <p className="error" role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </form>
  );
}

function AccountEditor({ user, onUpdated }: { user: User; onUpdated: (user: User) => void }) {
  const [fields, setFields] = useState(() => accountFields(user));
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const original = accountFields(user);
  const changes = Object.fromEntries(PROFILE_FIELDS
    .filter(({ key }) => fields[key] !== original[key])
    .map(({ key }) => [key, fields[key] || null]));

  async function save(changePassword: boolean) {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      if (changePassword) {
        await apiRequest(`/api/users/${user.id}/password`, {
          method: "PUT", body: JSON.stringify({ password }),
        });
        setPassword("");
        setMessage("Пароль обновлён.");
      } else {
        const updated = await apiRequest<User>(`/api/users/${user.id}`, {
          method: "PATCH", body: JSON.stringify(changes),
        });
        onUpdated(updated);
        setMessage("Данные сотрудника сохранены.");
      }
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form className="profile-grid" onSubmit={(event) => { event.preventDefault(); void save(false); }}>
        <AccountFields fields={fields} onChange={(field, value) => setFields((current) => ({ ...current, [field]: value }))} />
        <button className="primary" disabled={busy || Object.keys(changes).length === 0}>Сохранить данные</button>
      </form>
      <form className="form-grid" onSubmit={(event) => { event.preventDefault(); void save(true); }}>
        <label className="field">
          <span>Новый пароль</span>
          <input required type="password" autoComplete="new-password" minLength={8} placeholder="Не менее 8 символов"
            value={password} onChange={(event) => setPassword(event.target.value)} />
        </label>
        <button className="primary" disabled={busy}>Сбросить пароль</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </>
  );
}

function ManagedProfile({ id, onUpdated }: { id: number; onUpdated: (user: User) => void }) {
  const { record: user, error } = useRecord<ManagedUser>(`/api/users/${id}`);
  const [updated, setUpdated] = useState<User | null>(null);
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!user) return <p className="muted" role="status">Загрузка профиля…</p>;
  if (!user.can_edit) return <ColleagueProfileDetails profile={user} />;

  return (
    <>
      <h2>{nameOf(updated ?? user)}</h2>
      <p>{user.email}</p>
      <AccountEditor user={updated ?? user} onUpdated={(account) => { setUpdated(account); onUpdated(account); }} />
    </>
  );
}

export default function UsersPage() {
  const { record: users, error } = useRecord<User[]>("/api/users");
  const [selected, setSelected] = useState<number | null>(null);
  const [savedUsers, setSavedUsers] = useState<Record<number, User>>({});

  function trackUser(user: User) {
    setSavedUsers((current) => ({ ...current, [user.id]: user }));
  }

  const saved = Object.values(savedUsers);
  const original = (users ?? []).filter(({ id }) => !(id in savedUsers));
  const colleagues = [...original, ...saved].sort((a, b) => nameOf(a).localeCompare(nameOf(b), "ru"));

  return (
    <div className="grid-2 colleagues-layout">
      <div className="card">
        <details>
          <summary>Добавить сотрудника</summary>
          <CreateAccount onCreated={(user) => { trackUser(user); setSelected(user.id); }} />
        </details>
        {error ? <p className="error" role="alert">{error}</p> : users === null ? (
          <p className="muted" role="status">Загрузка коллег…</p>
        ) : <ColleagueList users={colleagues} selected={selected} onSelect={setSelected} />}
      </div>
      <div className="card">
        {selected === null ? <p className="muted">Выберите коллегу слева.</p> : (
          <ManagedProfile key={selected} id={selected} onUpdated={trackUser} />
        )}
      </div>
    </div>
  );
}
