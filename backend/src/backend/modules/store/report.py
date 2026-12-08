from textwrap import wrap
from typing import BinaryIO
from zoneinfo import ZoneInfo

from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.core.xlsx import EXCEL_ROWS, data_cell
from backend.modules.store.models import Order
from backend.modules.users.public_api import User, colleague_full_name

HEADERS = (
    "ID заказа", "ID товара", "Наименование товара", "ID инициатора", "Инициатор", "Статус",
    "Комментарий", "Дата заказа", "Количество", "Стоимость ед.", "Сумма",
)
WIDTHS = (13, 13, 56, 16, 29, 17, 48, 23, 13, 19, 19)
STATUSES = {"new": "Новый", "processing": "В обработке", "fulfilled": "Выдан", "cancelled": "Отменён"}
HEADER_FONT = Font(bold=True, color="243446")
HEADER_FILL = PatternFill(fill_type="solid", fgColor="E9EFF7")
HEADER_ALIGNMENT = Alignment(vertical="center", wrap_text=True)
NUMERIC_COLUMNS = {0, 1, 3, 8, 9, 10}


def new_sheet(book: Workbook, index: int):
    sheet = book.create_sheet("main" if index == 1 else f"main {index}")
    sheet.freeze_panes = "A2"
    sheet.row_dimensions[1].height = 25
    header = []
    for column, (title, width) in enumerate(zip(HEADERS, WIDTHS, strict=True), start=1):
        sheet.column_dimensions[get_column_letter(column)].width = width
        cell = WriteOnlyCell(sheet, value=title)
        cell.font = HEADER_FONT
        cell.fill = HEADER_FILL
        cell.alignment = HEADER_ALIGNMENT
        header.append(cell)
    sheet.append(header)
    return sheet


def orders_xlsx(db: Session, conditions: list, zone: ZoneInfo, output: BinaryIO) -> None:
    buyer_name = func.coalesce(func.nullif(colleague_full_name(), ""), User.email).label("buyer_name")
    statement = select(
        Order.id, Order.product_id, Order.product_title, Order.buyer_id, buyer_name, Order.status,
        Order.comment, Order.created_at, Order.quantity, Order.unit_price,
    ).join(User, User.id == Order.buyer_id).where(*conditions).order_by(Order.id.desc())

    book = Workbook(write_only=True)
    index = row_number = 1
    sheet = new_sheet(book, index)
    with db.execute(statement.execution_options(yield_per=1000)) as rows:
        for row in rows:
            if row_number == EXCEL_ROWS:
                sheet.auto_filter.ref = f"A1:K{row_number}"
                sheet.close()
                index += 1
                sheet = new_sheet(book, index)
                row_number = 1
            row_number += 1
            values = (
                row.id, row.product_id, row.product_title, row.buyer_id, row.buyer_name, STATUSES[row.status],
                row.comment or None, row.created_at.astimezone(zone).strftime("%d.%m.%Y, %H:%M"),
                row.quantity, row.unit_price, row.quantity * row.unit_price,
            )
            lines = max(sum(max(1, len(wrap(line, WIDTHS[column] - 4))) for line in (values[column] or "").split("\n"))
                        for column in (2, 4, 6))
            if lines > 1:
                sheet.row_dimensions[row_number].height = min(lines * 15, 406)
            sheet.append([data_cell(sheet, value, number=column in NUMERIC_COLUMNS)
                          for column, value in enumerate(values)])
    sheet.auto_filter.ref = f"A1:K{row_number}"
    book.save(output)
