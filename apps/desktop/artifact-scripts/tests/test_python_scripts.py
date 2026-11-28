"""Tests for recalc_xlsx.py, validate_xlsx.py and pdftoppm_shim.py.

Run:  /tmp/artifact-gates-venv/bin/python3 -m unittest discover -s tests -v
Needs openpyxl, pypdf, pypdfium2, pillow. LibreOffice tests are skipped when
soffice is missing; the stub-soffice tests only exercise this script's own
plumbing (they say so in their names) and do NOT prove LibreOffice behaviour.
"""
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT))

from openpyxl import Workbook, load_workbook  # noqa: E402
from pypdf import PdfWriter  # noqa: E402

import recalc_xlsx  # noqa: E402

PY = sys.executable
SOFFICE = recalc_xlsx.find_soffice()


def run(script, *args, env=None, timeout=120):
    e = dict(os.environ)
    if env:
        e.update(env)
    return subprocess.run([PY, str(ROOT / script), *args], capture_output=True, text=True, env=e, timeout=timeout)


def make_formula_workbook(path, with_div0=True):
    wb = Workbook()
    wb.properties.title = "Gate test"
    ws = wb.active
    ws.title = "Calc"
    ws["A1"] = 10
    ws["B1"] = 0
    ws["C1"] = "=A1/B1" if with_div0 else "=A1+B1"  # deliberate #DIV/0!
    ws["A2"] = 5
    ws["B2"] = 2
    ws["C2"] = "=A2*B2"
    ws["D1"] = "=SUM(A1:A2)"
    wb.create_sheet("Second")["A1"] = "text"
    wb.save(path)


def make_literal_error_workbook(path):
    """A real xlsx whose cells hold stored error values (no LibreOffice needed)."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Errs"
    ws["A1"] = 1
    for i, code in enumerate(recalc_xlsx.ERROR_VALUES, start=2):
        ws[f"A{i}"] = code
    ws["B1"] = "=A1+1"
    wb.save(path)


def make_pdf(path, pages, size=(595, 842)):
    w = PdfWriter()
    for _ in range(pages):
        w.add_blank_page(width=size[0], height=size[1])
    with open(path, "wb") as f:
        w.write(f)


class ScanErrorsTest(unittest.TestCase):
    def test_scan_finds_every_error_kind_in_a_real_xlsx(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "e.xlsx"
            make_literal_error_workbook(p)
            errors, formulas = recalc_xlsx.scan_errors(str(p))
        self.assertEqual({e["error"] for e in errors}, set(recalc_xlsx.ERROR_VALUES))
        self.assertEqual(len(errors), 7)
        self.assertTrue(all(e["sheet"] == "Errs" for e in errors))
        self.assertEqual(errors[0], {"sheet": "Errs", "cell": "A2", "error": "#REF!"})
        self.assertEqual(formulas, 1)

    def test_scan_clean_workbook(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "ok.xlsx"
            make_formula_workbook(p, with_div0=False)
            errors, formulas = recalc_xlsx.scan_errors(str(p))
        self.assertEqual(errors, [])
        self.assertEqual(formulas, 3)


class RecalcCliTest(unittest.TestCase):
    def test_help_exits_zero(self):
        r = run("recalc_xlsx.py", "--help")
        self.assertEqual(r.returncode, 0)
        self.assertIn("errors_found", r.stdout)

    def test_missing_file_is_a_real_failure(self):
        r = run("recalc_xlsx.py", "/nonexistent/none.xlsx")
        self.assertEqual(r.returncode, 1)
        self.assertEqual(json.loads(r.stdout)["status"], "error")

    def test_non_xlsx_is_a_real_failure(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "bad.xlsx"
            p.write_text("not a zip")
            r = run("recalc_xlsx.py", str(p))
            self.assertEqual(r.returncode, 1)
            self.assertIn("not a valid xlsx", json.loads(r.stdout)["error"])
            self.assertEqual(p.read_text(), "not a zip")

    def test_soffice_missing_is_a_real_failure(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "a.xlsx"
            make_formula_workbook(p)
            r = run("recalc_xlsx.py", str(p), "--soffice", "/nonexistent/soffice")
            self.assertEqual(r.returncode, 1)
            self.assertIn("not found", json.loads(r.stdout)["error"])

    @unittest.skipUnless(SOFFICE, "LibreOffice (soffice) is not installed here: recalc against the real engine NOT tested")
    def test_real_libreoffice_recalc_reports_div0_with_exit_zero(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "calc.xlsx"
            make_formula_workbook(p)
            r = run("recalc_xlsx.py", str(p), timeout=300)
            self.assertEqual(r.returncode, 0, r.stderr)
            out = json.loads(r.stdout)
            self.assertEqual(out["status"], "errors_found")
            self.assertEqual(out["total_errors"], 1)
            self.assertEqual(out["errors"], [{"sheet": "Calc", "cell": "C1", "error": "#DIV/0!"}])
            vals = load_workbook(p, data_only=True)["Calc"]
            self.assertEqual(vals["C2"].value, 10)
            self.assertEqual(vals["D1"].value, 15)

    @unittest.skipUnless(SOFFICE, "LibreOffice (soffice) is not installed here: recalc against the real engine NOT tested")
    def test_real_libreoffice_recalc_clean_workbook_is_ok(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "clean.xlsx"
            make_formula_workbook(p, with_div0=False)
            r = run("recalc_xlsx.py", str(p), timeout=300)
            self.assertEqual(r.returncode, 0, r.stderr)
            out = json.loads(r.stdout)
            self.assertEqual((out["status"], out["total_errors"]), ("ok", 0))


class StubSofficePlumbingTest(unittest.TestCase):
    """Fake soffice: checks how recalc_xlsx.py calls it and replaces the file. NOT LibreOffice."""

    def make_stub(self, d, body):
        stub = Path(d) / "soffice-stub"
        stub.write_text(f"#!{PY}\n{body}\n")
        stub.chmod(stub.stat().st_mode | stat.S_IXUSR)
        return str(stub)

    def test_stub_plumbing_errors_found_exit_zero_and_in_place_replace(self):
        with tempfile.TemporaryDirectory() as d:
            donor = Path(d) / "donor.xlsx"
            make_literal_error_workbook(donor)
            log = Path(d) / "args.json"
            stub = self.make_stub(
                d,
                f"""
import json, shutil, sys, os
a = sys.argv[1:]
json.dump(a, open({str(log)!r}, 'w'))
outdir = a[a.index('--outdir') + 1]
src = a[-1]
shutil.copyfile({str(donor)!r}, os.path.join(outdir, os.path.splitext(os.path.basename(src))[0] + '.xlsx'))
""",
            )
            target = Path(d) / "work.xlsx"
            make_formula_workbook(target)
            r = run("recalc_xlsx.py", str(target), "--soffice", stub)
            self.assertEqual(r.returncode, 0, r.stderr)
            out = json.loads(r.stdout)
            self.assertEqual(out["status"], "errors_found")
            self.assertEqual(out["total_errors"], 7)
            self.assertEqual(load_workbook(target).sheetnames, ["Errs"], "file was replaced in place")
            args = json.loads(log.read_text())
            self.assertIn("--headless", args)
            self.assertIn("--convert-to", args)
            self.assertTrue(args[args.index("--convert-to") + 1].startswith("xlsx:"))
            self.assertTrue(any(x.startswith("-env:UserInstallation=file://") for x in args))

    def test_stub_plumbing_timeout_leaves_original_untouched(self):
        with tempfile.TemporaryDirectory() as d:
            stub = self.make_stub(d, "import time\ntime.sleep(30)")
            target = Path(d) / "work.xlsx"
            make_formula_workbook(target)
            before = target.read_bytes()
            r = run("recalc_xlsx.py", str(target), "--soffice", stub, "--timeout", "1")
            self.assertEqual(r.returncode, 1)
            self.assertIn("did not finish", json.loads(r.stdout)["error"])
            self.assertEqual(target.read_bytes(), before)

    def test_stub_plumbing_conversion_failure_leaves_original_untouched(self):
        with tempfile.TemporaryDirectory() as d:
            stub = self.make_stub(d, "import sys\nsys.stderr.write('boom\\n')\nsys.exit(7)")
            target = Path(d) / "work.xlsx"
            make_formula_workbook(target)
            before = target.read_bytes()
            r = run("recalc_xlsx.py", str(target), "--soffice", stub)
            self.assertEqual(r.returncode, 1)
            self.assertEqual(json.loads(r.stdout)["status"], "error")
            self.assertEqual(target.read_bytes(), before)
            self.assertEqual([p.name for p in Path(d).iterdir() if p.name.startswith(".")], [], "no staging file left")


class ValidateXlsxTest(unittest.TestCase):
    def test_help_exits_zero(self):
        self.assertEqual(run("validate_xlsx.py", "--help").returncode, 0)

    def test_ok_workbook(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "ok.xlsx"
            make_formula_workbook(p)
            r = run("validate_xlsx.py", str(p))
            self.assertEqual(r.returncode, 0, r.stderr)
            out = json.loads(r.stdout)
            self.assertEqual(out["status"], "ok")
            self.assertEqual([s["name"] for s in out["sheets"]], ["Calc", "Second"])
            calc = out["sheets"][0]
            self.assertEqual((calc["populated_cells"], calc["formula_cells"]), (7, 3))
            self.assertEqual(out["total_populated_cells"], 8)
            # openpyxl writes formulas without cached values; the validator says so
            self.assertTrue(any("recalc_xlsx.py" in w for w in out["warnings"]))

    def test_not_a_zip_fails(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "bad.xlsx"
            p.write_text("hello")
            r = run("validate_xlsx.py", str(p))
            self.assertEqual(r.returncode, 1)
            self.assertEqual(json.loads(r.stdout)["status"], "failed")

    def test_missing_file_fails(self):
        self.assertEqual(run("validate_xlsx.py", "/nonexistent/x.xlsx").returncode, 1)

    def test_empty_workbook_fails(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "empty.xlsx"
            Workbook().save(p)
            r = run("validate_xlsx.py", str(p))
            self.assertEqual(r.returncode, 1)
            self.assertIn("no populated cells", json.loads(r.stdout)["problems"][0])

    def test_truncated_zip_fails(self):
        with tempfile.TemporaryDirectory() as d:
            good = Path(d) / "good.xlsx"
            make_formula_workbook(good)
            bad = Path(d) / "trunc.xlsx"
            bad.write_bytes(good.read_bytes()[:-60])
            self.assertEqual(run("validate_xlsx.py", str(bad)).returncode, 1)

    def test_missing_sheet_part_fails(self):
        with tempfile.TemporaryDirectory() as d:
            good = Path(d) / "good.xlsx"
            make_formula_workbook(good)
            bad = Path(d) / "nosheet.xlsx"
            with zipfile.ZipFile(good) as zin, zipfile.ZipFile(bad, "w") as zout:
                for item in zin.infolist():
                    if not item.filename.startswith("xl/worksheets/"):
                        zout.writestr(item, zin.read(item.filename))
            r = run("validate_xlsx.py", str(bad))
            self.assertEqual(r.returncode, 1)
            self.assertIn("worksheet", " ".join(json.loads(r.stdout)["problems"]))

    def test_csv_is_not_checked(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "x.csv"
            p.write_text("a,b\n1,2\n")
            r = run("validate_xlsx.py", str(p))
            self.assertEqual(r.returncode, 0)
            self.assertEqual(json.loads(r.stdout)["status"], "skipped")


class PdftoppmShimTest(unittest.TestCase):
    def shim(self, *args):
        return run("pdftoppm_shim.py", *args)

    def test_help_exits_zero(self):
        self.assertEqual(self.shim("--help").returncode, 0)

    def test_names_unpadded_for_under_ten_pages(self):
        with tempfile.TemporaryDirectory() as d:
            pdf = Path(d) / "a.pdf"
            make_pdf(pdf, 3)
            r = self.shim("-jpeg", "-r", "50", str(pdf), str(Path(d) / "page"))
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(sorted(p.name for p in Path(d).glob("page-*")), ["page-1.jpg", "page-2.jpg", "page-3.jpg"])
            self.assertEqual((Path(d) / "page-1.jpg").read_bytes()[:2], b"\xff\xd8")

    def test_names_zero_padded_to_total_page_digits(self):
        with tempfile.TemporaryDirectory() as d:
            pdf = Path(d) / "a.pdf"
            make_pdf(pdf, 12)
            r = self.shim("-png", "-r", "20", "-f", "2", "-l", "3", str(pdf), str(Path(d) / "p"))
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(sorted(p.name for p in Path(d).glob("p-*")), ["p-02.png", "p-03.png"])

    def test_three_digit_padding(self):
        with tempfile.TemporaryDirectory() as d:
            pdf = Path(d) / "a.pdf"
            make_pdf(pdf, 100)
            r = self.shim("-png", "-r", "10", "-f", "99", str(pdf), str(Path(d) / "p"))
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(sorted(p.name for p in Path(d).glob("p-*")), ["p-099.png", "p-100.png"])

    def test_dpi_sets_pixel_size_and_png_is_valid(self):
        from PIL import Image

        with tempfile.TemporaryDirectory() as d:
            pdf = Path(d) / "a.pdf"
            make_pdf(pdf, 1, size=(612, 792))  # US Letter in points
            r = self.shim("-png", "-r", "144", str(pdf), str(Path(d) / "x"))
            self.assertEqual(r.returncode, 0, r.stderr)
            with Image.open(Path(d) / "x-1.png") as im:
                self.assertEqual(im.format, "PNG")
                self.assertAlmostEqual(im.width, 1224, delta=1)
                self.assertAlmostEqual(im.height, 1584, delta=1)

    def test_default_format_is_ppm_and_singlefile(self):
        with tempfile.TemporaryDirectory() as d:
            pdf = Path(d) / "a.pdf"
            make_pdf(pdf, 2)
            r = self.shim("-r", "20", "-singlefile", str(pdf), str(Path(d) / "one"))
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual([p.name for p in Path(d).glob("one*")], ["one.ppm"])

    def test_corrupt_pdf_exits_one(self):
        with tempfile.TemporaryDirectory() as d:
            bad = Path(d) / "bad.pdf"
            bad.write_text("%PDF-1.4 garbage")
            r = self.shim("-png", str(bad), str(Path(d) / "x"))
            self.assertEqual(r.returncode, 1)
            self.assertEqual(list(Path(d).glob("x-*")), [])

    def test_bad_args_exit_99(self):
        self.assertEqual(self.shim("-png").returncode, 99)
        self.assertEqual(self.shim("-bogus", "a.pdf", "x").returncode, 99)
        with tempfile.TemporaryDirectory() as d:
            pdf = Path(d) / "a.pdf"
            make_pdf(pdf, 2)
            self.assertEqual(self.shim("-f", "3", "-l", "2", str(pdf), str(Path(d) / "x")).returncode, 99)


if __name__ == "__main__":
    unittest.main()
