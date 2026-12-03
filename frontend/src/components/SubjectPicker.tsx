import { useState } from "react";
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

export default function SubjectPicker({ subjects, subject, selectedIds, onSubjectChange, onToggle, disabled, label = "Кому назначить" }: {
  subjects: SubjectOptions;
  subject: Subject;
  selectedIds: number[];
  onSubjectChange: (subject: Subject) => void;
  onToggle: (id: number) => void;
  disabled?: boolean;
  label?: string;
}) {
  const [query, setQuery] = useState("");
  const selection = new Set(selectedIds);
  const searchTerms = normalized(query).split(/\s+/);
  const options = (subjects[subject] ?? []).filter(({ name }) => {
    const text = normalized(name);
    return searchTerms.every((term) => text.includes(term));
  }).sort((left, right) => Number(selection.has(right.id)) - Number(selection.has(left.id)));
  const subjectLabel = SUBJECTS.find(([key]) => key === subject)?.[2];

  return <fieldset className="assignment-targets" disabled={disabled}>
    <legend>{label}</legend>
    <select aria-label={label} value={subject} onChange={(event) => {
      setQuery("");
      onSubjectChange(event.target.value as Subject);
    }}>
      {SUBJECTS.filter(([key]) => subjects[key]).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
    </select>
    <label className="field">
      <span>Поиск</span>
      <input type="search" placeholder="По названию или имени" value={query} onChange={(event) => setQuery(event.target.value)} />
    </label>
    <span role="status">Выбрано {subjectLabel} - {selectedIds.length}</span>
    <div className="assignment-options">
      {options.map(({ id, name }) => (
        <label key={id}><input type="checkbox" checked={selection.has(id)} onChange={() => onToggle(id)} />{name}</label>
      ))}
      {!options.length && <span className="muted">{query.trim() ? "Совпадений нет." : "Список пуст."}</span>}
    </div>
  </fieldset>;
}
