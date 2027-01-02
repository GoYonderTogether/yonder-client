#!/usr/bin/env python3
"""Recalculate a workbook in place with headless LibreOffice and report formula errors.

  recalc_xlsx.py <file.xlsx|.xlsm> [timeout_seconds] [--timeout N] [--soffice PATH]

Round-trips the file through `soffice --headless --convert-to xlsx` (with the
profile set to always recalculate on load), replaces the original with the
recalculated copy, then scans every cell for Excel error values.

Prints one JSON object on stdout:
  {"status": "ok" | "errors_found", "total_errors": n, "total_formulas": n,
   "errors": [{"sheet": ..., "cell": ..., "error": ...}]}
The exit code is 0 for both statuses: read the JSON, not the exit code.
A real failure (file missing/not an xlsx, LibreOffice missing, conversion
timeout or crash) prints {"status": "error", "error": "..."} and exits 1;
the original file is left untouched in that case.
Requires: openpyxl; system: soffice (LibreOffice).
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from urllib.parse import quote

ERROR_VALUES = ("#REF!", "#DIV/0!", "#VALUE!", "#NAME?", "#N/A", "#NULL!", "#NUM!")
MAX_LISTED_ERRORS = 1000

SOFFICE_CANDIDATES = (
    "/Applications/LibreOffice.app/Contents/MacOS/soffice",
    "/usr/bin/soffice",
    "/usr/local/bin/soffice",
    "/opt/libreoffice/program/soffice",
    "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
    "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
)

# OOXMLRecalcMode 0 = always recalculate on load (default would trust cached values).
REGISTRY_XCU = """<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="OOXMLRecalcMode" oor:op="fuse"><value>0</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="ODFRecalcMode" oor:op="fuse"><value>0</value></prop></item>
</oor:items>
"""


class RecalcError(Exception):
    pass


def find_soffice(explicit=None):
    if explicit:
        return explicit if (os.path.isfile(explicit) and os.access(explicit, os.X_OK)) else None
    env = os.environ.get("SOFFICE")
    if env:
        return env if (os.path.isfile(env) and os.access(env, os.X_OK)) else None
    found = shutil.which("soffice") or shutil.which("libreoffice")
    if found:
        return found
    for cand in SOFFICE_CANDIDATES:
        if os.path.isfile(cand):
            return cand
    return None


def check_openable(path):
    if not os.path.isfile(path):
        raise RecalcError(f"file not found: {path}")
    if not zipfile.is_zipfile(path):
        raise RecalcError(f"not a valid xlsx (zip) file: {path}")
    with zipfile.ZipFile(path) as zf:
        bad = zf.testzip()
        if bad is not None:
            raise RecalcError(f"xlsx zip entry is corrupt: {bad}")
        if "xl/workbook.xml" not in zf.namelist():
            raise RecalcError("not an xlsx workbook: xl/workbook.xml is missing")


def scan_errors(path):
    """Return (errors, total_formulas) for the workbook at path (cached values)."""
    from openpyxl import load_workbook

    try:
        wb_v = load_workbook(path, data_only=True)
        wb_f = load_workbook(path, data_only=False)
    except Exception as e:  # noqa: BLE001
        raise RecalcError(f"cannot read workbook: {type(e).__name__}: {e}") from e
    errors = []
    total_formulas = 0
    for name in wb_v.sheetnames:
        ws_v, ws_f = wb_v[name], wb_f[name]
        for row in ws_v.iter_rows():
            for cell in row:
                v = cell.value
                if isinstance(v, str) and (cell.data_type == "e" or v in ERROR_VALUES) and v.startswith("#"):
                    errors.append({"sheet": name, "cell": cell.coordinate, "error": v})
        for row in ws_f.iter_rows():
            for cell in row:
                if cell.data_type == "f":
                    total_formulas += 1
    return errors, total_formulas


def convert(path, soffice, timeout):
    """Run the LibreOffice round trip; return the path of the recalculated copy (in a temp dir)."""
    ext = Path(path).suffix.lower()
    if ext == ".xlsm":
        target, filt = "xlsm", "Calc MS Excel 2007 VBA XML"
    else:
        target, filt = "xlsx", "Calc MS Excel 2007 XML"
    tmp = Path(tempfile.mkdtemp(prefix="recalc-xlsx-"))
    (tmp / "in").mkdir()
    (tmp / "out").mkdir()
    profile = tmp / "profile"
    (profile / "user").mkdir(parents=True)
    (profile / "user" / "registrymodifications.xcu").write_text(REGISTRY_XCU, encoding="utf-8")
    src = tmp / "in" / Path(path).name
    shutil.copyfile(path, src)
    cmd = [
        soffice,
        "--headless",
        "--norestore",
        "--nologo",
        "--nodefault",
        f"-env:UserInstallation=file://{quote(str(profile))}",
        "--convert-to",
        f"{target}:{filt}",
        "--outdir",
        str(tmp / "out"),
        str(src),
    ]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except subprocess.TimeoutExpired:
        shutil.rmtree(tmp, ignore_errors=True)
        raise RecalcError(f"LibreOffice did not finish within {timeout}s")
    except OSError as e:
        shutil.rmtree(tmp, ignore_errors=True)
        raise RecalcError(f"cannot run LibreOffice ({soffice}): {e}")
    out = tmp / "out" / (src.stem + "." + target)
    if proc.returncode != 0 or not out.is_file():
        detail = (proc.stderr or proc.stdout or "").strip().splitlines()
        shutil.rmtree(tmp, ignore_errors=True)
        raise RecalcError(f"LibreOffice conversion failed (exit {proc.returncode}): {detail[-1] if detail else 'no output'}")
    return tmp, out


def recalc(path, soffice, timeout):
    check_openable(path)
    tmp, out = convert(path, soffice, timeout)
    try:
        if not zipfile.is_zipfile(out):
            raise RecalcError("LibreOffice wrote an invalid xlsx; original left untouched")
        errors, total_formulas = scan_errors(str(out))  # also proves the result loads
        staged = Path(path).with_name(f".{Path(path).name}.recalc-tmp")
        shutil.copyfile(out, staged)
        try:
            shutil.copymode(path, staged)
        except OSError:
            pass
        os.replace(staged, path)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return errors, total_formulas


def main(argv):
    ap = argparse.ArgumentParser(
        prog="recalc_xlsx.py",
        description="Recalculate a workbook in place with headless LibreOffice and report formula-error cells as JSON. "
        "status 'errors_found' still exits 0 (read the JSON). Real failures print status 'error' and exit 1. "
        "Requires: openpyxl; soffice (LibreOffice, from yonder-env or $SOFFICE).",
    )
    ap.add_argument("file", help="workbook to recalculate in place (.xlsx or .xlsm)")
    ap.add_argument("timeout_pos", nargs="?", type=int, help="timeout in seconds (same as --timeout)")
    ap.add_argument("--timeout", type=int, default=None, help="LibreOffice timeout in seconds (default 120)")
    ap.add_argument("--soffice", default=None, help="path to the soffice executable (default: $SOFFICE, PATH, standard locations)")
    try:
        args = ap.parse_args(argv)
    except SystemExit as e:
        sys.exit(0 if e.code in (0, None) else 2)
    timeout = args.timeout or args.timeout_pos or 120

    def fail(msg):
        print(json.dumps({"status": "error", "error": msg}, ensure_ascii=False))
        sys.stderr.write(f"recalc_xlsx: {msg}\n")
        sys.exit(1)

    try:
        check_openable(args.file)
        soffice = find_soffice(args.soffice)
        if not soffice:
            raise RecalcError("LibreOffice (soffice) not found; install it through the yonder-env runtime, or set $SOFFICE / --soffice")
        errors, total_formulas = recalc(args.file, soffice, timeout)
    except RecalcError as e:
        fail(str(e))
    result = {
        "status": "errors_found" if errors else "ok",
        "total_errors": len(errors),
        "total_formulas": total_formulas,
        "errors": errors[:MAX_LISTED_ERRORS],
    }
    if len(errors) > MAX_LISTED_ERRORS:
        result["errors_truncated"] = True
    print(json.dumps(result, ensure_ascii=False, indent=2))
    sys.exit(0)


if __name__ == "__main__":
    main(sys.argv[1:])
