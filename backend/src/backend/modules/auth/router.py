from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from backend.core.database import get_db
from backend.modules.access.public_api import Department, Position
from backend.modules.auth.browser_session import (
    COOKIE_NAME,
    SESSION_HEADER,
    replace_browser_session,
    session_marker,
)
from backend.modules.auth.dependencies import get_current_user_id
from backend.modules.auth.password_recovery import router as recovery_router
from backend.modules.auth.schemas import (
    ChangePasswordRequest,
    LoginRequest,
    ProfileRead,
    ProfileUpdate,
    TokenResponse,
)
from backend.modules.auth.security import (
    create_access_token,
    hash_password,
    verify_password,
)
from backend.modules.groups.public_api import list_user_group_names
from backend.modules.permissions.section_access import resolve_access
from backend.modules.users.crud import get_avatar
from backend.modules.users.models import User, UserAvatar

router = APIRouter(prefix="/api/auth", tags=["auth"])
router.include_router(recovery_router)
MAX_AVATAR_BYTES = 128 * 1024
MAX_AVATAR_SIDE = 384


def has_avatar_dimensions(image: bytes | bytearray) -> bool:
    if not image.startswith(b"\xff\xd8") or not image.endswith(b"\xff\xd9"):
        return False
    offset = 2
    while offset + 4 <= len(image) and image[offset] == 0xFF:
        marker = image[offset + 1]
        length = int.from_bytes(image[offset + 2:offset + 4], "big")
        if marker in {0xDA, 0xD9} or length < 2 or offset + 2 + length > len(image):
            return False
        if marker in {0xC0, 0xC1, 0xC2} and length >= 8:
            height = int.from_bytes(image[offset + 5:offset + 7], "big")
            width = int.from_bytes(image[offset + 7:offset + 9], "big")
            return 0 < width <= MAX_AVATAR_SIDE and 0 < height <= MAX_AVATAR_SIDE
        offset += 2 + length
    return False


async def read_avatar_upload(request: Request) -> bytes:
    if request.headers.get("content-type") != "image/jpeg":
        raise HTTPException(415, "Аватар должен быть в формате JPEG.")

    image = bytearray()
    async for chunk in request.stream():
        if len(image) + len(chunk) > MAX_AVATAR_BYTES:
            raise HTTPException(413, "Аватар превышает допустимый размер.")
        image.extend(chunk)
    if not has_avatar_dimensions(image):
        raise HTTPException(422, "Не удалось прочитать изображение.")
    return bytes(image)


def build_profile(db: Session, user: User) -> ProfileRead:
    access = resolve_access(db, user)
    department = db.get(Department, user.department_id) if user.department_id is not None else None
    position = db.get(Position, user.position_id) if user.position_id is not None else None

    return ProfileRead(
        id=user.id,
        email=user.email,
        first_name=user.first_name,
        last_name=user.last_name,
        avatar=get_avatar(db, user),
        birthday=user.birthday,
        location=user.location,
        phone=user.phone,
        about=user.about,
        hired_at=user.hired_at,
        department=department.name if department and department.deleted_at is None else None,
        position=position.name if position and position.deleted_at is None else None,
        is_active=user.is_active,
        permissions=sorted(access.codes),
        permission_names=sorted(access.names),
        section_access=access.levels,
        groups=list_user_group_names(db, user.id),
    )


def load_current_user(db: Session, user_id: int, *, for_update: bool = False) -> User:
    user = db.get(User, user_id, with_for_update=for_update)
    if user is None or user.deleted_at is not None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User is inactive",
        )
    return user


@router.post("/login", response_model=TokenResponse)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> TokenResponse:
    result = db.execute(
        select(User).where(
            User.email == payload.email.lower(),
            User.deleted_at.is_(None),
        )
    )
    user = result.scalar_one_or_none()

    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password",
        )

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User is inactive",
        )

    token = create_access_token(str(user.id))
    if payload.remember or COOKIE_NAME in request.cookies:
        replace_browser_session(request, response, db, user if payload.remember else None)
    return TokenResponse(access_token=token)


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, db: Session = Depends(get_db)) -> None:
    cookie = request.cookies.get(COOKIE_NAME)
    if cookie is None:
        return
    if request.headers.get(SESSION_HEADER) != session_marker(cookie):
        raise HTTPException(409, "Сессия в браузере уже изменилась.")
    replace_browser_session(request, response, db)


@router.get("/me", response_model=ProfileRead)
def read_current_user(
    current_user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> ProfileRead:
    return build_profile(db, load_current_user(db, current_user_id))


@router.patch("/me", response_model=ProfileRead)
def update_current_user(
    data: ProfileUpdate,
    current_user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> ProfileRead:
    user = load_current_user(db, current_user_id, for_update=True)
    fields = data.model_dump(exclude_unset=True)
    if "avatar" in fields and (uploaded_avatar := db.get(UserAvatar, user.id)) is not None:
        db.delete(uploaded_avatar)
    for field, value in fields.items():
        setattr(user, field, value)
    db.commit()
    db.refresh(user)
    return build_profile(db, user)


@router.put("/me/avatar", response_model=ProfileRead)
def upload_current_user_avatar(
    current_user_id: Annotated[int, Depends(get_current_user_id)],
    image: Annotated[bytes, Depends(read_avatar_upload)],
    db: Session = Depends(get_db),
) -> ProfileRead:
    user = load_current_user(db, current_user_id, for_update=True)
    statement = insert(UserAvatar).values(user_id=user.id, image=image)
    db.execute(statement.on_conflict_do_update(
        index_elements=[UserAvatar.user_id], set_={"image": statement.excluded.image},
    ))
    db.commit()
    return build_profile(db, user)


@router.put("/me/password")
def change_current_user_password(
    data: ChangePasswordRequest,
    current_user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    user = load_current_user(db, current_user_id, for_update=True)
    if not verify_password(data.current_password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect",
        )
    user.password_hash = hash_password(data.new_password)
    db.commit()
    return {"ok": True}
