from dataclasses import dataclass
from pathlib import PurePosixPath

from fastapi import HTTPException, Request
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

MAX_FILES_BYTES = 50_000_000
MAX_COVER_BYTES = 50_000_000
MAX_REQUEST_BYTES = MAX_FILES_BYTES + MAX_COVER_BYTES + 300_000
TEXT_EXTENSIONS = {".txt", ".csv", ".log", ".md", ".json"}
IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif", ".webp"}


@dataclass(frozen=True)
class UploadedFile:
    name: str
    content: bytes
    mime: str = "application/octet-stream"


@dataclass(frozen=True)
class TaskForm:
    data: str
    cover: UploadedFile | None
    files: list[UploadedFile]


class UploadTooLarge(MultiPartException):
    pass


async def limited_stream(request: Request):
    received = 0
    async for chunk in request.stream():
        received += len(chunk)
        if received > MAX_REQUEST_BYTES:
            raise UploadTooLarge("Превышен допустимый размер загрузки.")
        yield chunk


def image_type(content: bytes) -> str | None:
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if content.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if content.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if content[:4] == b"RIFF" and content[8:12] == b"WEBP":
        return "image/webp"
    return None


def can_preview(name: str) -> bool:
    return PurePosixPath(name).suffix.lower() in IMAGE_EXTENSIONS | TEXT_EXTENSIONS | {".pdf"}


def preview_mime(name: str, content: bytes) -> str | None:
    suffix = PurePosixPath(name).suffix.lower()
    if suffix in IMAGE_EXTENSIONS:
        return image_type(content)
    if suffix == ".pdf" and content.startswith(b"%PDF-"):
        return "application/pdf"
    if suffix in TEXT_EXTENSIONS and b"\x00" not in content:
        try:
            content.decode("utf-8")
        except UnicodeDecodeError:
            return None
        return "text/plain"
    return None


async def read_upload(file: UploadFile, limit: int, *, cover: bool = False) -> UploadedFile:
    if file.size is not None and file.size > limit:
        raise HTTPException(413, "Изображение должно быть до 50 МБ." if cover else "Суммарный размер файлов не может превышать 50 МБ.")
    content = await file.read(limit + 1)
    if len(content) > limit:
        raise HTTPException(413, "Превышен допустимый размер файлов.")
    name = PurePosixPath((file.filename or "").replace("\\", "/")).name
    name = "".join(character for character in name if character.isprintable())[:255].strip()
    if cover:
        mime = image_type(content)
        if mime is None:
            raise HTTPException(422, "Выберите изображение PNG, JPEG, GIF или WebP.")
        return UploadedFile(name or "Вложение", content, mime)
    return UploadedFile(name or "Вложение", content)


async def parse_form(request: Request) -> TaskForm:
    if not request.headers.get("content-type", "").lower().startswith("multipart/form-data"):
        raise HTTPException(415, "Ожидается форма с вложениями.")
    parser = MultiPartParser(
        request.headers, limited_stream(request), max_fields=1, max_part_size=100_000,
    )
    try:
        form = await parser.parse()
    except UploadTooLarge as exc:
        raise HTTPException(413, exc.message) from exc
    except MultiPartException as exc:
        raise HTTPException(422, "Проверьте форму и количество вложений.") from exc

    try:
        data = form.get("data")
        cover = form.getlist("cover")
        uploads = form.getlist("files")
        if not isinstance(data, str) or set(form) - {"data", "cover", "files"}:
            raise HTTPException(422, "Данные формы задания повреждены.")
        if len(cover) > 1 or not all(isinstance(item, UploadFile) for item in cover + uploads):
            raise HTTPException(422, "Можно добавить одно изображение и вложения.")
        remaining = MAX_FILES_BYTES
        files = []
        for item in uploads:
            uploaded = await read_upload(item, remaining)
            remaining -= len(uploaded.content)
            files.append(uploaded)
        return TaskForm(data, await read_upload(cover[0], MAX_COVER_BYTES, cover=True) if cover else None, files)
    finally:
        await form.close()
