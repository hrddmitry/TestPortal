export interface CurrencyForm {
  name: string;
  description: string;
  icon_png: string | null;
  published: boolean;
  allow_rewards: boolean;
  allow_store: boolean;
  allow_gifts: boolean;
  show_in_toolbar: boolean;
}

export interface Currency extends CurrencyForm {
  id: number;
  code: string;
  archived_at: string | null;
}

export type CurrencyOption = Pick<Currency, "id" | "name" | "icon_png">;

export interface Wallet {
  currencies: Currency[];
  balances: Record<number, string>;
}

export interface ColleaguesWallet {
  currencies: Currency[];
  balances: Record<number, Record<number, string>>;
}

export interface WalletTransaction {
  id: string;
  currency_id: number;
  amount: string;
  balance_before: string;
  balance_after: string;
  source: string;
  comment: string;
  created_at: string;
  reversal_of_id: string | null;
  reversed: boolean;
}

export const MAX_AMOUNT = 9223372036854775807n;
export const formatAmount = (value: string | bigint) => BigInt(value).toLocaleString("ru-RU");
export const walletError = (error: unknown) =>
  error instanceof Error ? error.message : "Не удалось выполнить операцию.";
