import { useEffect, useState } from "react";
import { apiRequest } from "../api";
import type { Member, User } from "../types";

const EMPTY = {
  email: "",
  first_name: "",
  last_name: "",
  phone: "",
  location: "",
  birthday: "",
  hired_at: "",
  password: "",
};

export function ColleaguesDirectory() {
  const [colleagues, setColleagues] = useState<Member[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    apiRequest<Member[]>("/api/users/directory", { signal }).then((data) => {
      if (!signal.aborted) setColleagues(data);
    }).catch((failure: unknown) => {
      if (!signal.aborted) setError(failure instanceof Error ? failure.message : "Ошибка запроса");
    });
    return () => controller.abort();
  }, []);

  return (
    <div className="card">
      {error ? <p className="error" role="alert">{error}</p> : colleagues === null ? (
        <p className="muted" role="status">Загрузка коллег…</p>
      ) : colleagues.length ? (
        <ul className="list">
          {colleagues.map(({ id, first_name, last_name, email }) => (
            <li key={id}><strong>{[last_name, first_name].filter(Boolean).join(" ") || email}</strong>{last_name || first_name ? email : ""}</li>
          ))}
        </ul>
      ) : <p className="muted">Список коллег пуст.</p>}
    </div>
  );
}

export default function UsersPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [selected, setSelected] = useState<User | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setError(null);
    setInfo(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка запроса");
    }
  }

  async function loadUsers() {
    setUsers(await apiRequest<User[]>("/api/users"));
  }

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    apiRequest<User[]>("/api/users", { signal })
      .then((list) => {
        if (!signal.aborted) setUsers(list);
      })
      .catch((e: unknown) => {
        if (!signal.aborted) setError(e instanceof Error ? e.message : "Ошибка запроса");
      });
    return () => controller.abort();
  }, []);

  const set = (field: keyof typeof EMPTY) => (e: { target: { value: string } }) =>
    setForm({ ...form, [field]: e.target.value });

  const createUser = () =>
    run(async () => {
      const created = await apiRequest<User>("/api/users", {
        method: "POST",
        body: JSON.stringify({
          email: form.email,
          first_name: form.first_name,
          last_name: form.last_name,
          phone: form.phone || null,
          location: form.location || null,
          birthday: form.birthday || null,
          hired_at: form.hired_at || null,
          password: form.password,
        }),
      });
      setForm(EMPTY);
      setInfo(`Пользователь ${created.email} создан`);
      await loadUsers();
    });

  const changePassword = () =>
    run(async () => {
      if (!selected) return;
      await apiRequest(`/api/users/${selected.id}/password`, {
        method: "PUT",
        body: JSON.stringify({ password: newPassword }),
      });
      setNewPassword("");
      setInfo("Пароль обновлён");
    });

  const fullName = (u: User) =>
    [u.last_name, u.first_name].filter(Boolean).join(" ") || u.email;

  return (
    <div className="grid-2">
      <div className="card">
        <h2>Коллеги</h2>
        {error && <p className="error">{error}</p>}
        {info && <p className="muted">{info}</p>}
        <p className={form.password.length > 0 && form.password.length < 8 ? "error" : "muted"}>Пароль нового пользователя - не менее 8 символов.</p>

        <div className="profile-grid">
          <label className="profile-field">
            <span>Email</span>
            <input placeholder="Email" value={form.email} onChange={set("email")} />
          </label>

          <label className="profile-field">
            <span>Фамилия</span>
            <input placeholder="Фамилия" value={form.last_name} onChange={set("last_name")} />
          </label>

          <label className="profile-field">
            <span>Имя</span>
            <input placeholder="Имя" value={form.first_name} onChange={set("first_name")} />
          </label>

          <label className="profile-field">
            <span>Телефон</span>
            <input placeholder="Телефон" value={form.phone} onChange={set("phone")} />
          </label>

          <label className="profile-field">
            <span>Город</span>
            <input placeholder="Город" value={form.location} onChange={set("location")} />
          </label>

          <label className="profile-field">
            <span>Дата рождения</span>
            <input type="date" value={form.birthday} onChange={set("birthday")} />
          </label>

          <label className="profile-field">
            <span>Дата приёма</span>
            <input type="date" value={form.hired_at} onChange={set("hired_at")} />
          </label>

          <label className="profile-field">
            <span>Пароль</span>
            <input
              type="password"
              placeholder="Пароль (мин. 8 символов)"
              value={form.password}
              onChange={set("password")}
            />
          </label>

          <button
            className="primary"
            disabled={!form.email.trim() || !form.first_name.trim() || !form.last_name.trim() || form.password.length < 8}
            onClick={createUser}
          >
            Создать пользователя
          </button>
        </div>

        <ul className="list">
          {users.map((u) => (
            <li key={u.id} className={selected?.id === u.id ? "active" : ""}>
              <span className="grow" onClick={() => setSelected(u)}>
                <strong>{fullName(u)}</strong> - {u.email}
                {u.is_active ? "" : " (неактивен)"}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="card">
        <h2>Профиль</h2>
        {!selected ? (
          <p className="muted">Выберите пользователя слева.</p>
        ) : (
          <>
            <div className="profile-head">
          <p><strong>{fullName(selected)}</strong></p>
          <p className="muted">ID: {selected.id}</p>
        </div>

        <div className="profile-grid">
          <div className="profile-field">
            <span>Email</span>
            <p>{selected.email}</p>
          </div>

          <div className="profile-field">
            <span>Телефон</span>
            <p>{selected.phone ?? "-"}</p>
          </div>

          <div className="profile-field">
            <span>Город</span>
            <p>{selected.location ?? "-"}</p>
          </div>

          <div className="profile-field">
            <span>Дата рождения</span>
            <p>{selected.birthday ?? "-"}</p>
          </div>

          <div className="profile-field">
            <span>Дата приёма</span>
            <p>{selected.hired_at ?? "-"}</p>
          </div>

          <div className="profile-field profile-field-wide">
            <span>О себе</span>
            <p>{selected.about ?? "-"}</p>
          </div>
        </div>

        <h3>Смена пароля</h3>
        <p className={newPassword.length > 0 && newPassword.length < 8 ? "error" : "muted"}>Новый пароль - не менее 8 символов.</p>

        <div className="form-grid">
          <label className="field">
            <span>Новый пароль</span>
            <input
              type="password"
              placeholder="Новый пароль (мин. 8 символов)"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </label>

          <button
            className="primary"
            disabled={newPassword.length < 8}
            onClick={changePassword}
          >
            Сменить пароль
          </button>
        </div>
          </>
        )}
      </div>
    </div>
  );
}
