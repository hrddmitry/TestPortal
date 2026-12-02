const AVATAR_SIZE = 384;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_AVATAR_BYTES = 128 * 1024;
const AVATAR_FILE_TYPES = [
  "image/jpeg", "image/pjpeg", ".jpg", ".jpeg", ".jfif", ".pjpeg", ".pjp",
  "image/png", "image/apng", ".png", ".apng",
  "image/webp", ".webp",
  "image/gif", ".gif",
  "image/bmp", "image/x-ms-bmp", ".bmp",
  "image/avif", ".avif",
];
const AVATAR_FORMAT_HINT = "Поддерживаются JPEG (JPG, JFIF), PNG и APNG, WebP, GIF, BMP и AVIF.";

export const AVATAR_ACCEPT = AVATAR_FILE_TYPES.join(",");

export interface AvatarCrop {
  x: number;
  y: number;
  size: number;
}

export async function decodeAvatar(file: File): Promise<ImageBitmap> {
  const filename = file.name.toLowerCase();
  const supported = AVATAR_FILE_TYPES.some((type) =>
    type.startsWith(".") ? filename.endsWith(type) : file.type === type,
  );
  if (!supported) {
    throw new Error(`Этот формат не подходит для аватара. ${AVATAR_FORMAT_HINT}`);
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error("Выберите фото размером до 20 МБ.");
  }

  return createImageBitmap(file).catch(() => {
    throw new Error(`Не удалось открыть выбранное изображение. ${AVATAR_FORMAT_HINT}`);
  });
}

export async function prepareAvatar(image: ImageBitmap, crop: AvatarCrop): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = AVATAR_SIZE;
  canvas.height = AVATAR_SIZE;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Браузер не смог подготовить аватар.");
  context.fillStyle = "#2a2d3a";
  context.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
  context.drawImage(image, crop.x, crop.y, crop.size, crop.size, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
  for (const quality of [0.85, 0.65]) {
    const avatar = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (avatar?.type === "image/jpeg" && avatar.size <= MAX_AVATAR_BYTES) return avatar;
  }
  throw new Error("Браузер не смог подготовить аватар.");
}
