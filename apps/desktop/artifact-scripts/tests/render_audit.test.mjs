import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { FONT, GATE_FLAGS, pngUri, project, renderAudit, renderUnavailable } from "./helpers.mjs";

const skip = renderUnavailable();
const real = { skip: skip ?? false };

function audit(p, extra = [], flags = GATE_FLAGS) {
	return renderAudit(["--html", p.htmlPath, "--pdf", p.pdfPath, "--page-selector", ".page", ...flags, ...extra]);
}

test("--help exits 0 and documents deck flags as unsupported", () => {
	const r = renderAudit(["--help"]);
	assert.equal(r.status, 0);
	assert.match(r.stdout, /--require-geometry/);
	assert.match(r.stdout, /Not supported yet/);
});

test('deck flags report "not supported yet" and exit non-zero', () => {
	for (const flag of [["--deck"], ["--slides", "12"], ["--pptx=out.pptx"], ["--deck-fonts", "x"]]) {
		const r = renderAudit(["--html", "a.html", "--pdf", "a.pdf", ...flag]);
		assert.equal(r.status, 2, flag.join(" "));
		assert.equal(r.report.ok, false);
		assert.match(r.report.error, /not supported yet/);
	}
});

test("usage errors exit 2", () => {
	assert.equal(renderAudit([]).status, 2);
	assert.equal(renderAudit(["--html", "a.html"]).status, 2);
	assert.equal(renderAudit(["--html", "a.html", "--pdf", "a.pdf", "--bogus"]).status, 2);
});

test("missing html source is a hard failure", real, () => {
	const r = renderAudit(["--html", "/nonexistent/index.html", "--pdf", "/tmp/never.pdf"]);
	assert.equal(r.status, 1);
	assert.equal(r.report.ok, false);
});

test("clean two-page document passes every gate and writes PDF, PNGs and report file", real, () => {
	const p = project(
		`<section class="page"><h1>One</h1><p style="font-size:11pt">Body text on the first page.</p><img alt="" src="${pngUri(1600, 800)}" style="width:10cm"></section>
		 <section class="page"><h1>Two</h1><p style="font-size:11pt">Second page.</p></section>`,
	);
	const r = audit(p, ["--fonts", `${FONT}:400`]);
	assert.equal(r.status, 0, r.stderr);
	const rep = r.report;
	assert.equal(rep.ok, true);
	assert.equal(rep.pages, 2);
	assert.equal(rep.pngs.length, 2);
	for (const f of rep.pngs) assert.ok(fs.statSync(f).size > 1000, f);
	assert.deepEqual(rep.fonts.missing, []);
	assert.ok(rep.fonts.used.map((f) => f.toLowerCase()).includes(FONT.toLowerCase()), JSON.stringify(rep.fonts));
	assert.deepEqual(rep.overflow, []);
	assert.equal(rep.geometry.pdfPages, 2);
	assert.equal(rep.geometry.pageElements, 2);
	assert.deepEqual(rep.geometry.failures, []);
	assert.equal(Math.round(rep.geometry.paper[0].widthMm), 210);
	assert.equal(Math.round(rep.geometry.paper[0].heightMm), 297);
	assert.deepEqual(rep.textFloor.failures, []);
	assert.deepEqual(rep.images.failures, []);
	assert.deepEqual(rep.hermetic.blocked, []);
	assert.equal(fs.readFileSync(p.pdfPath).subarray(0, 5).toString(), "%PDF-");
	const file = JSON.parse(fs.readFileSync(path.join(p.dir, ".src", "render-report.json"), "utf8"));
	assert.equal(file.pages, 2);
});

test("@page size is honored (Letter)", real, () => {
	const p = project(
		`<section class="page" style="min-height:11in"><p style="font-size:11pt">x</p></section>`,
		"@page { size: Letter; margin: 0; }",
	);
	const r = audit(p);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(Math.round(r.report.geometry.paper[0].widthMm * 10) / 10, 215.9);
});

test("overflow: content spilling past a fixed-height page is named by index", real, () => {
	const p = project(
		`<section class="page"><p style="font-size:11pt">fine</p></section>
		 <section class="page" style="height:297mm"><div style="height:340mm;font-size:11pt">too tall</div></section>`,
		".page{ min-height:0; height:297mm }",
	);
	const r = audit(p);
	assert.equal(r.status, 3);
	assert.equal(r.report.ok, false);
	assert.equal(r.report.overflow.length, 1);
	assert.equal(r.report.overflow[0].index, 1);
	assert.ok(r.report.overflow[0].overflowY_px > 100);
	assert.equal(r.report.overflow[0].overflowX_px, 0);
});

test("without --gate failures are reported but exit stays 0 and ok stays true", real, () => {
	const p = project(
		`<section class="page" style="height:297mm"><div style="height:340mm;font-size:11pt">x</div></section>`,
	);
	const r = audit(p, [], []);
	assert.equal(r.status, 0);
	assert.equal(r.report.ok, true);
	assert.equal(r.report.overflow.length, 1);
	assert.ok(r.report.failures.length >= 1);
});

test("geometry: a page element taller than the paper fails", real, () => {
	const p = project(`<section class="page" style="min-height:400mm"><p style="font-size:11pt">tall</p></section>`);
	const r = audit(p);
	assert.equal(r.status, 3);
	assert.ok(
		r.report.geometry.failures.some((f) => /taller than/.test(f)),
		JSON.stringify(r.report.geometry),
	);
});

test("geometry: authored page count must match produced page count", real, () => {
	// two wrappers, but a trailing block pushes the PDF to a third page
	const p = project(
		`<section class="page"><p style="font-size:11pt">a</p></section><section class="page"><p style="font-size:11pt">b</p></section><div style="height:20mm;font-size:11pt">stray</div>`,
	);
	const r = audit(p);
	assert.equal(r.status, 3);
	assert.equal(r.report.pages, 3);
	assert.ok(
		r.report.geometry.failures.some((f) => /authored 2 page element\(s\) but the PDF has 3/.test(f)),
		JSON.stringify(r.report.geometry),
	);
});

test("geometry: no matching page element is an advisory, not a failure", real, () => {
	const p = project(`<main><p style="font-size:11pt">no wrappers</p></main>`);
	const r = audit(p);
	assert.equal(r.status, 0, r.stderr);
	assert.ok(r.report.geometry.advisories.some((a) => /could not be measured/.test(a)));
	assert.equal(r.report.pngs.length, 1, "falls back to one full-page PNG");
});

test("text floor: text below 8pt fails, mostly-below-10pt body is only an advisory", real, () => {
	const small = project(
		`<section class="page"><p style="font-size:11pt">ok text</p><p style="font-size:6pt">tiny print</p></section>`,
	);
	const r1 = audit(small);
	assert.equal(r1.status, 3);
	assert.equal(r1.report.textFloor.belowFloor[0].text, "tiny print");
	assert.equal(r1.report.textFloor.minPt, 6);

	const compact = project(
		`<section class="page"><p style="font-size:9pt">${"compact body text ".repeat(30)}</p></section>`,
	);
	const r2 = audit(compact);
	assert.equal(r2.status, 0, r2.stderr);
	assert.deepEqual(r2.report.textFloor.failures, []);
	assert.ok(r2.report.textFloor.advisories.some((a) => /below 10pt/.test(a)));
});

test("image resolution: fewer pixels than rendered width fails, under 2x is an advisory", real, () => {
	const low = project(`<section class="page"><img alt="" src="${pngUri(100, 50)}" style="width:12cm"></section>`);
	const r1 = audit(low);
	assert.equal(r1.status, 3);
	assert.match(r1.report.images.failures[0], /100px source for \d+px rendered width/);

	// 12cm is about 454px; a 700px source is above 1x but below 2x
	const mid = project(`<section class="page"><img alt="" src="${pngUri(700, 350)}" style="width:12cm"></section>`);
	const r2 = audit(mid);
	assert.equal(r2.status, 0, r2.stderr);
	assert.deepEqual(r2.report.images.failures, []);
	assert.equal(r2.report.images.advisories.length, 1);

	const high = project(`<section class="page"><img alt="" src="${pngUri(1200, 600)}" style="width:12cm"></section>`);
	const r3 = audit(high);
	assert.deepEqual(r3.report.images.advisories, []);
});

test("image resolution: a broken data URI image fails (blank box)", real, () => {
	const p = project(
		`<section class="page"><img alt="" src="data:image/png;base64,AAAA" style="width:5cm;height:3cm"></section>`,
	);
	const r = audit(p);
	assert.equal(r.status, 3);
	assert.match(r.report.images.failures[0], /failed to load/);
});

test("image resolution: css background-image cover is measured", real, () => {
	const p = project(
		`<section class="page"><div style="height:6cm;background:url(${pngUri(120, 60)}) center/cover"></div></section>`,
	);
	const r = audit(p);
	assert.equal(r.status, 3);
	assert.match(r.report.images.failures[0], /background/);
});

test("hermetic: external image requests are blocked and fail the gate", real, () => {
	const p = project(
		`<section class="page"><p style="font-size:11pt">x</p><img alt="" src="http://example.invalid/a.png" style="width:5cm;height:3cm"></section>`,
	);
	const r = audit(p);
	assert.equal(r.status, 3);
	assert.equal(r.report.hermetic.blocked.length, 1);
	assert.match(r.report.hermetic.blocked[0].url, /example\.invalid/);
});

test("fonts: an unresolvable family lands in fonts.missing", real, () => {
	const p = project(`<section class="page"><p style="font-size:11pt">x</p></section>`);
	const r = audit(p, ["--fonts", `${FONT}:400,Definitely Not A Font:700`]);
	assert.equal(r.status, 3);
	assert.deepEqual(r.report.fonts.missing, ["Definitely Not A Font:700"]);
	assert.deepEqual(r.report.fonts.expected, [`${FONT}:400`, "Definitely Not A Font:700"]);
	assert.ok(r.report.fonts.unused.includes("Definitely Not A Font:700"));
});

test("markup shown as text is an advisory only", real, () => {
	const p = project(`<section class="page"><p style="font-size:11pt">&lt;strong&gt;oops&lt;/strong&gt;</p></section>`);
	const r = audit(p);
	assert.equal(r.status, 0, r.stderr);
	assert.ok(r.report.advisories.some((a) => /visible text/.test(a)));
});
