"""Import the official EGR workbooks with decisions by registering authorities."""
from datetime import date
from io import BytesIO
import re

import requests
from openpyxl import load_workbook
from sqlalchemy import or_, text
from sqlalchemy.dialects.postgresql import insert

from app.database.models import EGRLiquidationDecision
from app.services.egr_contract import egr_date


DOCUMENTS = {
    "jur": (
        "https://egr.gov.by/egrmobile/api/documentation/JurLikvidList.xlsx",
        "Перечень юридических лиц, ликвидируемых по решению регистрирующих органов",
    ),
    "ip": (
        "https://egr.gov.by/egrmobile/api/documentation/IPLikvidList.xlsx",
        "Перечень индивидуальных предпринимателей, деятельность которых прекращается по решению регистрирующих органов",
    ),
}
HEADINGS = (
    "УНП", "Дата решения", "Номер органа учета", "Орган учета, принявший решение об ликвидации",
)
MAX_WORKBOOK_BYTES = 16 * 1024 * 1024


def download_workbook(url: str) -> bytes:
    data = bytearray()
    with requests.get(url, stream=True, timeout=(10, 30)) as response:
        response.raise_for_status()
        for chunk in response.iter_content(chunk_size=64 * 1024):
            data.extend(chunk)
            if len(data) > MAX_WORKBOOK_BYTES:
                raise ValueError("EGR liquidation workbook exceeds the size limit")
    return bytes(data)


def parse_workbook(payload: bytes, subject_kind: str, start: date, end: date) -> list[dict]:
    workbook = load_workbook(BytesIO(payload), read_only=True, data_only=True)
    try:
        rows = enumerate(workbook.active.values, 1)
        _, title_row = next(rows, (0, ()))
        title = " ".join(str(title_row[0] or "").split()) if title_row else ""
        expected_title = DOCUMENTS[subject_kind][1]
        match = re.fullmatch(re.escape(expected_title) + r"\s*\((\d{2}\.\d{2}\.\d{4})\)", title)
        snapshot_date = egr_date(match.group(1)) if match else None
        if snapshot_date is None or snapshot_date < end:
            raise ValueError(f"EGR {subject_kind} liquidation workbook has a missing or stale publication date")

        for row_no, row in rows:
            headings = [" ".join(str(value or "").split()) for value in row]
            if all(heading in headings for heading in HEADINGS):
                columns = [headings.index(heading) for heading in HEADINGS]
                break
            if row_no >= 10:
                raise ValueError(f"Missing headings in EGR {subject_kind} liquidation workbook")
        else:
            raise ValueError(f"Missing headings in EGR {subject_kind} liquidation workbook")

        records = {}
        source_rows = 0
        for row_no, row in rows:
            if not any(value is not None and value != "" for value in row):
                continue
            source_rows += 1
            unp, value, authority_code, authority_name = (row[column] if column < len(row) else None for column in columns)
            decision_date = egr_date(value)
            if decision_date is None:
                raise ValueError(f"Invalid EGR {subject_kind} liquidation decision date at row {row_no}")
            if not start <= decision_date <= end:
                continue
            unp = str(unp or "").strip()
            code = str(authority_code or "").strip()
            name = " ".join(str(authority_name or "").split())
            if not re.fullmatch(r"[0-9]{9}", unp) or int(unp) == 0 or not re.fullmatch(r"[0-9]{1,9}", code) or not name:
                raise ValueError(f"Invalid EGR {subject_kind} liquidation decision identity at row {row_no}")
            key = (int(unp), decision_date, int(code))
            if key in records and records[key]["authority_name"] != name:
                raise ValueError(f"Conflicting registrar names in EGR {subject_kind} liquidation workbook at row {row_no}")
            records[key] = dict(unp=key[0], subject_kind=subject_kind, decision_date=decision_date,
                                authority_code=key[2], authority_name=name, snapshot_date=snapshot_date)
        if not source_rows:
            raise ValueError(f"Empty EGR {subject_kind} liquidation workbook")
        return list(records.values())
    finally:
        workbook.close()


def sync_liquidation_decisions(db, start: date, end: date) -> dict:
    if start > end:
        raise ValueError("Invalid EGR liquidation decision window")
    parsed = {kind: parse_workbook(download_workbook(url), kind, start, end)
              for kind, (url, _) in DOCUMENTS.items()}
    locked = db.execute(text(
        "SELECT pg_try_advisory_xact_lock(hashtext('egr:liquidation_decisions'))"
    )).scalar_one()
    if not locked:
        return {"status": "already_running"}

    table = EGRLiquidationDecision.__table__
    modified = 0
    for records in parsed.values():
        for offset in range(0, len(records), 500):
            stmt = insert(table).values(records[offset:offset + 500])
            modified += db.execute(stmt.on_conflict_do_update(
                index_elements=list(table.primary_key.columns),
                set_={"authority_name": stmt.excluded.authority_name, "snapshot_date": stmt.excluded.snapshot_date},
                where=or_(
                    stmt.excluded.snapshot_date > table.c.snapshot_date,
                    (stmt.excluded.snapshot_date == table.c.snapshot_date)
                    & stmt.excluded.authority_name.is_distinct_from(table.c.authority_name),
                ),
            )).rowcount
    db.commit()
    return {"status": "complete", "date_from": start.isoformat(), "date_to": end.isoformat(),
            "jur": len(parsed["jur"]), "ip": len(parsed["ip"]), "changed": modified}
