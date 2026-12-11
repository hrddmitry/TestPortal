import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiRequest } from "../../api";
import ImageCropDialog from "../../components/ImageCropDialog";
import RequiredMark from "../../components/RequiredMark";
import { decodePhoto, encodePhoto, PHOTO_ACCEPT, prepareSquarePhoto } from "../../components/photo-upload";
import SubjectPicker from "../../components/SubjectPicker";
import type { Subject } from "../../components/SubjectPicker";
import { useApiResource } from "../../components/useApiResource";
import CurrencySelect from "../wallet/CurrencySelect";
import { CurrencyIcon } from "../wallet/WalletUI";
import type { CurrencyOption } from "../wallet/wallet";
import AchievementHolders from "./AchievementHolders";
import { BadgeImage, Dialog } from "./AchievementUI";
import { PATH, RULES, emptyAudience } from "./achievements";
import type { Definition, Options, Rule, Visibility } from "./achievements";

type Tab = "definition" | "users" | "visibility";
const VISIBILITY: Record<Visibility, string> = { all: "Видно всем", list: "Видно списку", hidden: "Скрытое" };
const VISIBILITY_HELP: Record<Visibility, string> = {
  all: "Достижение видно всем в каталоге.",
  list: "Достижение видно выбранным сотрудникам и текущим участникам выбранных отделов, групп и должностей.",
  hidden: "В каталоге скрыто. Полученная награда отображается в профиле сотрудника.",
};

function RewardDialog({ currencies, currency, amount, onClose, onSave }: {
  currencies: CurrencyOption[]; currency: number | null; amount: string; onClose: () => void;
  onSave: (currency: number | null, amount: string) => void;
}) {
  const [picked, setPicked] = useState(currency);
  const [value, setValue] = useState(amount);
  const currencyField = useId();
  const available = currencies.some(({ id }) => id === picked);
  const valid = !picked || (/^[1-9][0-9]{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n);
  return <Dialog label="Награды" onClose={onClose}>
    <h2>Награды</h2>
    <form onSubmit={(event) => {
      event.preventDefault();
      if (valid) onSave(picked, picked ? value : "");
    }}>
      <div className="field">
        <label htmlFor={currencyField}>Валюта</label>
        <CurrencySelect id={currencyField} options={currencies} value={picked} onChange={setPicked}
          emptyLabel="Без валютной награды" unavailableLabel="Награда недоступна" />
      </div>
      {available && <label className="field"><span className="field-title">Сумма<RequiredMark /></span>
        <input value={value} required inputMode="numeric" maxLength={19} onChange={(event) => setValue(event.target.value)} />
      </label>}
      <div className="achievement-actions">
        <button type="button" onClick={onClose}>Отмена</button>
        <button className="primary" type="submit" disabled={!valid}>Применить</button>
      </div>
    </form>
  </Dialog>;
}

function RuleDialog({ rule, onClose, onSave }: { rule: Rule | ""; onClose: () => void; onSave: (rule: Rule | "") => void }) {
  const [picked, setPicked] = useState(rule);
  return <Dialog label="Автоприсвоение" onClose={onClose}>
    <h2>Автоприсвоение</h2>
    <label className="field">Автоматическое присвоение
      <select value={picked} onChange={(event) => setPicked(event.target.value as Rule | "")}>
        <option value="">Отключено</option>
        {Object.entries(RULES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
    {picked.startsWith("quest_") && <p className="muted">Правило начнёт работать после подключения модуля «Квесты».</p>}
    <div className="achievement-actions">
      <button type="button" onClick={onClose}>Отмена</button>
      <button className="primary" type="button" onClick={() => onSave(picked)}>Применить</button>
    </div>
  </Dialog>;
}

function DefinitionForm({ item, options, onClose, onSaved, onChanged }: {
  item?: Definition; options: Options; onClose: () => void; onSaved: () => void; onChanged: () => void;
}) {
  const [key] = useState(() => crypto.randomUUID());
  const [tab, setTab] = useState<Tab>("definition");
  const [title, setTitle] = useState(item?.title ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [hint, setHint] = useState(item?.hint ?? "");
  const [comment, setComment] = useState(item?.comment ?? "");
  const [visibility, setVisibility] = useState<Visibility>(item?.visibility ?? "all");
  const [repeatable, setRepeatable] = useState(item?.repeatable ?? false);
  const [rule, setRule] = useState<Rule | "">(item?.rule ?? "");
  const [ruleOpen, setRuleOpen] = useState(false);
  const [currency, setCurrency] = useState(item?.currency_id ?? null);
  const [amount, setAmount] = useState(item?.amount ?? "");
  const currencies = options.currency_options ?? Object.entries(options.currencies).map(([id, name]) => ({
    id: Number(id), name, icon_png: null,
  }));
  const selectedCurrency = currencies.find(({ id }) => id === currency);
  const [rewardOpen, setRewardOpen] = useState(false);
  const [subjects, setSubjects] = useState(item?.subjects ?? emptyAudience());
  const [subject, setSubject] = useState<Subject>("users");
  const [opening, setOpening] = useState(false);
  const [bitmap, setBitmap] = useState<ImageBitmap>();
  const [image, setImage] = useState<{ file: Blob; encoded: string }>();
  const [busy, setBusy] = useState(false);
  const [archive, setArchive] = useState(false);
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => () => bitmap?.close(), [bitmap]);
  const valid = title.trim() && description.trim() && (image || item);
  const disabled = busy || opening || bitmap !== undefined;

  async function pick(file?: File) {
    if (!file || disabled) return;
    setOpening(true);
    setError(undefined);
    try {
      const decoded = await decodePhoto(file);
      if (mounted.current) setBitmap(decoded);
      else decoded.close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Не удалось открыть изображение.");
    } finally {
      setOpening(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!valid || disabled) return;
    setBusy(true);
    setError(undefined);
    try {
      await apiRequest(item ? `${PATH}/manage/${item.id}` : `${PATH}/manage`, {
        method: item ? "PUT" : "POST", headers: item ? undefined : { "Idempotency-Key": key },
        body: JSON.stringify({
          title, description, hint, comment, visibility, repeatable, subjects, rule: rule || null,
          currency_id: currency, amount: amount || null,
          image: image?.encoded, version: item?.version,
        }),
      });
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Не удалось сохранить достижение.");
    } finally {
      setBusy(false);
    }
  }

  async function changeArchive() {
    if (!item || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await apiRequest(`${PATH}/manage/${item.id}/archive`, {
        method: "PUT", body: JSON.stringify({ version: item.version, archived: !item.archived }),
      });
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Не удалось изменить архив.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button type="button" className="achievement-back" onClick={onClose} disabled={disabled}>← К списку достижений</button>
    <form onSubmit={(event) => void save(event)}>
      <header className="achievement-editor-header">
        <h2>{title || "Новое достижение"}</h2>
        <div className="achievement-actions">
          {item && <button type="button" disabled={disabled} onClick={() => { setError(undefined); setArchive(true); }}>
            {item.archived ? "Восстановить" : "В архив"}
          </button>}
          <button type="submit" className="primary" disabled={!valid || disabled}>Сохранить</button>
        </div>
      </header>
      <nav className="achievement-tabs" aria-label="Настройки достижения">
        <button type="button" aria-current={tab === "definition" ? "page" : undefined} onClick={() => setTab("definition")}>Форма</button>
        {item && <button type="button" aria-current={tab === "users" ? "page" : undefined} onClick={() => setTab("users")}>Пользователи</button>}
        {visibility === "list" && <button type="button" aria-current={tab === "visibility" ? "page" : undefined}
          onClick={() => setTab("visibility")}>Настройки видимости</button>}
      </nav>
      {error && !archive && <p className="error" role="alert">{error}</p>}
      {tab === "definition" && <fieldset className="achievement-fields" disabled={busy}>
        <div className="achievement-editor-grid">
          <div className="field">
            <label htmlFor="achievement-photo">Изображение<RequiredMark /></label>
            <input id="achievement-photo" ref={input} hidden type="file" accept={PHOTO_ACCEPT} onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              void pick(file);
            }} />
            <button type="button" className="achievement-upload" disabled={disabled} onClick={() => input.current?.click()}
              onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
                event.preventDefault();
                void pick(event.dataTransfer.files[0]);
              }}>
              {(item || image) && <BadgeImage card={item} file={image?.file} />}
              <span>{opening ? "Подготовка фото…" : item || image ? "Заменить изображение" : "Перетащите файл или выберите изображение"}</span>
              <small>JPEG, GIF, PNG, WebP до 50 МБ</small>
            </button>
          </div>
          <div>
            <label className="field"><span className="field-title">Название<RequiredMark /></span>
              <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} required /></label>
            <label className="field"><span className="field-title">Описание<RequiredMark /></span>
              <textarea rows={4} value={description} onChange={(event) => setDescription(event.target.value)}
              maxLength={2000} required /></label>
          </div>
        </div>
        <h3>Показ и выдача</h3>
        <div className="achievement-rules">
          <div><span><strong>Видимость</strong><small>{VISIBILITY_HELP[visibility]}</small></span>
            <div className="achievement-switch" aria-label="Видимость">
              {(Object.entries(VISIBILITY) as [Visibility, string][]).map(([value, label]) => <button key={value} type="button"
                aria-pressed={visibility === value} onClick={() => setVisibility(value)}>{label}</button>)}
            </div>
          </div>
          <div><span><strong>Повторная выдача</strong><small>{repeatable ? "Сотрудника можно наградить несколько раз."
            : "Достижение можно присвоить сотруднику один раз."}</small></span>
            <div className="achievement-switch" aria-label="Повторная выдача">
              <button type="button" aria-pressed={!repeatable} onClick={() => setRepeatable(false)}>Одноразовое</button>
              <button type="button" aria-pressed={repeatable} onClick={() => setRepeatable(true)}>Многоразовое</button>
            </div>
          </div>
        </div>
        <div className="achievement-text-grid">
          <label className="field">Комментарий<textarea rows={3} value={comment} onChange={(event) => setComment(event.target.value)} maxLength={2000} />
            <small>Появится в уведомлении получателя.</small></label>
          <label className="field">Подсказка для достижения<textarea rows={3} value={hint} onChange={(event) => setHint(event.target.value)} maxLength={2000} />
            <small>Появится при открытии карточки.</small></label>
        </div>
        <div className="achievement-actions">
          {currency && (selectedCurrency ? <span className="achievement-reward-summary">
            {amount} · <CurrencyIcon currency={selectedCurrency} /><span>{selectedCurrency.name}</span>
          </span> : <span>Награда недоступна</span>)}
          <button type="button" onClick={() => setRewardOpen(true)}>{currency ? "Изменить награду" : "Добавить награду"}</button>
        </div>
      </fieldset>}
      {tab === "visibility" && <SubjectPicker subjects={options.subjects} subject={subject} selectedIds={subjects[subject]}
        label="Кому видно достижение" disabled={busy} onSubjectChange={setSubject} tabs
        onToggle={(id) => setSubjects((current) => ({ ...current, [subject]: current[subject].includes(id)
          ? current[subject].filter((value) => value !== id) : [...current[subject], id] }))}
        bulkSelection={{ limit: 20_000, onChange: (ids) => setSubjects((current) => ({ ...current, [subject]: ids })) }} />}
      {tab === "users" && item && <AchievementHolders definition={item} options={options} onChanged={onChanged}
        onRule={() => setRuleOpen(true)} />}
    </form>
    {bitmap && <ImageCropDialog variant="achievement" image={bitmap} onClose={() => setBitmap(undefined)}
      onSave={async (crop, background) => {
        const file = await prepareSquarePhoto(bitmap, crop, background, 500_000);
        setImage({ file, encoded: await encodePhoto(file) });
        setBitmap(undefined);
      }} />}
    {rewardOpen && <RewardDialog currency={currency} amount={amount} currencies={currencies}
      onClose={() => setRewardOpen(false)} onSave={(newCurrency, newAmount) => {
        setCurrency(newCurrency); setAmount(newAmount); setRewardOpen(false);
      }} />}
    {ruleOpen && <RuleDialog rule={rule} onClose={() => setRuleOpen(false)}
      onSave={(value) => { setRule(value); setRuleOpen(false); }} />}
    {archive && <Dialog label={item?.archived ? "Восстановить достижение" : "Архивировать достижение"}
      busy={busy} onClose={() => setArchive(false)}>
      <h2>{item?.archived ? "Восстановить достижение?" : "Переместить достижение в архив?"}</h2>
      {!item?.archived && <p>Полученные значки сохранятся в профилях.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="achievement-actions">
        <button type="button" disabled={busy} onClick={() => setArchive(false)}>Отмена</button>
        <button type="button" className="primary" disabled={busy} onClick={() => void changeArchive()}>Подтвердить</button>
      </div>
    </Dialog>}
  </>;
}

export default function AchievementEditor({ id, onClose, onSaved, onChanged }: {
  id: number | null; onClose: () => void; onSaved: () => void; onChanged: () => void;
}) {
  const [revision, setRevision] = useState(0);
  const options = useApiResource<Options>(`${PATH}/manage/options`, revision);
  const definition = useApiResource<Definition>(id ? `${PATH}/manage/${id}` : null, revision);
  const error = options.error || definition.error;
  if (error || options.loading || definition.loading || !options.data) {
    return <>
      <button className="achievement-back" onClick={onClose}>← К списку достижений</button>
      {error ? <p className="error" role="alert">{error} <button type="button"
        onClick={() => setRevision((value) => value + 1)}>Повторить</button></p> : <p role="status">Загрузка…</p>}
    </>;
  }
  return <DefinitionForm item={definition.data} options={options.data} onClose={onClose} onSaved={onSaved} onChanged={onChanged} />;
}
