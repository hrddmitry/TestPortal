from datetime import date, datetime, time, timedelta
from io import BytesIO
from textwrap import wrap
from zoneinfo import ZoneInfo

from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.workbook.properties import CalcProperties
from sqlalchemy import ColumnElement, and_, select
from sqlalchemy.orm import Session

from backend.modules.tasks.models import Attempt, TaskEvent, TaskTemplate
from backend.modules.users.public_api import User, colleague_full_name
from backend.modules.wallet.public_api import reporting_transactions

XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
HEADERS = (
    "ID пользователя", "Дата взятия задания в работу", "Фамилия Имя", "Баланс до", "Сумма награды за задание",
    "Баланс после", "Название задания", "Комментарий", "Название валюты", "ID транзакции",
)
COLUMN_WIDTHS = (19, 34, 30, 21, 31, 21, 42, 60, 25, 23)
EXCEL_ROWS = 1_048_576
EXCEL_EXACT_INTEGER = 999_999_999_999_999
BODY_FONT = Font(name="Helvetica Neue", size=10, color="243446")
HEADER_FONT = Font(name="Helvetica Neue", size=10, bold=True, color="233B50")
HEADER_FILL = PatternFill(fill_type="solid", fgColor="F2F2F2")
TEXT_ALIGNMENT = Alignment(vertical="center", wrap_text=True)
NUMBER_ALIGNMENT = Alignment(horizontal="right", vertical="center")


def history_rows(db: Session, start: date, end: date, zone: ZoneInfo, scope: ColumnElement[bool] | None):
    transactions = reporting_transactions("tasks").subquery()
    comment = select(TaskEvent.comment).where(
        TaskEvent.attempt_id == Attempt.id, TaskEvent.kind.in_(("revision", "failed", "approved")),
    ).order_by(TaskEvent.id.desc()).limit(1).scalar_subquery()
    query = select(
        Attempt.user_id,
        Attempt.started_at,
        colleague_full_name().label("full_name"),
        transactions.c.balance_before,
        transactions.c.amount,
        transactions.c.balance_after,
        TaskTemplate.title,
        comment.label("review_comment"),
        transactions.c.currency_name,
        transactions.c.id.label("transaction_id"),
    ).select_from(Attempt).join(TaskTemplate, TaskTemplate.id == Attempt.task_id).join(
        User, User.id == Attempt.user_id,
    ).outerjoin(transactions, and_(
        transactions.c.id == Attempt.wallet_transaction_id, transactions.c.user_id == Attempt.user_id,
    )).where(Attempt.started_at >= datetime.combine(start, time.min, tzinfo=zone))
    if end < date.max:
        query = query.where(Attempt.started_at < datetime.combine(end + timedelta(days=1), time.min, tzinfo=zone))
    if scope is not None:
        query = query.where(scope)
    return db.execute(query.order_by(Attempt.started_at, Attempt.id).execution_options(yield_per=1000))


def new_sheet(book: Workbook, index: int):
    sheet = book.create_sheet("Задания" if index == 1 else f"Задания {index}")
    sheet.freeze_panes = "A2"
    sheet.sheet_view.showGridLines = False
    sheet.sheet_format.defaultRowHeight = 14
    sheet.row_dimensions[1].height = 30
    for column, width in enumerate(COLUMN_WIDTHS, start=1):
        sheet.column_dimensions[get_column_letter(column)].width = width
    cells = []
    for title in HEADERS:
        cell = WriteOnlyCell(sheet, value=title)
        cell.font = HEADER_FONT
        cell.fill = HEADER_FILL
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cells.append(cell)
    sheet.append(cells)
    return sheet


def data_cell(sheet, value, *, number: bool = False):
    if value is None:
        return None
    if isinstance(value, int) and abs(value) > EXCEL_EXACT_INTEGER:
        value = str(value)
    if isinstance(value, str):
        value = ILLEGAL_CHARACTERS_RE.sub("", value)
    cell = WriteOnlyCell(sheet, value=value)
    cell.font = BODY_FONT
    cell.alignment = NUMBER_ALIGNMENT if number else TEXT_ALIGNMENT
    if isinstance(value, str):
        # Комментарии и названия остаются текстом, даже когда начинаются со знака формулы.
        cell.data_type = "s"
    elif isinstance(value, date):
        cell.number_format = "dd.mm.yyyy"
    return cell


def wrapped_lines(value: str | None, width: int) -> int:
    if not value:
        return 1
    return sum(max(1, len(wrap(line, width))) for line in value.splitlines())


def history_xlsx(db: Session, start: date, end: date, zone: ZoneInfo, scope: ColumnElement[bool] | None) -> bytes:
    book = Workbook(write_only=True)
    book.calculation = CalcProperties(calcMode="autoNoTable", iterate=True, iterateCount=100, iterateDelta=0.001)
    index = row_number = 1
    sheet = new_sheet(book, index)
    with history_rows(db, start, end, zone, scope) as rows:
        for row in rows:
            if row_number == EXCEL_ROWS:
                sheet.auto_filter.ref = f"A1:J{row_number}"
                sheet.close()
                index += 1
                sheet = new_sheet(book, index)
                row_number = 1
            row_number += 1
            lines = max(wrapped_lines(value, COLUMN_WIDTHS[column] - 4) for column, value in (
                (2, row.full_name), (6, row.title), (7, row.review_comment), (8, row.currency_name),
            ))
            if lines > 1:
                sheet.row_dimensions[row_number].height = min(lines * 14, 406)
            sheet.append([
                data_cell(sheet, str(row.user_id), number=True),
                data_cell(sheet, row.started_at.astimezone(zone).date()),
                data_cell(sheet, row.full_name),
                data_cell(sheet, row.balance_before, number=True),
                data_cell(sheet, row.amount, number=True),
                data_cell(sheet, row.balance_after, number=True),
                data_cell(sheet, row.title),
                data_cell(sheet, row.review_comment or None),
                data_cell(sheet, row.currency_name),
                data_cell(sheet, str(row.transaction_id) if row.transaction_id is not None else None, number=True),
            ])
    sheet.auto_filter.ref = f"A1:J{row_number}"
    with BytesIO() as output:
        book.save(output)
        return output.getvalue()
