import hmac
import logging
import secrets
import ssl
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from smtplib import SMTP, SMTP_SSL
from urllib.parse import urlencode

import certifi
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session, undefer

from backend.config import settings
from backend.core.database import get_db
from backend.modules.auth.schemas import ForgotPasswordRequest, ResetPasswordRequest
from backend.modules.auth.security import hash_password
from backend.modules.users.models import User

router = APIRouter()
logger = logging.getLogger(__name__)
RESET_LIFETIME = timedelta(minutes=30)
RESEND_INTERVAL = timedelta(minutes=2)


def recovery_digest(user: User, token: str) -> str:
    message = "\0".join(("password-reset", user.email, user.password_hash, token))
    return hmac.digest(settings.secret_key.encode(), message.encode(), "sha256").hex()


def send_reset_email(host: str, sender: str, recipient: str, link: str) -> None:
    message = EmailMessage()
    message["From"] = sender
    message["To"] = recipient
    message["Subject"] = "Восстановление пароля KINGSTORE"
    message.set_content(
        f"Чтобы задать новый пароль, откройте ссылку:\n{link}\n\n"
        "Ссылка действует 30 минут. Если вы не запрашивали сброс, проигнорируйте письмо."
    )

    context = ssl.create_default_context(cafile=certifi.where())
    if settings.smtp_ssl:
        connection = SMTP_SSL(host, settings.smtp_port, timeout=5, context=context)
    else:
        connection = SMTP(host, settings.smtp_port, timeout=5)

    with connection as smtp:
        if not settings.smtp_ssl:
            smtp.starttls(context=context)
        if settings.smtp_user is not None and settings.smtp_password is not None:
            smtp.login(settings.smtp_user, settings.smtp_password.get_secret_value())
        smtp.send_message(message)


@router.post("/forgot-password", status_code=204)
def request_password_reset(
    payload: ForgotPasswordRequest, db: Session = Depends(get_db),
) -> None:
    origin, host, sender = settings.password_reset_origin, settings.smtp_host, settings.smtp_from
    if not (origin and host and sender):
        raise HTTPException(503, "Восстановление по почте пока недоступно. Обратитесь к администратору.")

    user = db.scalar(
        select(User)
        .options(undefer(User.password_reset_requested_at))
        .where(User.email == payload.email.lower(), User.is_active, User.deleted_at.is_(None))
        .with_for_update()
    )
    now = datetime.now(timezone.utc)
    if user is None:
        return
    if user.password_reset_requested_at and now - user.password_reset_requested_at < RESEND_INTERVAL:
        return

    recipient = user.email
    token = f"{user.id}.{secrets.token_urlsafe(32)}"
    user.password_reset_digest = recovery_digest(user, token)
    user.password_reset_requested_at = now
    db.commit()

    link = f"{origin}#{urlencode({'reset': token})}"
    try:
        send_reset_email(host, sender, recipient, link)
    except OSError as exc:
        logger.warning("Ошибка отправки письма для восстановления пароля (%s)", type(exc).__name__)


@router.post("/reset-password", status_code=204)
def reset_password(payload: ResetPasswordRequest, db: Session = Depends(get_db)) -> None:
    user_id = int(payload.token.split(".", 1)[0])
    user = db.scalar(
        select(User)
        .options(undefer(User.password_reset_requested_at), undefer(User.password_reset_digest))
        .where(User.id == user_id, User.is_active, User.deleted_at.is_(None))
        .with_for_update()
    )
    if (
        user is None
        or user.password_reset_digest is None
        or user.password_reset_requested_at is None
        or datetime.now(timezone.utc) - user.password_reset_requested_at >= RESET_LIFETIME
        or not hmac.compare_digest(user.password_reset_digest, recovery_digest(user, payload.token))
    ):
        raise HTTPException(400, "Ссылка недействительна или устарела. Запросите новую.")

    user.password_hash = hash_password(payload.new_password)
    user.password_reset_digest = None
    db.commit()
