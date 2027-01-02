"""Tests for verify_xlsx_fidelity.py.

Run from artifact-scripts:
  python3 -m unittest discover -s tests -p "test_verify_xlsx_fidelity.py" -v
"""
import json
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT))

from openpyxl import Workbook  # noqa: E402
from openpyxl.chart import BarChart, Reference  # noqa: E402

import recalc_xlsx  # noqa: E402

PY = sys.executable
SCRIPT = ROOT / "verify_xlsx_fidelity.py"
SOFFICE = recalc_xlsx.find_soffice()


def run_cli(*args, timeout=120):
    return subprocess.run(
        [PY, str(SCRIPT), *args],
        capture_output=True,
        text=True,
        timeout=timeout,
    )


def make_chart_workbook(path, b3_value=40, title="Fidelity Test", label="Item"):
    """Create a real .xlsx with a BarChart and a =SUM(B2:B3) formula."""
    wb = Workbook()
    wb.properties.title = title
    ws = wb.active
    ws.title = "Sheet1"
    ws["A1"] = label
    ws["B1"] = "Amount"
    ws["A2"] = "Alpha"
    ws["B2"] = 35
    ws["A3"] = "Beta"
    ws["B3"] = b3_value
    ws["A4"] = "Total"
    ws["B4"] = "=SUM(B2:B3)"

    chart = BarChart()
    chart.title = "Amounts"
    data = Reference(ws, min_col=2, min_row=1, max_row=3)
    cats = Reference(ws, min_col=1, min_row=2, max_row=3)
    chart.add_data(data, titles_from_data=True)
    chart.set_categories(cats)
    ws.add_chart(chart, "D2")

    wb.save(path)


def inject_cached_value(xlsx_path, sheet_xml_path, cell_ref, value):
    """Inject a numeric <v> cache value into a formula cell inside the xlsx zip."""
    ns_main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    ET.register_namespace("", ns_main)
    tmp_path = Path(str(xlsx_path) + ".tmp")
    with zipfile.ZipFile(xlsx_path, "r") as zin, zipfile.ZipFile(tmp_path, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == sheet_xml_path:
                root = ET.fromstring(data)
                for c in root.iter(f"{{{ns_main}}}c"):
                    if c.attrib.get("r") == cell_ref:
                        v_el = c.find(f"{{{ns_main}}}v")
                        if v_el is None:
                            v_el = ET.SubElement(c, f"{{{ns_main}}}v")
                        v_el.text = str(value)
                data = ET.tostring(root, encoding="utf-8", xml_declaration=True)
            zout.writestr(item, data)
    tmp_path.replace(xlsx_path)


def strip_charts_and_drawings(src_path, dst_path):
    """Simulate ExcelJS silently dropping xl/charts/* and xl/drawings/* parts."""
    with zipfile.ZipFile(src_path, "r") as zin, zipfile.ZipFile(dst_path, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            if item.filename.startswith("xl/charts/") or item.filename.startswith("xl/drawings/"):
                continue
            zout.writestr(item, zin.read(item.filename))


class VerifyXlsxFidelityTest(unittest.TestCase):
    def test_chart_dropped_fails(self):
        with tempfile.TemporaryDirectory() as d:
            before = Path(d) / "before.xlsx"
            after = Path(d) / "after.xlsx"
            make_chart_workbook(before, b3_value=40)
            inject_cached_value(before, "xl/worksheets/sheet1.xml", "B4", 75)

            strip_charts_and_drawings(before, after)

            r = run_cli(str(before), str(after))
            self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
            payload = json.loads(r.stdout)
            self.assertEqual(payload["status"], "failed")
            self.assertEqual(payload["summary"]["before_charts"], 1)
            self.assertEqual(payload["summary"]["after_charts"], 0)
            codes = {p["code"] for p in payload["problems"]}
            self.assertIn("charts_dropped", codes)
            self.assertIn("drawings_dropped", codes)

    def test_stale_formula_cache_fails(self):
        with tempfile.TemporaryDirectory() as d:
            before = Path(d) / "before.xlsx"
            after = Path(d) / "after.xlsx"
            make_chart_workbook(before, b3_value=40)
            inject_cached_value(before, "xl/worksheets/sheet1.xml", "B4", 75)

            # Edit B3 from 40 to 45 without recalculating B4 (still cached as 75).
            make_chart_workbook(after, b3_value=45)
            inject_cached_value(after, "xl/worksheets/sheet1.xml", "B4", 75)

            r = run_cli(
                str(before),
                str(after),
                "--allow-cell",
                "Sheet1!B3",
                "--expect-value",
                "Sheet1!B4=80",
            )
            self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
            payload = json.loads(r.stdout)
            self.assertEqual(payload["status"], "failed")
            codes = {p["code"] for p in payload["problems"]}
            self.assertIn("stale_formula_cache", codes)

    def test_missing_formula_cache_fails(self):
        with tempfile.TemporaryDirectory() as d:
            before = Path(d) / "before.xlsx"
            after = Path(d) / "after.xlsx"
            make_chart_workbook(before, b3_value=40)
            inject_cached_value(before, "xl/worksheets/sheet1.xml", "B4", 75)

            # Leave B4 uncached in after (default openpyxl output).
            make_chart_workbook(after, b3_value=45)

            r = run_cli(str(before), str(after), "--allow-cell", "Sheet1!B3")
            self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
            payload = json.loads(r.stdout)
            self.assertEqual(payload["status"], "failed")
            codes = {p["code"] for p in payload["problems"]}
            self.assertIn("missing_formula_cache", codes)
            self.assertEqual(payload["summary"]["uncached_formulas_after"], 1)

    def test_unexpected_cell_mutation_fails(self):
        with tempfile.TemporaryDirectory() as d:
            before = Path(d) / "before.xlsx"
            after = Path(d) / "after.xlsx"
            make_chart_workbook(before, b3_value=40, label="Item")
            inject_cached_value(before, "xl/worksheets/sheet1.xml", "B4", 75)

            # Modify both B3 (allowed) and A1 (NOT allowed).
            make_chart_workbook(after, b3_value=45, label="Tampered")
            inject_cached_value(after, "xl/worksheets/sheet1.xml", "B4", 80)

            r = run_cli(
                str(before),
                str(after),
                "--allow-cell",
                "Sheet1!B3",
                "--expect-value",
                "Sheet1!B4=80",
            )
            self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
            payload = json.loads(r.stdout)
            self.assertEqual(payload["status"], "failed")
            codes = {p["code"] for p in payload["problems"]}
            self.assertIn("unexpected_cell_mutation", codes)
            self.assertIn("Sheet1!A1", payload["summary"]["changed_cells"])
            self.assertIn("Sheet1!B3", payload["summary"]["changed_cells"])

    def test_valid_chart_preserving_recalculated_edit_passes(self):
        with tempfile.TemporaryDirectory() as d:
            before = Path(d) / "before.xlsx"
            after = Path(d) / "after.xlsx"
            make_chart_workbook(before, b3_value=40)
            inject_cached_value(before, "xl/worksheets/sheet1.xml", "B4", 75)

            make_chart_workbook(after, b3_value=45)
            inject_cached_value(after, "xl/worksheets/sheet1.xml", "B4", 80)

            r = run_cli(
                str(before),
                str(after),
                "--allow-cell",
                "Sheet1!B3",
                "--expect-value",
                "Sheet1!B4=80",
            )
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            payload = json.loads(r.stdout)
            self.assertEqual(payload["status"], "ok")
            self.assertEqual(payload["problems"], [])
            self.assertEqual(payload["summary"]["before_charts"], 1)
            self.assertEqual(payload["summary"]["after_charts"], 1)
            self.assertEqual(payload["summary"]["before_drawings"], 1)
            self.assertEqual(payload["summary"]["after_drawings"], 1)
            self.assertEqual(payload["summary"]["formula_cells_after"], 1)
            self.assertEqual(payload["summary"]["uncached_formulas_after"], 0)
            self.assertEqual(payload["summary"]["changed_cells"], ["Sheet1!B3"])

    @unittest.skipUnless(SOFFICE, "LibreOffice (soffice) is not installed")
    def test_valid_edit_with_recalc_xlsx_passes(self):
        with tempfile.TemporaryDirectory() as d:
            before = Path(d) / "before.xlsx"
            after = Path(d) / "after.xlsx"
            make_chart_workbook(before, b3_value=40)
            make_chart_workbook(after, b3_value=45)

            recalc = subprocess.run(
                [PY, str(ROOT / "recalc_xlsx.py"), str(after)],
                capture_output=True,
                text=True,
                timeout=120,
            )
            self.assertEqual(recalc.returncode, 0, recalc.stdout + recalc.stderr)

            r = run_cli(
                str(before),
                str(after),
                "--allow-cell",
                "Sheet1!B3",
                "--expect-value",
                "Sheet1!B4=80",
            )
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            payload = json.loads(r.stdout)
            self.assertEqual(payload["status"], "ok")
            self.assertEqual(payload["summary"]["before_charts"], 1)
            self.assertEqual(payload["summary"]["after_charts"], 1)
            self.assertEqual(payload["summary"]["uncached_formulas_after"], 0)

    def test_invalid_usage_exits_two(self):
        r = run_cli("a.xlsx", "b.xlsx", "--expect-value", "not-a-valid-spec")
        self.assertEqual(r.returncode, 2)


if __name__ == "__main__":
    unittest.main()
