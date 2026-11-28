import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { checkReference } from "../validate_pdf.mjs";
import {
	NODE,
	PYTHON,
	pngUri,
	project,
	ROOT,
	renderAudit,
	renderUnavailable,
	run,
	shimBin,
	shimUnavailable,
	tmpdir,
} from "./helpers.mjs";

const skipRender = renderUnavailable();
const skipShim = shimUnavailable();
const real = { skip: skipRender ?? skipShim ?? false };
const MJS = path.join(ROOT, "validate_pdf.mjs");
const SH = path.join(ROOT, "validate_pdf.sh");

function validate(args, env = {}) {
	return run(NODE, [MJS, ...args], { env });
}

/** Render a real two-page PDF through render_audit. */
function buildPdf(extraBody = "") {
	const p = project(
		`<section class="page"><h1>Page one</h1><p style="font-size:12pt">Body text for the first page, with some words.</p><img alt="" src="${pngUri(900, 450)}" style="width:8cm"></section>
		 <section class="page"><h1>Page two</h1><p style="font-size:12pt">Second page text.</p></section>${extraBody}`,
	);
	const r = renderAudit(["--html", p.htmlPath, "--pdf", p.pdfPath, "--page-selector", ".page", "--no-png"]);
	assert.equal(r.status, 0, r.stderr);
	return p;
}

test("--help exits 0 (mjs and sh)", () => {
	assert.equal(validate(["--help"]).status, 0);
	assert.equal(run("sh", [SH, "--help"]).status, 0);
});

test("usage error exits 2", () => {
	assert.equal(validate([]).status, 2);
	assert.equal(validate(["--bogus", "a.pdf"]).status, 2);
});

test("shell wrapper is POSIX sh, follows symlinks and forwards the exit code", () => {
	const sh = fs.readFileSync(SH, "utf8");
	assert.match(sh, /^#!\/bin\/sh/);
	const d = tmpdir("link-");
	fs.symlinkSync(SH, path.join(d, "validate_pdf.sh"));
	const r = run("sh", [path.join(d, "validate_pdf.sh"), "/nonexistent.pdf"]);
	assert.equal(r.status, 1);
	assert.match(r.stdout, /FAIL pdf readable/);
});

test("it runs, and fails, when started through a symlinked directory (macOS /tmp is /private/tmp)", () => {
	const real = tmpdir("real-");
	const link = path.join(tmpdir("links-"), "scripts");
	fs.symlinkSync(ROOT, link);
	assert.notEqual(fs.realpathSync(link), link);
	// A missing PDF must fail (exit 1) and say so; a script that never reached main() would exit 0 silently.
	const r = run(NODE, [path.join(link, "validate_pdf.mjs"), path.join(real, "missing.pdf")], {});
	assert.equal(r.status, 1);
	assert.match(r.stdout, /FAIL pdf readable/);
});

test("real PDF + html: all checks pass, one valid PNG per page, non-blank", real, () => {
	const p = buildPdf();
	const out = path.join(p.dir, ".src", "validate");
	const r = validate([p.pdfPath, p.htmlPath, out], { PDFTOPPM: shimBin() });
	assert.equal(r.status, 0, r.stdout + r.stderr);
	assert.match(r.stdout, /PASS rasterize: 2 page\(s\)/);
	assert.match(r.stdout, /validate_pdf: ok \(2 page/);
	assert.deepEqual(
		fs
			.readdirSync(out)
			.filter((f) => f.endsWith(".png"))
			.sort(),
		["page-1.png", "page-2.png"],
	);
	const rep = JSON.parse(fs.readFileSync(path.join(out, "validate-report.json"), "utf8"));
	assert.equal(rep.ok, true);
	// the first page has text and an image: it must contain non-white pixels
	const chk = run(PYTHON, [
		"-c",
		`from PIL import Image; im=Image.open(${JSON.stringify(path.join(out, "page-1.png"))}).convert('L'); lo,hi=im.getextrema(); print(lo, im.size)`,
	]);
	assert.ok(Number(chk.stdout.split(" ")[0]) < 128, `page-1 looks blank: ${chk.stdout}`);
});

test("default out dir is <pdf dir>/.src/validate and sh wrapper passes the same", real, () => {
	const p = buildPdf();
	const r = run("sh", [SH, p.pdfPath, p.htmlPath], { env: { PDFTOPPM: shimBin() } });
	assert.equal(r.status, 0, r.stdout + r.stderr);
	assert.ok(fs.existsSync(path.join(p.dir, ".src", "validate", "page-2.png")));
});

test("truncated PDF fails integrity and names the problem", real, () => {
	const p = buildPdf();
	const bytes = fs.readFileSync(p.pdfPath);
	fs.writeFileSync(p.pdfPath, bytes.subarray(0, bytes.length - 400));
	const r = validate([p.pdfPath, p.htmlPath, path.join(p.dir, "v")], { PDFTOPPM: shimBin() });
	assert.equal(r.status, 1);
	assert.match(r.stdout, /FAIL pdf trailer/);
});

test("not-a-PDF and empty file fail", () => {
	const d = tmpdir("bad-");
	fs.writeFileSync(path.join(d, "a.pdf"), "hello");
	fs.writeFileSync(path.join(d, "e.pdf"), "");
	for (const f of ["a.pdf", "e.pdf"]) {
		const r = validate([path.join(d, f), "-", path.join(d, "v")]);
		assert.equal(r.status, 1, f);
	}
	assert.match(validate([path.join(d, "a.pdf"), "-", path.join(d, "v")]).stdout, /FAIL pdf header/);
});

test("rasterization failure names the page (stub pdftoppm that fails on page 2: plumbing only)", real, () => {
	const p = buildPdf();
	const d = tmpdir("stub-");
	const stub = path.join(d, "pdftoppm");
	fs.writeFileSync(
		stub,
		`#!/bin/sh\nfor a in "$@"; do last="$prev"; prev="$a"; done\ncase " $* " in *" -f 2 "*) echo "Syntax Error: broken page" >&2; exit 1;; esac\nexec "${PYTHON}" "${path.join(ROOT, "pdftoppm_shim.py")}" "$@"\n`,
		{ mode: 0o755 },
	);
	const r = validate([p.pdfPath, p.htmlPath, path.join(p.dir, "v")], { PDFTOPPM: stub });
	assert.equal(r.status, 1);
	assert.match(r.stdout, /FAIL rasterize page 2\/2: pdftoppm exited 1: Syntax Error: broken page/);
	assert.doesNotMatch(r.stdout, /FAIL rasterize page 1/);
});

test("missing pdftoppm fails the rasterize check", real, () => {
	const p = buildPdf();
	const r = validate([p.pdfPath, "-", path.join(p.dir, "v")], { PDFTOPPM: "/nonexistent/pdftoppm" });
	assert.equal(r.status, 1);
	assert.match(r.stdout, /FAIL rasterize: cannot run/);
});

test("html check: external, relative and malformed references fail; inline passes", real, () => {
	const p = buildPdf();
	const env = { PDFTOPPM: shimBin() };
	const png = pngUri(10, 10);
	const cases = [
		['<img src="https://example.com/a.png">', /not a data: URI \(https:\/\/example\.com/],
		['<img src="file:///tmp/a.png">', /not a data: URI/],
		['<img src="media/a.png">', /not a data: URI \(media\/a\.png/],
		["<img>", /without src/],
		['<img src="data:image/png;base64,@@@@">', /malformed/],
		['<img src="data:image/png;base64,/9j/4AAQSkZJRgABAQ==">', /not\) \(?|claims image\/png/],
		["<div style=\"background-image:url('http://x.test/b.jpg')\"></div>", /style url\(\)/],
		["<style>.a{background:url(images/bg.png)}</style>", /<style> url\(\)/],
	];
	for (const [snippet, re] of cases) {
		const h = path.join(p.dir, "case.html");
		fs.writeFileSync(h, `<!DOCTYPE html><html><body>${snippet}</body></html>`);
		const r = validate([p.pdfPath, h, path.join(p.dir, "v")], env);
		assert.equal(r.status, 1, snippet);
		assert.match(r.stdout, /FAIL data-URI embedding/, snippet);
		assert.match(r.stdout, re, snippet);
	}
	const ok = path.join(p.dir, "ok.html");
	fs.writeFileSync(
		ok,
		`<!DOCTYPE html><html><head><style>.a{background:url("${png}")} .b{fill:url(#grad)}</style></head><body><img src="${png}"><div style="background:url('${png}')"></div><!-- <img src="http://commented.out/x.png"> --><script>var s='<img src="http://in-script/x.png">'</script></body></html>`,
	);
	const r = validate([p.pdfPath, ok, path.join(p.dir, "v")], env);
	assert.equal(r.status, 0, r.stdout);
	assert.match(r.stdout, /PASS data-URI embedding: 4 reference/);
});

test("checkReference unit cases", () => {
	assert.deepEqual(checkReference("#a", "x", { image: true }), []);
	assert.deepEqual(checkReference(pngUri(4, 4), "x", { image: true }), []);
	assert.deepEqual(
		checkReference('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"/>', "x", { image: true }),
		[],
	);
	assert.equal(checkReference("data:text/html;base64,AAAA", "x", { image: true }).length, 1);
	assert.equal(checkReference("data:image/png;base64,", "x", { image: true }).length, 1);
	assert.equal(checkReference("", "x", { image: true }).length, 1);
});

test("missing html source fails when one is named", real, () => {
	const p = buildPdf();
	const r = validate([p.pdfPath, "/nonexistent/index.html", path.join(p.dir, "v")], { PDFTOPPM: shimBin() });
	assert.equal(r.status, 1);
	assert.match(r.stdout, /FAIL html readable/);
});
