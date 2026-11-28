import fs from "node:fs";

/** Read page count and per-page MediaBox from a Chromium/Skia PDF without a PDF library. */
export function inspectPdf(file) {
	const text = fs.readFileSync(file).toString("latin1");
	if (!text.startsWith("%PDF-")) return { error: "not a PDF (missing %PDF- header)" };
	const pageObjs = text.match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? [];
	const boxes = [...text.matchAll(/\/MediaBox\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s*\]/g)].map(
		(m) => ({
			widthPt: +m[3] - +m[1],
			heightPt: +m[4] - +m[2],
		}),
	);
	const count =
		text.match(/\/Type\s*\/Pages[^>]*?\/Count\s+(\d+)/s) ?? text.match(/\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages/s);
	return {
		pages: pageObjs.length,
		declaredCount: count ? +count[1] : null,
		boxes: boxes.length === pageObjs.length ? boxes : null,
	};
}

export function ptToMm(pt) {
	return Math.round(((pt * 25.4) / 72) * 10) / 10;
}

export function padWidth(n) {
	return String(n).length;
}
