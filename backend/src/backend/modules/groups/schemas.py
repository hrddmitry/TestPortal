from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class GroupBase(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    name: str = Field(min_length=1, max_length=255)
    description: str | None = None


class GroupCreate(GroupBase):
    pass


class GroupUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = None


class GroupRead(GroupBase):
    id: int
    created_at: datetime
    updated_at: datetime | None
    deleted_at: datetime | None


class MemberOption(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    first_name: str | None
    last_name: str | None


class GroupMemberRead(MemberOption):
    manual: bool
    via_department: bool
    via_position: bool


class DirectoryOption(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str


class GroupOptions(BaseModel):
    users: list[MemberOption]
    departments: list[DirectoryOption]
    positions: list[DirectoryOption]


class GroupRules(BaseModel):
    department_ids: set[int]
    position_ids: set[int]
