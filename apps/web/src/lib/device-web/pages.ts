import type { DeviceWebReadInput, DeviceWebReadResult } from "@yonder/protocol";

export type Read = Exclude<DeviceWebReadInput, { action: "search" }>;
export type Get = (url: string) => Promise<{ text: string; url: string; mimeType: string }>;
export interface Page {
	title: string;
	text: string;
	video?: string;
	audio?: string;
	images: string[];
	captions: { url: string; lang: string; preferred: boolean }[];
	duration?: number;
	next?: number;
	comments?: boolean;
}

export function safeSource(value: string | null, base?: string) {
	if (!value?.trim() || value.length > 8192) return;
	let url: URL;
	try {
		url = new URL(value, base);
	} catch {
		return;
	}
	if (url?.protocol === "https:" && !url.port && !url.username && !url.password) return url.href;
}
export function clean(text: string) {
	return text
		.replace(/https?:\/\/[^\s<>"']+/gi, (part) => (part.includes("?") ? "[链接]" : part))
		.replace(/\s+/g, (part) => (part.includes("\n") ? "\n" : " "))
		.trim();
}
export function html(text: string) {
	// Template contents stay inert: no script, style, image or embedded page is loaded.
	const el = document.createElement("template");
	el.innerHTML = text;
	return el.content;
}
export function prose(root: Element | DocumentFragment) {
	const fragment = root.cloneNode(true) as Element | DocumentFragment;
	for (const el of fragment.querySelectorAll(
		"script,style,iframe,template,noscript,svg,header,footer,nav,aside,form,[hidden]",
	))
		el.remove();
	for (const el of fragment.querySelectorAll("p,li,br,h1,h2,h3,section,blockquote,tr,div")) el.append("\n");
	return clean(fragment.textContent ?? "");
}

function structuredSummary(tree: DocumentFragment) {
	for (const script of tree.querySelectorAll('script[type="application/ld+json" i]')) {
		try {
			const root = JSON.parse(script.textContent ?? "");
			for (const item of [root].flat()) {
				for (const node of [item, item?.["@graph"]].flat()) {
					const parts = [node?.headline, node?.name, node?.description].filter(
						(value) => typeof value === "string" && value.trim(),
					);
					if (parts.length) return parts;
				}
			}
		} catch {
			// A malformed block need not hide later metadata.
		}
	}
	return [];
}

export function inspectDocument(page: { text: string; url: string; mimeType: string }): Page {
	const { text, url, mimeType } = page;
	const base = new URL(url);
	const data: Page = { title: base.hostname, text: "", images: [], captions: [] };
	if (/^text\/plain/i.test(mimeType)) {
		data.text = text;
		return data;
	}
	const tree = html(text);
	const meta = (key: string) =>
		tree.querySelector(`meta[property="${key}" i],meta[name="${key}" i]`)?.getAttribute("content")?.trim();
	const title =
		meta("og:title") ||
		tree.querySelector("title")?.textContent?.trim() ||
		tree.querySelector("h1")?.textContent?.trim();
	data.title = title || base.hostname;
	const selector =
		base.hostname === "weread.qq.com"
			? ".readerBookInfo"
			: base.hostname === "sspai.com"
				? ".article-body"
				: base.hostname.endsWith(".feishu.cn")
					? ".docx-page-block .zone-container"
					: null;
	const detail = selector && tree.querySelector(selector);
	const primary = detail || tree.querySelector("#js_content, article, main, [role=main]") || tree;
	data.text = prose(primary);
	if (primary === tree) data.text = data.text.replace(data.title, "").trim();
	if (
		/Sina Visitor System|京东验证|环境异常|完成验证后|访问过于频繁|请完成安全验证|你访问的页面不见了|登录后可查看|^登录注册$|^Access Denied$|^Just a moment/im.test(
			`${data.title}\n${data.text.slice(0, 250)}`,
		)
	)
		throw Error("page_unreadable");
	if (
		(/^(?:Notion|X|Twitter)$/i.test(data.text) || !/\S/.test(data.text)) &&
		/(?:^|\.)(notion\.so|notion\.site|x\.com|twitter\.com)$/.test(base.hostname)
	)
		throw Error("page_unreadable");
	if (/(?:^|\.)dianping\.com$/.test(base.hostname)) {
		const detail = tree.querySelector("#basic-info,.shop-info,.review-list");
		if (!detail) throw Error("page_unreadable");
		data.text = prose(detail);
	}
	if (base.hostname === "arxiv.org") {
		const summary = tree.querySelector("blockquote.abstract");
		const authors = tree.querySelector("div.authors");
		if (summary) data.text = [authors && prose(authors), prose(summary)].filter(Boolean).join("\n");
	}
	if (detail && (base.hostname === "sspai.com" || base.hostname === "weread.qq.com")) {
		const encoded = tree.querySelector('script[type="application/ld+json"]')?.textContent;
		if (encoded) {
			try {
				const fields = JSON.parse(encoded);
				const fieldsShown = [fields?.author?.name, fields?.datePublished, fields?.isbn]
					.filter((v) => typeof v === "string")
					.join(" · ");
				data.text = [
					base.hostname === "weread.qq.com" ? "公开书籍简介与出版信息，未读取全书。" : "",
					fieldsShown,
					data.text,
				]
					.filter(Boolean)
					.join("\n");
			} catch {
				/* An invalid metadata block does not invalidate visible prose. */
			}
		}
	}
	if (base.hostname === "www.kuaishou.com" && /^\/short-video\//.test(base.pathname)) {
		const work = tree.querySelector(".work-info");
		const caption = work?.querySelector(".desc");
		if (!caption || !prose(caption)) throw Error("page_unreadable");
		data.text = ["仅取得视频公开文案，未读取音画。", work?.querySelector(".author")?.textContent, prose(caption)]
			.filter(Boolean)
			.join("\n");
		return data;
	}
	const marketing = /(^|\.)(?:spotify\.com|podcasts\.apple\.com|taobao\.com|tmall\.com|jd\.com|kuaishou\.com)$/.test(
		base.hostname,
	);
	if (
		(/(^|\.)(?:douban\.com|docs\.qq\.com)$/.test(base.hostname) && data.text.length < 40) ||
		(marketing && data.text.length < 120)
	)
		throw Error("page_unreadable");
	const hasArticle =
		detail || (primary !== tree && primary instanceof Element && primary.matches("article, #js_content"));
	if (data.text.length < 40 && !(data.text && hasArticle)) {
		const parts = [
			title,
			meta("description"),
			meta("og:description"),
			meta("og:site_name"),
			...structuredSummary(tree),
			data.text || (primary !== tree && !detail ? prose(tree) : ""),
		];
		const summary = [...new Set(parts.map((part) => clean(part ?? "")).filter(Boolean))].join("\n");
		if (summary) data.text = `仅取得静态页面摘要，正文可能需要 JavaScript 加载。\n${summary}`;
	}
	if (marketing) data.text = `仅公开页面文字，未取得完整媒体。\n${data.text}`;
	if (!marketing)
		for (const tag of ["video", "audio"] as const) {
			const player = tree.querySelector(tag);
			const source =
				player?.getAttribute("src") ||
				player?.querySelector("source[src]")?.getAttribute("src") ||
				meta(`og:${tag}:secure_url`) ||
				meta(`og:${tag}`) ||
				tree.querySelector(`enclosure[type^="${tag}/"]`)?.getAttribute("url");
			const link = safeSource(source ?? null, url);
			if (!link) continue;
			data[tag] = link;
			if (tag === "audio" && data.video) continue;
			for (const track of player?.querySelectorAll("track[src]") ?? []) {
				const link = safeSource(track.getAttribute("src"), url);
				if (link && ["captions", "subtitles"].includes(track.getAttribute("kind") ?? "subtitles"))
					data.captions.push({
						url: link,
						preferred: track.hasAttribute("default"),
						lang: track.getAttribute("srclang") ?? "",
					});
			}
		}
	const pictures = new Set<string>();
	for (const img of primary.querySelectorAll("img")) {
		const src = safeSource(img.getAttribute("data-src") || img.getAttribute("src"), url);
		if (src) pictures.add(src);
	}
	data.images = [...pictures];
	return data;
}

export async function search(
	input: Extract<DeviceWebReadInput, { action: "search" }>,
	get: Get,
): Promise<DeviceWebReadResult> {
	const { query, alternative_queries = [], site, since } = input;
	if (
		!Array.isArray(alternative_queries) ||
		alternative_queries.length > 2 ||
		(site !== undefined && (!/^(?:\*\.)?[a-z\d.-]+\.[a-z]+$/i.test(site) || site.length > 253)) ||
		(since !== undefined && (!/^\d{4}-\d\d-\d\d$/.test(since) || !Number.isFinite(Date.parse(since))))
	)
		throw Error("invalid_input");
	const terms = [query, ...alternative_queries];
	if (terms.some((t) => typeof t !== "string" || !t.trim() || t.length > 128)) throw Error("invalid_input");
	const results = new Map<string, { title: string; url: string; summary: string; site: string }>();
	const unique = [...new Set(terms)];
	for (const [index, term] of unique.entries()) {
		const cap = Math.ceil((10 * (index + 1)) / unique.length);
		const target = new URL("https://www.bing.com/search");
		target.searchParams.set("format", "rss");
		target.searchParams.set("q", [term, site && `site:${site}`, since && `after:${since}`].filter(Boolean).join(" "));
		const response = await get(target.href);
		const rss = new DOMParser().parseFromString(response.text, "application/xml");
		if (!rss.querySelector("rss > channel")) throw Error("search_unavailable");
		for (const item of rss.querySelectorAll("channel > item")) {
			const value = (tag: string) => item.querySelector(tag)?.textContent?.trim() ?? "";
			const url = safeSource(value("link"));
			if (
				!url ||
				url.length > 1024 ||
				!value("title") ||
				[...new URL(url).searchParams.keys()].some((key) =>
					/(?:token|credential|signature|x-amz-|password|secret|session|^sig$)/i.test(key),
				)
			)
				continue;
			const name = new URL(url).hostname;
			const domain = site?.replace(/^\*\./, "").toLowerCase();
			if (domain && name !== domain && !name.endsWith(`.${domain}`)) continue;
			if (since && !(Date.parse(value("pubDate")) >= Date.parse(since))) continue;
			results.set(url, {
				title: clean(value("title")).slice(0, 180),
				url,
				summary: prose(html(value("description"))).slice(0, 360),
				site: name,
			});
			if (results.size >= cap) break;
		}
		if (results.size === 10) break;
	}
	if (!results.size) throw Error("search_empty");
	return { ok: true, content: "", site: "Bing", title: query, truncated: false, results: [...results.values()] };
}
