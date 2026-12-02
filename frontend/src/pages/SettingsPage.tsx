import { useState } from "react";
import AccessDirectory, { type Directory } from "../modules/access/AccessDirectory";
import PermissionAssignments from "../modules/access/PermissionAssignments";
import GroupsPage from "./GroupsPage";

type Tab = "permissions" | "groups" | Directory;

const accessTabs: { key: Directory; label: string }[] = [
  { key: "departments", label: "Отделы" },
  { key: "positions", label: "Должности" },
];

export default function SettingsPage({ canManageAccess, canViewGroups, canManageGroups, onProfileChanged }: {
  canManageAccess: boolean;
  canViewGroups: boolean;
  canManageGroups: boolean;
  onProfileChanged: () => Promise<void>;
}) {
  const [selected, setSelected] = useState<Tab>("permissions");
  const tabs: { key: Tab; label: string }[] = [
    { key: "permissions", label: "Права" },
  ];
  if (canManageAccess) tabs.push(...accessTabs);
  if (canViewGroups) tabs.push({ key: "groups", label: "Группы" });
  const tab = tabs.some(({ key }) => key === selected) ? selected : "permissions";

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
      {tab === "permissions" ? (
        <PermissionAssignments onProfileChanged={onProfileChanged} />
      ) : tab === "groups" ? (
        <GroupsPage key={String(canManageGroups)} canManage={canManageGroups} onMembershipChanged={onProfileChanged} />
      ) : (
        <AccessDirectory key={tab} directory={tab} onMembershipChanged={onProfileChanged} />
      )}
    </div>
  );
}
