from dataclasses import dataclass
from enum import IntEnum


class Level(IntEnum):
    DENY = 0
    VIEW = 1
    MANAGE = 2


@dataclass(frozen=True)
class Section:
    key: str
    name: str
    default: Level = Level.VIEW
    management: tuple[str, ...] = ()

    @property
    def management_codes(self) -> tuple[str, ...]:
        return (f"{self.key}.manage", *self.management)


SECTIONS = (
    Section("site", "Наш сайт"),
    Section("colleagues", "Коллеги", Level.VIEW, ("users.manage",)),
    Section("heroes", "Герои"),
    Section("achievements", "Достижения"),
    Section("store", "Магазин"),
    Section("tasks", "Задания"),
    Section("quests", "Квесты"),
    Section("ratings", "Рейтинги"),
    Section("company", "Компания"),
    Section("knowledge", "База знаний"),
    Section("training", "Обучение"),
    Section("tests", "Тесты"),
    Section("groups", "Группы", Level.DENY),
    Section("events", "Лог событий"),
    Section("settings", "Настройки портала", Level.DENY, ("permissions.manage", "access.manage")),
)

SECTIONS_BY_KEY = {section.key: section for section in SECTIONS}
BUILTIN_RIGHTS = {
    "training.review": "Проверка",
    "tasks.review": "Проверка заданий",
    "colleagues.wallet_manage": "Управление валютами сотрудников",
}
BUILTIN_NAMES = BUILTIN_RIGHTS | {
    "access.manage": "Управление отделами и должностями",
    "groups.manage": "Управление группами",
    "permissions.manage": "Управление правами",
    "users.manage": "Управление сотрудниками",
}


def extra_section(code: str) -> str | None:
    section, separator, capability = code.partition(".")
    if separator and section in SECTIONS_BY_KEY and capability and capability not in {"view", "manage"}:
        return section
    return None
