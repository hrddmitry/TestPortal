from datetime import date

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from backend.modules.permissions.sections import Level


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8)
    remember: bool = False


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class CurrentUser(BaseModel):
    id: int
    email: EmailStr
    first_name: str | None = None
    last_name: str | None = None
    is_active: bool

    model_config = ConfigDict(from_attributes=True)


class ProfileRead(BaseModel):
    id: int
    email: str
    first_name: str | None
    last_name: str | None
    avatar: str | None
    birthday: date | None
    location: str | None
    phone: str | None
    about: str | None
    hired_at: date | None
    department: str | None
    position: str | None
    is_active: bool
    permissions: list[str]
    permission_names: list[str]
    section_access: dict[str, Level]
    groups: list[str]


class ProfileUpdate(BaseModel):
    first_name: str | None = Field(default=None, max_length=100)
    last_name: str | None = Field(default=None, max_length=100)
    avatar: str | None = Field(default=None, max_length=500)
    birthday: date | None = None
    location: str | None = Field(default=None, max_length=255)
    phone: str | None = Field(default=None, max_length=50)
    about: str | None = None


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8)


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str = Field(pattern=r"^[1-9][0-9]{0,9}\.[A-Za-z0-9_-]{43}$")
    new_password: str = Field(min_length=8, max_length=72)

    @field_validator("new_password")
    @classmethod
    def check_password_bytes(cls, password: str) -> str:
        if len(password.encode("utf-8")) > 72 or "\x00" in password:
            raise ValueError("Пароль должен занимать не больше 72 байт и не содержать нулевой символ.")
        return password
