from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class RoleCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    description: str | None = None


class RoleRead(BaseModel):
    id: int
    name: str
    description: str | None
    is_default: bool

    model_config = ConfigDict(from_attributes=True)


class PermissionCreate(BaseModel):
    code: str = Field(min_length=1, max_length=100)
    name: str = Field(min_length=1, max_length=255)
    description: str | None = None


class PermissionRead(BaseModel):
    id: int
    code: str
    name: str
    description: str | None

    model_config = ConfigDict(from_attributes=True)


OverrideState = Literal["inherit", "allow", "deny"]


class PermissionOverrideUpdate(BaseModel):
    permission_id: int = Field(gt=0)
    state: OverrideState


class PermissionOverridesUpdate(BaseModel):
    overrides: list[PermissionOverrideUpdate]

    @model_validator(mode="after")
    def unique_permission_ids(self) -> "PermissionOverridesUpdate":
        if len({item.permission_id for item in self.overrides}) != len(self.overrides):
            raise ValueError("Permission IDs must be unique")
        return self


class PermissionOverrideRead(PermissionOverrideUpdate):
    code: str
    name: str
    description: str | None
    role_allowed: bool
    effective: bool


class PermissionOverrideUserRead(BaseModel):
    id: int
    first_name: str | None
    last_name: str | None
    email: str

    model_config = ConfigDict(from_attributes=True)
