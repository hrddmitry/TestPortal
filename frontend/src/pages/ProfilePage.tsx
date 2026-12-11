import RequiredMark from "../components/RequiredMark";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError, apiRequest } from "../api";
import type { Profile } from "../types";
import { ProfileBadges } from "../modules/achievements/AchievementActivity";
import ImageCropDialog from "../components/ImageCropDialog";
import type { ImageCrop } from "../components/image-crop";
import { AVATAR_ACCEPT, decodeAvatar, prepareAvatar } from "./profile-avatar";
import "./profile-page.css";

const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeZone: "UTC" });
const displayDate = (date: string | null) => date ? dateFormat.format(new Date(date)) : null;
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Ошибка запроса";

export default function ProfilePage({ profile, onUpdated, achievementsRevision }: {
  profile: Profile;
  onUpdated: (profile: Profile) => void;
  achievementsRevision?: number;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const pendingImage = useRef<AbortController | null>(null);
  const [editing, setEditing] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [avatarImage, setAvatarImage] = useState<ImageBitmap | null>(null);
  const [failedAvatar, setFailedAvatar] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const name = [profile.last_name, profile.first_name].filter(Boolean).join(" ") || profile.email;
  const initials = ([profile.last_name, profile.first_name].map((part) => part?.trim()[0]).join("")
    || profile.email.slice(0, 1)).toLocaleUpperCase("ru");
  const permissionNames = profile.permission_names.filter((label) => !profile.permissions.includes(label));
  const avatarAction = profile.avatar ? "Изменить аватар" : "Загрузить аватар";

  useEffect(() => () => pendingImage.current?.abort(), []);
  useEffect(() => () => avatarImage?.close(), [avatarImage]);

  async function openCrop(file: File) {
    pendingImage.current?.abort();
    const request = new AbortController();
    pendingImage.current = request;
    setPreparing(true);
    setError("");
    setInfo("");
    try {
      const image = await decodeAvatar(file);
      if (request.signal.aborted) {
        image.close();
        return;
      }
      setAvatarImage(image);
    } catch (failure) {
      if (!request.signal.aborted) setError(errorMessage(failure));
    } finally {
      if (!request.signal.aborted) setPreparing(false);
    }
  }

  async function uploadAvatar(image: ImageBitmap, crop: ImageCrop, background: string) {
    try {
      const avatar = await prepareAvatar(image, crop, background);
      const updated = await apiRequest<Profile>("/api/auth/me/avatar", {
        method: "PUT",
        headers: { "Content-Type": avatar.type },
        body: avatar,
      });
      setFailedAvatar(null);
      onUpdated(updated);
      setInfo("Аватар сохранён.");
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 404) {
        throw new Error("На этой версии портала загрузка аватара пока недоступна.");
      }
      throw failure;
    }
  }

  return (
    <article className="card profile-card">
      <div className="profile-identity">
        <input
          ref={fileInput}
          type="file"
          accept={AVATAR_ACCEPT}
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void openCrop(file);
          }}
        />
        <button
          type="button"
          className="profile-avatar"
          aria-label={avatarAction}
          title={avatarAction}
          disabled={preparing}
          onClick={() => fileInput.current?.click()}
        >
          {profile.avatar && profile.avatar !== failedAvatar
            ? <img src={profile.avatar} alt="" onError={() => setFailedAvatar(profile.avatar)} />
            : <span className="profile-avatar-initials" aria-hidden="true">{initials}</span>}
          <span className="profile-avatar-pencil" aria-hidden="true"><EditIcon /></span>
        </button>
        {!profile.avatar && <span className="profile-avatar-hint muted">Загрузить аватар</span>}
        <h2>{name}</h2>
        {achievementsRevision !== undefined && <ProfileBadges userId={profile.id} revision={achievementsRevision} />}
        {(info || preparing) && <p className="muted" role="status">{preparing ? "Подготовка фото…" : info}</p>}
        {error && <p className="error" role="alert">{error}</p>}
      </div>

      <div className="profile-details">
        <section>
          <div className="profile-section-heading">
            <h3>Общая информация</h3>
            <button type="button" className="profile-edit" disabled={preparing} onClick={() => {
              setInfo("");
              setError("");
              setEditing(true);
            }}>
              <EditIcon /> Редактировать
            </button>
          </div>
          <dl className="profile-data">
            <ProfileDatum label="Email" value={profile.email} />
            <ProfileDatum label="Телефон" value={profile.phone} />
            <ProfileDatum label="День рождения" value={displayDate(profile.birthday)} />
            <ProfileDatum label="Местоположение" value={profile.location} />
          </dl>
        </section>

        <section>
          <h3>Рабочая информация</h3>
          <dl className="profile-data">
            <ProfileDatum label="В компании с" value={displayDate(profile.hired_at)} />
            <ProfileDatum label="Отдел" value={profile.department} />
            <ProfileDatum label="Должность" value={profile.position} />
            <ProfileDatum label="Группы" value={profile.groups.join(", ")} />
            {permissionNames.length > 0 && <ProfileDatum label="Права" value={permissionNames.join(", ")} />}
          </dl>
        </section>

        {profile.about && <section>
          <h3>О себе</h3>
          <p className="profile-about">{profile.about}</p>
        </section>}
      </div>

      {editing && <ProfileEditDialog
        profile={profile}
        onClose={() => setEditing(false)}
        onSave={(updated) => {
          onUpdated(updated);
          setInfo("Профиль сохранён.");
          setEditing(false);
        }}
      />}
      {avatarImage && <ImageCropDialog
        image={avatarImage}
        onClose={() => setAvatarImage(null)}
        onSave={(crop, background) => uploadAvatar(avatarImage, crop, background)}
      />}
    </article>
  );
}

function EditIcon() {
  return (
    <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="m14 5 5 5M4 20l5-1L20 8a2 2 0 0 0-5-5L4 14z" />
    </svg>
  );
}

function ProfileDatum({ label, value }: { label: string; value: string | null }) {
  return <div><dt>{label}</dt><dd>{value || "-"}</dd></div>;
}

function ProfileEditDialog({ profile, onClose, onSave }: {
  profile: Profile;
  onClose: () => void;
  onSave: (profile: Profile) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setInfo("");
    try {
      await action();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = Object.fromEntries([...new FormData(event.currentTarget)].map(([key, value]) => [
      key, String(value).trim() || null,
    ]));
    void run(async () => {
      const updated = await apiRequest<Profile>("/api/auth/me", { method: "PATCH", body: JSON.stringify(body) });
      dialog.current?.close();
      onSave(updated);
    });
  }

  function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = Object.fromEntries(new FormData(form));
    void run(async () => {
      await apiRequest("/api/auth/me/password", { method: "PUT", body: JSON.stringify(body) });
      form.reset();
      setInfo("Пароль изменён.");
    });
  }

  return (
    <dialog
      className="profile-dialog"
      aria-labelledby="profile-edit-title"
      ref={dialog}
      onClose={onClose}
      onCancel={(event) => { if (busy) event.preventDefault(); }}
    >
      <div className="profile-dialog-heading">
        <h2 id="profile-edit-title">Редактирование профиля</h2>
        <button type="button" disabled={busy} onClick={() => dialog.current?.close()}>Закрыть</button>
      </div>

      {error && <p className="error" role="alert">{error}</p>}
      {info && <p className="muted" role="status">{info}</p>}
      <form onSubmit={saveProfile}>
        <fieldset className="profile-edit-fields" disabled={busy}>
          <label className="field"><span>Имя</span><input name="first_name" autoComplete="given-name" maxLength={100} defaultValue={profile.first_name ?? ""} /></label>
          <label className="field"><span>Фамилия</span><input name="last_name" autoComplete="family-name" maxLength={100} defaultValue={profile.last_name ?? ""} /></label>
          <label className="field"><span>Телефон</span><input name="phone" type="tel" autoComplete="tel" maxLength={50} defaultValue={profile.phone ?? ""} /></label>
          <label className="field"><span>Местоположение</span><input name="location" maxLength={255} defaultValue={profile.location ?? ""} /></label>
          <label className="field"><span>День рождения</span><input name="birthday" type="date" autoComplete="bday" defaultValue={profile.birthday ?? ""} /></label>
          <label className="field profile-edit-wide"><span>О себе</span><textarea name="about" rows={4} defaultValue={profile.about ?? ""} /></label>
          <div className="profile-edit-wide"><button className="primary">Сохранить профиль</button></div>
        </fieldset>
      </form>

      <form className="profile-password" onSubmit={changePassword}>
        <h3>Смена пароля</h3>
        <fieldset className="profile-edit-fields" disabled={busy}>
          <label className="field"><span>Текущий пароль<RequiredMark /></span><input name="current_password" type="password" autoComplete="current-password" required /></label>
          <label className="field"><span>Новый пароль<RequiredMark /></span><input name="new_password" type="password" autoComplete="new-password" minLength={8} required /></label>
          <div className="profile-edit-wide"><button>Сменить пароль</button></div>
        </fieldset>
      </form>
    </dialog>
  );
}
