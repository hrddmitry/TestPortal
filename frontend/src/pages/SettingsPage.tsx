import { useEffect, useState } from "react";
import { apiRequest } from "../api";
import type { Permission, Role, User } from "../types";
import AccessDirectory, { type Directory } from "../modules/access/AccessDirectory";
import AssignUserRole from "../modules/access/AssignUserRole";
import PersonalPermissions from "../modules/access/PersonalPermissions";

type RoleTab = "roles" | "permissions" | "assign";
type Tab = RoleTab | Directory | "personal-permissions";

const accessTabs: { key: Directory; label: string }[] = [
  { key: "departments", label: "Отделы" },
  { key: "positions", label: "Должности" },
];

export default function SettingsPage({
  canManageRoles,
  canManagePermissions,
  canManageUsers,
  canManageAccess,
  currentUserId,
  onProfileChanged,
}: {
  canManageRoles: boolean;
  canManagePermissions: boolean;
  canManageUsers: boolean;
  canManageAccess: boolean;
  currentUserId: number;
  onProfileChanged: () => Promise<void>;
}) {
  const [selected, setSelected] = useState<Tab | null>(null);
  const tabs: { key: Tab; label: string }[] = [];
  if (canManageRoles) tabs.push({ key: "roles", label: "Роли" });
  if (canManagePermissions) tabs.push({ key: "permissions", label: "Права" });
  if (canManageRoles && (canManagePermissions || canManageUsers)) {
    tabs.push({ key: "assign", label: "Назначения" });
  }
  if (canManagePermissions) tabs.push({ key: "personal-permissions", label: "Личные права" });
  if (canManageAccess) tabs.push(...accessTabs);
  const tab = tabs.find(({ key }) => key === selected)?.key ?? tabs[0]?.key;

  if (!tab) return null;

  return (
    <div className="card">
      <nav className="tabs settings-tabs" aria-label="Разделы настроек">
        {tabs.map(({ key, label }) => (
          <button
            key={key}
            className={`tab${tab === key ? " active" : ""}`}
            aria-current={tab === key ? "true" : undefined}
            onClick={() => setSelected(key)}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === "personal-permissions" && (
        <PersonalPermissions currentUserId={currentUserId} onProfileChanged={onProfileChanged} />
      )}
      {(tab === "departments" || tab === "positions") && (
        <AccessDirectory key={tab} directory={tab} />
      )}
      {(tab === "roles" || tab === "permissions" || tab === "assign") && (
        <RoleSettings
          tab={tab}
          canManageRoles={canManageRoles}
          canManagePermissions={canManagePermissions}
          canManageUsers={canManageUsers}
          currentUserId={currentUserId}
          onProfileChanged={onProfileChanged}
        />
      )}
    </div>
  );
}

async function fetchRoleSettings(
  canManageRoles: boolean,
  canManagePermissions: boolean,
  canManageUsers: boolean,
  signal?: AbortSignal,
) {
  const [roles, permissions, users] = await Promise.all([
    canManageRoles ? apiRequest<Role[]>("/api/roles", { signal }) : [],
    canManagePermissions ? apiRequest<Permission[]>("/api/permissions", { signal }) : [],
    canManageRoles && canManageUsers ? apiRequest<User[]>("/api/users", { signal }) : [],
  ]);
  return { roles, permissions, users };
}

function RoleSettings({ tab, canManageRoles, canManagePermissions, canManageUsers, currentUserId, onProfileChanged }: {
  tab: RoleTab;
  canManageRoles: boolean;
  canManagePermissions: boolean;
  canManageUsers: boolean;
  currentUserId: number;
  onProfileChanged: () => Promise<void>;
}) {
  const [{ roles, permissions, users }, setRoleSettings] = useState<
    Awaited<ReturnType<typeof fetchRoleSettings>>
  >({ roles: [], permissions: [], users: [] });
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const [roleName, setRoleName] = useState("");
  const [roleDesc, setRoleDesc] = useState("");
  const [permCode, setPermCode] = useState("");
  const [permName, setPermName] = useState("");
  const [permDesc, setPermDesc] = useState("");
  const [roleId, setRoleId] = useState("");
  const [permId, setPermId] = useState("");

  async function run(action: () => Promise<void>, done?: string) {
    setError(null);
    setInfo(null);
    try {
      await action();
      if (done) setInfo(done);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка запроса");
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    fetchRoleSettings(canManageRoles, canManagePermissions, canManageUsers, signal)
      .then((data) => {
        if (!signal.aborted) {
          setRoleSettings(data);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (!signal.aborted) setError(e instanceof Error ? e.message : "Ошибка запроса");
      });
    return () => controller.abort();
  }, [canManageRoles, canManagePermissions, canManageUsers]);

  const createRole = () =>
    run(async () => {
      await apiRequest<Role>("/api/roles", {
        method: "POST",
        body: JSON.stringify({ name: roleName, description: roleDesc || null }),
      });
      setRoleName("");
      setRoleDesc("");
      setRoleSettings(await fetchRoleSettings(canManageRoles, canManagePermissions, canManageUsers));
    }, "Роль создана");

  const createPermission = () =>
    run(async () => {
      await apiRequest<Permission>("/api/permissions", {
        method: "POST",
        body: JSON.stringify({ code: permCode, name: permName, description: permDesc || null }),
      });
      setPermCode("");
      setPermName("");
      setPermDesc("");
      setRoleSettings(await fetchRoleSettings(canManageRoles, canManagePermissions, canManageUsers));
    }, "Право создано");

  const assignPermission = () =>
    run(async () => {
      await apiRequest(`/api/roles/${roleId}/permissions/${permId}`, { method: "POST" });
    }, "Право назначено роли");

  return (
    <>
      {error && <p className="error">{error}</p>}
      {info && <p className="muted">{info}</p>}

      {tab === "roles" && (
        <>
          <div className="row">
            <input placeholder="Название роли" value={roleName} onChange={(e) => setRoleName(e.target.value)} />
            <input placeholder="Описание" value={roleDesc} onChange={(e) => setRoleDesc(e.target.value)} />
            <button className="primary" disabled={!roleName.trim()} onClick={createRole}>
              Создать роль
            </button>
          </div>
          <ul className="list">
            {roles.map((r) => (
              <li key={r.id}>
                <strong>{r.name}</strong>
                {r.description ? ` — ${r.description}` : ""}
              </li>
            ))}
          </ul>
        </>
      )}

      {tab === "permissions" && (
        <>
          <div className="row">
            <input placeholder="Код (например, users.manage)" value={permCode} onChange={(e) => setPermCode(e.target.value)} />
            <input placeholder="Название" value={permName} onChange={(e) => setPermName(e.target.value)} />
            <input placeholder="Описание" value={permDesc} onChange={(e) => setPermDesc(e.target.value)} />
            <button className="primary" disabled={!permCode.trim() || !permName.trim()} onClick={createPermission}>
              Создать право
            </button>
          </div>
          <ul className="list">
            {permissions.map((p) => (
              <li key={p.id}>
                <strong>{p.name}</strong>
                {p.description ? ` — ${p.description}` : ""}
              </li>
            ))}
          </ul>
        </>
      )}

      {tab === "assign" && (
        <div className="grid-2">
          {canManagePermissions && <div>
            <h3>Право → роль</h3>
            <div className="row">
              <select value={roleId} onChange={(e) => setRoleId(e.target.value)}>
                <option value="">Роль</option>
                {roles.filter((r) => !r.is_default).map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
              <select value={permId} onChange={(e) => setPermId(e.target.value)}>
                <option value="">Право</option>
                {permissions.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
              <button className="primary" disabled={!roleId || !permId} onClick={assignPermission}>
                Назначить право
              </button>
            </div>
          </div>}
          {canManageUsers && (
            <AssignUserRole roles={roles} users={users} currentUserId={currentUserId} onProfileChanged={onProfileChanged} />
          )}
        </div>
      )}
    </>
  );
}
