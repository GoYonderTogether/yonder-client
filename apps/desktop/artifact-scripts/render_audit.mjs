#!/usr/bin/env node
// Render an HTML source (print CSS) to PDF + PNG with Playwright/Chromium and
// run the render gates for the pdf artifact path. See README.md.
// Output: one JSON report on stdout (and in the report file); diagnostics on stderr.
// Exit codes: 0 ok, 1 hard failure (no Chromium/Playwright, load failed),
// 2 usage error or unsupported (deck) flags, 3 --gate and a gate failed.

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

import {
	DEFAULT_PAGE_SELECTOR,
	HELP,
	PX_PER_PT,
	parseArgs,
	parseFonts,
	TEXT_FLOOR_PT,
	TEXT_TARGET_PT,
} from "./lib/args.mjs";
import { collectImages, collectTextInfo } from "./lib/page-probes.mjs";
import { inspectPdf, padWidth, ptToMm } from "./lib/pdf-info.mjs";

/** browser.close() can stall for many seconds on a headless shell; give it 1.5s, then kill the process. */
async function closeBrowser(browser) {
	const pid = browser.process?.();
	await Promise.race([browser.close().catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
	try {
		if (pid && pid.exitCode === null) pid.kill("SIGKILL");
	} catch {
		// already gone
	}
}

function emit(report, code) {
	const json = JSON.stringify(report, null, 2);
	process.stdout.write(`${json}\n`, () => process.exit(code));
}

function fail(error, code = 1, extra = {}) {
	process.stderr.write(`render_audit: ${error}\n`);
	emit({ ok: false, error, ...extra }, code);
}
async function loadPlaywright() {
	const candidates = [];
	if (process.env.ARTIFACT_PLAYWRIGHT_PATH) candidates.push(process.env.ARTIFACT_PLAYWRIGHT_PATH);
	candidates.push("playwright");
	const tried = [];
	for (const spec of candidates) {
		try {
			const req = createRequire(path.join(HERE, "x.js"));
			const resolved = req.resolve(spec.startsWith("/") ? spec : spec);
			const mod = await import(pathToFileURL(resolved).href);
			const chromium = mod.chromium ?? mod.default?.chromium;
			if (chromium) return chromium;
			tried.push(`${spec}: no chromium export`);
		} catch (e) {
			tried.push(`${spec}: ${e.code ?? e.message}`);
		}
	}
	throw new Error(
		`cannot resolve Playwright (${tried.join("; ")}). Install it next to this script (npm i) or set ARTIFACT_PLAYWRIGHT_PATH`,
	);
}
async function main() {
	const watchdog = setTimeout(() => fail("render_audit exceeded its overall time limit (180s)", 1), 180000);
	watchdog.unref();
	const parsed = parseArgs(process.argv.slice(2));
	if (parsed.error) {
		process.stderr.write(HELP);
		return fail(parsed.error, 2);
	}
	const { args, deck } = parsed;
	if (args.help || args.h) {
		process.stdout.write(HELP, () => process.exit(0));
		return;
	}
	if (deck.length > 0) {
		return fail(`deck/slide rendering is not supported yet (${deck.join(" ")}); only the pdf path is implemented`, 2);
	}
	if (!args.html || !args.pdf) {
		process.stderr.write(HELP);
		return fail("--html and --pdf are required", 2);
	}
	const htmlPath = path.resolve(args.html);
	const pdfPath = path.resolve(args.pdf);
	if (!fs.existsSync(htmlPath)) return fail(`html source not found: ${htmlPath}`, 1);
	const htmlDir = path.dirname(htmlPath);
	const reportPath = path.resolve(args.report ?? path.join(htmlDir, "render-report.json"));
	const pngDir = path.resolve(args["png-dir"] ?? path.join(htmlDir, "render"));
	const pngScale = args["png-scale"] ? Number(args["png-scale"]) : 1;
	if (!(pngScale > 0 && pngScale <= 4)) return fail("--png-scale must be in (0, 4]", 2);
	const timeout = args["timeout-ms"] ? Number(args["timeout-ms"]) : 30000;
	const pageSelector = args["page-selector"] ?? DEFAULT_PAGE_SELECTOR;
	const expected = parseFonts(args.fonts);

	let chromium;
	try {
		chromium = await loadPlaywright();
	} catch (e) {
		return fail(e.message, 1);
	}
	const executablePath = args.chromium ?? process.env.CHROMIUM_PATH ?? undefined;
	let browser;
	try {
		browser = await chromium.launch({ executablePath, args: ["--font-render-hinting=none"] });
	} catch (e) {
		return fail(
			`cannot launch Chromium: ${String(e.message).split("\n")[0]}. Chromium is not installed at run time; provide it with the environment or --chromium`,
			1,
		);
	}

	const failures = [];
	const advisories = [];
	const report = {
		ok: true,
		pdf: pdfPath,
		pages: 0,
		pngs: [],
		fonts: { missing: [], unused: [], used: [], expected: expected.map((f) => f.label) },
		overflow: [],
	};

	try {
		const context = await browser.newContext({ viewport: { width: 794, height: 1123 } });
		const blocked = [];
		if (args.hermetic) {
			await context.route("**/*", (route) => {
				const url = route.request().url();
				let allow = false;
				if (/^(data|blob|about):/i.test(url)) allow = true;
				else if (url.startsWith("file:")) {
					const p = path.resolve(fileURLToPath(url));
					allow = p === htmlPath || p.startsWith(htmlDir + path.sep);
				}
				if (allow) return route.continue();
				blocked.push({ url: url.slice(0, 120), type: route.request().resourceType() });
				return route.abort("blockedbyclient");
			});
		}
		const page = await context.newPage();
		page.setDefaultTimeout(timeout);
		const pageErrors = [];
		page.on("pageerror", (e) => pageErrors.push(String(e.message).slice(0, 200)));
		try {
			await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load", timeout });
			await page.evaluate(() => document.fonts.ready);
		} catch (e) {
			throw Object.assign(new Error(`failed to load ${htmlPath}: ${String(e.message).split("\n")[0]}`), { hard: true });
		}
		await page.emulateMedia({ media: "print" });

		fs.mkdirSync(path.dirname(pdfPath), { recursive: true });
		await page.pdf({ path: pdfPath, preferCSSPageSize: true, printBackground: true });
		const pdfInfo = inspectPdf(pdfPath);
		if (pdfInfo.error) throw Object.assign(new Error(pdfInfo.error), { hard: true });
		report.pages = pdfInfo.pages;

		// Lay the DOM out at the paper size the PDF actually got.
		const firstBox = pdfInfo.boxes?.[0];
		const paperPx = firstBox
			? { width: Math.round(firstBox.widthPt * PX_PER_PT), height: Math.round(firstBox.heightPt * PX_PER_PT) }
			: { width: 794, height: 1123 };
		await page.setViewportSize(paperPx);

		// Overflow
		const wrappers = await page.evaluate((sel) => {
			const label = (el) =>
				`${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${typeof el.className === "string" && el.className ? `.${el.className.trim().split(/\s+/).join(".")}` : ""}`;
			return [...document.querySelectorAll(sel)].map((el, index) => {
				const r = el.getBoundingClientRect();
				return {
					index,
					element: label(el),
					height: r.height,
					overflowY_px: Math.max(0, Math.round(el.scrollHeight - el.clientHeight)),
					overflowX_px: Math.max(0, Math.round(el.scrollWidth - el.clientWidth)),
				};
			});
		}, pageSelector);
		for (const w of wrappers) {
			if (w.overflowY_px >= 1 || w.overflowX_px >= 1) {
				report.overflow.push({
					index: w.index,
					overflowY_px: w.overflowY_px,
					overflowX_px: w.overflowX_px,
					element: w.element,
				});
			}
		}
		if (wrappers.length === 0) {
			advisories.push(
				`overflow: no element matches --page-selector "${pageSelector}", so overflow could not be checked`,
			);
		}
		if (report.overflow.length)
			failures.push(`overflow: ${report.overflow.length} page element(s) spill past their box`);

		// Fonts (CDP: which platform faces Chromium rasterized)
		const cdp = await context.newCDPSession(page);
		const textInfo = await page.evaluate(collectTextInfo, { floorPt: TEXT_FLOOR_PT, targetPt: TEXT_TARGET_PT });
		await cdp.send("DOM.enable");
		await cdp.send("CSS.enable");
		const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
		const platformFonts = async (nodeId) => {
			try {
				return (await cdp.send("CSS.getPlatformFontsForNode", { nodeId })).fonts;
			} catch {
				return [];
			}
		};
		const usedSet = new Map();
		const customCssFamilies = new Set();
		const { nodeIds } = await cdp.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector: "[data-ra-text]" });
		const MAX_FONT_NODES = 5000;
		if (nodeIds.length > MAX_FONT_NODES) {
			advisories.push(
				`fonts: ${nodeIds.length} text elements, only the first ${MAX_FONT_NODES} were checked for used fonts`,
			);
		}
		for (const nodeId of nodeIds.slice(0, MAX_FONT_NODES)) {
			const fonts = await platformFonts(nodeId);
			if (fonts.length === 0) continue;
			let cssList = null;
			for (const f of fonts) {
				usedSet.set(f.familyName, (usedSet.get(f.familyName) ?? 0) + (f.glyphCount ?? 0));
				if (f.isCustomFont) {
					if (cssList === null) {
						const { object } = await cdp.send("DOM.resolveNode", { nodeId });
						const res = await cdp.send("Runtime.callFunctionOn", {
							objectId: object.objectId,
							functionDeclaration: "function(){return getComputedStyle(this).fontFamily}",
							returnByValue: true,
						});
						cssList = String(res.result.value);
						for (const fam of cssList.split(","))
							customCssFamilies.add(
								fam
									.trim()
									.replace(/^["']|["']$/g, "")
									.toLowerCase(),
							);
					}
				}
			}
		}
		report.fonts.used = [...usedSet.keys()].sort();
		const usedLower = new Set(report.fonts.used.map((f) => f.toLowerCase()));
		const missing = [];
		const unused = [];
		if (expected.length) {
			// Probe each expected face: does Chromium resolve this family at this weight?
			await page.evaluate((faces) => {
				const holder = document.createElement("div");
				holder.id = "ra-font-probes";
				holder.style.cssText = "position:absolute;left:-9999px;top:0;white-space:nowrap";
				faces.forEach((f, i) => {
					const s = document.createElement("span");
					s.setAttribute("data-ra-probe", String(i));
					s.style.cssText = `font-family:"${f.family.replace(/"/g, "")}";font-weight:${f.weight};font-size:20px`;
					s.textContent = "Hamburgefonstiv 0123";
					holder.appendChild(s);
				});
				document.body.appendChild(holder);
				void document.body.offsetHeight; // force layout so platform fonts are resolved
			}, expected);
			const doc2 = await cdp.send("DOM.getDocument", { depth: -1 });
			const probes = await cdp.send("DOM.querySelectorAll", { nodeId: doc2.root.nodeId, selector: "[data-ra-probe]" });
			for (let i = 0; i < expected.length; i++) {
				const fonts = await platformFonts(probes.nodeIds[i]);
				const want = expected[i].family.toLowerCase();
				const ok = fonts.length > 0 && fonts.every((f) => f.isCustomFont || f.familyName.toLowerCase() === want);
				if (!ok) missing.push(expected[i].label);
				const familyUsed = usedLower.has(want) || customCssFamilies.has(want);
				if (!familyUsed) unused.push(expected[i].label);
			}
			await page.evaluate(() => document.getElementById("ra-font-probes")?.remove());
		}
		report.fonts.missing = missing;
		report.fonts.unused = unused;
		if (missing.length) failures.push(`fonts: not resolved: ${missing.join(", ")}`);

		if (textInfo.markup.length) {
			advisories.push(
				`markup reached the page as visible text: ${textInfo.markup.map((s) => JSON.stringify(s)).join(" ")}`,
			);
			report.markupInText = textInfo.markup;
		}

		// Geometry
		if (args["require-geometry"]) {
			const g = { pdfPages: pdfInfo.pages, paper: null, pageElements: wrappers.length, failures: [], advisories: [] };
			if (pdfInfo.boxes) {
				const uniq = new Map();
				for (const b of pdfInfo.boxes) uniq.set(`${Math.round(b.widthPt)}x${Math.round(b.heightPt)}`, b);
				g.paper = [...uniq.values()].map((b) => ({
					widthPt: Math.round(b.widthPt * 100) / 100,
					heightPt: Math.round(b.heightPt * 100) / 100,
					widthMm: ptToMm(b.widthPt),
					heightMm: ptToMm(b.heightPt),
				}));
				if (uniq.size > 1)
					g.advisories.push(
						"PDF pages have more than one paper size; page elements were compared against the first page size",
					);
			} else {
				g.advisories.push("paper size could not be read back from the PDF; page elements were compared against A4");
			}
			if (pdfInfo.declaredCount !== null && pdfInfo.declaredCount !== pdfInfo.pages) {
				g.advisories.push(
					`PDF page tree says ${pdfInfo.declaredCount} pages but ${pdfInfo.pages} page objects were found`,
				);
			}
			if (wrappers.length === 0) {
				g.advisories.push(
					`no page element matches "${pageSelector}": page elements could not be measured against the PDF`,
				);
			} else {
				const tol = 2;
				const tall = wrappers.filter((w) => w.height > paperPx.height + tol);
				for (const w of tall) {
					g.failures.push(
						`page element ${w.index} (${w.element}) is ${Math.round(w.height)}px tall, taller than the ${paperPx.height}px paper`,
					);
				}
				if (wrappers.length !== pdfInfo.pages) {
					g.failures.push(`authored ${wrappers.length} page element(s) but the PDF has ${pdfInfo.pages} page(s)`);
				}
			}
			report.geometry = g;
			failures.push(...g.failures.map((f) => `geometry: ${f}`));
			advisories.push(...g.advisories.map((a) => `geometry: ${a}`));
		}

		// Text floor
		if (args["require-text-floor"]) {
			const t = {
				floorPt: TEXT_FLOOR_PT,
				targetPt: TEXT_TARGET_PT,
				minPt: textInfo.minPt === null ? null : Math.round(textInfo.minPt * 100) / 100,
				belowFloor: textInfo.below,
				failures: [],
				advisories: [],
			};
			if (textInfo.below.length)
				t.failures.push(
					`${textInfo.below.length}${textInfo.below.length >= 25 ? "+" : ""} text run(s) below ${TEXT_FLOOR_PT}pt (smallest ${t.minPt}pt)`,
				);
			if (textInfo.chars === 0) t.advisories.push("no visible text found");
			else if (textInfo.charsBelowTarget / textInfo.chars > 0.5) {
				t.advisories.push(
					`most of the text (${Math.round((100 * textInfo.charsBelowTarget) / textInfo.chars)}%) is below ${TEXT_TARGET_PT}pt; restore the size unless the brief asked for a compact document`,
				);
			}
			report.textFloor = t;
			failures.push(...t.failures.map((f) => `textFloor: ${f}`));
			advisories.push(...t.advisories.map((a) => `textFloor: ${a}`));
		}

		// Image resolution
		if (args["require-image-resolution"]) {
			const items = await page.evaluate(collectImages);
			const im = { checked: items.filter((i) => !i.broken).length, failures: [], advisories: [] };
			for (const it of items) {
				if (it.broken) {
					im.failures.push(`${it.kind} ${it.element} failed to load (${it.src})`);
					continue;
				}
				const rendered = Math.round(it.renderedWidth);
				if (it.naturalWidth < it.renderedWidth - 0.5) {
					im.failures.push(`${it.kind} ${it.element}: ${it.naturalWidth}px source for ${rendered}px rendered width`);
				} else if (it.naturalWidth < 2 * it.renderedWidth) {
					im.advisories.push(
						`${it.kind} ${it.element}: ${it.naturalWidth}px source for ${rendered}px rendered width (below 2x)`,
					);
				}
			}
			report.images = im;
			failures.push(...im.failures.map((f) => `images: ${f}`));
			advisories.push(...im.advisories.map((a) => `images: ${a}`));
		}

		// Hermetic
		if (args.hermetic) {
			report.hermetic = { blocked };
			if (blocked.length)
				failures.push(
					`hermetic: ${blocked.length} request(s) to external resources were blocked (${blocked
						.slice(0, 3)
						.map((b) => b.url)
						.join(", ")})`,
				);
		}
		if (pageErrors.length) advisories.push(`page script errors: ${pageErrors.slice(0, 3).join(" | ")}`);

		// PNGs: previews of each page element laid out under print media at paper size.
		if (!args["no-png"]) {
			fs.mkdirSync(pngDir, { recursive: true });
			for (const f of fs.readdirSync(pngDir)) if (/^page-\d+\.png$/.test(f)) fs.unlinkSync(path.join(pngDir, f));
			await page.evaluate(() => {
				for (const e of document.querySelectorAll("[data-ra-text]")) e.removeAttribute("data-ra-text");
			});
			const shotCtx = await browser.newContext({ viewport: paperPx, deviceScaleFactor: pngScale });
			const shotPage = await shotCtx.newPage();
			await shotPage.emulateMedia({ media: "print" });
			await shotPage.goto(pathToFileURL(htmlPath).href, { waitUntil: "load", timeout });
			await shotPage.evaluate(() => document.fonts.ready);
			const locs = shotPage.locator(pageSelector);
			const n = await locs.count();
			const total = n || 1;
			const w = padWidth(total);
			if (n === 0) {
				advisories.push("png: no page element matched, wrote one full-page screenshot");
				const p = path.join(pngDir, `page-${"1".padStart(w, "0")}.png`);
				await shotPage.screenshot({ path: p, fullPage: true });
				report.pngs.push(p);
			} else {
				for (let i = 0; i < n; i++) {
					const p = path.join(pngDir, `page-${String(i + 1).padStart(w, "0")}.png`);
					await locs.nth(i).screenshot({ path: p });
					report.pngs.push(p);
				}
			}
			await shotCtx.close();
		}
		await context.close();
	} catch (e) {
		await closeBrowser(browser);
		return fail(String(e.message ?? e).split("\n")[0], 1, { pdf: pdfPath });
	}
	await closeBrowser(browser);

	report.failures = failures;
	report.advisories = advisories;
	let code = 0;
	if (args.gate && failures.length) {
		report.ok = false;
		code = 3;
	}
	try {
		fs.mkdirSync(path.dirname(reportPath), { recursive: true });
		fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
		report.report = reportPath;
	} catch (e) {
		advisories.push(`report file not written: ${e.message}`);
	}
	for (const f of failures) process.stderr.write(`FAIL ${f}\n`);
	for (const a of advisories) process.stderr.write(`note ${a}\n`);
	emit(report, code);
}

main().catch((e) => fail(String(e?.stack ?? e), 1));
