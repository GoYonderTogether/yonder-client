#!/usr/bin/env python3
"""pdftoppm-compatible shim built on pypdfium2 (poppler is not shipped).

Supported (the subset the artifact skills use):
  pdftoppm [-jpeg | -png] [-r <dpi>] [-f <first>] [-l <last>] [-singlefile]
           <pdf> <output-prefix>

Output files are named like poppler: <prefix>-<n>.jpg / .png / .ppm, with the
page number zero-padded to the digit count of the document's total page count
(10-99 pages -> -01, 100+ -> -001). Default resolution is 150 dpi, as poppler.
Exit codes follow poppler: 0 ok, 1 cannot open the PDF, 2 cannot write output,
99 bad arguments.
"""
import os
import sys

USAGE = """pdftoppm_shim.py: pdftoppm subset on pypdfium2
Usage: pdftoppm [-jpeg|-png] [-r dpi] [-f first] [-l last] [-singlefile] PDF-file PPM-root
  -jpeg        write JPEG files (<root>-<n>.jpg)
  -png         write PNG files (<root>-<n>.png)
  (neither)    write PPM files (<root>-<n>.ppm)
  -r <dpi>     resolution, default 150
  -f <n>       first page to convert
  -l <n>       last page to convert
  -singlefile  write only the first page, file name <root>.<ext>
  -h, --help   this help
Requires: pypdfium2, pillow."""


def die(msg, code):
    sys.stderr.write(msg.rstrip("\n") + "\n")
    sys.exit(code)


def parse(argv):
    opts = {"fmt": "ppm", "dpi": 150.0, "first": 1, "last": 0, "single": False}
    pos = []
    i = 0

    def need(name):
        nonlocal i
        i += 1
        if i >= len(argv):
            die(f"Error: {name} needs a value", 99)
        return argv[i]

    while i < len(argv):
        a = argv[i]
        if a in ("-h", "-help", "--help", "-?"):
            print(USAGE)
            sys.exit(0)
        elif a == "-jpeg":
            opts["fmt"] = "jpeg"
        elif a == "-png":
            opts["fmt"] = "png"
        elif a == "-singlefile":
            opts["single"] = True
        elif a in ("-r", "-f", "-l"):
            raw = need(a)
            try:
                val = float(raw) if a == "-r" else int(raw)
            except ValueError:
                die(f"Error: bad value for {a}: {raw}", 99)
            if a == "-r":
                if val <= 0:
                    die("Error: -r must be positive", 99)
                opts["dpi"] = val
            elif a == "-f":
                opts["first"] = val
            else:
                opts["last"] = val
        elif a.startswith("-") and a != "-":
            die(f"Error: option {a} is not supported by this pdftoppm shim\n{USAGE}", 99)
        else:
            pos.append(a)
        i += 1
    if len(pos) != 2:
        die(USAGE, 99)
    opts["pdf"], opts["prefix"] = pos
    return opts


def main(argv):
    o = parse(argv)
    try:
        import pypdfium2 as pdfium
    except ImportError as e:
        die(f"Error: pypdfium2 is not installed ({e})", 1)
    try:
        doc = pdfium.PdfDocument(o["pdf"])
    except Exception as e:  # noqa: BLE001 - pdfium raises several types
        die(f"Error: Couldn't open file '{o['pdf']}': {e}", 1)
    total = len(doc)
    first = max(o["first"], 1)
    last = o["last"] if 1 <= o["last"] <= total else total
    if first > last:
        die("Wrong page range given: the first page must not be after the last page", 99)
    width = len(str(total))
    ext = {"jpeg": "jpg", "png": "png", "ppm": "ppm"}[o["fmt"]]
    scale = o["dpi"] / 72.0
    outdir = os.path.dirname(o["prefix"])
    if outdir and not os.path.isdir(outdir):
        die(f"Error: output directory does not exist: {outdir}", 2)
    for n in range(first, last + 1):
        try:
            page = doc[n - 1]
            img = page.render(scale=scale).to_pil().convert("RGB")
        except Exception as e:  # noqa: BLE001
            die(f"Error: failed to render page {n}: {e}", 1)
        name = f"{o['prefix']}.{ext}" if o["single"] else f"{o['prefix']}-{n:0{width}d}.{ext}"
        try:
            if o["fmt"] == "jpeg":
                img.save(name, "JPEG", quality=75)
            elif o["fmt"] == "png":
                img.save(name, "PNG")
            else:
                img.save(name, "PPM")
        except OSError as e:
            die(f"Error: cannot write {name}: {e}", 2)
        if o["single"]:
            break


if __name__ == "__main__":
    main(sys.argv[1:])
