import { useEffect, useState } from "react";
import { apiRequest } from "../api";
import type { Member, User } from "../types";
import AdjustmentDialog, { type AdjustmentTarget } from "../modules/wallet/AdjustmentDialog";
import WalletHistory from "../modules/wallet/WalletHistory";
import { CurrencyAmount, WalletDialog } from "../modules/wallet/WalletUI";
import RequiredMark from "../components/RequiredMark";
import type { ColleaguesWallet } from "../modules/wallet/wallet";
import { ProfileBadges } from "../modules/achievements/AchievementActivity";

type ColleagueProfile = Member & {
  avatar: string | null;
  location: string | null;
  about: string | null;
  hired_at: string | null;
  department: string | null;
  position: string | null;
};

type EditableUser = User & { can_edit: true };
type ManagedUser = EditableUser | (ColleagueProfile & { can_edit: false });

const nameOf = (user: Member) =>
  [user.last_name, user.first_name].filter(Boolean).join(" ") || user.email;

const errorMessage = (failure: unknown) =>
  failure instanceof Error ? failure.message : "Ошибка запроса";

function useRecord<T>(path: string | null, revision = 0) {
  const [record, setRecord] = useState<T | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const { signal } = controller;
    apiRequest<T>(path, { signal }).then((data) => {
      if (!signal.aborted) {
        setRecord(data);
        setError("");
      }
    }).catch((failure: unknown) => {
      if (!signal.aborted) setError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [path, revision]);
  return { record, error };
}

function ColleagueList({ users, onSelect, wallet, onAdjust, onCreate }: {
  users: Member[];
  onSelect: (id: number) => void;
  wallet: ColleaguesWallet | null;
  onAdjust: (target: AdjustmentTarget) => void;
  onCreate?: () => void;
}) {
  const [query, setQuery] = useState("");
  const currencies = wallet?.currencies.filter(({ archived_at }) => !archived_at) ?? [];
  const terms = query.toLocaleLowerCase("ru").trim().split(/\s+/);
  const matches = users.filter((user) => {
    const nameAndEmail = `${nameOf(user)} ${user.email}`.toLocaleLowerCase("ru");
    return terms.every((term) => nameAndEmail.includes(term));
  });

  return (
    <>
      <div className="colleague-list-toolbar">
        <input type="search" aria-label="Поиск коллег" placeholder="Поиск по имени или email"
          value={query} onChange={(event) => setQuery(event.target.value)} />
        {onCreate && <button className="primary" onClick={onCreate}>Добавить сотрудника</button>}
      </div>
      {matches.length ? (
        <ul className="colleague-rows">
          {matches.map((user) => (
            <li key={user.id} className="colleague-row">
              <button type="button" className="colleague-profile-link" onClick={() => onSelect(user.id)}>
                {"avatar" in user && typeof user.avatar === "string" && user.avatar
                  ? <img className="colleague-initial" alt="" src={user.avatar} width={32} height={32} />
                  : <span className="colleague-initial" aria-hidden="true">{nameOf(user).slice(0, 1).toLocaleUpperCase("ru")}</span>}
                <span>
                  <strong>{nameOf(user)}</strong>
                  {nameOf(user) !== user.email && <small>{user.email}</small>}
                  {"is_active" in user && !user.is_active && <small>Неактивен</small>}
                </span>
              </button>
              {wallet && currencies.length > 0 && <div className="wallet-pills">
                {currencies.map((currency) => {
                  const balance = wallet.balances[user.id]?.[currency.id] ?? "0";
                  return <CurrencyAmount key={currency.id} currency={currency} amount={balance}
                    onClick={currency.published
                      ? () => onAdjust({ userId: user.id, name: nameOf(user), currency, balance }) : undefined} />;
                })}
              </div>}
            </li>
          ))}
        </ul>
      ) : <p className="muted">{query.trim() ? "Никого не нашли." : "Список коллег пуст."}</p>}
    </>
  );
}

function ProfileDetails({ fields }: { fields: [string, string | null][] }) {
  return (
    <dl className="profile-grid">
      {fields.map(([label, value]) => (
        <div className="profile-field" key={label}>
          <dt>{label}</dt>
          <dd style={{ margin: 0 }}>{value || "-"}</dd>
        </div>
      ))}
    </dl>
  );
}

function ReadOnlyProfile({ id, achievementsRevision }: { id: number; achievementsRevision?: number }) {
  const { record: profile, error } = useRecord<ColleagueProfile>(`/api/users/directory/${id}`);
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!profile) return <p className="muted" role="status">Загрузка профиля…</p>;
  return <ColleagueProfileDetails profile={profile} achievementsRevision={achievementsRevision} />;
}

function ColleagueProfileDetails({ profile, achievementsRevision }: { profile: ColleagueProfile; achievementsRevision?: number }) {
  return (
    <>
      {profile.avatar && <img className="colleague-avatar" src={profile.avatar} alt="" width="80" height="80" />}
      <h2>{nameOf(profile)}</h2>
      {achievementsRevision !== undefined && <ProfileBadges userId={profile.id} revision={achievementsRevision} />}
      <ProfileDetails fields={[
        ["Email", profile.email],
        ["Город", profile.location],
        ["Отдел", profile.department],
        ["Должность", profile.position],
        ["В компании с", profile.hired_at],
        ["О себе", profile.about],
      ]} />
    </>
  );
}

const EMPTY_FIELDS = {
  last_name: "",
  first_name: "",
  phone: "",
  location: "",
  birthday: "",
  hired_at: "",
  about: "",
};

const PROFILE_FIELDS: { key: keyof typeof EMPTY_FIELDS; label: string; type?: string }[] = [
  { key: "last_name", label: "Фамилия" },
  { key: "first_name", label: "Имя" },
  { key: "phone", label: "Телефон", type: "tel" },
  { key: "location", label: "Город" },
  { key: "birthday", label: "Дата рождения", type: "date" },
  { key: "hired_at", label: "Дата приёма", type: "date" },
  { key: "about", label: "О себе" },
];

function AccountFields({ fields, onChange, requireName = false }: {
  fields: typeof EMPTY_FIELDS;
  onChange: (field: keyof typeof EMPTY_FIELDS, value: string) => void;
  requireName?: boolean;
}) {
  return PROFILE_FIELDS.map(({ key, label, type }) => {
    const required = requireName && (key === "first_name" || key === "last_name");
    return (
      <label key={key} className={key === "about" ? "profile-field profile-field-wide" : "profile-field"}>
        <span>{label}{required && <RequiredMark />}</span>
        {key === "about" ? (
          <textarea value={fields[key]} onChange={(event) => onChange(key, event.target.value)} />
        ) : <input type={type ?? "text"} value={fields[key]} required={required}
          onChange={(event) => onChange(key, event.target.value)} />}
      </label>
    );
  });
}

function accountPayload(fields: typeof EMPTY_FIELDS) {
  return {
    ...fields,
    phone: fields.phone || null,
    location: fields.location || null,
    birthday: fields.birthday || null,
    hired_at: fields.hired_at || null,
    about: fields.about || null,
  };
}

function accountFields(user: User) {
  return {
    last_name: user.last_name ?? "",
    first_name: user.first_name ?? "",
    phone: user.phone ?? "",
    location: user.location ?? "",
    birthday: user.birthday ?? "",
    hired_at: user.hired_at ?? "",
    about: user.about ?? "",
  };
}

function CreateAccount({ onCreated, onClose }: { onCreated: (user: User) => void; onClose: () => void }) {
  const [fields, setFields] = useState(EMPTY_FIELDS);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function create() {
    setError("");
    setBusy(true);
    try {
      const created = await apiRequest<User>("/api/users", {
        method: "POST",
        body: JSON.stringify({ ...accountPayload(fields), email, password }),
      });
      onCreated(created);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <WalletDialog title="Добавить сотрудника" onClose={onClose} busy={busy}>
    <form className="profile-grid" onSubmit={(event) => { event.preventDefault(); void create(); }}>
      <label className="profile-field">
        <span>Email<RequiredMark /></span>
        <input required type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
      </label>
      <label className="profile-field">
        <span>Пароль<RequiredMark /></span>
        <input required type="password" autoComplete="new-password" minLength={8} placeholder="Не менее 8 символов"
          value={password} onChange={(event) => setPassword(event.target.value)} />
      </label>
      <AccountFields fields={fields} requireName onChange={(field, value) => setFields((current) => ({ ...current, [field]: value }))} />
      <button className="primary" disabled={busy || !fields.first_name.trim() || !fields.last_name.trim()}>
        Создать пользователя
      </button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
    </WalletDialog>
  );
}

function AccountEditor({ user, onUpdated }: { user: User; onUpdated: (user: User) => void }) {
  const [fields, setFields] = useState(() => accountFields(user));
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const original = accountFields(user);
  const changes = Object.fromEntries(PROFILE_FIELDS
    .filter(({ key }) => fields[key] !== original[key])
    .map(({ key }) => [key, fields[key] || null]));

  async function save(changePassword: boolean) {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      if (changePassword) {
        await apiRequest(`/api/users/${user.id}/password`, {
          method: "PUT", body: JSON.stringify({ password }),
        });
        setPassword("");
        setMessage("Пароль обновлён.");
      } else {
        const updated = await apiRequest<User>(`/api/users/${user.id}`, {
          method: "PATCH", body: JSON.stringify(changes),
        });
        onUpdated(updated);
        setMessage("Данные сотрудника сохранены.");
      }
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form className="profile-grid" onSubmit={(event) => { event.preventDefault(); void save(false); }}>
        <AccountFields fields={fields} onChange={(field, value) => setFields((current) => ({ ...current, [field]: value }))} />
        <button className="primary" disabled={busy || Object.keys(changes).length === 0}>Сохранить данные</button>
      </form>
      <form className="form-grid" onSubmit={(event) => { event.preventDefault(); void save(true); }}>
        <label className="field">
          <span>Новый пароль<RequiredMark /></span>
          <input required type="password" autoComplete="new-password" minLength={8} placeholder="Не менее 8 символов"
            value={password} onChange={(event) => setPassword(event.target.value)} />
        </label>
        <button className="primary" disabled={busy}>Сбросить пароль</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </>
  );
}

function ManagedProfile({ id, onUpdated, achievementsRevision }: {
  id: number; onUpdated: (user: User) => void; achievementsRevision?: number;
}) {
  const { record: user, error } = useRecord<ManagedUser>(`/api/users/${id}`);
  const [updated, setUpdated] = useState<User | null>(null);
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!user) return <p className="muted" role="status">Загрузка профиля…</p>;
  if (!user.can_edit) return <ColleagueProfileDetails profile={user} achievementsRevision={achievementsRevision} />;

  return (
    <>
      {achievementsRevision !== undefined && (updated ?? user).avatar &&
        <img className="colleague-avatar" src={(updated ?? user).avatar ?? undefined} alt="" width="80" height="80" />}
      <h2>{nameOf(updated ?? user)}</h2>
      {achievementsRevision !== undefined && <ProfileBadges userId={user.id} revision={achievementsRevision} />}
      <p>{user.email}</p>
      <AccountEditor user={updated ?? user} onUpdated={(account) => { setUpdated(account); onUpdated(account); }} />
    </>
  );
}

export default function UsersPage({ canManageUsers, canManageWallet, walletRevision, onWalletChanged, achievementsRevision }: {
  canManageUsers: boolean;
  canManageWallet: boolean;
  walletRevision: number;
  onWalletChanged: () => void;
  achievementsRevision?: number;
}) {
  const { record: users, error } = useRecord<Member[]>(canManageUsers ? "/api/users" : "/api/users/directory");
  const { record: wallet, error: walletFailure } = useRecord<ColleaguesWallet>(
    canManageWallet ? "/api/wallet/colleagues" : null, walletRevision,
  );
  const [selected, setSelected] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [adjustment, setAdjustment] = useState<AdjustmentTarget | null>(null);
  const [savedUsers, setSavedUsers] = useState<Record<number, User>>({});

  function trackUser(user: User) {
    setSavedUsers((current) => ({ ...current, [user.id]: user }));
  }

  const saved = Object.values(savedUsers);
  const original = (users ?? []).filter(({ id }) => !(id in savedUsers));
  const colleagues = [...original, ...saved].sort((a, b) => nameOf(a).localeCompare(nameOf(b), "ru"));
  const selectedUser = colleagues.find(({ id }) => id === selected);

  return (
    <div className="colleagues-directory">
      <div className="card" hidden={selected !== null}>
        {canManageWallet && walletFailure && <p className="error" role="alert">{walletFailure}</p>}
        {error ? <p className="error" role="alert">{error}</p> : users === null ? (
          <p className="muted" role="status">Загрузка коллег…</p>
        ) : <ColleagueList users={colleagues} wallet={canManageWallet ? wallet : null} onSelect={setSelected}
          onAdjust={setAdjustment} onCreate={canManageUsers ? () => setCreating(true) : undefined} />}
      </div>
      {selected !== null && <>
        <button className="colleagues-back" onClick={() => setSelected(null)}>← К списку коллег</button>
        <div className="card">
          {canManageUsers ? <ManagedProfile key={selected} id={selected} onUpdated={trackUser} achievementsRevision={achievementsRevision} />
            : <ReadOnlyProfile key={selected} id={selected} achievementsRevision={achievementsRevision} />}
        </div>
        {canManageWallet && <WalletHistory key={`${selected}-${walletRevision}`}
          path={`/api/wallet/colleagues/${selected}/history`}
          onReverse={selectedUser ? (reversal, currency) => setAdjustment({
            userId: selected, name: nameOf(selectedUser), reversal, currency,
          }) : undefined} />}
      </>}
      {creating && canManageUsers && <CreateAccount onClose={() => setCreating(false)} onCreated={(user) => {
        trackUser(user);
        setSelected(user.id);
        setCreating(false);
      }} />}
      {adjustment && canManageWallet && <AdjustmentDialog target={adjustment} onClose={() => setAdjustment(null)} onSaved={() => {
        setAdjustment(null);
        onWalletChanged();
      }} />}
    </div>
  );
}
