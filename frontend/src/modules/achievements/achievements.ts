import type { Subject, SubjectOptions } from "../../components/SubjectPicker";
import type { CurrencyOption } from "../wallet/wallet";

export const PATH = "/api/achievements";
export const RULES = {
  birthday: "В день рождения пользователя",
  hired_month: "Месяц в компании",
  hired_year: "Год в компании",
  quest_completed: "Когда квест пройден",
  quest_created: "Когда квест создан",
  task_completed: "Когда задание выполнено",
  task_created: "Когда задание создано",
};

export type Rule = keyof typeof RULES;
export type Visibility = "all" | "list" | "hidden";
export type Audience = Record<Subject, number[]>;
export type Card = {
  id: number;
  title: string;
  description: string;
  hint: string;
  count: number;
  received_at: string | null;
  image_version: number;
};
export type Definition = Card & {
  comment: string;
  visibility: Visibility;
  repeatable: boolean;
  rule: Rule | null;
  currency_id: number | null;
  amount: string | null;
  archived: boolean;
  version: number;
  subjects: Audience;
};
export type Page<T> = { items: T[]; next: number | null };
export type Catalog = Page<Card> & { total: number; earned: number };
export type Options = {
  subjects: SubjectOptions;
  currencies: Record<string, string>;
  currency_options?: CurrencyOption[];
};
export type Holder = { id: number; name: string; user_id: number; received_at: string };
export type Notification = { id: number; card: Card; text: string; comment: string; wallet_reward: boolean };
export type Statistics = { id: number; title: string; grants: number; holders: number };

export function emptyAudience(): Audience {
  return { users: [], departments: [], positions: [], groups: [] };
}

export function listPath(path: string, search: string, before?: number, extra?: Record<string, string>) {
  const params = new URLSearchParams(extra);
  if (search.trim()) params.set("q", search.trim());
  if (before) params.set("before", String(before));
  return `${path}?${params}`;
}

export function displayDate(value: string) {
  return new Date(value).toLocaleDateString("ru-RU");
}
