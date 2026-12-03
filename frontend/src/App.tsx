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
import UsersPage from "./pages/UsersPage";
import TasksPage from "./modules/tasks/TasksPage";
import WalletHistory from "./modules/wallet/WalletHistory";
import { CurrencyAmount } from "./modules/wallet/WalletUI";
import type { Wallet } from "./modules/wallet/wallet";

const PAGE_KEY = "testportal_page";

export default function App() {
  const [email, setEmail] = useState(() => localStorage.getItem("testportal_login_email") ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState(() => getAccessToken() !== null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [modules, setModules] = useState<{ access?: boolean; wallet?: boolean; tasks?: boolean }>({});
  const [wallet, setWallet] = useState<{ userId: number; contents: Wallet } | null>(null);
  const [walletRevision, setWalletRevision] = useState(0);
  const [historyCurrency, setHistoryCurrency] = useState<number | null>(null);
  const userId = profile?.id;
  const [selectedPage, setPageState] = useState(
    () => sessionStorage.getItem(PAGE_KEY) ?? "profile",
  );

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<typeof modules>("/api/modules", {
      signal: controller.signal,
    }).then(setModules).catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!modules.wallet || userId === undefined) return;
    let controller: AbortController | undefined;
    function refreshWallet() {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      apiRequest<Wallet>("/api/wallet/me", { signal: request.signal }).then((contents) => {
        if (!request.signal.aborted && userId !== undefined) setWallet({ userId, contents });
      }).catch(() => {});
    }
    refreshWallet();
    window.addEventListener("focus", refreshWallet);
    return () => {
      controller?.abort();
      window.removeEventListener("focus", refreshWallet);
    };
  }, [modules.wallet, userId, walletRevision]);

  function setPage(next: string) {
    sessionStorage.setItem(PAGE_KEY, next);
    setPageState(next);
  }

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setProfile(null);
      setWallet(null);
      setHistoryCurrency(null);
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
      localStorage.setItem("testportal_login_email", email.trim().toLowerCase());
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
    setWallet(null);
    setHistoryCurrency(null);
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
  const hasWallet = modules.wallet === true;
  const canManageWallet = hasWallet && (canOpenSettings || profile.permissions.includes("colleagues.wallet_manage"));
  const ownWallet = wallet?.userId === profile.id ? wallet.contents : null;
  const canManageAccess = modules.access === true && profile.permissions.includes("access.manage");
  const canViewGroups = profile.section_access.groups > 0;
  const canManageGroups = profile.permissions.includes("groups.manage");
  const hasTasks = modules.tasks === true;
  const canManageTasks = profile.permissions.includes("tasks.manage");
  const canReviewTasks = canManageTasks || profile.permissions.includes("tasks.review");
  const menu = MENU.map((section) => ({
    ...section,
    items: section.items.filter((item) => profile.section_access[item.key] > 0),
  })).filter((section) => section.items.length > 0);
  const allItems: MenuItem[] = [...menu.flatMap((s) => s.items), ...(canOpenSettings ? [SETTINGS_ITEM] : [])];
  const page = allItems.some(({ key }) => key === selectedPage) ? selectedPage : "profile";
  const current = allItems.find((i) => i.key === page);
  const title = page === "profile" ? "Профиль" : current?.label;
  const responsivePage = ["settings", "profile", "colleagues", "tasks"].includes(page);

  function showWalletHistory(currencyId: number) {
    setHistoryCurrency(currencyId);
    setPage("profile");
    requestAnimationFrame(() => document.getElementById("wallet-history")?.scrollIntoView({ block: "start" }));
  }

  function walletChanged() {
    setWalletRevision((current) => current + 1);
  }

  function renderPage() {
    if (page === "profile" && profile) {
      return <>
        <ProfilePage profile={profile} onUpdated={setProfile} />
        {hasWallet && <WalletHistory key={`${profile.id}-${historyCurrency}-${walletRevision}`}
          path="/api/wallet/me/history" initialCurrency={historyCurrency} />}
      </>;
    }
    if (page === "colleagues") return <UsersPage key={`${userId}-${canManageUsers}`}
      canManageUsers={canManageUsers} canManageWallet={canManageWallet} walletRevision={walletRevision}
      onWalletChanged={walletChanged} />;
    if (page === "settings" && canOpenSettings && profile) {
      return (
        <SettingsPage
          canManageAccess={canManageAccess}
          canViewGroups={canViewGroups}
          canManageGroups={canManageGroups}
          hasWallet={hasWallet}
          onWalletChanged={walletChanged}
          onProfileChanged={refreshProfile}
        />
      );
    }
    if (page === "tasks" && hasTasks) {
      return <TasksPage key={userId} canManage={canManageTasks} canReview={canReviewTasks} onReward={walletChanged} />;
    }
    return <ComingSoon title={current?.label ?? "Раздел"} />;
  }

  function button(item: MenuItem) {
    const ready = item.ready || (item.key === "tasks" && hasTasks);
    return (
      <button
        key={item.key}
        className={`nav-item${page === item.key ? " active" : ""}${ready ? "" : " soon"}`}
        onClick={() => setPage(item.key)}
      >
        {item.label}
      </button>
    );
  }

  return (
    <div className={`shell${responsivePage ? ` ${page}-shell` : ""}`}>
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
          <div className="topbar-account">
            {hasWallet && ownWallet && ownWallet.currencies.length > 0 && (
              <div className="wallet-pills toolbar-wallet" aria-label="Мои валюты">
                {ownWallet.currencies.map((currency) => <CurrencyAmount key={currency.id} currency={currency}
                  amount={ownWallet.balances[currency.id] ?? "0"} onClick={() => showWalletHistory(currency.id)} />)}
              </div>
            )}
            <div className="topbar-account-actions">
              <button onClick={() => { setHistoryCurrency(null); setPage("profile"); }}>Мой профиль</button>
              <button onClick={logout}>Выйти</button>
            </div>
          </div>
        </header>
        <main>{renderPage()}</main>
      </div>
    </div>
  );
}
