from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class DepartmentBase(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    name: str = Field(min_length=1, max_length=255)
    description: str | None = None


class DepartmentCreate(DepartmentBase):
    pass


class DirectoryUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = None
    add_users: dict[int, int | None] = Field(default_factory=dict)
    remove_users: set[int] = Field(default_factory=set)


class DepartmentUpdate(DirectoryUpdate):
    pass


class DepartmentRead(DepartmentBase):
    id: int
    created_at: datetime
    updated_at: datetime | None
    deleted_at: datetime | None


class PositionBase(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    name: str = Field(min_length=1, max_length=255)
    description: str | None = None


class PositionCreate(PositionBase):
    pass


class PositionUpdate(DirectoryUpdate):
    pass


class PositionRead(PositionBase):
    id: int
    created_at: datetime
    updated_at: datetime | None
    deleted_at: datetime | None


class DirectoryCandidate(BaseModel):
    id: int
    first_name: str | None
    last_name: str | None
    is_active: bool
    assignment_id: int | None
    assignment_name: str | None
    position_name: str | None
