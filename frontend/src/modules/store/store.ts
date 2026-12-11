export const STORE_PATH = "/api/store";
export const MAX_STOCK = 2147483647;
export const MAX_IMAGE_BYTES = 500_000;

export type ImageRef = { id: number; slot: number };
export type DraftImage = { slot: number; id?: number; file?: Blob; data?: string };

export type Product = {
  id: number;
  title: string;
  description: string;
  extra_description: string;
  images: ImageRef[];
  currency_id: number;
  currency_name: string | null;
  price: string;
};
export type ManagedProduct = Product & {
  stock: number;
  published: boolean;
  version: number;
  automatic: boolean;
  achievement_id: number | null;
  purchase_notice: string;
};

export type Page<T> = { items: T[]; next: number | null };
export type OrderStatus = "new" | "processing" | "fulfilled" | "cancelled";
export type Order = {
  id: number;
  product_title: string;
  quantity: number;
  currency_name: string | null;
  unit_price: string;
  total: string;
  status: OrderStatus;
  created_at: string;
  updated_at: string;
  image_id: number | null;
  purchase_notice: string;
};

export type PendingPurchase = {
  key: string;
  product: Product;
  comment: string;
};

export function purchaseStorageKey(userId: number) {
  return `testportal_store_purchase_${userId}`;
}

export function readPendingPurchase(userId: number): PendingPurchase | null {
  try {
    const stored = sessionStorage.getItem(purchaseStorageKey(userId));
    if (!stored) return null;
    const purchase: PendingPurchase = JSON.parse(stored);
    if (typeof purchase.key === "string" && typeof purchase.comment === "string" &&
      Number.isInteger(purchase.product?.id) && Number.isInteger(purchase.product.currency_id) &&
      Array.isArray(purchase.product.images) &&
      typeof purchase.product.title === "string" && /^[0-9]{1,19}$/.test(purchase.product.price)) {
      return purchase;
    }
  } catch {
    return null;
  }
  return null;
}
