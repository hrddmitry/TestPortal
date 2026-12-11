from dataclasses import dataclass

from sqlalchemy import literal, select, union_all
from sqlalchemy.orm import Session

from backend.modules.access.public_api import Department, Position
from backend.modules.groups.public_api import list_user_group_ids
from backend.modules.permissions.models import Permission, Scope, section_assignments
from backend.modules.permissions.sections import BUILTIN_NAMES, LEGACY_SETTINGS_RIGHTS, SECTIONS, Level, extra_section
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

        if section.key == "colleagues" and "users.manage" in rules:
            inherited = rules["users.manage"]
            if section.key not in personal:
                inherited = capabilities.get("users.manage", inherited)
            allowed = personal.get("users.manage", inherited)
            _apply_code(codes, "users.manage", level != Level.DENY and bool(allowed))

        if codes & management:
            codes.add(view_code)
            levels[section.key] = Level.MANAGE
        else:
            levels[section.key] = Level.VIEW if view_code in codes else Level.DENY

    can_assign_permissions = "permissions.manage" in codes
    settings_admin = set(LEGACY_SETTINGS_RIGHTS) | {"settings.groups_view"}
    codes.difference_update(settings_admin)
    for code, legacy_code in LEGACY_SETTINGS_RIGHTS.items():
        allowed = rules.get(code, can_assign_permissions and legacy_code in codes)
        _apply_code(codes, code, bool(allowed))
    if "settings.groups_manage" in codes or can_assign_permissions and "groups.view" in codes:
        codes.add("settings.groups_view")

    if can_assign_permissions and "colleagues.view" in codes:
        codes.add("colleagues.wallet_manage")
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

    if codes & settings_admin and levels["settings"] == Level.DENY:
        codes.add("settings.view")
        levels["settings"] = Level.VIEW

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
