import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { drawImageCrop } from "./image-crop";
import type { ImageCrop } from "./image-crop";
import "./image-crop.css";

const STAGE_WIDTH = 800;
const STAGE_HEIGHT = 520;
const MIN_SIZE = 64;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const INITIAL_CROP_RATIO = 0.8;
const HANDLES = [
  [-1, -1], [0, -1], [1, -1], [-1, 0],
  [1, 0], [-1, 1], [0, 1], [1, 1],
] as const;

type Photo = { x: number; y: number; width: number; height: number };
type Layout = { photo: Photo; crop: ImageCrop };
type Mode = "frame" | "photo";
type Variant = "avatar" | "currency" | "cover" | "product" | "achievement";
type Handle = typeof HANDLES[number];
type Drag = {
  pointer: number;
  startX: number;
  startY: number;
  scale: number;
  initial: Layout;
  mode: Mode;
  handle?: Handle;
};

const VARIANTS = {
  avatar: {
    title: "Обрезка аватара",
    instruction: "Перетащите рамку или фото. Круг показывает, как будет выглядеть аватар.",
    preview: null,
    saveLabel: "Обрезать и сохранить",
  },
  currency: {
    title: "Обрезка иконки валюты",
    instruction: "Перетащите рамку или изображение, чтобы выбрать область иконки.",
    preview: { label: "Обрезанная иконка валюты", caption: "Предпросмотр иконки" },
    saveLabel: "Применить обрезку",
  },
  cover: {
    title: "Обрезка обложки задания",
    instruction: "Перетащите рамку или изображение, чтобы выбрать область обложки.",
    preview: { label: "Обрезанная обложка задания", caption: "Предпросмотр обложки" },
    saveLabel: "Применить обрезку",
  },
  product: {
    title: "Обрезка фото товара",
    instruction: "Перетащите рамку или фото, чтобы выбрать область изображения.",
    preview: { label: "Обрезанное фото товара", caption: "Предпросмотр фото" },
    saveLabel: "Применить обрезку",
  },
  achievement: {
    title: "Обрезка изображения достижения",
    instruction: "Перетащите рамку или фото. Круг показывает, как будет выглядеть достижение.",
    preview: { label: "Изображение достижения", caption: "Предпросмотр достижения" },
    saveLabel: "Применить обрезку",
  },
} satisfies Record<Variant, {
  title: string; instruction: string; preview: { label: string; caption: string } | null; saveLabel: string;
}>;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function fitPhoto(image: ImageBitmap): Layout {
  const scale = Math.min((STAGE_WIDTH - 48) / image.width, (STAGE_HEIGHT - 48) / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  const size = Math.min(width, height) * INITIAL_CROP_RATIO;
  return {
    photo: { x: (STAGE_WIDTH - width) / 2, y: (STAGE_HEIGHT - height) / 2, width, height },
    crop: { x: (STAGE_WIDTH - size) / 2, y: (STAGE_HEIGHT - size) / 2, size },
  };
}

function moveCrop(crop: ImageCrop, dx: number, dy: number): ImageCrop {
  return {
    ...crop,
    x: clamp(crop.x + dx, 0, STAGE_WIDTH - crop.size),
    y: clamp(crop.y + dy, 0, STAGE_HEIGHT - crop.size),
  };
}

function movePhoto(photo: Photo, dx: number, dy: number): Photo {
  const maxX = STAGE_WIDTH - photo.width;
  const maxY = STAGE_HEIGHT - photo.height;
  return {
    ...photo,
    x: clamp(photo.x + dx, Math.min(0, maxX), Math.max(0, maxX)),
    y: clamp(photo.y + dy, Math.min(0, maxY), Math.max(0, maxY)),
  };
}

function resizeCrop(crop: ImageCrop, [horizontal, vertical]: Handle | [0, 0], delta: number): ImageCrop {
  const x = crop.x + crop.size * (1 - horizontal) / 2;
  const y = crop.y + crop.size * (1 - vertical) / 2;
  const width = horizontal === 0 ? 2 * Math.min(x, STAGE_WIDTH - x) : horizontal < 0 ? x : STAGE_WIDTH - x;
  const height = vertical === 0 ? 2 * Math.min(y, STAGE_HEIGHT - y) : vertical < 0 ? y : STAGE_HEIGHT - y;
  const maxSize = Math.min(width, height);
  const size = clamp(crop.size + delta, Math.min(MIN_SIZE, maxSize, crop.size), maxSize);
  return { size, x: x - size * (1 - horizontal) / 2, y: y - size * (1 - vertical) / 2 };
}

function stageStyle(x: number, y: number, width: number, height: number) {
  return {
    left: `${x / STAGE_WIDTH * 100}%`,
    top: `${y / STAGE_HEIGHT * 100}%`,
    width: `${width / STAGE_WIDTH * 100}%`,
    height: `${height / STAGE_HEIGHT * 100}%`,
  };
}

function zoomSliderValue(zoom: number) {
  const value = zoom <= 1
    ? 50 * (zoom - MIN_ZOOM) / (1 - MIN_ZOOM)
    : 50 + 50 * (zoom - 1) / (MAX_ZOOM - 1);
  return Math.round(clamp(value, 0, 100));
}

function zoomAtSliderValue(value: number) {
  return value <= 50
    ? MIN_ZOOM + (1 - MIN_ZOOM) * value / 50
    : 1 + (MAX_ZOOM - 1) * (value - 50) / 50;
}

function frameContainsPhoto(crop: ImageCrop, photo: Photo, circular: boolean) {
  const radius = crop.size / 2;
  const centerX = crop.x + radius;
  const centerY = crop.y + radius;
  const dx = centerX - clamp(centerX, photo.x, photo.x + photo.width);
  const dy = centerY - clamp(centerY, photo.y, photo.y + photo.height);
  return circular ? Math.hypot(dx, dy) < radius : Math.max(Math.abs(dx), Math.abs(dy)) < radius;
}

export default function ImageCropDialog({ image, variant = "avatar", onClose, onSave }: {
  image: ImageBitmap;
  variant?: Variant;
  onClose: () => void;
  onSave: (crop: ImageCrop, background: string) => void | Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const cropPreview = useRef<HTMLCanvasElement>(null);
  const titleId = useId();
  const hintId = useId();
  const drag = useRef<Drag | null>(null);
  const [initial] = useState(() => fitPhoto(image));
  const [layout, setLayout] = useState(initial);
  const [mode, setMode] = useState<Mode>("frame");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { crop, photo } = layout;
  const zoom = photo.width / initial.photo.width;
  const maxFrameSize = resizeCrop(crop, [0, 0], STAGE_HEIGHT).size;
  const circle = variant === "avatar" || variant === "achievement";
  const photoInFrame = frameContainsPhoto(crop, photo, circle);
  const frameStyle = stageStyle(crop.x, crop.y, crop.size, crop.size);
  const { title, instruction, preview, saveLabel } = VARIANTS[variant];
  const sourceScale = image.width / photo.width;
  const sourceX = (crop.x - photo.x) * sourceScale;
  const sourceY = (crop.y - photo.y) * sourceScale;
  const sourceSize = crop.size * sourceScale;

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    const preview = canvas.current;
    if (preview) {
      const ratio = Math.min(1, 1600 / Math.max(image.width, image.height));
      preview.width = Math.max(1, Math.round(image.width * ratio));
      preview.height = Math.max(1, Math.round(image.height * ratio));
      preview.getContext("2d")?.drawImage(image, 0, 0, preview.width, preview.height);
    }
  }, [image]);

  useEffect(() => {
    const preview = cropPreview.current;
    const context = preview?.getContext("2d");
    if (!preview || !context) return;
    context.clearRect(0, 0, preview.width, preview.height);
    drawImageCrop(context, image, { x: sourceX, y: sourceY, size: sourceSize });
  }, [image, sourceX, sourceY, sourceSize]);

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (saving || drag.current || event.button !== 0 || !(event.target instanceof HTMLElement)) return;
    const handleIndex = event.target.closest<HTMLElement>("[data-handle]")?.dataset.handle;
    const handle = handleIndex === undefined ? undefined : HANDLES[Number(handleIndex)];
    drag.current = {
      pointer: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      scale: STAGE_WIDTH / event.currentTarget.getBoundingClientRect().width,
      initial: layout,
      mode: mode === "photo" || !event.target.closest("[data-frame]") ? "photo" : "frame",
      handle,
    };
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function updateDrag(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    const { initial, handle } = active;
    const dx = (event.clientX - active.startX) * active.scale;
    const dy = (event.clientY - active.startY) * active.scale;
    if (handle) {
      const width = dx * handle[0];
      const height = dy * handle[1];
      const delta = Math.abs(width) >= Math.abs(height) ? width : height;
      setLayout({ ...initial, crop: resizeCrop(initial.crop, handle, delta) });
    } else if (active.mode === "photo") {
      setLayout({ ...initial, photo: movePhoto(initial.photo, dx, dy) });
    } else {
      setLayout({ ...initial, crop: moveCrop(initial.crop, dx, dy) });
    }
  }

  function stopDrag(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointer === event.pointerId) drag.current = null;
  }

  function nudge(event: KeyboardEvent<HTMLDivElement>) {
    const directions: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1],
    };
    const direction = directions[event.key];
    if (!direction || saving) return;
    event.preventDefault();
    const step = event.shiftKey ? 20 : 4;
    const [dx, dy] = direction.map((value) => value * step);
    setLayout(mode === "photo"
      ? { crop, photo: movePhoto(photo, dx, dy) }
      : { photo, crop: moveCrop(crop, dx, dy) });
  }

  function changeZoom(value: number) {
    const ratio = value / zoom;
    const centerX = crop.x + crop.size / 2;
    const centerY = crop.y + crop.size / 2;
    const next = {
      x: centerX + (photo.x - centerX) * ratio,
      y: centerY + (photo.y - centerY) * ratio,
      width: photo.width * ratio,
      height: photo.height * ratio,
    };
    setLayout({ crop, photo: movePhoto(next, 0, 0) });
  }

  async function save() {
    if (saving || !photoInFrame || !stage.current) return;
    const background = getComputedStyle(stage.current).backgroundColor;
    setSaving(true);
    setError("");
    try {
      await onSave({ x: sourceX, y: sourceY, size: sourceSize }, background);
      dialog.current?.close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Не удалось сохранить изображение.");
      setSaving(false);
    }
  }

  return (
    <dialog
      className="profile-dialog image-crop-dialog"
      data-variant={variant}
      aria-labelledby={titleId}
      ref={dialog}
      onClose={onClose}
      onCancel={(event) => { if (saving) event.preventDefault(); }}
    >
      <div className="profile-dialog-heading">
        <h2 id={titleId}>{title}</h2>
        <button type="button" disabled={saving} onClick={() => dialog.current?.close()}>Отмена</button>
      </div>
      <p className="image-crop-hint" id={hintId}>
        {instruction}
      </p>
      <div
        className="image-crop-stage"
        ref={stage}
        data-mode={mode}
        style={{ aspectRatio: `${STAGE_WIDTH} / ${STAGE_HEIGHT}` }}
        tabIndex={0}
        role="group"
        aria-label={mode === "frame" ? "Двигать рамку стрелками" : "Двигать фото стрелками"}
        aria-describedby={hintId}
        onKeyDown={nudge}
        onPointerDown={startDrag}
        onPointerMove={updateDrag}
        onPointerUp={(event) => {
          updateDrag(event);
          stopDrag(event);
        }}
        onPointerCancel={stopDrag}
        onLostPointerCapture={stopDrag}
      >
        <canvas aria-hidden="true" ref={canvas} style={stageStyle(photo.x, photo.y, photo.width, photo.height)} />
        <div className="image-crop-mask" data-shape={circle ? "circle" : "square"} aria-hidden="true" style={frameStyle} />
        <div className="image-crop-frame" data-frame aria-hidden="true" style={frameStyle}>
          {HANDLES.map(([x, y], index) => (
            <span
              key={index}
              className="image-crop-handle"
              data-handle={index}
              style={{ left: `${(1 + x) * 50}%`, top: `${(1 + y) * 50}%` }}
            />
          ))}
        </div>
      </div>
      {preview && <div className="image-crop-preview">
        <canvas ref={cropPreview} width={96} height={96} role="img" aria-label={preview.label} />
        <span>{preview.caption}</span>
      </div>}
      <fieldset className="image-crop-controls" disabled={saving}>
        <div className="image-crop-mode" role="group" aria-label="Что передвигать">
          <button type="button" aria-pressed={mode === "frame"} onClick={() => setMode("frame")}>Двигать рамку</button>
          <button type="button" aria-pressed={mode === "photo"} onClick={() => setMode("photo")}>Двигать фото</button>
        </div>
        <label>
          Размер рамки
          <input type="range" min={Math.min(MIN_SIZE, crop.size)} max={Math.max(crop.size, maxFrameSize)}
            step="any" value={crop.size}
            onChange={(event) => setLayout({ photo, crop: resizeCrop(crop, [0, 0], Number(event.target.value) - crop.size) })} />
        </label>
        <label>
          Масштаб фото
          <input type="range" min={0} max={100} step={1} value={zoomSliderValue(zoom)}
            aria-valuetext={`${Math.round(zoom * 100)}%`}
            onChange={(event) => changeZoom(zoomAtSliderValue(Number(event.target.value)))} />
        </label>
        <div className="image-crop-actions">
          <button type="button" className="primary" disabled={!photoInFrame} onClick={() => void save()}>
            {saving ? "Сохранение…" : saveLabel}
          </button>
          <button type="button" onClick={() => setLayout(initial)}>Сбросить</button>
        </div>
      </fieldset>
      {!photoInFrame && <p role="status">Поместите фото в рамку.</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </dialog>
  );
}
