"""Import saved court JSONL into PostgreSQL. Preview by default."""

import argparse
from datetime import date
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.services.court_judgments import COURTS  # noqa: E402


def source_id(value):
    value = str(value)
    if len(value) <= 19 and value.isascii() and value.isdecimal():
        number = int(value)
        if 0 < number < 2**63:
            return number
    return None


def read_record(line, number):
    try:
        row = json.loads(line)
        if not isinstance(row, dict):
            raise ValueError("expected an object")
        court_id = row["court_id"]
        case_number = row["case_number"]
        if type(court_id) is not int or court_id not in COURTS:
            raise ValueError("unknown court")
        if not isinstance(case_number, str) or not case_number.strip():
            raise ValueError("missing case number")
        process_id = source_id(row.get("process_id"))
        document_id = source_id(row.get("document_id"))
        if process_id is None or document_id is None:
            return None
        judgment_date = row.get("judgment_date")
        for field in ("document_type", "resolution", "download_url"):
            if row.get(field) is not None and not isinstance(row[field], str):
                raise ValueError(f"{field} must be a string")
        return (
            (court_id, process_id, document_id),
            case_number,
            {
                "source_document_id": document_id,
                "document_type": row.get("document_type") or None,
                "judgment_date": date.fromisoformat(judgment_date) if judgment_date else None,
                "resolution": row.get("resolution") or None,
                "download_url": row.get("download_url") or None,
                "raw_data": {"source_page": row.get("source_page")},
            },
        )
    except (ValueError, KeyError, TypeError) as exc:
        raise ValueError(f"Invalid court export row at line {number}: {type(exc).__name__}") from exc


def write_batch(db, batch):
    from sqlalchemy import select, tuple_
    from sqlalchemy.dialects.postgresql import insert

    from app.database.models import CourtCase, CourtJudgmentRecord

    cases = {}
    for (court_id, process_id, _), case_number, _ in batch:
        cases.setdefault((court_id, process_id), {
            "court_id": court_id, "source_process_id": process_id, "case_number": case_number,
        })
    case_result = db.execute(
        insert(CourtCase).values(list(cases.values())).on_conflict_do_nothing(
            index_elements=[CourtCase.court_id, CourtCase.source_process_id]
        )
    )
    existing = db.execute(
        select(CourtCase.court_id, CourtCase.source_process_id, CourtCase.id)
        .where(tuple_(CourtCase.court_id, CourtCase.source_process_id).in_(list(cases)))
    )
    case_ids = {(court_id, process_id): pk for court_id, process_id, pk in existing}
    judgment_result = db.execute(
        insert(CourtJudgmentRecord).values([
            dict(judgment, case_id=case_ids[identity[:2]]) for identity, _, judgment in batch
        ]).on_conflict_do_nothing(
            index_elements=[CourtJudgmentRecord.case_id, CourtJudgmentRecord.source_document_id]
        )
    )
    return case_result.rowcount, judgment_result.rowcount


def import_file(path, db=None):
    stats = dict(rows=0, without_source_ids=0, duplicate_rows=0, eligible_cases=0,
                 eligible_judgments=0, inserted_cases=0, inserted_judgments=0)
    seen = set()
    cases = set()
    batch = []

    def flush():
        inserted_cases, inserted_judgments = write_batch(db, batch)
        stats["inserted_cases"] += inserted_cases
        stats["inserted_judgments"] += inserted_judgments
        batch.clear()

    with path.open(encoding="utf-8-sig") as file:
        for number, line in enumerate(file, 1):
            if not line.strip():
                continue
            stats["rows"] += 1
            record = read_record(line, number)
            if record is None:
                stats["without_source_ids"] += 1
                continue
            identity = record[0]
            if identity in seen:
                stats["duplicate_rows"] += 1
                continue
            seen.add(identity)
            cases.add(identity[:2])
            if db is not None:
                batch.append(record)
                if len(batch) == 500:
                    flush()
    if batch:
        flush()
    stats.update(eligible_cases=len(cases), eligible_judgments=len(seen))
    return stats


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    parser.add_argument("--allow-partial", action="store_true", help="Read an incomplete .jsonl.partial export")
    parser.add_argument("--apply", metavar="DATABASE", help="Write to the named configured PostgreSQL database")
    args = parser.parse_args()
    if args.file.name.endswith(".jsonl.partial"):
        if not args.allow_partial:
            parser.error("Use --allow-partial to process an incomplete export")
    elif not args.file.name.endswith(".jsonl"):
        parser.error("Expected a .jsonl court export")
    if args.apply:
        from sqlalchemy import text

        from app.core.database import SessionLocal

        with SessionLocal.begin() as db:
            if db.scalar(text("SELECT current_database()")) != args.apply:
                parser.error("Configured database does not match --apply")
            stats = import_file(args.file, db)
    else:
        stats = import_file(args.file)
    print(json.dumps({"mode": "apply" if args.apply else "preview", **stats}))


if __name__ == "__main__":
    main()
