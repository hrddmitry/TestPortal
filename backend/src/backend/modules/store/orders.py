from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.modules.achievements import public_api as achievements
from backend.modules.store.models import Order, Product
from backend.modules.wallet.public_api import MAX_AMOUNT, WalletConflict, currency_labels, record_transaction

MAX_STOCK = 2_147_483_647


def issue_purchase_achievement(
    db: Session, order: Order, *, wallet_enabled: bool, achievements_enabled: bool,
) -> None:
    if order.achievement_id is None:
        return
    if not achievements_enabled:
        raise HTTPException(503, "Модуль достижений временно недоступен. Повторите выдачу позже.")
    try:
        achievements.issue(
            db, achievement_id=order.achievement_id, user_id=order.buyer_id, source="store",
            event_key=str(order.id), wallet_enabled=wallet_enabled, allow_archived=True,
        )
    except achievements.AchievementConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    except achievements.RewardUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc


def buy(
    db: Session, *, buyer_id: int, product_id: int, quantity: int, currency_id: int,
    unit_price: int, comment: str, key: UUID, wallet_enabled: bool, achievements_enabled: bool = False,
) -> Order:
    lookup = select(Order).where(Order.buyer_id == buyer_id, Order.request_id == key)

    def replay(order: Order) -> Order:
        if (order.product_id, order.quantity, order.currency_id, order.unit_price, order.comment) != (
            product_id, quantity, currency_id, unit_price, comment,
        ):
            raise HTTPException(409, "С этим ключом уже оформлен заказ с другими данными.")
        return order

    if existing := db.scalar(lookup):
        return replay(existing)
    if not wallet_enabled:
        raise HTTPException(503, "Кошелёк временно недоступен. Повторите покупку позже.")

    product = db.get(Product, product_id, with_for_update=True)
    # После ожидания блокировки тот же заказ уже мог быть оформлен другим запросом.
    if existing := db.scalar(lookup):
        return replay(existing)
    if product is None or not product.published or product.stock == 0:
        raise HTTPException(409, "Товар больше недоступен.")
    if (product.currency_id, product.price) != (currency_id, unit_price):
        raise HTTPException(409, "Цена изменилась. Откройте товар заново.")
    if quantity > product.stock:
        raise HTTPException(409, "Недостаточно товара для выбранного количества.")
    amount = quantity * unit_price
    if amount > MAX_AMOUNT:
        raise HTTPException(422, "Сумма заказа превышает допустимую. Уменьшите количество.")

    if product.automatic and product.achievement_id is not None:
        if not achievements_enabled:
            raise HTTPException(503, "Модуль достижений временно недоступен. Повторите покупку позже.")
        # Выдача и списание блокируют определение и сотрудника в том же порядке, что ручная выдача.
        achievements.lock_definition(db, product.achievement_id)
        achievements.lock_recipient(db, buyer_id, include_inactive=True)

    try:
        payment = record_transaction(
            db, user_id=buyer_id, currency_id=currency_id, amount=-amount,
            source="store", operation_key=f"purchase:{buyer_id}:{key}", purpose="store",
            comment=f"Покупка: {product.title} (товар №{product.id}, {quantity} шт.)",
        )
    except WalletConflict as exc:
        raise HTTPException(409, str(exc)) from exc

    order = Order(
        buyer_id=buyer_id, product_id=product.id, product_title=product.title, quantity=quantity,
        currency_id=currency_id, currency_name=currency_labels(db, {currency_id})[currency_id],
        unit_price=unit_price, payment_transaction_id=payment.id, request_id=key, comment=comment,
        status="fulfilled" if product.automatic else "new", purchase_notice=product.purchase_notice,
        achievement_id=product.achievement_id,
    )
    product.stock -= quantity
    product.version += 1
    db.add(order)
    db.flush()
    if product.automatic:
        issue_purchase_achievement(db, order, wallet_enabled=wallet_enabled, achievements_enabled=achievements_enabled)
    return order


def change_status(
    db: Session, *, order_id: int, status: str, actor_id: int, wallet_enabled: bool, owner_only: bool = False,
    achievements_enabled: bool = False,
) -> Order:
    order = db.get(Order, order_id, with_for_update=True)
    if order is None or (owner_only and order.buyer_id != actor_id):
        raise HTTPException(404, "Заказ не найден.")
    if order.status == status:
        return order
    if owner_only and status == "cancelled" and order.status != "new":
        raise HTTPException(409, "После начала обработки отменить заказ может управляющий.")
    if (status == "processing" and order.status != "new") or (status == "fulfilled" and order.status != "processing"):
        raise HTTPException(409, "Заказ нельзя перевести в выбранный статус.")

    if status == "cancelled":
        if not wallet_enabled:
            raise HTTPException(503, "Кошелёк временно недоступен. Повторите отмену позже.")
        product = db.scalars(select(Product).where(Product.id == order.product_id).with_for_update()).one()
        if product.stock > MAX_STOCK - order.quantity:
            raise HTTPException(409, "Возврат превысит допустимый остаток товара.")
        try:
            refund = record_transaction(
                db, user_id=order.buyer_id, currency_id=order.currency_id,
                amount=order.unit_price * order.quantity, source="store", operation_key=f"refund:{order.id}",
                comment=f"Возврат по заказу №{order.id}", actor_id=actor_id,
                reversal_of_id=order.payment_transaction_id,
            )
        except WalletConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        order.refund_transaction_id = refund.id
        product.stock += order.quantity
        product.version += 1

    if status == "fulfilled":
        issue_purchase_achievement(db, order, wallet_enabled=wallet_enabled, achievements_enabled=achievements_enabled)
    order.status = status
    order.handled_by_id = actor_id
    db.flush()
    db.refresh(order)
    return order
