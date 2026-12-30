#!/usr/bin/env python3
"""Regenerate data.js from the birthday Excel sheet.

Usage:
    python scripts/build_index.py
    python scripts/build_index.py --xlsx path\\to\\date_month_id.xlsx

The sheet needs three columns: Date, Month, ID (row 1 = headers).
Only the day and month from the Date column are used; the year is ignored,
because the website's password is a birthday (day + month).
"""

from __future__ import annotations

import argparse
import calendar
import re
import sys
from datetime import date, datetime
from pathlib import Path

try:
    import openpyxl
except ImportError:  # pragma: no cover
    sys.exit("openpyxl is required. Install it with: pip install openpyxl")

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CANDIDATES = [
    ROOT / "date_month_id.xlsx",
    ROOT.parent / "date_month_id.xlsx",
]
ID_RE = re.compile(r"^[A-Za-z0-9._]{1,30}$")


def find_workbook(explicit: str | None) -> Path:
    if explicit:
        path = Path(explicit).expanduser().resolve()
        if not path.is_file():
            sys.exit(f"Excel file not found: {path}")
        return path
    for candidate in DEFAULT_CANDIDATES:
        if candidate.is_file():
            return candidate
    tried = "\n  ".join(str(p) for p in DEFAULT_CANDIDATES)
    sys.exit(f"Could not find date_month_id.xlsx. Tried:\n  {tried}\nPass --xlsx <path> to point at it.")


def parse_date_cell(value: object, row: int) -> tuple[int, int]:
    """Return (day, month) from the Date column."""
    if isinstance(value, datetime):
        return value.day, value.month
    if isinstance(value, date):
        return value.day, value.month
    if isinstance(value, str):
        match = re.fullmatch(r"\s*(\d{1,2})[/\-.](\d{1,2})(?:[/\-.](\d{2,4}))?\s*", value)
        if match:
            day, month = int(match.group(1)), int(match.group(2))
            if 1 <= month <= 12 and 1 <= day <= calendar.monthrange(2024, month)[1]:
                return day, month
    raise ValueError(
        f"Row {row}: Date cell {value!r} is not a readable date. "
        "Format it as a real date (DD/MM) in Excel."
    )


def read_rows(path: Path) -> list[dict]:
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    ws = wb.worksheets[0] if wb.worksheets else None
    if ws is None:
        sys.exit("The workbook has no sheets.")

    headers = [str(c.value).strip().lower() if c.value is not None else "" for c in next(ws.iter_rows(min_row=1, max_row=1))]
    if len(headers) < 3 or headers[0] != "date" or headers[1] != "month" or headers[2] != "id":
        sys.exit(f"Sheet '{ws.title}' must start with columns: Date | Month | ID (found: {headers[:3]})")

    entries: list[dict] = []
    seen_dates: dict[tuple[int, int], int] = {}

    for row_number, row in enumerate(ws.iter_rows(min_row=2, max_col=3, values_only=True), start=2):
        date_value, month_value, id_value = (list(row) + [None, None, None])[:3]
        if date_value is None and month_value is None and (id_value is None or str(id_value).strip() == ""):
            continue  # blank spacer row
        if date_value is None:
            raise ValueError(f"Row {row_number}: missing Date.")
        if id_value is None or str(id_value).strip() == "":
            raise ValueError(f"Row {row_number}: missing ID.")

        try:
            day, month = parse_date_cell(date_value, row_number)
        except ValueError as exc:
            sys.exit(str(exc))

        expected_month = calendar.month_name[month]
        if month_value is not None and str(month_value).strip():
            if str(month_value).strip().lower() != expected_month.lower():
                sys.exit(
                    f"Row {row_number}: Month says {str(month_value).strip()!r} but Date is in {expected_month}. "
                    "Fix the sheet so both agree."
                )

        handle = str(id_value).strip().lstrip("@").strip()
        if not ID_RE.match(handle):
            sys.exit(
                f"Row {row_number}: ID {id_value!r} does not look like an Instagram username "
                "(letters, numbers, periods and underscores only, max 30 characters)."
            )

        key = (day, month)
        if key in seen_dates:
            sys.exit(
                f"Row {row_number}: {day} {expected_month} is already used in row {seen_dates[key]}. "
                "Each birthday can only have one ID."
            )
        seen_dates[key] = row_number
        entries.append({"day": day, "month": month, "id": handle})

    wb.close()
    if not entries:
        sys.exit(f"No birthday rows found in sheet '{ws.title}'.")
    entries.sort(key=lambda e: (e["month"], e["day"]))
    return entries


def write_data_js(entries: list[dict], out_path: Path, source_name: str, sheet_title: str) -> None:
    lines = [
        "/* AUTO-GENERATED FILE - edit date_month_id.xlsx, then re-run scripts/build_index.py.",
        f" * Source: {source_name} (sheet \"{sheet_title}\")",
        " * Each entry is filed by day + month only; the year in the sheet is ignored.",
        " */",
        "window.BIRTHDAY_INDEX = [",
    ]
    for entry in entries:
        handle = entry["id"].replace("\\", "\\\\").replace('"', '\\"')
        lines.append(f'  {{ day: {entry["day"]}, month: {entry["month"]}, id: "{handle}" }},')
    lines.append("];")
    lines.append("")
    out_path.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build data.js from date_month_id.xlsx")
    parser.add_argument("--xlsx", help="Path to the Excel file (default: date_month_id.xlsx next to this project)")
    parser.add_argument("--out", default=str(ROOT / "data.js"), help="Where to write data.js")
    args = parser.parse_args()

    xlsx = find_workbook(args.xlsx)
    entries = read_rows(xlsx)
    out_path = Path(args.out).resolve()
    write_data_js(entries, out_path, xlsx.name, "Dates & IDs")

    print(f"Wrote {len(entries)} birthdays to {out_path}")
    for entry in entries:
        print(f"  {entry['day']:>2} {calendar.month_name[entry['month']]:<10} -> @{entry['id']}")


if __name__ == "__main__":
    main()
