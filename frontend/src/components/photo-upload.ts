import { drawImageCrop } from "./image-crop";
import type { ImageCrop } from "./image-crop";

export const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif";
const MAX_SOURCE_BYTES = 50_000_000;

export async function decodePhoto(file: File): Promise<ImageBitmap> {
  if (file.size > MAX_SOURCE_BYTES) throw new Error("Выберите изображение размером до 50 МБ.");
  if (!/\.(jpe?g|png|gif|webp)$/i.test(file.name) && !/^image\/(jpeg|png|gif|webp)$/.test(file.type)) {
    throw new Error("Выберите изображение JPEG, PNG, GIF или WebP.");
  }
  return createImageBitmap(file).catch(() => { throw new Error("Не удалось открыть изображение."); });
}

export async function prepareSquarePhoto(
  image: ImageBitmap, crop: ImageCrop, background: string, maxBytes: number,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(768, Math.max(1, Math.round(crop.size)));
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Не удалось подготовить изображение.");
  drawImageCrop(context, image, crop, background);
  for (const quality of [0.86, 0.72, 0.58]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob?.type === "image/jpeg" && blob.size <= maxBytes) return blob;
  }
  throw new Error(`Не удалось уменьшить изображение до ${maxBytes / 1000} КБ.`);
}

export function encodePhoto(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(new Error("Не удалось прочитать изображение."));
    reader.readAsDataURL(blob);
  });
}
