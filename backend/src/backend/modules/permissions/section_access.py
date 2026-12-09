from dataclasses import dataclass

from sqlalchemy import literal, select, union_all
from sqlalchemy.orm import Session

from backend.modules.access.public_api import Department, Position
from backend.modules.groups.public_api import list_user_group_ids
from backend.modules.permissions.models import Permission, Scope, section_assignments
from backend.modules.permissions.sections import BUILTIN_NAMES, SECTIONS, Level, extra_section
from backend.modules.users.models import User

@dataclass
class SectionAccess:
    levels: dict[str, Level]
    codes: set[str]
    names: set[str]


def resolve_access(db: Session, user: User, *, include_inactive_groups: bool = False) -> SectionAccess:
    rules, personal, capabilities, defaults = _user_rules(db, user, include_inactive_groups=include_inactive_groups)
    codes = {code for code, enabled in (defaults | capabilities).items() if enabled}
    levels = {}
    for section in SECTIONS:
        level = rules.get(section.key)
        management = set(section.management_codes)
        view_code = f"{section.key}.view"
        section_codes = management | {view_code}
        if level is not None:
            codes.difference_update(section_codes)
            if level >= Level.VIEW:
                codes.add(view_code)
            if level == Level.MANAGE:
                codes.update(management)
        elif section.default == Level.VIEW and capabilities.get(view_code) != 0:
            codes.add(view_code)

        if section.key not in personal:
            for code in section_codes & capabilities.keys():
                _apply_code(codes, code, bool(capabilities[code]))

        if codes & management:
            codes.add(view_code)
            levels[section.key] = Level.MANAGE
        else:
            levels[section.key] = Level.VIEW if view_code in codes else Level.DENY

    for code in codes | rules.keys():
        section = extra_section(code)
        if section is None:
            continue
        if levels[section] == Level.DENY:
            codes.discard(code)
        elif code in personal:
            _apply_code(codes, code, bool(personal[code]))
        elif code in capabilities:
            _apply_code(codes, code, bool(capabilities[code]))
        elif code in rules:
            _apply_code(codes, code, bool(rules[code]))

    registered = dict(db.execute(select(Permission.code, Permission.name).where(Permission.code.in_(codes))).all())
    names = set()
    for code in codes:
        name = registered.get(code, "").strip()
        # Старые записи могли потерять кириллицу при импорте названий.
        if not name or name == code or "??" in name or "\ufffd" in name:
            name = BUILTIN_NAMES.get(code)
        if name:
            names.add(name)
    return SectionAccess(levels, codes, names)


def _apply_code(codes: set[str], code: str, enabled: bool) -> None:
    if enabled:
        codes.add(code)
    else:
        codes.discard(code)


def _user_rules(db: Session, user: User, *, include_inactive_groups: bool):
    direct = section_assignments["users"]
    queries = [
        select(direct.c.key, direct.c.value, literal("users"), direct.c.scope)
        .where(direct.c.subject_id == user.id)
    ]
    for subject, model, subject_id in (
        ("departments", Department, user.department_id),
        ("positions", Position, user.position_id),
    ):
        if subject_id is not None:
            table = section_assignments[subject]
            queries.append(
                select(table.c.key, table.c.value, literal(subject), literal(Scope.ASSIGNMENT))
                .join(model, model.id == table.c.subject_id)
                .where(table.c.subject_id == subject_id, model.deleted_at.is_(None))
            )
    if ids := list_user_group_ids(db, user.id, include_inactive=include_inactive_groups):
        table = section_assignments["groups"]
        queries.append(
            select(table.c.key, table.c.value, literal("groups"), literal(Scope.ASSIGNMENT))
            .where(table.c.subject_id.in_(ids))
        )

    by_subject: dict[str, dict[str, int]] = {"groups": {}, "departments": {}, "positions": {}, "users": {}}
    defaults: dict[str, int] = {}
    capabilities: dict[str, int] = {}
    for key, value, subject, scope in db.execute(union_all(*queries)):
        if scope == Scope.DEFAULT:
            defaults[key] = value
            continue
        if scope == Scope.CAPABILITY:
            capabilities[key] = value
            continue
        current = by_subject[subject]
        if subject == "groups":
            # У пользователя может быть несколько групп одного приоритета.
            previous = current.get(key, value)
            current[key] = max(previous, value) if previous and value else 0
        else:
            current[key] = value
    personal = by_subject["users"]
    rules = by_subject["groups"] | by_subject["departments"] | by_subject["positions"] | personal
    return rules, personal, capabilities, defaults
