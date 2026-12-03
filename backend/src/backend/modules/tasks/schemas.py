from typing import Annotated, Literal, Self

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, model_validator

from backend.modules.wallet.public_api import MAX_AMOUNT

EntityId = Annotated[int, Field(strict=True, gt=0, le=2_147_483_647)]
LongText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=12000, pattern=r"^[^\x00]*$")]


class TemplateInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120, pattern=r"^[^\x00]+$")]
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=4000, pattern=r"^[^\x00]*$")] = ""


class TemplateUpdate(TemplateInput):
    version: EntityId


class TemplateRead(TemplateUpdate):
    model_config = ConfigDict(from_attributes=True)

    id: int


class Audience(BaseModel):
    model_config = ConfigDict(extra="forbid")

    users: set[EntityId] = Field(default_factory=set, max_length=2000)
    groups: set[EntityId] = Field(default_factory=set, max_length=2000)
    departments: set[EntityId] = Field(default_factory=set, max_length=2000)
    positions: set[EntityId] = Field(default_factory=set, max_length=2000)


class TaskInput(TemplateInput):
    version: EntityId | None = None
    published: bool = False
    deadline: AwareDatetime | None = None
    responsible_id: EntityId | None = None
    all_users: bool = False
    audience: Audience = Field(default_factory=Audience)
    repeatable: bool = False
    cooldown_value: Annotated[int, Field(strict=True, ge=1, le=3650)] | None = None
    cooldown_unit: Literal["hours", "days"] | None = None
    currency_id: EntityId | None = None
    reward_amount: Annotated[int, Field(gt=0, le=MAX_AMOUNT)] | None = None
    remove_cover: bool = False
    remove_materials: set[EntityId] = Field(default_factory=set)

    @model_validator(mode="after")
    def check_options(self) -> Self:
        if (self.cooldown_value is None) != (self.cooldown_unit is None):
            raise ValueError("Укажите величину и единицу интервала.")
        if not self.repeatable and self.cooldown_value is not None:
            raise ValueError("Интервал доступен для повторяемых заданий.")
        if (self.currency_id is None) != (self.reward_amount is None):
            raise ValueError("Укажите валюту и целую сумму награды.")
        if self.published and not (self.all_users or any(self.audience.model_dump().values())):
            raise ValueError("Для публикации выберите участников.")
        return self


class ReviewInput(BaseModel):
    submission_id: EntityId
    decision: Literal["approved", "revision", "failed"]
    comment: LongText = ""
