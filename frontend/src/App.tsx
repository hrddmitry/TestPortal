import { useEffect, useState } from "react";
import {
  apiRequest,
  closeSession,
  getSessionVersion,
  hasSession,
  restoreProfile,
  setAccessToken,
  setUnauthorizedHandler,
} from "./api";
import { MENU, SETTINGS_ITEM } from "./menu";
import type { MenuItem } from "./menu";
import type { LoginResponse, Profile } from "./types";
import kingstoreLogo from "./assets/kingstore-logo.png";
import AuthPage, { AuthLayout } from "./pages/AuthPage";
import ComingSoon from "./pages/ComingSoon";
import ProfilePage from "./pages/ProfilePage";
import SettingsPage from "./pages/SettingsPage";
import UsersPage from "./pages/UsersPage";
import TasksPage from "./modules/tasks/TasksPage";
import WalletHistory from "./modules/wallet/WalletHistory";
import { CurrencyAmount } from "./modules/wallet/WalletUI";
import type { Wallet } from "./modules/wallet/wallet";

const PAGE_KEY = "testportal_page";

function readResetToken() {
  return new URLSearchParams(location.hash.slice(1)).get("reset");
}

export default function App() {
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [resetToken, setResetToken] = useState(readResetToken);
  const [restoring, setRestoring] = useState(true);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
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
    function updateResetToken() {
      setResetToken(readResetToken());
    }
    window.addEventListener("hashchange", updateResetToken);
    return () => window.removeEventListener("hashchange", updateResetToken);
  }, []);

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
      setSessionError("Сессия истекла. Войдите снова.");
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    const request = new AbortController();
    localStorage.removeItem("testportal_login_email");
    restoreProfile(request.signal)
      .then((current) => { if (!request.signal.aborted) setProfile(current); })
      .catch(() => { if (!request.signal.aborted) setAccessToken(null); })
      .finally(() => { if (!request.signal.aborted) setRestoring(false); });
    return () => request.abort();
  }, []);

  async function login(email: string, password: string, remember: boolean) {
    setSessionError(null);
    setAccessToken(null);
    try {
      const response = await apiRequest<LoginResponse>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password, remember }),
      });
      if (!remember) setAccessToken(response.access_token);
      setProfile(await restoreProfile());
    } catch (e) {
      setAccessToken(null);
      throw e;
    }
  }

  async function logout() {
    setLeaving(true);
    setLogoutError(null);
    try {
      await closeSession();
      sessionStorage.removeItem(PAGE_KEY);
      setProfile(null);
      setWallet(null);
      setHistoryCurrency(null);
      setPageState("profile");
    } catch {
      setLogoutError("Не удалось выйти. Попробуйте ещё раз.");
    } finally {
      setLeaving(false);
    }
  }

  async function refreshProfile() {
    if (!hasSession()) return;
    const version = getSessionVersion();
    const updated = await apiRequest<Profile>("/api/auth/me");
    if (getSessionVersion() === version) setProfile(updated);
  }

  useEffect(() => {
    if (userId === undefined) return;
    function refreshOnFocus() {
      void refreshProfile().catch(() => {});
    }
    window.addEventListener("focus", refreshOnFocus);
    return () => window.removeEventListener("focus", refreshOnFocus);
  }, [userId]);

  if (restoring) {
    return (
      <AuthLayout>
        <p role="status">Загрузка...</p>
      </AuthLayout>
    );
  }

  if (!profile || resetToken !== null) {
    return (
      <AuthPage
        onLogin={login}
        sessionError={sessionError}
        resetToken={resetToken}
        onLeaveReset={async (changed) => {
          if (changed) {
            await logout();
            setSessionError(null);
          }
          history.replaceState(history.state, "", location.pathname + location.search);
          setResetToken(null);
        }}
      />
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
              <button onClick={() => void logout()} disabled={leaving}>Выйти</button>
              {logoutError && <p className="error" role="alert">{logoutError}</p>}
            </div>
          </div>
        </header>
        <main>{renderPage()}</main>
      </div>
    </div>
  );
}
