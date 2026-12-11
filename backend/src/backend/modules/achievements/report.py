from datetime import date, datetime, time, timedelta
from typing import BinaryIO
from zoneinfo import ZoneInfo

from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from sqlalchemy import select
from sqlalchemy.orm import Session, aliased

from backend.core.search import matches_text
from backend.core.xlsx import EXCEL_ROWS, data_cell
from backend.modules.access.public_api import Department, Position
from backend.modules.achievements.models import Achievement, Grant
from backend.modules.users.public_api import User, colleague_full_name
from backend.modules.wallet.public_api import reporting_transactions

COLUMNS = (
    ("ID сотрудника", 16), ("Сотрудник", 30), ("Текущий отдел", 26), ("Текущая должность", 26),
    ("ID достижения", 16), ("Достижение", 38), ("ID присвоения", 16), ("Дата присвоения", 22),
    ("Источник", 26), ("ID заказа или события", 24), ("ID присвоившего", 19), ("Кто присвоил", 28),
    ("Статус", 16), ("Дата отзыва", 22), ("ID отозвавшего", 18), ("Кто отозвал", 28),
    ("Дата просмотра", 22), ("Сумма награды", 19), ("Валюта", 24), ("ID транзакции", 22),
    ("Комментарий к уведомлению", 52),
)
SOURCES = {"manual": "Ручное присвоение", "rule": "Автоматическое правило", "store": "Выдача заказа"}
HEADER_FONT = Font(bold=True, color="243446")
HEADER_FILL = PatternFill(fill_type="solid", fgColor="E9EFF7")
HEADER_ALIGNMENT = Alignment(vertical="center", wrap_text=True)
LAST_COLUMN = get_column_letter(len(COLUMNS))


def grant_rows(db: Session, start: date, end: date, zone: ZoneInfo, search: str):
    issuer = aliased(User)
    revoker = aliased(User)
    transactions = reporting_transactions("achievements").subquery()
    query = select(
        Grant.user_id, colleague_full_name().label("recipient"),
        Department.name.label("department"), Position.name.label("position"),
        Grant.achievement_id, Achievement.title, Grant.id, Grant.created_at, Grant.source, Grant.event_key,
        Grant.actor_id, colleague_full_name(issuer).label("issuer"),
        Grant.revoked_at, Grant.revoked_by_id, colleague_full_name(revoker).label("revoker"),
        Grant.acknowledged_at, transactions.c.amount, transactions.c.currency_name,
        Grant.transaction_id, Grant.notification_comment,
    ).select_from(Grant).join(Achievement, Achievement.id == Grant.achievement_id).join(
        User, User.id == Grant.user_id,
    ).outerjoin(Department, Department.id == User.department_id).outerjoin(
        Position, Position.id == User.position_id,
    ).outerjoin(issuer, issuer.id == Grant.actor_id).outerjoin(
        revoker, revoker.id == Grant.revoked_by_id,
    ).outerjoin(transactions, transactions.c.id == Grant.transaction_id).where(
        Grant.created_at >= datetime.combine(start, time.min, tzinfo=zone),
    )
    if end < date.max:
        query = query.where(Grant.created_at < datetime.combine(end + timedelta(days=1), time.min, tzinfo=zone))
    if search := search.strip():
        query = query.where(matches_text(Achievement.title, search))
    return db.execute(query.order_by(Grant.created_at, Grant.id).execution_options(yield_per=1000))


def new_sheet(book: Workbook, index: int):
    sheet = book.create_sheet("Присвоения" if index == 1 else f"Присвоения {index}")
    sheet.freeze_panes = "C2"
    sheet.row_dimensions[1].height = 30
    header = []
    for column, (title, width) in enumerate(COLUMNS, start=1):
        sheet.column_dimensions[get_column_letter(column)].width = width
        cell = WriteOnlyCell(sheet, value=title)
        cell.font = HEADER_FONT
        cell.fill = HEADER_FILL
        cell.alignment = HEADER_ALIGNMENT
        header.append(cell)
    sheet.append(header)
    return sheet


def report_cell(sheet, value, zone: ZoneInfo):
    if isinstance(value, datetime):
        cell = data_cell(sheet, value.astimezone(zone).replace(tzinfo=None))
        cell.number_format = "dd.mm.yyyy hh:mm"
        return cell
    return data_cell(sheet, value, number=isinstance(value, int))


def grants_xlsx(db: Session, start: date, end: date, zone: ZoneInfo, search: str, output: BinaryIO) -> None:
    book = Workbook(write_only=True)
    index = row_number = 1
    sheet = new_sheet(book, index)
    with grant_rows(db, start, end, zone, search) as rows:
        for row in rows:
            if row_number == EXCEL_ROWS:
                sheet.auto_filter.ref = f"A1:{LAST_COLUMN}{row_number}"
                sheet.close()
                index += 1
                sheet = new_sheet(book, index)
                row_number = 1
            row_number += 1
            values = (
                row.user_id, row.recipient or None, row.department, row.position,
                row.achievement_id, row.title, row.id, row.created_at, SOURCES.get(row.source, row.source),
                row.event_key if row.source in {"rule", "store"} else None, row.actor_id, row.issuer or None,
                "Отозвано" if row.revoked_at else "Присвоено", row.revoked_at, row.revoked_by_id, row.revoker or None,
                row.acknowledged_at, row.amount, row.currency_name, row.transaction_id, row.notification_comment or None,
            )
            sheet.append([report_cell(sheet, value, zone) for value in values])
    sheet.auto_filter.ref = f"A1:{LAST_COLUMN}{row_number}"
    book.save(output)
