from datetime import date
from io import BytesIO

import pytest
from openpyxl import Workbook

from app.services.egr_liquidation_decisions import DOCUMENTS, HEADINGS, parse_workbook


START = date(2026, 11, 24)
END = date(2026, 11, 29)
DECISION = ("191395420", date(2026, 11, 26), "00500", " Минский городской  исполнительный комитет ")


def workbook_payload(kind, publication, records, *, headings=HEADINGS):
    workbook = Workbook()
    sheet = workbook.active
    sheet.append([f"{DOCUMENTS[kind][1]} ({publication})"])
    sheet.append([])
    sheet.append(list(headings))
    for record in records:
        sheet.append(record)
    stream = BytesIO()
    workbook.save(stream)
    workbook.close()
    return stream.getvalue()


@pytest.mark.parametrize("kind", ["jur", "ip"])
def test_reads_dated_decisions_and_deduplicates_the_exact_same_row(kind):
    workbook = workbook_payload(kind, "30.11.2026", [
        DECISION, DECISION, (191395421, "23.11.2026", 500, "Регистрирующий орган"),
    ])
    assert parse_workbook(workbook, kind, START, END) == [{
        "unp": 191395420,
        "subject_kind": kind,
        "decision_date": date(2026, 11, 26),
        "authority_code": 500,
        "authority_name": "Минский городской исполнительный комитет",
        "snapshot_date": date(2026, 11, 30),
    }]


def test_missing_or_stale_workbook_cannot_confirm_an_empty_window():
    with pytest.raises(ValueError, match="stale publication date"):
        parse_workbook(workbook_payload("jur", "27.11.2026", [DECISION]), "jur", START, END)
    with pytest.raises(ValueError, match="Empty EGR"):
        parse_workbook(workbook_payload("jur", "30.11.2026", []), "jur", START, END)
    with pytest.raises(ValueError, match="Missing headings"):
        parse_workbook(workbook_payload("jur", "30.11.2026", [DECISION], headings=["УНП"]), "jur", START, END)


def test_conflicting_registrar_names_are_rejected():
    payload = workbook_payload("jur", "30.11.2026", [DECISION, (*DECISION[:3], "Другой орган")])
    with pytest.raises(ValueError, match="Conflicting registrar names"):
        parse_workbook(payload, "jur", START, END)
