from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator


class UserCreate(BaseModel):
    email: EmailStr
    first_name: str
    last_name: str
    avatar: str | None = None
    birthday: date | None = None
    location: str | None = None
    phone: str | None = None
    about: str | None = None
    hired_at: date | None = None
    is_active: bool = True
    password: str = Field(min_length=8)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        return value.strip().lower()


class UserSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    first_name: str | None
    last_name: str | None


class UserRead(UserSummary):
    avatar: str | None
    birthday: date | None
    location: str | None
    phone: str | None
    about: str | None
    hired_at: date | None
    is_active: bool
    created_at: datetime
    updated_at: datetime | None
    deleted_at: datetime | None


class UserManagementRead(UserRead):
    can_edit: Literal[True] = True


class ColleagueProfile(UserSummary):
    avatar: str | None
    location: str | None
    about: str | None
    hired_at: date | None
    department: str | None
    position: str | None


class ProtectedColleagueProfile(ColleagueProfile):
    can_edit: Literal[False] = False


class ColleagueUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    first_name: str | None = Field(default=None, max_length=100)
    last_name: str | None = Field(default=None, max_length=100)
    birthday: date | None = None
    location: str | None = Field(default=None, max_length=255)
    phone: str | None = Field(default=None, max_length=50)
    about: str | None = None
    hired_at: date | None = None


class SetPasswordRequest(BaseModel):
    password: str = Field(min_length=8)
