from datetime import date
from tempfile import SpooledTemporaryFile
from typing import BinaryIO, Callable
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException
from fastapi.responses import StreamingResponse
from openpyxl.cell import WriteOnlyCell
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Font
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from starlette.background import BackgroundTask

XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
EXCEL_ROWS = 1_048_576
EXCEL_EXACT_INTEGER = 999_999_999_999_999
BODY_FONT = Font(name="Helvetica Neue", size=10, color="243446")
TEXT_ALIGNMENT = Alignment(vertical="center", wrap_text=True)
NUMBER_ALIGNMENT = Alignment(horizontal="right", vertical="center")
EXPORT_LOCK_NAMESPACE = 0x5458454C
EXPORT_SLOTS = 2
EXPORT_CHUNK_SIZE = 64 * 1024


def report_timezone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise HTTPException(422, "Часовой пояс недоступен.") from exc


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
        # Пользовательский текст и большие целые не преобразуются в формулы и числа.
        cell.data_type = "s"
    elif isinstance(value, date):
        cell.number_format = "dd.mm.yyyy"
    return cell


def xlsx_download(db: Session, filename: str, write: Callable[[BinaryIO], None]) -> StreamingResponse:
    # Слоты общие для всех XLSX-отчётов и экземпляров API.
    for slot in range(EXPORT_SLOTS):
        if db.scalar(select(func.pg_try_advisory_xact_lock(EXPORT_LOCK_NAMESPACE, slot))):
            break
    else:
        raise HTTPException(503, "Сейчас формируются другие отчёты. Повторите выгрузку чуть позже.",
                            headers={"Retry-After": "5"})
    output = SpooledTemporaryFile(max_size=1024 * 1024, mode="w+b")
    try:
        write(output)
        size = output.tell()
        output.seek(0)
        db.rollback()
    except BaseException:
        output.close()
        raise
    return StreamingResponse(
        iter(lambda: output.read(EXPORT_CHUNK_SIZE), b""),
        media_type=XLSX_MIME,
        headers={"Content-Disposition": f'attachment; filename="{filename}"', "Content-Length": str(size)},
        background=BackgroundTask(output.close),
    )
