#!/usr/bin/env python3
"""Read a workbook back and check it is a real, populated xlsx.

Checks: zip integrity, required OOXML parts, at least one worksheet part,
openpyxl can load it, and count populated cells per sheet. csv/tsv files are
not checked (reported as skipped, exit 0).

Output: one JSON object on stdout.
  {"status": "ok"|"failed"|"skipped", "file", "sheets": [{"name","populated_cells","formula_cells","formulas_without_cached_value"}],
   "total_populated_cells", "problems": [...], "warnings": [...]}
Exit codes: 0 ok (or skipped), 1 check failed, 2 usage error.
"""
import argparse
import json
import os
import sys
import zipfile

REQUIRED_PARTS = ("[Content_Types].xml", "xl/workbook.xml")


def check(path):
    out = {
        "status": "ok",
        "file": path,
        "sheets": [],
        "total_populated_cells": 0,
        "problems": [],
        "warnings": [],
    }
    ext = os.path.splitext(path)[1].lower()
    if ext in (".csv", ".tsv"):
        out["status"] = "skipped"
        out["warnings"].append("csv/tsv files are not checked")
        return out
    if not os.path.isfile(path):
        out["problems"].append(f"file not found: {path}")
        out["status"] = "failed"
        return out
    if os.path.getsize(path) == 0:
        out["problems"].append("file is empty")
        out["status"] = "failed"
        return out
    if ext not in (".xlsx", ".xlsm"):
        out["warnings"].append(f"unexpected extension {ext or '(none)'}; checking as xlsx")

    try:
        with zipfile.ZipFile(path) as zf:
            bad = zf.testzip()
            if bad is not None:
                out["problems"].append(f"zip entry is corrupt: {bad}")
            names = set(zf.namelist())
    except zipfile.BadZipFile as e:
        out["problems"].append(f"not a valid zip/xlsx: {e}")
        out["status"] = "failed"
        return out
    for part in REQUIRED_PARTS:
        if part not in names:
            out["problems"].append(f"missing part {part}")
    sheet_parts = sorted(n for n in names if n.startswith("xl/worksheets/") and n.endswith(".xml"))
    if not sheet_parts:
        out["problems"].append("no worksheet part (xl/worksheets/*.xml)")
    if out["problems"]:
        out["status"] = "failed"
        return out

    try:
        from openpyxl import load_workbook
    except ImportError as e:
        out["problems"].append(f"openpyxl is not installed: {e}")
        out["status"] = "failed"
        return out
    try:
        wb_f = load_workbook(path, data_only=False)
        wb_v = load_workbook(path, data_only=True)
    except Exception as e:  # noqa: BLE001 - openpyxl raises many types on bad input
        out["problems"].append(f"openpyxl cannot read the workbook: {type(e).__name__}: {e}")
        out["status"] = "failed"
        return out

    if len(wb_f.sheetnames) == 0:
        out["problems"].append("workbook has no sheets")
    for name in wb_f.sheetnames:
        ws_f, ws_v = wb_f[name], wb_v[name]
        populated = formulas = uncached = 0
        for row in ws_f.iter_rows():
            for cell in row:
                v = cell.value
                if v is None or (isinstance(v, str) and v == ""):
                    continue
                populated += 1
                if cell.data_type == "f" or (isinstance(v, str) and v.startswith("=")):
                    formulas += 1
                    if ws_v[cell.coordinate].value is None:
                        uncached += 1
        out["sheets"].append(
            {"name": name, "populated_cells": populated, "formula_cells": formulas, "formulas_without_cached_value": uncached}
        )
        out["total_populated_cells"] += populated
        if populated == 0:
            out["warnings"].append(f"sheet '{name}' has no populated cells")
        if uncached:
            out["warnings"].append(f"sheet '{name}': {uncached} formula cell(s) have no cached value; run recalc_xlsx.py")
    if out["total_populated_cells"] == 0:
        out["problems"].append("workbook has no populated cells in any sheet")
    title = (wb_f.properties.title or "").strip()
    if not title:
        out["warnings"].append("workbook.properties.title is empty")
    if out["problems"]:
        out["status"] = "failed"
    return out


def main(argv):
    ap = argparse.ArgumentParser(
        prog="validate_xlsx.py",
        description="Read a workbook back with openpyxl: zip integrity, sheet parts, populated-cell counts. "
        "Prints one JSON object. Exit 0 = ok (or csv/tsv skipped), 1 = check failed, 2 = usage error. "
        "Requires: openpyxl.",
    )
    ap.add_argument("file", help="path to the .xlsx/.xlsm (a .csv/.tsv is skipped)")
    try:
        args = ap.parse_args(argv)
    except SystemExit as e:
        sys.exit(0 if e.code in (0, None) else 2)
    result = check(args.file)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    for p in result["problems"]:
        sys.stderr.write(f"validate_xlsx: FAIL {p}\n")
    sys.exit(0 if result["status"] in ("ok", "skipped") else 1)


if __name__ == "__main__":
    main(sys.argv[1:])
