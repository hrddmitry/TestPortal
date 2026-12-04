import hmac
import secrets
from datetime import datetime, timedelta, timezone
from hashlib import sha256

from fastapi import HTTPException, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from backend.config import settings
from backend.modules.auth.session_models import RememberedSession
from backend.modules.users.models import User

COOKIE_NAME = "testportal_remember"
COOKIE_PATH = "/api"
SESSION_HEADER = "X-TestPortal-Session"
SESSION_LIFETIME = timedelta(days=30)


def cookie_digest(token: str) -> str:
    return sha256(token.encode()).hexdigest()


def session_marker(token: str) -> str:
    return sha256(f"portal-session:{token}".encode()).hexdigest()


def password_fingerprint(user: User) -> str:
    return hmac.digest(
        settings.secret_key.encode(), f"remembered:{user.id}:{user.password_hash}".encode(), "sha256",
    ).hex()


def secure_cookie(request: Request) -> bool:
    return settings.is_vercel_deployment or request.url.scheme == "https"


def replace_browser_session(
    request: Request, response: Response, db: Session, user: User | None = None,
) -> None:
    previous = request.cookies.get(COOKIE_NAME)
    if previous is not None:
        db.execute(
            delete(RememberedSession).where(RememberedSession.token_digest == cookie_digest(previous))
        )
    if user is not None:
        now = datetime.now(timezone.utc)
        db.execute(delete(RememberedSession).where(RememberedSession.expires_at <= now))
        token = secrets.token_urlsafe(32)
        db.add(RememberedSession(
            token_digest=cookie_digest(token),
            user_id=user.id,
            password_fingerprint=password_fingerprint(user),
            expires_at=now + SESSION_LIFETIME,
        ))
        response.set_cookie(
            COOKIE_NAME, token, max_age=int(SESSION_LIFETIME.total_seconds()), path=COOKIE_PATH,
            httponly=True, secure=secure_cookie(request), samesite="strict",
        )
    else:
        response.delete_cookie(
            COOKIE_NAME, path=COOKIE_PATH, httponly=True, secure=secure_cookie(request), samesite="strict",
        )
    db.commit()


def load_browser_session(request: Request, response: Response, db: Session) -> int:
    token = request.cookies.get(COOKIE_NAME)
    if not token:
        raise HTTPException(401, "Not authenticated", headers={"WWW-Authenticate": "Bearer"})

    marker = session_marker(token)
    expected = request.headers.get(SESSION_HEADER)
    # Начальное чтение профиля возвращает идентификатор сессии для последующих запросов вкладки.
    initial_profile = request.method == "GET" and request.url.path == "/api/auth/me" and expected is None
    if not initial_profile and expected != marker:
        raise HTTPException(401, "Invalid browser session")

    result = db.execute(
        select(RememberedSession, User)
        .join(User, User.id == RememberedSession.user_id)
        .where(
            RememberedSession.token_digest == cookie_digest(token),
            RememberedSession.expires_at > datetime.now(timezone.utc),
            User.is_active,
            User.deleted_at.is_(None),
        )
    ).one_or_none()
    if result is None:
        raise HTTPException(401, "Invalid or expired browser session")
    session, user = result
    if not hmac.compare_digest(session.password_fingerprint, password_fingerprint(user)):
        raise HTTPException(401, "Invalid browser session")
    if initial_profile:
        response.headers[SESSION_HEADER] = marker
    return user.id
