from datetime import datetime
from hashlib import sha256
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Query, Request, Response
from pydantic import BaseModel, BeforeValidator, Field, StringConstraints, field_serializer, field_validator
from sqlalchemy import func, or_, select, tuple_
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from backend.core.database import get_db
from backend.core.search import matches_text
from backend.core.xlsx import report_timezone, xlsx_download
from backend.modules.access.public_api import assignment_labels
from backend.modules.achievements.public_api import available_achievements, is_available
from backend.modules.auth.permissions import require_permission
from backend.modules.permissions.section_access import resolve_access
from backend.modules.store import gallery, orders
from backend.modules.store.models import Order, Product, ProductImage
from backend.modules.store.report import orders_xlsx
from backend.modules.users.public_api import User, colleague_cards, matching_colleague_ids
from backend.modules.wallet.public_api import (
    MAX_AMOUNT, CurrencyOption, available_currency_ids, available_currency_labels, available_currency_options,
    balance_amount, currency_labels,
)

router = APIRouter(prefix="/api/store", tags=["store"])
Db = Annotated[Session, Depends(get_db)]
Viewer = Annotated[User, Depends(require_permission("store.view"))]
Manager = Annotated[User, Depends(require_permission("store.manage"))]
PathId = Annotated[int, Path(ge=1, le=orders.MAX_STOCK)]
Cursor = Annotated[int | None, Query(ge=1, le=orders.MAX_STOCK)]
Search = Annotated[str, Query(max_length=100, pattern=r"^[^\x00]*$")]
PositiveInteger = Annotated[int, Field(strict=True, ge=1, le=orders.MAX_STOCK)]
OrderStatus = Literal["new", "processing", "fulfilled", "cancelled"]
OrderFilter = OrderStatus | Literal["in_work"]
RequestKey = Annotated[UUID, Header(alias="Idempotency-Key")]
PAGE_SIZE = 25


def parse_price(value):
    if isinstance(value, str) and len(value) <= 19 and value.isascii() and value.isdecimal():
        return int(value)
    return value


Price = Annotated[int, Field(strict=True, gt=0, le=MAX_AMOUNT), BeforeValidator(parse_price)]


class ProductInput(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)] = ""
    extra_description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)] = ""
    purchase_notice: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] = ""
    automatic: bool = False
    achievement_id: PositiveInteger | None = None
    currency_id: PositiveInteger
    price: Price
    stock: Annotated[int, Field(strict=True, ge=0, le=orders.MAX_STOCK)]
    published: bool = False
    images: Annotated[list[gallery.ImageInput], Field(max_length=6)] | None = None

    @field_validator("title", "description", "extra_description", "purchase_notice")
    @classmethod
    def check_text(cls, value: str) -> str:
        if "\x00" in value:
            raise ValueError("Удалите нулевой символ из текста.")
        return value


class ProductUpdate(ProductInput):
    version: PositiveInteger


async def new_product(request: Request) -> ProductInput:
    return await gallery.parse_product(request, ProductInput)


async def edited_product(request: Request) -> ProductUpdate:
    return await gallery.parse_product(request, ProductUpdate)


class ImageRead(BaseModel):
    id: int
    slot: int


class CatalogProduct(BaseModel):
    id: int
    title: str
    description: str
    extra_description: str
    images: list[ImageRead]
    currency_id: int
    currency_name: str | None
    price: int

    @field_serializer("price")
    def serialize_price(self, price: int) -> str:
        return str(price)


class ManagedProduct(CatalogProduct):
    stock: int
    published: bool
    version: int
    automatic: bool
    purchase_notice: str
    achievement_id: int | None


class Page[T](BaseModel):
    items: list[T]
    next: int | None


class CatalogPage(Page[CatalogProduct]):
    currency_icons: dict[int, str] = Field(default_factory=dict)


class PurchaseInput(BaseModel):
    product_id: PositiveInteger
    quantity: Annotated[int, Field(strict=True, ge=1, le=1)] = 1
    currency_id: PositiveInteger
    unit_price: Price
    comment: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000, pattern=r"^[^\x00]*$")] = ""


class OrderUpdate(BaseModel):
    status: Literal["processing", "fulfilled", "cancelled"]


class ProductMove(BaseModel):
    direction: Literal["up", "down"]
    version: PositiveInteger


class OrderRead(BaseModel):
    id: int
    product_title: str
    quantity: int
    currency_name: str | None
    unit_price: str
    total: str
    status: OrderStatus
    created_at: datetime
    updated_at: datetime
    image_id: int | None
    purchase_notice: str


class ManagedOrder(OrderRead):
    buyer_id: int
    buyer_name: str | None
    buyer_avatar: str | None
    buyer_department: str | None
    buyer_position: str | None
    comment: str


def wallet_enabled(request: Request) -> bool:
    return request.app.state.optional_modules.get("wallet") == "enabled"


def achievements_enabled(request: Request) -> bool:
    return request.app.state.optional_modules.get("achievements") == "enabled"


def read_product(product: Product, labels: dict[int, str], images: list[dict[str, int]]) -> ManagedProduct:
    return ManagedProduct(
        id=product.id, title=product.title, description=product.description,
        extra_description=product.extra_description, images=images,
        currency_id=product.currency_id, currency_name=labels.get(product.currency_id), price=product.price,
        stock=product.stock, published=product.published, version=product.version,
        automatic=product.automatic, purchase_notice=product.purchase_notice, achievement_id=product.achievement_id,
    )


def product_rank():
    return func.coalesce(Product.sort_position, Product.id)


def catalog_conditions():
    return Product.published, Product.stock > 0, Product.currency_id.in_(available_currency_ids("store"))


def list_products(db: Session, request: Request, before: int | None, search: str, *, catalog: bool):
    enabled = wallet_enabled(request)
    if catalog and not enabled:
        return {"items": [], "next": None}
    statement = select(Product)
    if catalog:
        statement = statement.where(*catalog_conditions())
    if term := search.strip():
        statement = statement.where(or_(matches_text(Product.title, term), matches_text(Product.description, term)))
    rank = product_rank()
    if before is not None:
        previous_rank = select(rank).where(Product.id == before).scalar_subquery()
        statement = statement.where(tuple_(rank, Product.id) < tuple_(previous_rank, before))
    rows = list(db.scalars(statement.order_by(rank.desc(), Product.id.desc()).limit(PAGE_SIZE + 1)))
    products = rows[:PAGE_SIZE]
    currency_ids = {product.currency_id for product in products}
    currencies = available_currency_options(db, "store", currency_ids=currency_ids) if catalog else []
    labels = {item["id"]: item["name"] for item in currencies} if catalog else (
        currency_labels(db, currency_ids) if enabled else {}
    )
    images = gallery.gallery_refs(db, {product.id for product in products})
    result = {
        "items": [read_product(product, labels, images.get(product.id, [])) for product in products],
        "next": products[-1].id if len(rows) > PAGE_SIZE else None,
    }
    if catalog:
        result["currency_icons"] = {item["id"]: item["icon_png"] for item in currencies if item["icon_png"]}
    return result


@router.get("/catalog", response_model=CatalogPage)
def catalog(request: Request, db: Db, actor: Viewer, before: Cursor = None, q: Search = ""):
    return list_products(db, request, before, q, catalog=True)


@router.get("/products", response_model=Page[ManagedProduct])
def products(request: Request, db: Db, actor: Manager, before: Cursor = None, q: Search = ""):
    return list_products(db, request, before, q, catalog=False)


@router.get("/balance/{currency_id}")
def balance(request: Request, currency_id: PathId, db: Db, actor: Viewer) -> dict[str, str]:
    if not wallet_enabled(request):
        raise HTTPException(503, "Кошелёк временно недоступен.")
    if db.scalar(available_currency_ids("store", currency_id)) is None:
        raise HTTPException(409, "Валюта больше недоступна для покупки.")
    return {"amount": str(balance_amount(db, actor.id, currency_id))}


@router.get("/images/{image_id}", response_class=Response)
def product_image(request: Request, image_id: PathId, db: Db, actor: Viewer):
    image = db.get(ProductImage, image_id)
    if image is None:
        raise HTTPException(404, "Изображение не найдено.")
    public = wallet_enabled(request) and db.scalar(
        select(Product.id).where(Product.id == image.product_id, *catalog_conditions()),
    ) is not None
    if not public:
        ordered = db.scalar(select(Order.id).where(Order.product_id == image.product_id, Order.buyer_id == actor.id).limit(1))
        if ordered is None and "store.manage" not in resolve_access(db, actor).codes:
            raise HTTPException(404, "Изображение не найдено.")
    return Response(image.content, media_type=image.mime, headers={"X-Content-Type-Options": "nosniff"})


@router.put("/products/{product_id}/position", status_code=204)
def move_product(product_id: PathId, data: ProductMove, db: Db, actor: Manager):
    # Перестановки разных пар должны читать один и тот же актуальный порядок.
    db.execute(select(func.pg_advisory_xact_lock(0x53544F52, 1)))
    product = db.get(Product, product_id, with_for_update=True)
    if product is None:
        raise HTTPException(404, "Товар не найден.")
    if product.version != data.version:
        raise HTTPException(409, "Порядок товаров изменился. Повторите действие по свежему списку.")
    rank = product_rank()
    current = product.sort_position if product.sort_position is not None else product.id
    key = tuple_(rank, Product.id)
    if data.direction == "up":
        neighbor_filter = key > tuple_(current, product.id)
        ordering = (rank, Product.id)
    else:
        neighbor_filter = key < tuple_(current, product.id)
        ordering = (rank.desc(), Product.id.desc())
    neighbor = db.scalar(select(Product).where(neighbor_filter).order_by(*ordering).limit(1).with_for_update())
    if neighbor is not None:
        product.sort_position = neighbor.sort_position if neighbor.sort_position is not None else neighbor.id
        neighbor.sort_position = current
        product.version += 1
        neighbor.version += 1
    db.commit()
    return Response(status_code=204)


@router.get("/currencies", response_model=dict[int, str])
def currencies(request: Request, db: Db, actor: Manager):
    return available_currency_labels(db, "store") if wallet_enabled(request) else {}


@router.get("/currency-options")
def currency_options(request: Request, db: Db, actor: Manager) -> list[CurrencyOption]:
    return available_currency_options(db, "store") if wallet_enabled(request) else []


@router.get("/achievements")
def achievement_options(request: Request, db: Db, actor: Manager):
    if not achievements_enabled(request):
        return {}
    include_restricted = "achievements.manage" in resolve_access(db, actor).codes
    return dict(available_achievements(db, include_restricted=include_restricted))


def require_achievement(request: Request, db: Session, actor: User, achievement_id: int | None):
    include_restricted = "achievements.manage" in resolve_access(db, actor).codes
    if achievement_id is not None and (
        not achievements_enabled(request) or not is_available(db, achievement_id, include_restricted=include_restricted)
    ):
        raise HTTPException(422, "Достижение недоступно для назначения товару.")


def require_currency(request: Request, db: Session, currency_id: int) -> None:
    if not wallet_enabled(request) or db.scalar(
        available_currency_ids("store", currency_id)
    ) is None:
        raise HTTPException(422, "Выберите опубликованную валюту с разрешением «Магазин».")


@router.post("/products", response_model=ManagedProduct, status_code=201)
def create_product(
    request: Request, db: Db, actor: Manager, key: RequestKey,
    data: Annotated[ProductInput, Depends(new_product)],
):
    excluded = {"achievement_id"} if data.achievement_id is None else set()
    digest = sha256(data.model_dump_json(exclude=excluded).encode()).hexdigest()
    lookup = select(Product).where(Product.created_by_id == actor.id, Product.create_request_id == key)
    product = db.scalar(lookup)
    if product is None:
        require_currency(request, db, data.currency_id)
        require_achievement(request, db, actor, data.achievement_id)
        product = db.scalar(insert(Product).values(
            **data.model_dump(exclude={"images"}), created_by_id=actor.id, create_request_id=key, create_request_hash=digest,
        ).on_conflict_do_nothing(constraint="uq_store_product_create").returning(Product))
        if product is None:
            product = db.scalars(lookup).one()
        elif data.images:
            gallery.save_gallery(db, product.id, data.images)
    if product.create_request_hash != digest:
        raise HTTPException(409, "С этим ключом уже сохранён товар с другими данными.")
    labels = currency_labels(db, {product.currency_id}) if wallet_enabled(request) else {}
    result = read_product(product, labels, gallery.gallery_refs(db, {product.id}).get(product.id, []))
    db.commit()
    return result


def read_order(order: Order, buyers, departments, positions, images, visible_currencies: dict[int, str]) -> ManagedOrder:
    buyer = buyers.get(order.buyer_id)
    gallery_images = images.get(order.product_id, [])
    return ManagedOrder(
        id=order.id, buyer_id=order.buyer_id, buyer_name=buyer.name if buyer else None,
        buyer_avatar=buyer.avatar if buyer else None,
        buyer_department=departments.get(buyer.department_id) if buyer else None,
        buyer_position=positions.get(buyer.position_id) if buyer else None,
        product_title=order.product_title, quantity=order.quantity,
        currency_name=order.currency_name if order.currency_id in visible_currencies else None,
        unit_price=str(order.unit_price), total=str(order.unit_price * order.quantity),
        status=order.status, created_at=order.created_at, updated_at=order.updated_at,
        image_id=gallery_images[0]["id"] if gallery_images else None,
        comment=order.comment, purchase_notice=order.purchase_notice,
    )


def order_views(db: Session, page: list[Order], *, managed: bool) -> list[ManagedOrder]:
    buyers = colleague_cards(db, {order.buyer_id for order in page}) if managed and page else {}
    departments, positions = assignment_labels(
        db, {buyer.department_id for buyer in buyers.values() if buyer.department_id is not None},
        {buyer.position_id for buyer in buyers.values() if buyer.position_id is not None},
    )
    images = gallery.gallery_refs(db, {order.product_id for order in page})
    visible_currencies = currency_labels(db, {order.currency_id for order in page})
    return [read_order(order, buyers, departments, positions, images, visible_currencies) for order in page]


def order_conditions(status: OrderFilter | None, search: str, buyer_id: int | None = None):
    filters = []
    if buyer_id is not None:
        filters.append(Order.buyer_id == buyer_id)
    if status == "in_work":
        filters.append(Order.status.in_(("new", "processing")))
    elif status is not None:
        filters.append(Order.status == status)
    if term := search.strip():
        conditions = [matches_text(Order.product_title, term)]
        if term.isascii() and term.isdecimal() and len(term) <= 10 and int(term) <= orders.MAX_STOCK:
            conditions.append(Order.id == int(term))
        if buyer_id is None:
            conditions.append(Order.buyer_id.in_(matching_colleague_ids(term)))
        filters.append(or_(*conditions))
    return filters


def list_orders(
    db: Session, before: int | None, status: OrderFilter | None, search: str, *, buyer_id: int | None = None,
) -> dict:
    statement = select(Order).where(*order_conditions(status, search, buyer_id))
    if before is not None:
        statement = statement.where(Order.id < before)
    rows = list(db.scalars(statement.order_by(Order.id.desc()).limit(PAGE_SIZE + 1)))
    page = rows[:PAGE_SIZE]
    return {"items": order_views(db, page, managed=buyer_id is None), "next": page[-1].id if len(rows) > PAGE_SIZE else None}


@router.get("/orders/me", response_model=Page[OrderRead])
def my_orders(db: Db, actor: Viewer, before: Cursor = None, status: OrderStatus | None = None, q: Search = ""):
    return list_orders(db, before, status, q, buyer_id=actor.id)


@router.post("/orders", response_model=OrderRead, status_code=201)
def create_order(request: Request, data: PurchaseInput, db: Db, actor: Viewer, key: RequestKey):
    order = orders.buy(
        db, buyer_id=actor.id, key=key, wallet_enabled=wallet_enabled(request),
        achievements_enabled=achievements_enabled(request), **data.model_dump(),
    )
    result, = order_views(db, [order], managed=False)
    db.commit()
    return result


@router.get("/orders", response_model=Page[ManagedOrder])
def managed_orders(db: Db, actor: Manager, before: Cursor = None, status: OrderFilter | None = None, q: Search = ""):
    return list_orders(db, before, status, q)


@router.get("/orders/export")
def export_orders(
    db: Db, actor: Manager, status: OrderFilter | None = None, q: Search = "",
    tz: Annotated[str, Query(max_length=80)] = "Europe/Astrakhan",
):
    zone = report_timezone(tz)
    filters = order_conditions(status, q)
    return xlsx_download(db, "orders.xlsx", lambda output: orders_xlsx(db, filters, zone, output))


@router.put("/orders/{order_id}/status", response_model=ManagedOrder)
def update_order(request: Request, order_id: PathId, data: OrderUpdate, db: Db, actor: Manager):
    order = orders.change_status(
        db, order_id=order_id, status=data.status, actor_id=actor.id, wallet_enabled=wallet_enabled(request),
        achievements_enabled=achievements_enabled(request),
    )
    result, = order_views(db, [order], managed=True)
    db.commit()
    return result


@router.put("/orders/me/{order_id}/cancel", response_model=OrderRead)
def cancel_my_order(request: Request, order_id: PathId, db: Db, actor: Viewer):
    order = orders.change_status(
        db, order_id=order_id, status="cancelled", actor_id=actor.id, wallet_enabled=wallet_enabled(request),
        owner_only=True,
    )
    result, = order_views(db, [order], managed=False)
    db.commit()
    return result


@router.put("/products/{product_id}", response_model=ManagedProduct)
def update_product(
    request: Request, product_id: PathId, db: Db, actor: Manager,
    data: Annotated[ProductUpdate, Depends(edited_product)],
):
    product = db.get(Product, product_id, with_for_update=True)
    if product is None:
        raise HTTPException(404, "Товар не найден.")
    if product.version != data.version:
        raise HTTPException(409, "Товар изменился. Откройте свежую версию перед сохранением.")
    if product.currency_id != data.currency_id:
        require_currency(request, db, data.currency_id)
    excluded = {"version", "images", "achievement_id"}
    if "achievement_id" in data.model_fields_set and data.achievement_id != product.achievement_id:
        require_achievement(request, db, actor, data.achievement_id)
        product.achievement_id = data.achievement_id
    for field, value in data.model_dump(exclude=excluded).items():
        setattr(product, field, value)
    product.version += 1
    if data.images is not None:
        gallery.save_gallery(db, product.id, data.images)
    labels = currency_labels(db, {product.currency_id}) if wallet_enabled(request) else {}
    result = read_product(product, labels, gallery.gallery_refs(db, {product.id}).get(product.id, []))
    db.commit()
    return result
