import json

import pytest

from scripts.imports.import_court_judgments import import_file


def test_preview_counts_cases_decisions_duplicates_and_missing_source_ids(tmp_path):
    row = {
        "court_id": 151, "case_number": "case", "process_id": "42",
        "document_id": "101", "judgment_date": "2025-01-02",
    }
    rows = [row, row, dict(row, document_id=102), dict(row, court_id=152),
            dict(row, document_id=None)]
    path = tmp_path / "court.jsonl"
    path.write_text("\n".join(map(json.dumps, rows)), encoding="utf-8")
    assert import_file(path) == {
        "rows": 5, "without_source_ids": 1, "duplicate_rows": 1,
        "eligible_cases": 2, "eligible_judgments": 3,
        "inserted_cases": 0, "inserted_judgments": 0,
    }


def test_preview_reports_corrupt_line_without_echoing_content(tmp_path):
    path = tmp_path / "court.jsonl"
    path.write_text("\ninvalid line", encoding="utf-8")
    with pytest.raises(ValueError, match="line 2"):
        import_file(path)
