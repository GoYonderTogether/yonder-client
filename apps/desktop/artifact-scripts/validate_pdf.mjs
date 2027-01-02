#!/usr/bin/env node

// Validate a rendered PDF: integrity, page metadata, data-URI embedding in the
// HTML source, and a full page-by-page rasterization with pdftoppm.
// Real implementation behind validate_pdf.sh. See README.md.
// Exit codes: 0 all checks passed, 1 a check failed, 2 usage error.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const HELP = `validate_pdf: PDF integrity, page metadata, data-URI embedding, full rasterization

Usage:
  validate_pdf.sh <pdf> [<html-source> [<out-dir>]] [--dpi N]
  node validate_pdf.mjs <pdf> [<html-source> [<out-dir>]] [--dpi N]

  <pdf>          the rendered PDF
  <html-source>  HTML it was built from; checked for external or broken image
                 references. Use "-" to skip the HTML check.
  <out-dir>      where page-<n>.png are written (default: <pdf dir>/.src/validate)
  --dpi N        rasterization resolution (default 100)
  -h, --help     show this help (exit 0)

Environment: PDFTOPPM overrides the pdftoppm executable.
Writes <out-dir>/validate-report.json. Exit 0 = every check passed, 1 = a check
failed (the message names the page or reference), 2 = usage error.
`;

const MAGIC = {
	"image/png": (b) => b.length > 8 && b[0] === 0x89 && b.toString("latin1", 1, 4) === "PNG",
	"image/jpeg": (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8,
	"image/jpg": (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8,
	"image/gif": (b) => b.toString("latin1", 0, 3) === "GIF",
	"image/webp": (b) => b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP",
};

const results = [];
function check(name, ok, detail) {
	results.push({ name, ok, detail });
	process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail}` : ""}\n`);
	return ok;
}

/** PDF structure from raw bytes (Skia/Chromium output keeps page objects uncompressed). */
export function inspectPdf(buf) {
	const text = buf.toString("latin1");
	const out = {
		headerOk: text.startsWith("%PDF-"),
		eofOk: /%%EOF\s*$/.test(text.slice(-2048)),
		startxref: /startxref\s+\d+\s+%%EOF\s*$/.test(text.slice(-2048)),
	};
	const pageObjs = text.match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? [];
	out.pages = pageObjs.length;
	out.boxes = [...text.matchAll(/\/MediaBox\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s*\]/g)].map(
		(m) => ({
			widthPt: +m[3] - +m[1],
			heightPt: +m[4] - +m[2],
		}),
	);
	const counts = [
		...text.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)/gs),
		...text.matchAll(/\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/gs),
	].map((m) => +m[1]);
	out.declaredCount = counts.length ? Math.max(...counts) : null;
	return out;
}

/** Minimal HTML scanner: yields {tag, attrs, text?} for start tags and style blocks. */
export function scanHtml(html) {
	const tags = [];
	const styles = [];
	let i = 0;
	const n = html.length;
	while (i < n) {
		const lt = html.indexOf("<", i);
		if (lt < 0) break;
		if (html.startsWith("<!--", lt)) {
			const end = html.indexOf("-->", lt + 4);
			i = end < 0 ? n : end + 3;
			continue;
		}
		if (html[lt + 1] === "!" || html[lt + 1] === "?" || html[lt + 1] === "/") {
			const end = html.indexOf(">", lt);
			i = end < 0 ? n : end + 1;
			continue;
		}
		const m = /^<([a-zA-Z][a-zA-Z0-9:-]*)/.exec(html.slice(lt, lt + 64));
		if (!m) {
			i = lt + 1;
			continue;
		}
		const tag = m[1].toLowerCase();
		let j = lt + m[0].length;
		const attrs = {};
		while (j < n) {
			while (j < n && /[\s/]/.test(html[j])) j++;
			if (html[j] === ">" || j >= n) break;
			const nm = /^[^\s=>/]+/.exec(html.slice(j, j + 200));
			if (!nm) {
				j++;
				continue;
			}
			const name = nm[0].toLowerCase();
			j += nm[0].length;
			while (j < n && /\s/.test(html[j])) j++;
			let value = "";
			if (html[j] === "=") {
				j++;
				while (j < n && /\s/.test(html[j])) j++;
				const q = html[j];
				if (q === '"' || q === "'") {
					const end = html.indexOf(q, j + 1);
					value = html.slice(j + 1, end < 0 ? n : end);
					j = end < 0 ? n : end + 1;
				} else {
					const v = /^[^\s>]*/.exec(html.slice(j));
					value = v[0];
					j += value.length;
				}
			}
			if (!(name in attrs)) attrs[name] = value;
		}
		i = j + 1;
		tags.push({ tag, attrs });
		if (tag === "style" || tag === "script") {
			const close = html.toLowerCase().indexOf(`</${tag}`, i);
			const end = close < 0 ? n : close;
			if (tag === "style") styles.push(html.slice(i, end));
			i = end;
		}
	}
	return { tags, styles };
}

function cssUrls(css) {
	const urls = [];
	const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
	for (const m of stripped.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi))
		urls.push((m[1] ?? m[2] ?? m[3] ?? "").trim());
	return urls;
}

function decodeEntities(s) {
	return s
		.replace(/&amp;/g, "&")
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">");
}

/** Returns a list of problems for one reference (empty list = fine). */
export function checkReference(ref, where, { image }) {
	const url = decodeEntities(ref).trim();
	if (url === "") return [`${where}: empty reference`];
	if (url.startsWith("#")) return [];
	const m = /^data:([^;,]*)((?:;[^;,]*)*),([\s\S]*)$/i.exec(url);
	if (!m) return [`${where}: not a data: URI (${url.slice(0, 60)}${url.length > 60 ? "..." : ""})`];
	const mime = m[1].toLowerCase();
	const base64 = /;base64/i.test(m[2]);
	const payload = m[3];
	if (payload.trim() === "") return [`${where}: data URI has no payload`];
	if (image && mime && !mime.startsWith("image/") && mime !== "application/octet-stream") {
		return [`${where}: data URI is ${mime}, not an image`];
	}
	if (base64) {
		const clean = decodeURIComponent(payload).replace(/\s+/g, "");
		if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 === 1)
			return [`${where}: data URI base64 payload is malformed`];
		const bytes = Buffer.from(clean, "base64");
		const sniff = MAGIC[mime];
		if (sniff && !sniff(bytes))
			return [`${where}: data URI claims ${mime} but the bytes are not (truncated or wrong type)`];
	}
	return [];
}

function checkHtml(html) {
	const problems = [];
	const { tags, styles } = scanHtml(html);
	let refs = 0;
	tags.forEach(({ tag, attrs }, idx) => {
		const tagLabel = `<${tag}${attrs.id ? `#${attrs.id}` : ""}>`;
		if (
			tag === "img" ||
			tag === "source" ||
			tag === "image" ||
			tag === "video" ||
			(tag === "input" && attrs.type === "image")
		) {
			const src = attrs.src ?? attrs.href ?? attrs["xlink:href"];
			if (src === undefined && tag === "img" && !attrs.srcset) problems.push(`${tagLabel} #${idx}: <img> without src`);
			if (src !== undefined) {
				refs++;
				problems.push(...checkReference(src, `${tagLabel} src`, { image: true }));
			}
			if (attrs.srcset) {
				for (const part of attrs.srcset.split(/,(?=\s*(?:data:|https?:|file:|\/|\.))/)) {
					const u = part.trim().split(/\s+/)[0];
					if (u) {
						refs++;
						problems.push(...checkReference(u, `${tagLabel} srcset`, { image: true }));
					}
				}
			}
		}
		if (tag === "link" && /stylesheet|icon|preload/i.test(attrs.rel ?? "") && attrs.href) {
			refs++;
			problems.push(...checkReference(attrs.href, `<link rel=${attrs.rel}> href`, { image: false }));
		}
		if (tag === "script" && attrs.src) {
			refs++;
			problems.push(...checkReference(attrs.src, "<script> src", { image: false }));
		}
		if (attrs.style) {
			for (const u of cssUrls(decodeEntities(attrs.style))) {
				refs++;
				problems.push(...checkReference(u, `${tagLabel} style url()`, { image: true }));
			}
		}
	});
	for (const css of styles) {
		for (const u of cssUrls(css)) {
			refs++;
			problems.push(...checkReference(u, "<style> url()", { image: true }));
		}
	}
	return { problems, refs };
}

function findPdftoppm() {
	if (process.env.PDFTOPPM) return process.env.PDFTOPPM;
	return "pdftoppm";
}

function main() {
	const argv = process.argv.slice(2);
	const pos = [];
	let dpi = 100;
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "-h" || a === "--help") {
			process.stdout.write(HELP);
			process.exit(0);
		} else if (a === "--dpi") {
			dpi = Number(argv[++i]);
		} else if (a.startsWith("--dpi=")) {
			dpi = Number(a.slice(6));
		} else if (a.startsWith("--")) {
			process.stderr.write(`unknown flag ${a}\n${HELP}`);
			process.exit(2);
		} else pos.push(a);
	}
	if (pos.length < 1 || pos.length > 3 || !(dpi > 0 && dpi <= 600)) {
		process.stderr.write(HELP);
		process.exit(2);
	}
	const pdfPath = path.resolve(pos[0]);
	const htmlPath = pos[1] && pos[1] !== "-" ? path.resolve(pos[1]) : null;
	const outDir = path.resolve(pos[2] ?? path.join(path.dirname(pdfPath), ".src", "validate"));

	// 1. integrity
	let buf = null;
	try {
		buf = fs.readFileSync(pdfPath);
	} catch (e) {
		check("pdf readable", false, `${pdfPath}: ${e.code ?? e.message}`);
	}
	let info = null;
	if (buf) {
		check("pdf not empty", buf.length > 0, `${buf.length} bytes`);
		info = inspectPdf(buf);
		check("pdf header", info.headerOk, info.headerOk ? undefined : "missing %PDF- header");
		check(
			"pdf trailer",
			info.eofOk && info.startxref,
			info.eofOk && info.startxref ? undefined : "missing startxref/%%EOF at the end (truncated file?)",
		);

		// 2. page metadata
		const pagesOk = info.pages > 0;
		check(
			"page count",
			pagesOk,
			pagesOk
				? `${info.pages} page(s)`
				: "no page objects found (empty PDF, or page tree in compressed object streams, which this check cannot read)",
		);
		if (pagesOk) {
			if (info.declaredCount !== null)
				check(
					"page tree count",
					info.declaredCount === info.pages,
					`/Count ${info.declaredCount}, page objects ${info.pages}`,
				);
			if (info.boxes.length === info.pages) {
				const bad = info.boxes
					.map((b, i) => ({ b, page: i + 1 }))
					.filter(({ b }) => !(b.widthPt > 0 && b.heightPt > 0));
				check(
					"page sizes",
					bad.length === 0,
					bad.length
						? `page ${bad[0].page} has size ${bad[0].b.widthPt}x${bad[0].b.heightPt}pt`
						: `${[...new Set(info.boxes.map((b) => `${b.widthPt.toFixed(0)}x${b.heightPt.toFixed(0)}pt`))].join(", ")}`,
				);
			} else {
				check("page sizes", false, `${info.boxes.length} MediaBox entries for ${info.pages} page(s)`);
			}
		}
	}

	// 3. data-URI embedding
	if (htmlPath) {
		let html = null;
		try {
			html = fs.readFileSync(htmlPath, "utf8");
		} catch (e) {
			check("html readable", false, `${htmlPath}: ${e.code ?? e.message}`);
		}
		if (html !== null) {
			const { problems, refs } = checkHtml(html);
			if (problems.length === 0) check("data-URI embedding", true, `${refs} reference(s), all inline`);
			else {
				check("data-URI embedding", false, `${problems.length} problem(s)`);
				for (const p of problems.slice(0, 20)) process.stdout.write(`  - ${p}\n`);
				if (problems.length > 20) process.stdout.write(`  ... ${problems.length - 20} more\n`);
			}
		}
	} else {
		process.stdout.write("SKIP data-URI embedding: no html source given\n");
	}

	// 4. rasterize every page
	const pageFiles = [];
	if (info && info.pages > 0) {
		fs.mkdirSync(outDir, { recursive: true });
		for (const f of fs.readdirSync(outDir)) if (/^page-\d+\.png$/.test(f)) fs.unlinkSync(path.join(outDir, f));
		const exe = findPdftoppm();
		const probe = spawnSync(exe, ["-v"], { encoding: "utf8", windowsHide: true });
		if (probe.error) {
			check("rasterize", false, `cannot run ${exe}: ${probe.error.code ?? probe.error.message}`);
		} else {
			let allOk = true;
			for (let p = 1; p <= info.pages; p++) {
				const r = spawnSync(
					exe,
					["-png", "-r", String(dpi), "-f", String(p), "-l", String(p), pdfPath, path.join(outDir, "page")],
					{
						encoding: "utf8",
						timeout: 120000,
						windowsHide: true,
					},
				);
				const produced = fs.readdirSync(outDir).find((f) => new RegExp(`^page-0*${p}\\.png$`).test(f));
				const file = produced ? path.join(outDir, produced) : null;
				let problem = null;
				if (r.error) problem = r.error.code === "ETIMEDOUT" ? "pdftoppm timed out" : r.error.message;
				else if (r.status !== 0) problem = `pdftoppm exited ${r.status}: ${(r.stderr || "").trim().split("\n")[0]}`;
				else if (!file) problem = "pdftoppm produced no output file";
				else {
					const head = fs.readFileSync(file).subarray(0, 8);
					if (fs.statSync(file).size < 100 || !(head[0] === 0x89 && head.toString("latin1", 1, 4) === "PNG"))
						problem = "output is not a valid PNG";
				}
				if (problem) {
					allOk = false;
					check(`rasterize page ${p}/${info.pages}`, false, problem);
				} else pageFiles.push(file);
			}
			if (allOk) check("rasterize", true, `${pageFiles.length} page(s) at ${dpi} dpi in ${outDir}`);
		}
	}

	const ok = results.every((r) => r.ok);
	try {
		fs.mkdirSync(outDir, { recursive: true });
		fs.writeFileSync(
			path.join(outDir, "validate-report.json"),
			`${JSON.stringify(
				{ ok, pdf: pdfPath, html: htmlPath, pages: info?.pages ?? 0, pngs: pageFiles, checks: results },
				null,
				2,
			)}\n`,
		);
	} catch {
		// the report is a convenience; the exit code is the contract
	}
	process.stdout.write(ok ? `validate_pdf: ok (${info.pages} page(s))\n` : "validate_pdf: FAILED\n");
	process.exit(ok ? 0 : 1);
}

import { fileURLToPath } from "node:url";

// Compare real paths: a runtime under a symlinked directory (macOS /tmp is /private/tmp) would
// otherwise never match, and the script would exit 0 without checking anything.
function isEntry() {
	if (!process.argv[1]) return false;
	try {
		return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
	} catch {
		return false;
	}
}

if (isEntry()) main();
