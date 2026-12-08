export type ImageCrop = { x: number; y: number; size: number };

export function drawImageCrop(
  context: CanvasRenderingContext2D,
  image: ImageBitmap,
  crop: ImageCrop,
  background?: string,
) {
  const { width, height } = context.canvas;
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
  }
  const left = Math.max(0, crop.x);
  const top = Math.max(0, crop.y);
  const visibleWidth = Math.min(image.width, crop.x + crop.size) - left;
  const visibleHeight = Math.min(image.height, crop.y + crop.size) - top;
  if (visibleWidth <= 0 || visibleHeight <= 0) return;

  const scaleX = width / crop.size;
  const scaleY = height / crop.size;
  context.drawImage(
    image, left, top, visibleWidth, visibleHeight,
    (left - crop.x) * scaleX, (top - crop.y) * scaleY, visibleWidth * scaleX, visibleHeight * scaleY,
  );
}
