# artifact-scripts

Standalone PDF/spreadsheet gate scripts (not in the repo npm workspace; own `package.json`). Desktop app exposes them as `$YONDER_ARTIFACT_SCRIPTS/<name>` and installs `pdftoppm_shim.py` as `runtime/bin/pdftoppm`. All scripts support `--help` (exit `0`).

## Dependencies & Env Vars

- **Node >= 20** (`render_audit.mjs`, `validate_pdf.mjs`); override in `validate_pdf.sh` with `YONDER_NODE`.
- **Playwright** (tested `1.65.1`) installed via `npm i` next to scripts; resolved locally, then `ARTIFACT_PLAYWRIGHT_PATH`.
- **Chromium**: Playwright headless shell or `--chromium` / `CHROMIUM_PATH` (never downloaded at runtime). Cache: `PLAYWRIGHT_BROWSERS_PATH`.
- **Python 3**: `openpyxl` (`3.1.5`), `pypdfium2` (`5.15.2`) + `pillow` (`13.0.0`), `pypdf` (`7.2.0`, test fixtures only).
- **System**: `soffice` (`--soffice`, `$SOFFICE`, `PATH`, or standard install paths); `pdftoppm` (yonder-env or `$PDFTOPPM`).

## `render_audit.mjs`

```sh
node render_audit.mjs --html <index.html> --pdf <out.pdf> \
  [--page-selector ".page"] [--fonts "Liberation Sans:400,Liberation Sans:700"] \
  [--require-geometry] [--require-text-floor] [--require-image-resolution] [--hermetic] [--gate] \
  [--report <file>] [--png-dir <dir>] [--png-scale 1] [--no-png] [--chromium <path>] [--timeout-ms 30000]
```

Honors `@page { size }` (`preferCSSPageSize`), prints backgrounds, writes JSON report to stdout and `--report` (default `<html dir>/render-report.json`); diagnostics to stderr.

Report keys: `ok`, `pdf`, `pages`, `pngs`, `fonts` (`missing`, `unused`, `used`, `expected`), `overflow`, `geometry` (`pdfPages`, `paper`, `pageElements`, `failures`, `advisories`), `textFloor` (`floorPt`, `targetPt`, `minPt`, `belowFloor`, `failures`, `advisories`), `images` (`checked`, `failures`, `advisories`), `hermetic` (`blocked`), `failures`, `advisories`, `report`.

**Exit codes**: `0` rendered (without `--gate`, gate issues stay in `failures`/`advisories` and exit stays `0`); `1` hard failure (`{"ok":false,"error":...}`: missing Playwright/Chromium, missing source, load failure, unreadable PDF); `2` usage/unsupported flag; `3` `--gate` failure (`ok:false`).

**Unsupported**: `--deck*`, `--slide*`, `--pptx*`, `--presentation*`, `--assemble*` exit `2`.

### Gates & Decisions

| Gate              | Fail                                                                                                                          | Advisory                                                            |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| overflow (always) | `scrollHeight`/`scrollWidth` exceeds box by `>=1px`                                                                           | no element matches selector                                         |
| fonts (`--fonts`) | family falls back (not custom `@font-face`; synthetic bold passes; max 5000 text elements)                                    | expected family unused                                              |
| geometry          | element taller than paper (`2px` tolerance) or count != PDF pages                                                             | no match, unreadable/mixed paper size, or compressed object streams |
| text floor        | visible text `<8pt`                                                                                                           | most chars `<10pt`, or no text                                      |
| image resolution  | `<img>`/CSS bg (`cover`/`contain`/`%`/`px`; skips SVG) `<1x` rendered width (96 dpi; `contain` uses drawn width) or load fail | `<2x` rendered width                                                |
| hermetic          | request not `data:`, `blob:`, `about:`, or `file:` inside HTML dir                                                            | —                                                                   |
| markup text       | —                                                                                                                             | visible `<tags>` or `&entities;`                                    |

- `--png-dir` defaults to `<html dir>/render/page-<n>.png` (deletes stale `page-*.png` first; zero-padded; 1 full-page PNG if no selector match).
- Render PNGs are print-media element screenshots, **not** rasterized PDF bytes; use `validate_pdf` PNGs for authoritative visual review.
- No auto-retry, no network access, PDF is never modified.

## `validate_pdf.sh` / `validate_pdf.mjs`

```sh
validate_pdf.sh <pdf> [<html-source> [<out-dir>]] [--dpi 100]
```

POSIX sh wrapper calling `validate_pdf.mjs` (on Windows use Git Bash or call `.mjs` directly). Checks printed as `PASS`/`FAIL name: detail` and written to `<out-dir>/validate-report.json`:

1. Integrity: non-empty, `%PDF-` header, `startxref`/`%%EOF` trailer.
2. Metadata: pages > 0, `/Count` matches page objects, positive MediaBox (compressed object streams **fail** `"page count"`).
3. HTML (unless omitted or `-`): `<img>`/`<source>` src, `srcset`, `<link>`/`<script>` src, inline/`<style>` `url(...)` must be `data:` or `#fragment` (verifies PNG/JPEG/GIF/WebP magic bytes). Ignores comments and script bodies.
4. Rasterization: `pdftoppm -png -r 100 -f N -l N` per page to `<out-dir>/page-<n>.png` (default `<pdf dir>/.src/validate`).

**Exit codes**: `0` all passed, `1` check failed, `2` usage.

## `recalc_xlsx.py`

```sh
python3 recalc_xlsx.py <file.xlsx|.xlsm> [timeout_seconds] [--timeout N] [--soffice PATH]
```

Copies to temp dir, runs `soffice --headless --norestore --convert-to xlsx:"Calc MS Excel 2007 XML"` (`.xlsm` uses VBA filter) with throwaway profile `OOXMLRecalcMode=0`, verifies load, then **atomically replaces the original**. Scans `#REF! #DIV/0! #VALUE! #NAME? #N/A #NULL! #NUM!`.

JSON: `{"status":"ok"|"errors_found","total_errors":N,"total_formulas":N,"errors":[{"sheet":"...","cell":"...","error":"..."}]}`.

**Exit codes**: **both `ok` and `errors_found` exit `0`** — always read the JSON. Hard errors (missing file/soffice, non-xlsx, timeout, conversion failure) print `{"status":"error","error":"..."}`, exit `1`, and leave the original untouched.

**Limit**: LibreOffice round trip rewrites the file; unsupported styles may change.

## `validate_xlsx.py`

```sh
python3 validate_xlsx.py <file.xlsx>
```

Checks zip integrity, `[Content_Types].xml`, `xl/workbook.xml`, `>=1` `xl/worksheets/*.xml`, openpyxl load, `>=1` populated cell. Prints JSON (`status`: `ok`/`failed`/`skipped`; per-sheet `populated_cells`, `formula_cells`, `formulas_without_cached_value`, `problems`, `warnings`).

Non-fatal warnings: formulas without cached values (run `recalc_xlsx.py`), empty sheet, empty `properties.title`. `.csv`/`.tsv` are skipped (exit `0`).

**Exit codes**: `0` ok/skipped, `1` failed, `2` usage.

## `pdftoppm_shim.py`

```sh
pdftoppm [-jpeg | -png] [-r <dpi>] [-f <first>] [-l <last>] [-singlefile] <pdf> <prefix>
```

Outputs `<prefix>-<n>.jpg|.png|.ppm` (default PPM, `150` dpi, JPEG quality `75`), zero-padded to total page count digits (`-1`, `-01`, `-001`). Unsupported poppler options are rejected.

**Exit codes**: `0` ok, `1` open/render error, `2` write error, `99` bad/unsupported arguments.

## Tests

```sh
python3 -m venv /tmp/artifact-gates-venv && /tmp/artifact-gates-venv/bin/pip install openpyxl pypdf pypdfium2 pillow
npm install --no-package-lock && npx playwright install chromium
PLAYWRIGHT_BROWSERS_PATH=... npm test
/tmp/artifact-gates-venv/bin/python3 -m unittest discover -s tests -v
```

Node tests use `ARTIFACT_TEST_PYTHON` (default `/tmp/artifact-gates-venv/bin/python3`) and skip if Chromium/Python deps are missing. LibreOffice tests skip when `soffice` is absent; `stub_plumbing` uses a fake `soffice` and tests only file handling.
