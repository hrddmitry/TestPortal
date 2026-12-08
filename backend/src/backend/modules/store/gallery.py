from base64 import b64decode
from binascii import Error
from typing import Annotated

from fastapi import HTTPException, Request
from pydantic import BaseModel, Field, ValidationError, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.modules.store.models import ProductImage

MAX_IMAGE_BYTES = 500_000
MAX_FORM_BYTES = 4_050_000
MAX_IMAGE_ID = 2_147_483_647


class ImageInput(BaseModel):
    slot: Annotated[int, Field(strict=True, ge=0, le=5)]
    id: Annotated[int, Field(strict=True, ge=1, le=MAX_IMAGE_ID)] | None = None
    data: Annotated[str, Field(max_length=666_668)] | None = None

    @model_validator(mode="after")
    def check_source(self):
        if (self.id is None) == (self.data is None):
            raise ValueError("Укажите сохранённое или новое изображение.")
        return self


async def parse_product[T: BaseModel](request: Request, schema: type[T]) -> T:
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_FORM_BYTES:
            raise HTTPException(413, "Изображения товара превышают допустимый размер.")
        body.extend(chunk)
    try:
        return schema.model_validate_json(body)
    except ValidationError as exc:
        raise HTTPException(422, [
            {"loc": error["loc"], "msg": error["msg"]} for error in exc.errors(include_input=False)
        ]) from exc


def gallery_refs(db: Session, product_ids: set[int]) -> dict[int, list[dict[str, int]]]:
    if not product_ids:
        return {}
    result: dict[int, list[dict[str, int]]] = {}
    for product_id, image_id, slot in db.execute(select(
        ProductImage.product_id, ProductImage.id, ProductImage.slot,
    ).where(ProductImage.product_id.in_(product_ids)).order_by(ProductImage.slot)):
        result.setdefault(product_id, []).append({"id": image_id, "slot": slot})
    return result


def save_gallery(db: Session, product_id: int, images: list[ImageInput]) -> None:
    existing = {item.id: item for item in db.scalars(select(ProductImage).where(ProductImage.product_id == product_id))}
    kept = {item.id for item in images if item.id is not None}
    if not kept.issubset(existing) or len({item.slot for item in images}) != len(images):
        raise HTTPException(422, "Проверьте состав галереи товара.")
    if len(kept) != sum(item.id is not None for item in images):
        raise HTTPException(422, "Одно изображение нельзя добавить дважды.")
    for image_id in existing.keys() - kept:
        db.delete(existing[image_id])
    for item in images:
        if item.id is not None:
            existing[item.id].slot = item.slot
            continue
        try:
            content = b64decode(item.data or "", validate=True)
        except (ValueError, Error) as exc:
            raise HTTPException(422, "Не удалось прочитать изображение товара.") from exc
        if len(content) > MAX_IMAGE_BYTES:
            raise HTTPException(413, "Изображение после обрезки должно быть до 500 КБ.")
        if content.startswith(b"\xff\xd8\xff"):
            mime = "image/jpeg"
        elif content[:4] == b"RIFF" and content[8:12] == b"WEBP":
            mime = "image/webp"
        else:
            raise HTTPException(422, "Сохраните изображение через редактор обрезки.")
        db.add(ProductImage(product_id=product_id, slot=item.slot, mime=mime, content=content))
    db.flush()
