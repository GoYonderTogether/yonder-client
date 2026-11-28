// Functions serialized into the page by page.evaluate: they must not reference outer variables.

// Runs in the page: marks elements that own visible text, returns metrics.
export function collectTextInfo({ floorPt, targetPt }) {
	const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TITLE", "HEAD", "META", "LINK", "TEMPLATE"]);
	const out = { elements: 0, chars: 0, charsBelowTarget: 0, minPt: null, below: [], markup: [] };
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	const marked = new Set();
	const tagRe = /<\/?[a-zA-Z][a-zA-Z0-9-]*(\s[^<>]*)?\/?>/;
	const entRe = /&(?:[a-zA-Z]{2,8}|#\d{2,6});/;
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const el = node.parentElement;
		if (!el || SKIP.has(el.tagName)) continue;
		const raw = node.nodeValue;
		const text = raw.replace(/\s+/g, " ").trim();
		if (!text) continue;
		const cs = getComputedStyle(el);
		if (cs.display === "none" || cs.visibility === "hidden") continue;
		const r = el.getBoundingClientRect();
		if (r.width === 0 && r.height === 0) continue;
		const sizePt = (parseFloat(cs.fontSize) * 72) / 96;
		const n = text.length;
		out.chars += n;
		if (sizePt < targetPt - 0.05) out.charsBelowTarget += n;
		if (out.minPt === null || sizePt < out.minPt) out.minPt = sizePt;
		if (sizePt < floorPt - 0.05 && out.below.length < 25) {
			out.below.push({
				text: text.slice(0, 60),
				sizePt: Math.round(sizePt * 100) / 100,
				tag: el.tagName.toLowerCase(),
				class: el.className && typeof el.className === "string" ? el.className : undefined,
			});
		}
		if ((tagRe.test(text) || entRe.test(text)) && out.markup.length < 10) out.markup.push(text.slice(0, 80));
		marked.add(el);
	}
	for (const el of marked) el.setAttribute("data-ra-text", "1");
	out.elements = marked.size;
	return out;
}

// Runs in the page: image checks. Returns entries describing each raster image.
export async function collectImages() {
	const out = [];
	const loadSize = (src) =>
		new Promise((resolve) => {
			const im = new Image();
			im.onload = () => resolve({ w: im.naturalWidth, h: im.naturalHeight });
			im.onerror = () => resolve(null);
			im.src = src;
		});
	const label = (el) =>
		`${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${typeof el.className === "string" && el.className ? `.${el.className.trim().split(/\s+/).join(".")}` : ""}`;
	for (const img of document.querySelectorAll("img")) {
		const cs = getComputedStyle(img);
		if (cs.display === "none" || cs.visibility === "hidden") continue;
		const r = img.getBoundingClientRect();
		const src = img.currentSrc || img.src || "";
		const isSvg = /^data:image\/svg|\.svg(\?|#|$)/i.test(src);
		if (isSvg) continue;
		if (!img.complete || img.naturalWidth === 0) {
			out.push({ kind: "img", element: label(img), broken: true, src: src.slice(0, 40) });
			continue;
		}
		let drawnW = r.width;
		if (cs.objectFit === "contain" || cs.objectFit === "scale-down") {
			const aspect = img.naturalWidth / img.naturalHeight;
			drawnW = Math.min(r.width, r.height * aspect);
		}
		if (drawnW <= 0) continue;
		out.push({ kind: "img", element: label(img), naturalWidth: img.naturalWidth, renderedWidth: drawnW });
	}
	for (const el of document.querySelectorAll("*")) {
		const cs = getComputedStyle(el);
		if (cs.display === "none" || cs.visibility === "hidden") continue;
		const bg = cs.backgroundImage;
		if (!bg || bg === "none") continue;
		const urls = [...bg.matchAll(/url\((?:"([^"]*)"|'([^']*)'|([^)]*))\)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
		if (urls.length === 0) continue;
		const r = el.getBoundingClientRect();
		if (r.width <= 0 || r.height <= 0) continue;
		const sizes = cs.backgroundSize.split(/,(?![^(]*\))/).map((s) => s.trim());
		for (let i = 0; i < urls.length; i++) {
			const url = urls[i];
			if (/^data:image\/svg|\.svg(\?|#|$)/i.test(url)) continue;
			const dim = await loadSize(url);
			if (!dim) {
				out.push({ kind: "background", element: label(el), broken: true, src: url.slice(0, 40) });
				continue;
			}
			const spec = sizes[i % sizes.length];
			let scale = null;
			if (spec === "cover") scale = Math.max(r.width / dim.w, r.height / dim.h);
			else if (spec === "contain") scale = Math.min(r.width / dim.w, r.height / dim.h);
			else {
				const first = spec.split(/\s+/)[0];
				if (first.endsWith("%")) scale = ((parseFloat(first) / 100) * r.width) / dim.w;
				else if (first.endsWith("px")) scale = parseFloat(first) / dim.w;
			}
			if (scale === null || !Number.isFinite(scale) || scale <= 0) continue; // "auto": drawn at natural size, nothing to judge
			out.push({ kind: "background", element: label(el), naturalWidth: dim.w, renderedWidth: dim.w * scale });
		}
	}
	return out;
}
