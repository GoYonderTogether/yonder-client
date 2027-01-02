#!/usr/bin/env python3
"""Compare a modified .xlsx workbook against its original for structural fidelity.

Checks:
  1. Both files exist, are non-empty, valid ZIP/OOXML packages, and load with openpyxl.
  2. OOXML chart parts (xl/charts/chart*.xml) and drawing parts
     (xl/drawings/drawing*.xml) are not dropped unless --allow-chart-removal is set.
  3. Sheets in `before` are preserved in `after` unless --allow-sheet-removal is set.
  4. Formula cells in `before` keep their formulas in `after` (unless explicitly
     listed in --allow-cell), and every formula cell in `after` has a cached value.
  5. Optional --expect-value assertions match the cached value in `after`.
  6. Optional --allow-cell restriction flags any non-formula cell whose value
     changed outside the allowed cells.

Output: one JSON object on stdout.
  {
    "status": "ok"|"failed",
    "before": "...",
    "after": "...",
    "summary": {
      "before_charts": int,
      "after_charts": int,
      "before_drawings": int,
      "after_drawings": int,
      "before_sheets": [...],
      "after_sheets": [...],
      "formula_cells_after": int,
      "uncached_formulas_after": int,
      "changed_cells": [...]
    },
    "problems": [{"code": "...", "message": "..."}]
  }

Exit codes: 0 ok, 1 verification failed, 2 usage error.
"""
import argparse
import json
import math
import os
import re
import sys
import zipfile

REQUIRED_PARTS = ("[Content_Types].xml", "xl/workbook.xml")
CHART_PART_RE = re.compile(r"^xl/charts/chart[^/]*\.xml$")
DRAWING_PART_RE = re.compile(r"^xl/drawings/drawing[^/]*\.xml$")
COORD_RE = re.compile(r"^\$?([A-Za-z]+)\$?([1-9]\d*)$")


def parse_cell_ref(ref):
    """Parse 'Sheet1!B3' or \"'My Sheet'!$B$3\" into (sheet_name, 'B3')."""
    if "!" not in ref:
        raise ValueError(f"invalid cell reference {ref!r}: expected 'Sheet!Cell'")
    sheet_part, coord_part = ref.rsplit("!", 1)
    sheet_part = sheet_part.strip()
    if len(sheet_part) >= 2 and sheet_part[0] == "'" and sheet_part[-1] == "'":
        sheet_part = sheet_part[1:-1].replace("''", "'")
    if not sheet_part:
        raise ValueError(f"invalid cell reference {ref!r}: empty sheet name")
    m = COORD_RE.fullmatch(coord_part.strip())
    if not m:
        raise ValueError(f"invalid cell coordinate in {ref!r}")
    coord = f"{m.group(1).upper()}{m.group(2)}"
    return sheet_part, coord


def parse_expect_value(spec):
    """Parse 'Sheet1!B4=80' into (sheet_name, 'B4', '80')."""
    if "=" not in spec:
        raise ValueError(f"invalid --expect-value {spec!r}: expected 'Sheet!Cell=value'")
    ref_part, expected = spec.split("=", 1)
    sheet, coord = parse_cell_ref(ref_part.strip())
    return sheet, coord, expected


def is_formula_cell(cell):
    v = cell.value
    return cell.data_type == "f" or (isinstance(v, str) and v.startswith("="))


def _try_float(value):
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        f = float(value)
        return None if math.isnan(f) or math.isinf(f) else f
    if isinstance(value, str):
        s = value.strip()
        if not s:
            return None
        try:
            f = float(s)
            return None if math.isnan(f) or math.isinf(f) else f
        except ValueError:
            return None
    return None


def values_equal(actual, expected):
    """Compare actual cached value to expected string numerically if possible, else as string."""
    fa = _try_float(actual)
    fe = _try_float(expected)
    if fa is not None and fe is not None:
        return math.isclose(fa, fe, rel_tol=1e-9, abs_tol=1e-9)
    return str(actual) == str(expected)


def cell_values_equal(a, b):
    """Compare two cell values from before and after workbooks."""
    if a is None and b is None:
        return True
    if type(a) is bool or type(b) is bool:
        return type(a) is type(b) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        if math.isnan(float(a)) and math.isnan(float(b)):
            return True
        return math.isclose(float(a), float(b), rel_tol=1e-9, abs_tol=1e-9)
    return a == b


def _add_problem(out, code, message):
    out["problems"].append({"code": code, "message": message})


def _inspect_zip(path, label, out):
    """Validate zip/OOXML structure and return (charts_count, drawings_count) or None on error."""
    if not os.path.isfile(path):
        _add_problem(out, "file_not_found", f"{label} file not found: {path}")
        return None
    if os.path.getsize(path) == 0:
        _add_problem(out, "file_empty", f"{label} file is empty: {path}")
        return None
    try:
        with zipfile.ZipFile(path) as zf:
            bad = zf.testzip()
            if bad is not None:
                _add_problem(out, "corrupt_zip", f"{label} zip entry is corrupt: {bad}")
                return None
            names = set(zf.namelist())
    except zipfile.BadZipFile as e:
        _add_problem(out, "invalid_zip", f"{label} is not a valid zip/xlsx: {e}")
        return None

    missing = [part for part in REQUIRED_PARTS if part not in names]
    if missing:
        _add_problem(out, "missing_ooxml_parts", f"{label} missing required OOXML parts: {', '.join(missing)}")
        return None

    charts = sum(1 for n in names if CHART_PART_RE.match(n))
    drawings = sum(1 for n in names if DRAWING_PART_RE.match(n))
    return charts, drawings


def verify(
    before_path,
    after_path,
    allow_cells=None,
    expect_values=None,
    allow_sheet_removal=False,
    allow_chart_removal=False,
):
    allow_cells = list(allow_cells or [])
    expect_values = list(expect_values or [])
    allowed_set = set(allow_cells)

    summary = {
        "before_charts": 0,
        "after_charts": 0,
        "before_drawings": 0,
        "after_drawings": 0,
        "before_sheets": [],
        "after_sheets": [],
        "formula_cells_after": 0,
        "uncached_formulas_after": 0,
        "changed_cells": [],
    }
    out = {
        "status": "ok",
        "before": before_path,
        "after": after_path,
        "summary": summary,
        "problems": [],
    }

    before_zip = _inspect_zip(before_path, "before", out)
    after_zip = _inspect_zip(after_path, "after", out)
    if before_zip is None or after_zip is None:
        out["status"] = "failed"
        return out

    summary["before_charts"], summary["before_drawings"] = before_zip
    summary["after_charts"], summary["after_drawings"] = after_zip

    if summary["after_charts"] < summary["before_charts"] and not allow_chart_removal:
        _add_problem(
            out,
            "charts_dropped",
            f"chart parts dropped from {summary['before_charts']} to {summary['after_charts']}",
        )
    if summary["after_drawings"] < summary["before_drawings"] and not allow_chart_removal:
        _add_problem(
            out,
            "drawings_dropped",
            f"drawing parts dropped from {summary['before_drawings']} to {summary['after_drawings']}",
        )

    try:
        from openpyxl import load_workbook
    except ImportError as e:
        _add_problem(out, "missing_dependency", f"openpyxl is not installed: {e}")
        out["status"] = "failed"
        return out

    try:
        wb_b_f = load_workbook(before_path, data_only=False)
    except Exception as e:  # noqa: BLE001
        _add_problem(out, "invalid_workbook", f"openpyxl cannot read before workbook: {type(e).__name__}: {e}")
        out["status"] = "failed"
        return out

    try:
        wb_a_f = load_workbook(after_path, data_only=False)
        wb_a_v = load_workbook(after_path, data_only=True)
    except Exception as e:  # noqa: BLE001
        _add_problem(out, "invalid_workbook", f"openpyxl cannot read after workbook: {type(e).__name__}: {e}")
        out["status"] = "failed"
        return out

    before_sheets = list(wb_b_f.sheetnames)
    after_sheets = list(wb_a_f.sheetnames)
    summary["before_sheets"] = before_sheets
    summary["after_sheets"] = after_sheets

    after_sheet_set = set(after_sheets)
    dropped_sheets = [s for s in before_sheets if s not in after_sheet_set]
    if dropped_sheets and not allow_sheet_removal:
        _add_problem(
            out,
            "sheets_dropped",
            f"sheet(s) removed: {', '.join(dropped_sheets)}",
        )

    # Check every formula cell in after for cached values.
    uncached_coords = []
    for name in after_sheets:
        ws_f = wb_a_f[name]
        ws_v = wb_a_v[name]
        for row in ws_f.iter_rows():
            for cell in row:
                if is_formula_cell(cell):
                    summary["formula_cells_after"] += 1
                    cached = ws_v[cell.coordinate].value
                    if cached is None:
                        summary["uncached_formulas_after"] += 1
                        uncached_coords.append(f"{name}!{cell.coordinate}")
    if uncached_coords:
        _add_problem(
            out,
            "missing_formula_cache",
            f"{len(uncached_coords)} formula cell(s) have no cached value: {', '.join(uncached_coords)}",
        )

    # Compare formulas and non-formula values across common sheets.
    changed_non_formula = []
    common_sheets = [s for s in before_sheets if s in after_sheet_set]
    for name in common_sheets:
        ws_b = wb_b_f[name]
        ws_a = wb_a_f[name]
        max_row = max(ws_b.max_row or 0, ws_a.max_row or 0)
        max_col = max(ws_b.max_column or 0, ws_a.max_column or 0)
        for r in range(1, max_row + 1):
            for c in range(1, max_col + 1):
                cb = ws_b.cell(row=r, column=c)
                ca = ws_a.cell(row=r, column=c)
                coord = cb.coordinate
                key = (name, coord)
                ref = f"{name}!{coord}"
                b_is_formula = is_formula_cell(cb)
                a_is_formula = is_formula_cell(ca)

                if b_is_formula:
                    if not a_is_formula and key not in allowed_set:
                        _add_problem(
                            out,
                            "formulas_dropped",
                            f"formula dropped at {ref}: was {cb.value!r}, now {ca.value!r}",
                        )
                    continue

                if a_is_formula:
                    changed_non_formula.append(ref)
                    if allow_cells and key not in allowed_set:
                        _add_problem(
                            out,
                            "unexpected_cell_mutation",
                            f"unexpected mutation at {ref}: was {cb.value!r}, now formula {ca.value!r}",
                        )
                    continue

                if not cell_values_equal(cb.value, ca.value):
                    changed_non_formula.append(ref)
                    if allow_cells and key not in allowed_set:
                        _add_problem(
                            out,
                            "unexpected_cell_mutation",
                            f"unexpected mutation at {ref}: was {cb.value!r}, now {ca.value!r}",
                        )

    summary["changed_cells"] = sorted(changed_non_formula)

    # Check --expect-value assertions against cached values in after.
    for sheet, coord, expected in expect_values:
        ref = f"{sheet}!{coord}"
        if sheet not in after_sheet_set:
            _add_problem(
                out,
                "expected_value_mismatch",
                f"expected {ref}={expected!r}, but sheet {sheet!r} is missing in after workbook",
            )
            continue
        is_f = is_formula_cell(wb_a_f[sheet][coord])
        actual = wb_a_v[sheet][coord].value
        if actual is None:
            code = "stale_formula_cache" if is_f else "expected_value_mismatch"
            _add_problem(
                out,
                code,
                f"missing cached value at {ref}: expected {expected!r}, got None",
            )
        elif not values_equal(actual, expected):
            code = "stale_formula_cache" if is_f else "expected_value_mismatch"
            _add_problem(
                out,
                code,
                f"value mismatch at {ref}: expected {expected!r}, got {actual!r}",
            )

    if out["problems"]:
        out["status"] = "failed"
    return out


def main(argv):
    ap = argparse.ArgumentParser(
        prog="verify_xlsx_fidelity.py",
        description="Compare a modified .xlsx workbook against its original for OOXML chart/drawing "
        "preservation, sheet preservation, formula preservation, cached values, and allowed cell mutations. "
        "Prints one JSON object. Exit 0 = ok, 1 = failed, 2 = usage error.",
    )
    ap.add_argument("before", help="path to the original .xlsx workbook")
    ap.add_argument("after", help="path to the modified .xlsx workbook")
    ap.add_argument(
        "--allow-cell",
        action="append",
        default=[],
        metavar="SHEET!CELL",
        help="repeatable; allow mutation of this cell (e.g. Sheet1!B3). When provided, any other "
        "non-formula cell change is flagged as unexpected_cell_mutation.",
    )
    ap.add_argument(
        "--expect-value",
        action="append",
        default=[],
        metavar="SHEET!CELL=VALUE",
        help="repeatable; assert the cached value in after matches VALUE (e.g. Sheet1!B4=80).",
    )
    ap.add_argument(
        "--allow-sheet-removal",
        action="store_true",
        default=False,
        help="allow sheets present in before to be removed in after",
    )
    ap.add_argument(
        "--allow-chart-removal",
        action="store_true",
        default=False,
        help="allow chart/drawing OOXML parts to decrease in after",
    )
    try:
        args = ap.parse_args(argv)
    except SystemExit as e:
        sys.exit(0 if e.code in (0, None) else 2)

    try:
        allow_cells = [parse_cell_ref(s) for s in args.allow_cell]
        expect_values = [parse_expect_value(s) for s in args.expect_value]
    except ValueError as e:
        sys.stderr.write(f"verify_xlsx_fidelity: USAGE ERROR {e}\n")
        sys.exit(2)

    result = verify(
        args.before,
        args.after,
        allow_cells=allow_cells,
        expect_values=expect_values,
        allow_sheet_removal=args.allow_sheet_removal,
        allow_chart_removal=args.allow_chart_removal,
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))
    for p in result["problems"]:
        sys.stderr.write(f"verify_xlsx_fidelity: FAIL [{p['code']}] {p['message']}\n")
    sys.exit(0 if result["status"] == "ok" else 1)


if __name__ == "__main__":
    main(sys.argv[1:])
