import { useEffect, useState } from "react";
import { apiRequest } from "../../api";
import type { Role, User } from "../../types";

function employeeLabel(user: User) {
  const name = [user.last_name, user.first_name].filter(Boolean).join(" ");
  return name ? `${name} — ${user.email}` : user.email;
}

export default function AssignUserRole({ roles, users, currentUserId, onProfileChanged }: {
  roles: Role[];
  users: User[];
  currentUserId: number;
  onProfileChanged: () => Promise<void>;
}) {
  const [userId, setUserId] = useState("");
  const [roleId, setRoleId] = useState("");
  const [currentRole, setCurrentRole] = useState<Role | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    const { signal } = controller;
    apiRequest<Role>(`/api/users/${userId}/role`, { signal })
      .then((role) => { if (!signal.aborted) setCurrentRole(role); })
      .catch(() => { if (!signal.aborted) setError("Не удалось загрузить текущую роль."); });
    return () => controller.abort();
  }, [userId]);

  function chooseUser(nextId: string) {
    setUserId(nextId);
    setRoleId("");
    setCurrentRole(null);
    setMessage(null);
    setError(null);
  }

  async function assignRole() {
    if (!currentRole || !roleId || currentRole.id === Number(roleId) || saving) return;
    setError(null);
    setMessage(null);
    setSaving(true);
    try {
      const saved = await apiRequest<Role>(`/api/users/${userId}/roles/${roleId}`, { method: "POST" });
      setCurrentRole(saved);
      setMessage("Роль назначена.");
      if (Number(userId) === currentUserId) {
        try {
          await onProfileChanged();
        } catch {
          setError("Роль назначена. Обновите страницу для проверки своих прав.");
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось назначить роль.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <h3>Роль → пользователь</h3>
      <p className="muted">Новая роль заменит текущую роль сотрудника.</p>
      <form className="row" onSubmit={(event) => { event.preventDefault(); void assignRole(); }}>
        <select aria-label="Сотрудник для назначения роли" value={userId} disabled={saving} onChange={(e) => chooseUser(e.target.value)}>
          <option value="">Пользователь</option>
          {users.map((user) => (
            <option key={user.id} value={user.id}>{employeeLabel(user)}</option>
          ))}
        </select>
        <select aria-label="Новая роль" value={roleId} disabled={saving} onChange={(e) => setRoleId(e.target.value)}>
          <option value="">Роль</option>
          {roles.map((role) => (
            <option key={role.id} value={role.id}>{role.name}</option>
          ))}
        </select>
        <button className="primary" disabled={!currentRole || !roleId || currentRole.id === Number(roleId) || saving}>
          {saving ? "Сохранение…" : "Назначить роль"}
        </button>
      </form>
      {currentRole && <p className="muted">Текущая роль: {currentRole.name}</p>}
      {userId && !currentRole && !error && <p className="muted" role="status">Загрузка текущей роли…</p>}
      {message && !error && <p className="muted" role="status">{message}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
