import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  REFRESH_INTERVAL_MS,
  apiRequest,
  closeSession,
  getSessionVersion,
  hasSession,
  restoreProfile,
  setAccessToken,
  setUnauthorizedHandler,
} from "./api";
import { MENU, SETTINGS_ITEM } from "./menu";
import { useApiResource } from "./components/useApiResource";
import type { MenuItem } from "./menu";
import type { LoginResponse, Profile } from "./types";
import kingstoreLogo from "./assets/kingstore-logo.png";
import AuthPage, { AuthLayout } from "./pages/AuthPage";
import ComingSoon from "./pages/ComingSoon";
import ProfilePage from "./pages/ProfilePage";
import SettingsPage from "./pages/SettingsPage";
import UsersPage from "./pages/UsersPage";
import TasksPage from "./modules/tasks/TasksPage";
import StorePage from "./modules/store/StorePage";
import AchievementsPage from "./modules/achievements/AchievementsPage";
import { AchievementNotifications } from "./modules/achievements/AchievementActivity";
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
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [moduleRevision, setModuleRevision] = useState(0);
  const moduleList = useApiResource<Record<string, boolean>>("/api/modules", moduleRevision);
  const modules = moduleList.data ?? {};
  const [wallet, setWallet] = useState<{ userId: number; contents: Wallet } | null>(null);
  const [walletRevision, setWalletRevision] = useState(0);
  const [achievementPoll, setAchievementPoll] = useState(0);
  const [achievementRevision, setAchievementRevision] = useState(0);
  const [historyCurrency, setHistoryCurrency] = useState<number | null>(null);
  const profileFetched = useRef(0);
  const profileRequest = useRef<Promise<void> | null>(null);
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
    if (!moduleList.error) return;
    const retry = () => setModuleRevision((value) => value + 1);
    const timer = window.setTimeout(retry, 5000);
    window.addEventListener("online", retry);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", retry);
    };
  }, [moduleList.error]);

  useEffect(() => {
    if (!modules.wallet || userId === undefined) return;
    const request = new AbortController();
    let fetched = 0;
    let pending = false;
    function refreshWallet() {
      if (pending || Date.now() - fetched < REFRESH_INTERVAL_MS) return;
      pending = true;
      fetched = Date.now();
      apiRequest<Wallet>("/api/wallet/me", { signal: request.signal }).then((contents) => {
        if (!request.signal.aborted && userId !== undefined) setWallet({ userId, contents });
      }).catch(() => {}).finally(() => { pending = false; });
    }
    refreshWallet();
    window.addEventListener("focus", refreshWallet);
    return () => {
      request.abort();
      window.removeEventListener("focus", refreshWallet);
    };
  }, [modules.wallet, userId, walletRevision]);

  function setPage(next: string) {
    sessionStorage.setItem(PAGE_KEY, next);
    setPageState(next);
  }

  useEffect(() => {
    setUnauthorizedHandler(() => {
      profileFetched.current = 0;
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
      .then((current) => {
        if (request.signal.aborted) return;
        profileFetched.current = Date.now();
        setProfile(current);
      })
      .catch((error: unknown) => {
        if (request.signal.aborted) return;
        if (error instanceof ApiError && error.status >= 500) setRestoreError(error.message);
        else setAccessToken(null);
      })
      .finally(() => { if (!request.signal.aborted) setRestoring(false); });
    return () => request.abort();
  }, [restoreAttempt]);

  async function login(email: string, password: string, remember: boolean) {
    setSessionError(null);
    setAccessToken(null);
    let authenticated = false;
    try {
      const response = await apiRequest<LoginResponse>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password, remember }),
      });
      authenticated = true;
      if (!remember) setAccessToken(response.access_token);
      const current = await restoreProfile();
      profileFetched.current = Date.now();
      setProfile(current);
    } catch (e) {
      if (authenticated && e instanceof ApiError && e.status >= 500) {
        setRestoreError(e.message);
        return;
      }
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
    profileFetched.current = Date.now();
    const request = apiRequest<Profile>("/api/auth/me").then((updated) => {
      if (profileRequest.current === request && getSessionVersion() === version) setProfile(updated);
    }).finally(() => {
      if (profileRequest.current === request) profileRequest.current = null;
    });
    profileRequest.current = request;
    return request;
  }

  useEffect(() => {
    if (userId === undefined) return;
    function refreshOnFocus() {
      if (!profileRequest.current && Date.now() - profileFetched.current >= REFRESH_INTERVAL_MS) {
        void refreshProfile().catch(() => {});
      }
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

  if (restoreError) {
    return <AuthLayout>
      <p className="error" role="alert">{restoreError}</p>
      <button type="button" className="primary" onClick={() => {
        setRestoreError(null);
        setRestoring(true);
        setRestoreAttempt((attempt) => attempt + 1);
      }}>Повторить</button>
    </AuthLayout>;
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

  const canAssignPermissions = profile.permissions.includes("permissions.manage");
  const canManageUsers = profile.permissions.includes("users.manage");
  const hasWallet = modules.wallet === true;
  const canManageWallet = hasWallet && profile.permissions.includes("colleagues.wallet_manage");
  const ownWallet = wallet?.userId === profile.id ? wallet.contents : null;
  const canManageAccess = modules.access === true && profile.permissions.includes("settings.directory_manage");
  const canViewGroups = profile.permissions.includes("settings.groups_view");
  const canManageGroups = profile.permissions.includes("settings.groups_manage");
  const canManageCurrencies = hasWallet && profile.permissions.includes("settings.currencies_manage");
  const canOpenSettings = canAssignPermissions || canManageAccess || canViewGroups || canManageCurrencies;
  const hasTasks = modules.tasks === true;
  const canManageTasks = profile.permissions.includes("tasks.manage");
  const canReviewTasks = canManageTasks || profile.permissions.includes("tasks.review");
  const hasStore = modules.store === true;
  const canManageStore = profile.permissions.includes("store.manage");
  const hasAchievements = modules.achievements === true;
  const canManageAchievements = profile.permissions.includes("achievements.manage");
  const menu = MENU.map((section) => ({
    ...section,
    items: section.items.filter((item) => profile.section_access[item.key] > 0),
  })).filter((section) => section.items.length > 0);
  const allItems: MenuItem[] = [...menu.flatMap((s) => s.items), ...(canOpenSettings ? [SETTINGS_ITEM] : [])];
  const page = allItems.some(({ key }) => key === selectedPage) ? selectedPage : "profile";
  const current = allItems.find((i) => i.key === page);
  const title = page === "profile" ? "Профиль" : current?.label;
  const responsivePage = ["settings", "profile", "colleagues", "tasks", "store", "achievements"].includes(page);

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
        <ProfilePage profile={profile} onUpdated={setProfile} achievementsRevision={hasAchievements ? achievementRevision : undefined} />
        {hasWallet && <WalletHistory key={`${profile.id}-${historyCurrency}-${walletRevision}`}
          path="/api/wallet/me/history" initialCurrency={historyCurrency} />}
      </>;
    }
    if (page === "colleagues") return <UsersPage key={`${userId}-${canManageUsers}`}
      canManageUsers={canManageUsers} canManageWallet={canManageWallet} walletRevision={walletRevision}
      achievementsRevision={hasAchievements ? achievementRevision : undefined}
      onWalletChanged={walletChanged} />;
    if (page === "settings" && canOpenSettings && profile) {
      return (
        <SettingsPage
          canAssignPermissions={canAssignPermissions}
          canManageAccess={canManageAccess}
          canViewGroups={canViewGroups}
          canManageGroups={canManageGroups}
          canManageCurrencies={canManageCurrencies}
          onWalletChanged={walletChanged}
          onProfileChanged={refreshProfile}
        />
      );
    }
    if (page === "tasks" && hasTasks) {
      return <TasksPage key={userId} canManage={canManageTasks} canReview={canReviewTasks} onReward={walletChanged} />;
    }
    if (page === "store" && hasStore && userId !== undefined) {
      return <StorePage key={userId} userId={userId} canManage={canManageStore} onWalletChanged={walletChanged}
        hasAchievements={hasAchievements} onPurchaseCompleted={() => setAchievementPoll((value) => value + 1)} />;
    }
    if (page === "achievements" && hasAchievements) {
      return <AchievementsPage key={userId} canManage={canManageAchievements} revision={achievementRevision}
        onChanged={() => {
          setAchievementRevision((value) => value + 1);
          setAchievementPoll((value) => value + 1);
        }} />;
    }
    return <ComingSoon title={current?.label ?? "Раздел"} />;
  }

  function button(item: MenuItem) {
    const ready = item.ready || (item.key === "tasks" && hasTasks) || (item.key === "store" && hasStore)
      || (item.key === "achievements" && hasAchievements);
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
        <main>
          {moduleList.error && <p className="error" role="alert">
            Не удалось загрузить список разделов.{" "}
            <button type="button" onClick={() => setModuleRevision((value) => value + 1)}>Повторить</button>
          </p>}
          {renderPage()}
        </main>
      </div>
      {hasAchievements && <AchievementNotifications key={profile.id} revision={achievementPoll}
        onReceived={(rewarded) => {
          setAchievementRevision((value) => value + 1);
          if (rewarded) walletChanged();
        }} />}
    </div>
  );
}
