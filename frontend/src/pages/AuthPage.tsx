import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { ApiError, apiRequest } from "../api";
import RequiredMark from "../components/RequiredMark";
import kingstoreLogo from "../assets/kingstore-logo.png";
import "./auth.css";

interface AuthPageProps {
  onLogin: (email: string, password: string, remember: boolean) => Promise<void>;
  sessionError: string | null;
  resetToken: string | null;
  onLeaveReset: (changed: boolean) => Promise<void>;
}

export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth-page">
      <header className="auth-header">
        <img src={kingstoreLogo} alt="KINGSTORE" width="216" height="72" />
      </header>
      <main className="auth-card">{children}</main>
    </div>
  );
}

function PasswordField({ newPassword }: { newPassword: boolean }) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="auth-field">
      <label htmlFor="auth-password">{newPassword ? "Новый пароль" : "Пароль"}<RequiredMark /></label>
      <div className="auth-password">
        <input
          id="auth-password"
          name="password"
          type={visible ? "text" : "password"}
          autoComplete={newPassword ? "new-password" : "current-password"}
          minLength={8}
          maxLength={newPassword ? 72 : undefined}
          aria-describedby={newPassword ? "auth-password-hint" : undefined}
          required
        />
        <button
          className="auth-password-toggle"
          type="button"
          aria-label={visible ? "Скрыть пароль" : "Показать пароль"}
          onClick={() => setVisible(!visible)}
        >
          <span className="auth-eye" aria-hidden="true" />
        </button>
      </div>
      {newPassword && <p className="auth-hint" id="auth-password-hint">Минимум 8 символов</p>}
    </div>
  );
}

export default function AuthPage({ onLogin, sessionError, resetToken, onLeaveReset }: AuthPageProps) {
  const [email, setEmail] = useState("");
  const [requestingReset, setRequestingReset] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(resetToken === null ? sessionError : null);
  const [notice, setNotice] = useState<string | null>(null);

  const mode = resetToken !== null ? "reset" : requestingReset ? "request" : "login";
  const title = {
    login: "Авторизация",
    request: "Восстановление пароля",
    reset: "Новый пароль",
  }[mode];
  const submitLabel = {
    login: "Войти",
    request: "Отправить ссылку",
    reset: "Сохранить пароль",
  }[mode];

  function showResetRequest(show: boolean) {
    setRequestingReset(show);
    setError(null);
    setNotice(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const address = String(form.get("email") ?? "").trim().toLowerCase();
    const password = String(form.get("password") ?? "");
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (resetToken !== null) {
        if (new TextEncoder().encode(password).length > 72) {
          setError("Выберите более короткий пароль. Предел - 72 байта.");
          return;
        }
        await apiRequest("/api/auth/reset-password", {
          method: "POST",
          body: JSON.stringify({ token: resetToken, new_password: password }),
        });
        setRequestingReset(false);
        await onLeaveReset(true);
        setNotice("Пароль изменён. Войдите с новым паролем.");
      } else if (requestingReset) {
        await apiRequest("/api/auth/forgot-password", {
          method: "POST",
          body: JSON.stringify({ email: address }),
        });
        setNotice("Если почта привязана к активной учётной записи, на неё придёт ссылка. Проверьте также папку «Спам».");
      } else {
        await onLogin(address, password, form.has("remember"));
      }
    } catch (e) {
      if (mode === "login" && e instanceof ApiError && e.status === 401) {
        setError("Проверьте почту и пароль.");
      } else if (mode === "login" && e instanceof ApiError && e.status === 403) {
        setError("Учётная запись неактивна. Обратитесь к администратору.");
      } else if (mode === "reset" && e instanceof ApiError && e.status === 400) {
        setError(e.message);
      } else if (mode === "reset" && e instanceof ApiError && e.status === 422) {
        setError("Проверьте ссылку и требования к паролю.");
      } else {
        setError(e instanceof ApiError && e.status === 503
          ? e.message
          : "Не удалось выполнить запрос. Попробуйте ещё раз.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <h1>{title}</h1>
      <form className="auth-form" onSubmit={submit} key={resetToken ?? mode}>
        {mode !== "reset" && (
          <div className="auth-field">
            {mode === "request" && (
              <p className="auth-description">Укажите почту, которая записана в вашей карточке сотрудника.</p>
            )}
            <label htmlFor="auth-email">Почта<RequiredMark /></label>
            <input
              id="auth-email"
              name="email"
              type="email"
              autoComplete={mode === "login" ? "username" : "email"}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </div>
        )}
        {mode !== "request" && <PasswordField newPassword={mode === "reset"} />}
        {mode === "login" && (
          <>
            <div className="auth-options">
              <button type="button" className="auth-link" onClick={() => showResetRequest(true)} disabled={busy}>
                Забыли пароль?
              </button>
              <label className="auth-remember" title="Оставаться в системе на этом компьютере до 30 дней">
                Запомнить меня
                <input name="remember" type="checkbox" disabled={busy} />
              </label>
            </div>
            <p className="auth-welcome">Вы входите на территорию геймификации</p>
          </>
        )}
        {error && <p className="auth-error" role="alert">{error}</p>}
        {notice && <p className="auth-notice" role="status">{notice}</p>}
        <button className="primary auth-submit" disabled={busy}>
          {busy ? "Подождите…" : submitLabel}
        </button>
        {mode !== "login" && (
          <button
            className="auth-link auth-back"
            type="button"
            disabled={busy}
            onClick={() => {
              showResetRequest(false);
              if (mode === "reset") void onLeaveReset(false);
            }}
          >
            Вернуться ко входу
          </button>
        )}
      </form>
    </AuthLayout>
  );
}
