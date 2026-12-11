import { useState } from "react";
import AccessDirectory, { type Directory } from "../modules/access/AccessDirectory";
import PermissionAssignments from "../modules/access/PermissionAssignments";
import GroupsPage from "./GroupsPage";
import CurrenciesPage from "../modules/wallet/CurrenciesPage";

type Tab = "permissions" | "groups" | "currencies" | Directory;

const accessTabs: { key: Directory; label: string }[] = [
  { key: "departments", label: "Отделы" },
  { key: "positions", label: "Должности" },
];

export default function SettingsPage({
  canAssignPermissions, canManageAccess, canViewGroups, canManageGroups, canManageCurrencies,
  onWalletChanged, onProfileChanged,
}: {
  canAssignPermissions: boolean;
  canManageAccess: boolean;
  canViewGroups: boolean;
  canManageGroups: boolean;
  canManageCurrencies: boolean;
  onWalletChanged: () => void;
  onProfileChanged: () => Promise<void>;
}) {
  const [selected, setSelected] = useState<Tab>("permissions");
  const tabs: { key: Tab; label: string }[] = [];
  if (canAssignPermissions) tabs.push({ key: "permissions", label: "Права" });
  if (canManageAccess) tabs.push(...accessTabs);
  if (canViewGroups) tabs.push({ key: "groups", label: "Группы" });
  if (canManageCurrencies) tabs.push({ key: "currencies", label: "Валюты" });
  const tab = tabs.some(({ key }) => key === selected) ? selected : tabs[0]?.key;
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
      {tab === "permissions" ? (
        <PermissionAssignments onProfileChanged={onProfileChanged} />
      ) : tab === "groups" ? (
        <GroupsPage key={String(canManageGroups)} canManage={canManageGroups} onMembershipChanged={onProfileChanged} />
      ) : tab === "currencies" ? (
        <CurrenciesPage onChanged={onWalletChanged} />
      ) : (
        <AccessDirectory key={tab} directory={tab} onMembershipChanged={onProfileChanged} />
      )}
    </div>
  );
}
