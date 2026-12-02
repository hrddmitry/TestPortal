import { useEffect, useState } from "react";
import {
  apiRequest,
  getAccessToken,
  setAccessToken,
  setUnauthorizedHandler,
} from "./api";
import { MENU, SETTINGS_ITEM } from "./menu";
import type { MenuItem } from "./menu";
import type { LoginResponse, Profile } from "./types";
import kingstoreLogo from "./assets/kingstore-logo.png";
import ComingSoon from "./pages/ComingSoon";
import ProfilePage from "./pages/ProfilePage";
import SettingsPage from "./pages/SettingsPage";
import UsersPage, { ColleaguesDirectory } from "./pages/UsersPage";

const PAGE_KEY = "testportal_page";

export default function App() {
  const [email, setEmail] = useState(() => localStorage.getItem("testportal_login_email") ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState(() => getAccessToken() !== null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [modules, setModules] = useState<{ groups?: boolean; access?: boolean }>({});
  const [selectedPage, setPageState] = useState(
    () => sessionStorage.getItem(PAGE_KEY) ?? "profile",
  );

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<{ groups?: boolean; access?: boolean }>("/api/modules", {
      signal: controller.signal,
    }).then(setModules).catch(() => {});
    return () => controller.abort();
  }, []);

  function setPage(next: string) {
    sessionStorage.setItem(PAGE_KEY, next);
    setPageState(next);
  }

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setProfile(null);
      setError("Сессия истекла. Войдите снова.");
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    if (getAccessToken() === null) {
      return;
    }
    apiRequest<Profile>("/api/auth/me")
      .then(setProfile)
      .catch(() => setAccessToken(null))
      .finally(() => setRestoring(false));
  }, []);

  async function login() {
    setLoading(true);
    setError(null);
    setAccessToken(null);
    try {
      const response = await apiRequest<LoginResponse>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      setAccessToken(response.access_token);
      setProfile(await apiRequest<Profile>("/api/auth/me"));
    } catch (e) {
      setAccessToken(null);
      setError(e instanceof Error ? e.message : "Не удалось войти");
    } finally {
      setLoading(false);
    }
  }

  function logout() {
    setAccessToken(null);
    sessionStorage.removeItem(PAGE_KEY);
    setProfile(null);
    setPassword("");
    setPageState("profile");
  }

  async function refreshProfile() {
    const token = getAccessToken();
    if (!token) return;
    const updated = await apiRequest<Profile>("/api/auth/me");
    if (getAccessToken() === token) setProfile(updated);
  }

  useEffect(() => {
    function refreshOnFocus() {
      void refreshProfile().catch(() => {});
    }
    window.addEventListener("focus", refreshOnFocus);
    return () => window.removeEventListener("focus", refreshOnFocus);
  }, []);

  if (restoring) {
    return (
      <div className="login">
        <p className="muted">Загрузка...</p>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="login">
        <div className="card">
          <h1>TestPortal</h1>
          <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && login()}
            placeholder="Пароль"
          />
          <button className="primary" onClick={login} disabled={loading}>
            {loading ? "Вход..." : "Войти"}
          </button>
          {error && <p className="error">{error}</p>}
        </div>
      </div>
    );
  }

  const canOpenSettings = profile.permissions.includes("permissions.manage");
  const canManageUsers = profile.permissions.includes("users.manage");
  const canManageAccess = modules.access === true && profile.permissions.includes("access.manage");
  const canViewGroups = modules.groups === true && profile.section_access.groups > 0;
  const canManageGroups = profile.permissions.includes("groups.manage");
  const menu = MENU.map((section) => ({
    ...section,
    items: section.items.filter((item) => profile.section_access[item.key] > 0),
  })).filter((section) => section.items.length > 0);
  const allItems: MenuItem[] = [...menu.flatMap((s) => s.items), ...(canOpenSettings ? [SETTINGS_ITEM] : [])];
  const page = allItems.some(({ key }) => key === selectedPage) ? selectedPage : "profile";
  const current = allItems.find((i) => i.key === page);
  const title = page === "profile" ? "Профиль" : current?.label;

  function renderPage() {
    if (page === "profile" && profile) {
      return <ProfilePage profile={profile} onUpdated={setProfile} />;
    }
    if (page === "colleagues") return canManageUsers ? <UsersPage /> : <ColleaguesDirectory />;
    if (page === "settings" && canOpenSettings && profile) {
      return (
        <SettingsPage
          canManageAccess={canManageAccess}
          canViewGroups={canViewGroups}
          canManageGroups={canManageGroups}
          onProfileChanged={refreshProfile}
        />
      );
    }
    return <ComingSoon title={current?.label ?? "Раздел"} />;
  }

  function button(item: MenuItem) {
    return (
      <button
        key={item.key}
        className={`nav-item${page === item.key ? " active" : ""}${item.ready ? "" : " soon"}`}
        onClick={() => setPage(item.key)}
      >
        {item.label}
      </button>
    );
  }

  return (
    <div className={`shell${page === "settings" ? " settings-shell" : page === "profile" ? " profile-shell" : ""}`}>
      <aside className="sidebar">
        <div className="brand">
          <img src={kingstoreLogo} alt="Kingstore" width="216" height="72" />
        </div>
        {menu.map((section, index) => (
          <div key={section.title ?? index}>
            {section.title && <div className="nav-title">{section.title}</div>}
            {section.items.map(button)}
          </div>
        ))}
        {canOpenSettings && (
          <div>
            <div className="nav-title">Система</div>
            {button(SETTINGS_ITEM)}
          </div>
        )}
      </aside>

      <div className="content">
        <header className="topbar">
          <h1>{title}</h1>
          <div className="row" style={{ margin: 0 }}>
            <button onClick={() => setPage("profile")}>Мой профиль</button>
            <button onClick={logout}>Выйти</button>
          </div>
        </header>
        <main>{renderPage()}</main>
      </div>
    </div>
  );
}
