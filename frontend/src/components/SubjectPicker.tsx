import { useId, useState } from "react";
import type { ReactNode } from "react";
import "./subject-picker.css";

const SUBJECTS = [
  ["departments", "Отделы", "отделов"],
  ["groups", "Группы", "групп"],
  ["positions", "Должности", "должностей"],
  ["users", "Пользователи", "пользователей"],
] as const;

export type Subject = typeof SUBJECTS[number][0];
export type SubjectOptions = Partial<Record<Subject, { id: number; name: string }[]>>;

const normalized = (value: string) => value.trim().toLocaleLowerCase("ru").replaceAll("ё", "е");

export default function SubjectPicker({
  subjects, subject, selectedIds, onSubjectChange, onToggle, bulkSelection, disabled, label = "Кому назначить",
  legendHint, tabs = false,
}: {
  subjects: SubjectOptions;
  subject: Subject;
  selectedIds: number[];
  onSubjectChange: (subject: Subject) => void;
  onToggle: (id: number) => void;
  bulkSelection?: { onChange: (ids: number[]) => void; limit: number };
  disabled?: boolean;
  label?: string;
  legendHint?: ReactNode;
  tabs?: boolean;
}) {
  const [query, setQuery] = useState("");
  const labelId = useId();
  const selection = new Set(selectedIds);
  const searchTerms = normalized(query).split(/\s+/);
  const options = (subjects[subject] ?? []).filter(({ name }) => {
    const text = normalized(name);
    return searchTerms.every((term) => text.includes(term));
  }).sort((left, right) => Number(selection.has(right.id)) - Number(selection.has(left.id)));
  const subjectLabel = SUBJECTS.find(([key]) => key === subject)?.[2];
  const visibleSelected = options.filter(({ id }) => selection.has(id)).length;
  const allSelected = options.length > 0 && visibleSelected === options.length;
  const exceedsLimit = bulkSelection !== undefined && selection.size + options.length - visibleSelected > bulkSelection.limit;
  const categories = SUBJECTS.filter(([key]) => subjects[key]);

  function choose(key: Subject) {
    setQuery("");
    onSubjectChange(key);
  }

  return <fieldset className="assignment-targets" disabled={disabled} aria-labelledby={labelId}>
    <legend><span id={labelId}>{label}</span>{legendHint}</legend>
    {tabs ? <div className="assignment-subject-tabs" aria-label={label}>
      {[...categories].sort(([first], [second]) => Number(second === "users") - Number(first === "users"))
        .map(([key, name]) => <button key={key} type="button" aria-pressed={subject === key}
          onClick={() => choose(key)}>{name}</button>)}
    </div> : <select aria-label={label} value={subject} onChange={(event) => choose(event.target.value as Subject)}>
      {categories.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
    </select>}
    <label className="field">
      <span>Поиск</span>
      <input type="search" placeholder="По названию или имени" value={query} onChange={(event) => setQuery(event.target.value)} />
    </label>
    <span role="status">Выбрано {subjectLabel} - {selectedIds.length}</span>
    {bulkSelection && <>
      <label className="assignment-select-all">
        <input type="checkbox" checked={allSelected} disabled={!options.length || (!allSelected && exceedsLimit)}
          ref={(checkbox) => { if (checkbox) checkbox.indeterminate = visibleSelected > 0 && !allSelected; }}
          onChange={(event) => {
            if (event.currentTarget.checked) {
              const next = new Set([...selectedIds, ...options.map(({ id }) => id)]);
              bulkSelection.onChange([...next]);
            } else {
              const visible = new Set(options.map(({ id }) => id));
              bulkSelection.onChange(selectedIds.filter((id) => !visible.has(id)));
            }
          }} />
        {query.trim() ? "Выбрать все найденные" : "Выбрать все"}
      </label>
      {exceedsLimit && !allSelected && <span className="muted">
        Уточните поиск. Можно выбрать до {bulkSelection.limit} пользователей.
      </span>}
    </>}
    <div className="assignment-options">
      {options.map(({ id, name }) => (
        <label key={id}><input type="checkbox" checked={selection.has(id)} onChange={() => onToggle(id)} />{name}</label>
      ))}
      {!options.length && <span className="muted">{query.trim() ? "Совпадений нет." : "Список пуст."}</span>}
    </div>
  </fieldset>;
}
