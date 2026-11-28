# artifact-scripts

Gate scripts for document artifacts (PDF and spreadsheet). The desktop app ships this directory and the
agent reaches it as `$YONDER_ARTIFACT_SCRIPTS/<name>`. The directory is standalone: it is not part of the repo
npm workspace and has its own `package.json`.

The Muse originals have no public source, so these are written from the interface described in the Muse skill
texts (`pdf/references/workflow.md`, `spreadsheet/SKILL.md`, `testing/SKILL.md`). Where those texts are silent the
most conservative behaviour is chosen and listed under "Decisions".

| Script                                 | Purpose                                                                                |
| -------------------------------------- | -------------------------------------------------------------------------------------- |
| `render_audit.mjs`                     | HTML (print CSS) to PDF + PNG with Playwright, plus the render gates                   |
| `validate_pdf.sh` / `validate_pdf.mjs` | PDF integrity, page metadata, data-URI embedding, full rasterization                   |
| `recalc_xlsx.py`                       | In-place recalculation with headless LibreOffice, JSON list of formula-error cells     |
| `validate_xlsx.py`                     | Read a workbook back: zip integrity, sheet parts, populated cells                      |
| `pdftoppm_shim.py`                     | `pdftoppm` subset on pypdfium2; installed by the desktop app as `runtime/bin/pdftoppm` |

Every script answers `--help` with exit 0.

## Dependencies

| Kind       | What                                                                                                                    | Used by                                |
| ---------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Node >= 20 | `node`                                                                                                                  | `render_audit.mjs`, `validate_pdf.mjs` |
| npm        | `playwright` (see `package.json`; tested with 1.65.1), installed next to the scripts with `npm i`                       | `render_audit.mjs`                     |
| Chromium   | A Playwright Chromium (headless shell) or any Chromium via `--chromium` / `CHROMIUM_PATH`. Never downloaded at run time | `render_audit.mjs`                     |
| Python 3   | `openpyxl` (tested 3.1.5)                                                                                               | `recalc_xlsx.py`, `validate_xlsx.py`   |
| Python 3   | `pypdfium2` (5.15.2) and `pillow` (13.0.0)                                                                              | `pdftoppm_shim.py`                     |
| Python 3   | `pypdf` (7.2.0), only to build fixtures in the tests                                                                    | `tests/`                               |
| System     | `soffice` (LibreOffice), from yonder-env or `$SOFFICE`                                                                  | `recalc_xlsx.py`                       |
| System     | `pdftoppm`, from yonder-env (the shim above, or poppler) or `$PDFTOPPM`                                                 | `validate_pdf.*`                       |

`render_audit.mjs` finds Playwright by resolving `playwright` from its own directory, then
`ARTIFACT_PLAYWRIGHT_PATH`. `PLAYWRIGHT_BROWSERS_PATH` selects the browser cache as usual.

## render_audit.mjs

```sh
node render_audit.mjs --html <index.html> --pdf <out.pdf> \
  [--page-selector ".page"] [--fonts "Liberation Sans:400,Liberation Sans:700"] \
  [--require-geometry] [--require-text-floor] [--require-image-resolution] [--hermetic] [--gate] \
  [--report <file>] [--png-dir <dir>] [--png-scale 1] [--no-png] [--chromium <path>] [--timeout-ms 30000]
```

Loads the HTML in Chromium, honors `@page { size }` (`preferCSSPageSize`), prints backgrounds, writes the PDF,
writes PNGs, and prints one JSON report on stdout (also written to the report file). Diagnostics go to stderr.

Report shape (keys from workflow.md first, then the keys added by each flag):

```json
{
	"ok": true,
	"pdf": "<abs>",
	"pages": 2,
	"pngs": ["<abs>"],
	"fonts": { "missing": [], "unused": [], "used": ["Liberation Sans"], "expected": ["Liberation Sans:400"] },
	"overflow": [{ "index": 0, "overflowY_px": 42, "overflowX_px": 0, "element": "section.page" }],
	"geometry": {
		"pdfPages": 2,
		"paper": [{ "widthPt": 594.96, "heightPt": 841.92, "widthMm": 209.9, "heightMm": 297 }],
		"pageElements": 2,
		"failures": [],
		"advisories": []
	},
	"textFloor": { "floorPt": 8, "targetPt": 10, "minPt": 11, "belowFloor": [], "failures": [], "advisories": [] },
	"images": { "checked": 1, "failures": [], "advisories": [] },
	"hermetic": { "blocked": [] },
	"failures": [],
	"advisories": [],
	"report": "<abs report file>"
}
```

Exit codes: `0` rendered (and, with `--gate`, every enabled gate passed); `1` hard failure (Playwright or
Chromium missing, source not found, load failed, PDF unreadable), reported as `{"ok":false,"error":...}`;
`2` usage error or unsupported flag; `3` `--gate` and a gate failed (`ok:false`, the report lists what).
Without `--gate`, gate problems appear in `failures` / `advisories` and the exit code stays 0.

Deck flags (`--deck*`, `--slide*`, `--pptx*`, `--presentation*`, `--assemble*`) are not supported yet:
the script prints `{"ok":false,"error":"deck/slide rendering is not supported yet ..."}` and exits 2.

### Gates

| Gate              | Fails when                                                                                               | Advisory when                                                     |
| ----------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| overflow (always) | a `--page-selector` element's `scrollHeight/Width` exceeds its box by 1px or more                        | no element matches the selector                                   |
| fonts (`--fonts`) | an expected family does not resolve to itself in Chromium (it fell back to another face)                 | an expected family is not used by any text                        |
| geometry          | a page element is taller than the paper (2px tolerance); number of page elements differs from PDF pages  | no page element matched, paper size unreadable, mixed paper sizes |
| text floor        | any visible text below 8pt                                                                               | most characters below 10pt; no text                               |
| image resolution  | an `<img>` or measurable CSS background has fewer pixels than its rendered width; an image fails to load | fewer than 2x its rendered width                                  |
| hermetic          | any request that is not `data:`, `blob:`, `about:` or a `file:` inside the HTML's directory              | none                                                              |
| markup text       | never                                                                                                    | `<tags>` or `&entities;` visible in the page text                 |

### Decisions where workflow.md is silent

- Report file: `--report`, default `<html dir>/render-report.json`. PNGs: `--png-dir`, default `<html dir>/render/page-<n>.png`
  (stale `page-*.png` there are removed first), zero padded like poppler.
- The render PNGs are screenshots of each page element laid out under print media at the PDF's paper size,
  not rasterized PDF bytes. The authoritative visual review source is the `validate_pdf` PNGs. With no matching page
  element one full-page PNG is written.
- Paper size and page count are read back from the PDF itself (MediaBox and page objects). If the PDF stores its
  page tree in compressed object streams the geometry gate reports "could not be measured" as an advisory.
- Fonts: `fonts.used` lists the platform faces Chromium rasterized for visible text (up to 5000 text elements).
  A font is "missing" when a probe element with that family and weight resolves to a different family and not to
  a custom `@font-face`. Weight is not checked beyond the family (synthetic bold counts as resolved).
- Image width: for `object-fit: contain` the drawn width is used, otherwise the box width (CSS px at 96 dpi).
  Backgrounds are checked only for `cover`, `contain`, `%` or `px` sizes. SVG sources are skipped.
- `--hermetic` turns a blocked request into a failure, so a gate run catches external image references.
- No automatic retry, no network access, and the page is never modified in the output PDF.

## validate_pdf.sh

```sh
validate_pdf.sh <pdf> [<html-source> [<out-dir>]] [--dpi 100]
```

`validate_pdf.sh` is POSIX sh and calls `node validate_pdf.mjs` (override node with `YONDER_NODE`); on
Windows use it from Git Bash or call the `.mjs` directly. Checks, in order, each printed as `PASS`/`FAIL name: detail`:

1. PDF integrity: non-empty, `%PDF-` header, `startxref`/`%%EOF` trailer (catches truncation).
2. Page metadata: page count above zero, `/Count` agrees with the page objects, every MediaBox has a positive size.
3. HTML (when given and not `-`): every `<img>`/`<source>` source, `srcset` entry, `<link>`/`<script>` src,
   inline `style` and `<style>` `url(...)` must be a `data:` URI (or a `#fragment`). External, relative, empty or
   malformed ones fail, as do base64 payloads whose bytes are not the claimed PNG/JPEG/GIF/WebP.
   Comments and script bodies are ignored.
4. Rasterization: `pdftoppm -png -r 100 -f N -l N` for every page one at a time, so a failure names the page
   (`FAIL rasterize page 2/3: ...`). Output `<out-dir>/page-<n>.png` (default `<pdf dir>/.src/validate`).

Exit `0` all passed, `1` a check failed, `2` usage. It also writes `<out-dir>/validate-report.json`.
The page count comes from the PDF text, so it supports Chromium/Skia PDFs; a PDF with its page tree in
compressed object streams fails "page count" with an explicit message.

## recalc_xlsx.py

```sh
python3 recalc_xlsx.py <file.xlsx|.xlsm> [timeout_seconds] [--timeout N] [--soffice PATH]
```

Copies the workbook to a temp dir, runs `soffice --headless --norestore --convert-to xlsx:"Calc MS Excel 2007 XML"`
with a throwaway profile that sets `OOXMLRecalcMode=0` (always recalculate on load), checks the result loads, then
replaces the original atomically. It then scans every cell for `#REF! #DIV/0! #VALUE! #NAME? #N/A #NULL! #NUM!`:

```json
{
	"status": "errors_found",
	"total_errors": 1,
	"total_formulas": 3,
	"errors": [{ "sheet": "Calc", "cell": "C1", "error": "#DIV/0!" }]
}
```

`status` is `ok` or `errors_found`; both exit **0**, so read the JSON. A real failure (file missing, not an xlsx,
LibreOffice missing, timeout, conversion failure) prints `{"status":"error","error":"..."}` and exits 1; the
original file is left untouched. soffice lookup: `--soffice`, `$SOFFICE`, `PATH`, then standard install paths.
`.xlsm` is converted with the VBA filter. Note that a LibreOffice round trip rewrites the file, so styles that
LibreOffice does not model can change.

## validate_xlsx.py

```sh
python3 validate_xlsx.py <file.xlsx>
```

Checks zip integrity, `[Content_Types].xml`, `xl/workbook.xml`, at least one `xl/worksheets/*.xml`, that openpyxl
loads it, and that at least one cell has a value. Prints JSON (`status` `ok`/`failed`/`skipped`, per-sheet
`populated_cells`, `formula_cells`, `formulas_without_cached_value`, `problems`, `warnings`). Exit `0` ok, `1`
failed, `2` usage. `.csv`/`.tsv` are skipped (exit 0). Warnings (not failures): formulas without cached values
(run `recalc_xlsx.py`), empty sheet, empty `properties.title`.

## pdftoppm_shim.py

```sh
pdftoppm [-jpeg | -png] [-r <dpi>] [-f <first>] [-l <last>] [-singlefile] <pdf> <prefix>
```

Output names follow poppler: `<prefix>-<n>.jpg` / `.png` / `.ppm` (default PPM), zero padded to the digit count
of the document's total page count (`-1` under 10 pages, `-01` for 10 to 99, `-001` for 100 or more); default 150 dpi;
JPEG quality 75. Exit `0` ok, `1` cannot open or render, `2` cannot write, `99` bad arguments (poppler convention).
Other poppler options are rejected with exit 99 rather than ignored.

## Tests

```sh
python3 -m venv /tmp/artifact-gates-venv && /tmp/artifact-gates-venv/bin/pip install openpyxl pypdf pypdfium2 pillow
npm install --no-package-lock && npx playwright install chromium     # once
PLAYWRIGHT_BROWSERS_PATH=... npm test                                 # node tests (real Chromium, real PDFs)
/tmp/artifact-gates-venv/bin/python3 -m unittest discover -s tests -v # python tests
```

The node tests use `ARTIFACT_TEST_PYTHON` (default `/tmp/artifact-gates-venv/bin/python3`) for the shim and skip
when Chromium or the Python packages are missing. The LibreOffice tests skip when `soffice` is not installed; the
`stub_plumbing` tests use a fake `soffice` to test only this script's own file handling and prove nothing about
LibreOffice itself.
