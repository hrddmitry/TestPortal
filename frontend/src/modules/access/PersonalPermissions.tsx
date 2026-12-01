import { useEffect, useState } from "react";
import { apiRequest } from "../../api";
import type { Member } from "../../types";
import "./personal-permissions.css";

type OverrideState = "inherit" | "allow" | "deny";

interface PermissionOverride {
  permission_id: number;
  name: string;
  description: string | null;
  role_allowed: boolean;
  state: OverrideState;
  effective: boolean;
}

const stateLabels: Record<OverrideState, string> = {
  inherit: "Наследовать от роли",
  allow: "Разрешить",
  deny: "Запретить",
};

function employeeLabel(employee: Member) {
  const name = [employee.last_name, employee.first_name].filter(Boolean).join(" ");
  return name ? `${name} — ${employee.email}` : employee.email;
}

export default function PersonalPermissions({ currentUserId, onProfileChanged }: {
  currentUserId: number;
  onProfileChanged: () => Promise<void>;
}) {
  const [employees, setEmployees] = useState<Member[] | null>(null);
  const [employeeId, setEmployeeId] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    apiRequest<Member[]>("/api/permission-override-users", { signal })
      .then((people) => {
        if (!signal.aborted) setEmployees(people);
      })
      .catch(() => {
        if (!signal.aborted) setLoadError("Не удалось загрузить список сотрудников.");
      });
    return () => controller.abort();
  }, [loadAttempt]);

  function retry() {
    setLoadError(null);
    setLoadAttempt((attempt) => attempt + 1);
  }

  return (
    <section className="personal-permissions" aria-label="Личные права">
      {loadError ? (
        <div>
          <p className="error" role="alert">{loadError}</p>
          <button type="button" onClick={retry}>Повторить</button>
        </div>
      ) : employees === null ? (
        <p className="muted" role="status">Загрузка сотрудников…</p>
      ) : employees.length === 0 ? (
        <p className="muted">Нет сотрудников для настройки прав.</p>
      ) : (
        <div className="personal-permissions-employee">
          <label htmlFor="personal-permissions-employee">Сотрудник</label>
          <select
            id="personal-permissions-employee"
            value={employeeId}
            onChange={(event) => setEmployeeId(event.target.value)}
            disabled={saving}
          >
            <option value="">Выберите сотрудника</option>
            {employees.map((employee) => (
              <option key={employee.id} value={employee.id}>{employeeLabel(employee)}</option>
            ))}
          </select>
        </div>
      )}
      {employeeId && (
        <PermissionEditor
          key={employeeId}
          employeeId={Number(employeeId)}
          saving={saving}
          onSavingChange={setSaving}
          onProfileChanged={Number(employeeId) === currentUserId ? onProfileChanged : undefined}
        />
      )}
    </section>
  );
}

function PermissionEditor({ employeeId, saving, onSavingChange, onProfileChanged }: {
  employeeId: number;
  saving: boolean;
  onSavingChange: (saving: boolean) => void;
  onProfileChanged?: () => Promise<void>;
}) {
  const [permissions, setPermissions] = useState<PermissionOverride[] | null>(null);
  const [draft, setDraft] = useState<Record<number, OverrideState>>({});
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const endpoint = `/api/users/${employeeId}/permission-overrides`;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    apiRequest<PermissionOverride[]>(endpoint, { signal })
      .then((rows) => {
        if (!signal.aborted) setPermissions(rows);
      })
      .catch(() => {
        if (!signal.aborted) setError("Не удалось загрузить права сотрудника.");
      });
    return () => controller.abort();
  }, [endpoint, loadAttempt]);

  if (permissions === null) {
    return error ? (
      <div>
        <p className="error" role="alert">{error}</p>
        <button type="button" onClick={() => {
          setError(null);
          setLoadAttempt((attempt) => attempt + 1);
        }}>Повторить</button>
      </div>
    ) : <p className="muted" role="status">Загрузка прав сотрудника…</p>;
  }

  if (permissions.length === 0) return <p className="muted">Права ещё не созданы.</p>;

  const overrides = permissions.flatMap((permission) => {
    const state = draft[permission.permission_id];
    return state && state !== permission.state ? [{ permission_id: permission.permission_id, state }] : [];
  });

  async function save() {
    if (saving || overrides.length === 0) return;
    onSavingChange(true);
    setError(null);
    setStatus(null);
    try {
      const saved = await apiRequest<PermissionOverride[]>(endpoint, {
        method: "PATCH",
        body: JSON.stringify({ overrides }),
      });
      setPermissions(saved);
      setDraft({});
      setStatus("Личные права сохранены.");
      if (onProfileChanged) {
        try {
          await onProfileChanged();
        } catch {
          setStatus(null);
          setError("Права сохранены. Обновите страницу, чтобы увидеть изменения своего доступа.");
        }
      }
    } catch {
      setError("Не удалось сохранить личные права. Повторите попытку.");
    } finally {
      onSavingChange(false);
    }
  }

  return (
    <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <ul className="personal-permissions-list">
        {permissions.map((permission) => {
          const state = draft[permission.permission_id] ?? permission.state;
          const effective = state === permission.state
            ? permission.effective
            : state === "allow" || (state === "inherit" && permission.role_allowed);
          return (
            <li className="personal-permission" key={permission.permission_id}>
              <div className="personal-permission-name">
                <strong>{permission.name}</strong>
                {permission.description && <small>{permission.description}</small>}
              </div>
              <div>
                <small>От роли</small>
                {permission.role_allowed ? "Разрешено" : "Не назначено"}
              </div>
              <label>
                <small>Личное правило</small>
                <select
                  aria-label={`Личное правило для права «${permission.name}»`}
                  value={state}
                  disabled={saving}
                  onChange={(event) => {
                    const next = event.target.value as OverrideState;
                    setDraft((current) => ({ ...current, [permission.permission_id]: next }));
                    setError(null);
                    setStatus(null);
                  }}
                >
                  {Object.entries(stateLabels).map(([key, label]) => (
                    <option key={key} value={key}>{label}</option>
                  ))}
                </select>
              </label>
              <div>
                <small>Итог</small>
                <strong className={effective ? "personal-permission-allowed" : "personal-permission-denied"}>
                  {effective ? "Разрешено" : "Нет доступа"}
                </strong>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="personal-permissions-actions">
        <button className="primary" disabled={saving || overrides.length === 0}>
          {saving ? "Сохранение…" : "Сохранить изменения"}
        </button>
        {error && <span className="error" role="alert">{error}</span>}
        {status && <span className="muted" role="status">{status}</span>}
      </div>
    </form>
  );
}
