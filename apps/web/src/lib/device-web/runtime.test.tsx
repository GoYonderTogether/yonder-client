// @vitest-environment jsdom
import { render, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { executeWeb } from "./execute.ts";
import { inspectDocument, search } from "./pages.ts";
import { DeviceWebRuntime } from "./runtime.tsx";
import { visit } from "./sources.ts";

const mock = vi.hoisted(() => ({
	invoke: vi.fn(),
	send: vi.fn(),
	context: { ownerId: "owner", deviceId: "device", sessionId: "a" },
	receive: (_event: unknown) => {},
	open: () => {},
	status: "open",
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mock.invoke }));
vi.mock("../local-files.ts", () => ({ useLocalFilesContext: () => mock.context }));
vi.mock("@yonder/ui-data", () => ({ useData: () => ({ realtime: socket }) }));
const socket = {
	get status() {
		return mock.status;
	},
	send: mock.send,
	subscribeEvents: (fn: typeof mock.receive) => {
		mock.receive = fn;
		return () => {};
	},
	subscribe: (fn: typeof mock.open) => {
		mock.open = fn;
		return () => {};
	},
};
const requestId = "req_1";
const url = "https://example.com/story";
const response = (text: string, href = url) => ({ url: href, mimeType: "text/html", text });
const event = {
	type: "web_read.request",
	deviceId: "device",
	requestId,
	expiresAt: new Date(Date.now() + 90000).toISOString(),
	input: { action: "read", url },
};
const ctx = () => ({
	owner: "owner",
	requestId,
	transform: true,
	signal: new AbortController().signal,
	downloads: new Map(),
});
beforeEach(() => {
	mock.send.mockReset();
	mock.status = "open";
	mock.context = { ownerId: "owner", deviceId: "device", sessionId: "a" };
	mock.invoke.mockReset().mockImplementation(async (command, data) => {
		if (command.endsWith("|ready")) return { version: 1, transform: true };
		if (command.endsWith("|fetch_public"))
			return data.kind === "file"
				? { id: "original" }
				: response("<title>文章</title><article>实际正文<script>alert(1)</script></article>");
		if (command.endsWith("|process_media"))
			return {
				id: "local",
				size: 99,
				mimeType: "text/plain",
				...(data.action === "subtitles" ? { text: "字幕正文" } : {}),
			};
		if (command.endsWith("|export_media")) return { name: "本地文件.srt" };
	});
});
test("same session replays only completed receipts on reconnect, never to another device", async () => {
	const ui = render(<DeviceWebRuntime />);
	await waitFor(() => expect(mock.send).toHaveBeenCalledWith({ type: "web_read.ready", version: 1 }));
	mock.receive({ ...event, deviceId: "wrong" });
	expect(mock.invoke).toHaveBeenCalledTimes(1);
	mock.receive(event);
	mock.receive(event);
	mock.status = "closed";
	await waitFor(() => expect(mock.invoke).toHaveBeenCalledTimes(2));
	mock.status = "open";
	mock.open();
	mock.receive(event);
	await waitFor(() =>
		expect(mock.send).toHaveBeenCalledWith(
			expect.objectContaining({ requestId, result: expect.objectContaining({ content: "实际正文" }) }),
		),
	);
	expect(mock.invoke).toHaveBeenCalledTimes(2);
	mock.context = { ...mock.context, sessionId: "next" };
	ui.rerender(<DeviceWebRuntime />);
	await waitFor(() => expect(mock.invoke).toHaveBeenCalledTimes(4));
	mock.receive(event);
	await waitFor(() => expect(mock.invoke).toHaveBeenCalledTimes(5));
	ui.unmount();
});
test("cancelled jobs cannot deliver late success or export files", async () => {
	const ui = render(<DeviceWebRuntime />);
	await waitFor(() => expect(mock.send).toHaveBeenCalledTimes(1));
	mock.receive(event);
	mock.receive({ type: "web_read.cancel", requestId });
	await waitFor(() => expect(mock.invoke).toHaveBeenCalledWith("plugin:yonder-web-media|cancel", { requestId }));
	expect(mock.send).toHaveBeenCalledTimes(1);
	ui.unmount();
});
test("read and save subtitles share a local download but only explicit save exports", async () => {
	const session = ctx();
	const req = { action: "subtitles" as const, url: "https://example.com/sub.vtt?private=yes" };
	const read = await executeWeb(req, session);
	expect(read).toMatchObject({ ok: true, content: "字幕正文" });
	expect(read).not.toHaveProperty("file");
	expect(mock.invoke).toHaveBeenCalledTimes(2);
	const result = await executeWeb({ ...req, save: true }, session);
	expect(result).toMatchObject({ ok: true, file: { name: "本地文件.srt" } });
	expect(JSON.stringify(result)).not.toContain("private");
	expect(mock.invoke).toHaveBeenCalledTimes(4);
});
test("clip duration is bounded, frame and clip reuse only this session's media", async () => {
	const session = ctx(),
		url = "https://example.org/source.mp4";
	expect(await executeWeb({ url, action: "clip", startSeconds: 0, endSeconds: 601 }, session)).toMatchObject({
		ok: false,
	});
	expect(mock.invoke).not.toHaveBeenCalled();
	expect(await executeWeb({ url, action: "clip", endSeconds: 600 }, session)).toMatchObject({ ok: true });
	await executeWeb({ url, action: "frame", startSeconds: 15 }, session);
	await executeWeb({ url, action: "video" }, ctx());
	expect(mock.invoke.mock.calls.filter(([name]) => name.endsWith("|fetch_public"))).toHaveLength(2);
});
test("subtitles bind to video and never expose remote media URLs in a read", async () => {
	const data = '<audio src="a.mp3"><track src="a.vtt"></audio><video src="video.mp4?secret=123"></video>';
	expect(inspectDocument(response(data)).captions).toHaveLength(0);
	mock.invoke.mockResolvedValueOnce(response(data));
	const result = await executeWeb({ action: "read", url }, ctx());
	expect(result).toMatchObject({ availableActions: ["video", "clip", "frame", "audio"] });
	expect(JSON.stringify(result)).not.toMatch(/secret|\.mp4/);
});
test.each(["Sina Visitor System", "京东验证", "Access Denied", "Just a moment"])("blocks interstitial %s", (title) => {
	expect(() => inspectDocument(response(`<title>${title}</title><article>menu</article>`))).toThrow();
});
test("search rejects challenge pages and empty feeds, and filters to the requested domain", async () => {
	const input = { action: "search" as const, query: "博物馆", site: "example.com" };
	await expect(search(input, async () => response("<html>验证码</html>"))).rejects.toThrow("search_unavailable");
	await expect(search(input, async () => response("<rss><channel/></rss>"))).rejects.toThrow("search_empty");
	const result = await search(input, async () =>
		response(
			"<rss><channel><item><title>命中</title><link>https://m.example.com/test</link></item><item><title>其他</title><link>https://example.com.invalid/</link></item></channel></rss>",
		),
	);
	expect(result).toMatchObject({ ok: true, results: [{ title: "命中" }] });
});
test("platform adapters use only the requested public post, not related cards", async () => {
	const media = { play_addr: { url_list: ["https://example.com/video.mp4"] }, duration: 12340 };
	const state = {
		loaderData: {
			video: {
				videoInfoRes: {
					item_list: [
						{ aweme_id: "4", desc: "其他" },
						{ aweme_id: "1", desc: "作品内容", video: media },
					],
				},
			},
		},
	};
	const result = await visit({ action: "read", url: "https://www.douyin.com/video/1" }, async (href) =>
		response(`<script>window._ROUTER_DATA=${JSON.stringify(state)}</script>`, href),
	);
	expect(result).toMatchObject({ text: expect.stringContaining("作品内容"), duration: 12.34 });
});
test("unavailable YouTube player cannot be misrepresented as media access", async () => {
	const url = "https://www.youtube.com/watch?v=sample";
	const data = {
		playabilityStatus: { status: "LOGIN_REQUIRED" },
		videoDetails: { videoId: "sample", title: "公开标题", shortDescription: "公开说明", lengthSeconds: "120" },
	};
	const result = await visit({ action: "read", url }, async () =>
		response(`<script>var ytInitialPlayerResponse = ${JSON.stringify(data)};</script>`, url),
	);
	expect(result).toMatchObject({ title: "公开标题", duration: 120, text: expect.stringContaining("未读取音画") });
	expect(result.video).toBeUndefined();
});
test.each(["www.douban.com", "docs.qq.com", "www.kuaishou.com", "x.com", "www.notion.so", "www.dianping.com"])(
	"rejects menu-only %s",
	(host) => {
		expect(() => inspectDocument(response("<title>菜单</title><div>Notion</div>", `https://${host}/`))).toThrow(
			"page_unreadable",
		);
	},
);
test.each(["open.spotify.com", "podcasts.apple.com", "www.kuaishou.com", "item.jd.com"])(
	"does not advertise promotional streams on %s",
	(host) => {
		const result = inspectDocument(
			response(
				`<title>公开内容</title><article>${"说明".repeat(70)}</article><audio src="preview.mp3"></audio><video src="promo.mp4"></video>`,
				`https://${host}/`,
			),
		);
		expect(result.text).toContain("仅公开页面文字");
		expect(result.video).toBeUndefined();
		expect(result.audio).toBeUndefined();
	},
);
test("export receipt has no native identifier, media location or account path", async () => {
	const result = await executeWeb({ url: "https://example.com/video.mp4", action: "video" }, ctx());
	expect(result).toMatchObject({ ok: true, file: { name: "本地文件.srt" } });
	expect(result).not.toHaveProperty("file.id");
	expect(JSON.stringify(result)).not.toContain("https://");
});
test("reads map shares on-device and respects coordinate ordering without opening the network", async () => {
	for (const value of ["https://uri.amap.com/marker?position=120.1,31.2", "https://maps.apple.com/?ll=31.2,120.1"]) {
		const point = await executeWeb({ action: "read", url: value }, ctx());
		expect(point).toMatchObject({ ok: true, content: expect.stringContaining("经度 120.1，纬度 31.2") });
	}
	expect(mock.invoke).not.toHaveBeenCalled();
});
test.each(["BV123", "BV1qi421h7jY"])(
	"Bilibili %s selects its part and comments without exposing temporary sources",
	async (bvid) => {
		const url = `https://www.bilibili.com/video/${bvid}/?p=2&tracking=private`;
		const api = `https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`;
		const initial = bvid === "BV123" ? url : api;
		const state = {
			videoData: {
				bvid,
				pic: "http://example.com/cover.jpg",
				aid: 44,
				cid: 12,
				title: "公开页面",
				desc: "公开简介",
				pages: [
					{ cid: 12, part: "第一段" },
					{ cid: 25, part: "第二段", duration: 20 },
				],
			},
		};
		const get = vi.fn(async (href: string) => {
			if (href === api) return response(JSON.stringify({ code: 0, data: state.videoData }), api);
			if (href === url) return response(`<script>window.__INITIAL_STATE__=${JSON.stringify(state)};</script>`, url);
			if (href.includes("/reply"))
				return response(
					JSON.stringify({
						code: 0,
						data: {
							page: { count: 801 },
							replies: [
								{ member: { uname: "甲" }, content: { message: "文字" }, replies: [{ content: { message: "回帖" } }] },
							],
						},
					}),
				);
			if (href.includes("/playurl"))
				return response(
					JSON.stringify({ code: 0, data: { durl: [{ url: "https://example.com/file.mp4?signed=private" }] } }),
				);
			return response(
				JSON.stringify({
					code: 0,
					data: { subtitle: { subtitles: [{ lan: "en", subtitle_url: "//example.com/example.vtt" }] } },
				}),
			);
		});
		const page = await visit({ action: "read", url }, get);
		expect(page).toMatchObject({ duration: 20, captions: [{ lang: "en" }] });
		expect(page.text).not.toContain("private");
		expect(page.video).toBe("https://example.com/file.mp4?signed=private");
		if (initial === api) expect(page.images).toEqual(["https://example.com/cover.jpg"]);
		expect(get.mock.calls.map(([url]) => url)).toEqual([
			initial,
			`https://api.bilibili.com/x/player/playurl?bvid=${bvid}&cid=25&qn=16&fnval=1`,
			`https://api.bilibili.com/x/player/v2?bvid=${bvid}&cid=25`,
		]);
		const comments = await visit({ action: "comments", url, commentPage: 2 }, get);
		expect(comments.text).toContain("回帖");
		expect(comments.next).toBeUndefined();
		expect(get.mock.calls.slice(3).map(([url]) => url)).toEqual([
			initial,
			"https://api.bilibili.com/x/v2/reply?oid=44&type=1&pn=2&ps=10&sort=2",
		]);
	},
);
test.each([
	[-403, "BV1qi421h7jY"],
	[0, "BV1qi421h7jZ"],
])("Bilibili code %s and ID %s stop before secondary fetches", async (code, bvid) => {
	const get = vi.fn(async (url: string) =>
		response(JSON.stringify({ code, data: { bvid, title: "作品", cid: 33 } }), url),
	);
	await expect(visit({ action: "read", url: "https://www.bilibili.com/video/BV1qi421h7jY" }, get)).rejects.toThrow(
		"page_unreadable",
	);
	expect(get).toHaveBeenCalledTimes(1);
});

test("search uses the requested alternatives even on a full first page and strips temporary result URLs", async () => {
	const get = vi.fn(async (href: string) => {
		const term = new URL(href).searchParams.get("q");
		const entries = Array.from(
			{ length: 10 },
			(_, i) => `<item><title>标题</title><link>https://example.org/${term}/${i}</link></item>`,
		).join("");
		return response(
			`<rss><channel><item><title>私有</title><link>https://example.org/?token=sample</link></item>${entries}</channel></rss>`,
		);
	});
	const result = await search({ action: "search", query: "a", alternative_queries: ["b"] }, get);
	expect(get).toHaveBeenCalledTimes(2);
	expect(JSON.stringify(result)).toContain("example.org/b/");
	expect(JSON.stringify(result)).not.toContain("token=");
});

test.each([
	["empty", "未检测到文字"],
	["unavailable", "不可用"],
	["recognized", "本机识别文字"],
])("image OCR state %s is scoped to the exported local receipt", async (ocr, expected) => {
	mock.invoke
		.mockResolvedValueOnce({ id: "private-source" })
		.mockResolvedValueOnce({ id: "private-result", size: 2400, mimeType: "image/png", ocr, text: "文字".repeat(6500) })
		.mockResolvedValueOnce({ name: "image.png" });
	const result = await executeWeb({ action: "image", url: "https://example.com/test.png" }, ctx());
	expect(result).toMatchObject({
		ok: true,
		content: expect.stringContaining(expected),
		truncated: ocr === "recognized",
		file: { name: "image.png" },
	});
	expect(JSON.stringify(result)).not.toContain("private-");
});

test("cancelling an in-flight export discards a late native receipt", async () => {
	const ctrl = new AbortController();
	mock.invoke
		.mockResolvedValueOnce({ id: "raw" })
		.mockResolvedValueOnce({ id: "processed", size: 42, mimeType: "image/jpeg" })
		.mockImplementationOnce(async () => {
			ctrl.abort();
			return { name: "late.jpg" };
		});
	const result = await executeWeb(
		{ action: "frame", url: "https://example.com/film.mp4", startSeconds: 1 },
		{ ...ctx(), signal: ctrl.signal },
	);
	expect(mock.invoke).toHaveBeenLastCalledWith("plugin:yonder-web-media|export_media", {
		owner: "owner",
		requestId,
		id: "processed",
	});
	expect(result).toEqual({ ok: false, code: "cancelled" });
});

test("device export errors never become a saved file receipt", async () => {
	mock.invoke
		.mockResolvedValueOnce({ id: "temp" })
		.mockResolvedValueOnce({ id: "ready", size: 3000, mimeType: "image/jpeg" })
		.mockRejectedValueOnce("cancelled");
	const result = await executeWeb({ action: "frame", url: "https://example.com/film.mp4", startSeconds: 20 }, ctx());
	expect(result).toEqual({ ok: false, code: "cancelled" });
});

test.each(["frame", "image"] as const)(
	"save:false %s returns OCR evidence only and never exports a file",
	async (action) => {
		for (const [ocr, expected] of [
			["recognized", "测试内容"],
			["unavailable", "不可用"],
			["empty", "未检测到文字"],
		] as const) {
			mock.invoke
				.mockResolvedValueOnce({ id: "raw" })
				.mockResolvedValueOnce({ id: "local", size: 9600, mimeType: "image/png", ocr, text: "测试内容" });
			const result = await executeWeb(
				{ action, url: action === "image" ? "https://example.com/a.png" : "https://example.com/a.mp4", save: false },
				ctx(),
			);
			expect(result).toMatchObject({ ok: true, content: expect.stringContaining(expected) });
			expect(result).not.toHaveProperty("file");
		}
		expect(mock.invoke.mock.calls.some(([cmd]) => cmd.endsWith("|export_media"))).toBe(false);
	},
);

test("explicit image save exports locally with receipt even if OCR unavailable", async () => {
	const result = await executeWeb({ action: "image", url: "https://example.com/a.png", save: true }, ctx());
	expect(result).toMatchObject({
		ok: true,
		content: expect.stringContaining("不可用"),
		file: { name: "本地文件.srt" },
	});
});

test("episode chapter times and public comment replies survive, private media stays unavailable", async () => {
	const url = "https://www.xiaoyuzhoufm.com/episode/episode-test";
	const data = {
		episode: {
			eid: "episode-test",
			title: "公开播客",
			description: "00:10 开场\n10:20 第二章",
			duration: 1234,
			status: "NORMAL",
			payType: "FREE",
			isPrivateMedia: false,
			podcast: { title: "专题" },
		},
		comments: [
			{
				author: { nickname: "甲" },
				text: "介绍很有帮助",
				status: "NORMAL",
				replies: [{ author: { nickname: "乙" }, text: "是的", status: "NORMAL" }],
			},
			{ text: "已删除", status: "DELETED" },
		],
	};
	const get = async () =>
		response(
			`<meta property="og:audio" content="https://example.com/audio.mp3"><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: data } })}</script>`,
			url,
		);
	expect(await visit({ url, action: "read" }, get)).toMatchObject({
		title: "公开播客",
		text: expect.stringContaining("10:20 第二章"),
		duration: 1234,
		audio: "https://example.com/audio.mp3",
	});
	const comments = await visit({ url, action: "comments" }, get);
	expect(comments.text).toContain("乙：是的");
	expect(comments.text).not.toContain("已删除");
	await expect(visit({ url, action: "comments", commentPage: 2 }, get)).rejects.toThrow("no_public_comments");
	data.episode.isPrivateMedia = true;
	expect(await visit({ url, action: "read" }, get)).not.toHaveProperty("audio");
});

test("topic posts keep the order of pictures and omit suppressed entries", async () => {
	const url = "https://m.okjike.com/topics/demo";
	const data = {
		topic: { id: "demo", isValid: true, content: "话题" },
		posts: [
			{ content: "第一条", status: "NORMAL", pictures: [{ picUrl: "https://example.com/1.jpg" }] },
			{
				content: "不公开",
				status: "NORMAL",
				isSuppressed: true,
				pictures: [{ picUrl: "https://example.com/private.jpg" }],
			},
			{ content: "第二条", status: "NORMAL", pictures: [{ picUrl: "https://example.com/2.jpg" }] },
		],
	};
	const get = async () =>
		response(
			`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: data } })}</script>`,
			url,
		);
	const result = await visit({ url, action: "read" }, get);
	expect(result.images).toEqual(["https://example.com/1.jpg", "https://example.com/2.jpg"]);
	expect(result.text).not.toContain("不公开");
	expect(result.text).toContain("第二条");
});
test("platform-specific visible article and book metadata stay separate from adjacent page menus", () => {
	const meta = '<script type="application/ld+json">{"author":{"name":"作者"},"datePublished":"2026-01-01"}</script>';
	for (const [host, markup] of [
		["weread.qq.com", '<div class="readerBookInfo">书籍介绍</div>'],
		["sspai.com", '<div class="article-body">文章正文</div>'],
	] as const) {
		const page = inspectDocument(response(`${meta}<div>其他内容</div>${markup}`, `https://${host}/`));
		expect(page.text).toContain("作者");
		expect(page.text).not.toContain("其他内容");
	}
	const doc = inspectDocument(
		response(
			'<div>菜单</div><div class="docx-page-block"><div class="zone-container">公开文档</div></div>',
			"https://example.feishu.cn/docx/demo",
		),
	);
	expect(doc.text).toBe("公开文档");
});
test("a public short-video caption is neither the full media nor the marketing clip", () => {
	const page = inspectDocument(
		response(
			'<div class="work-info"><div class="author">甲</div><div class="desc">作品文案</div></div><video src="promo.mp4"></video>',
			"https://www.kuaishou.com/short-video/example",
		),
	);
	expect(page.text).toContain("作品文案");
	expect(page.video).toBeUndefined();
});

test("twelve reads overlap and 101 receipts never block a fresh read or repeat an evicted action", async () => {
	const ui = render(<DeviceWebRuntime />);
	try {
		await waitFor(() => expect(mock.send).toHaveBeenCalledTimes(1));
		const issue = (i: number) => mock.receive({ ...event, requestId: `web_${i}` });
		const replies = () => mock.send.mock.calls.filter(([e]) => e.result?.ok);
		for (let first = 0; first < 101; first += 12) {
			const end = Math.min(101, first + 12);
			for (let index = first; index < end; index++) issue(index);
			if (!first) {
				issue(0);
				issue(101);
				expect(mock.send).toHaveBeenCalledWith(
					expect.objectContaining({ requestId: "web_101", result: { ok: false, code: "busy" } }),
				);
			}
			await waitFor(() => expect(replies()).toHaveLength(end));
		}
		issue(0);
		expect(mock.send).toHaveBeenLastCalledWith(
			expect.objectContaining({ requestId: "web_0", result: { ok: false, code: "result_expired" } }),
		);
		issue(100);
		expect(replies()).toHaveLength(102);
		expect(mock.invoke.mock.calls.filter(([name]) => name.endsWith("|fetch_public"))).toHaveLength(101);
	} finally {
		ui.unmount();
	}
});

test.each([
	["<title>QQ</title>", "QQ"],
	['<meta name="Description" content="WorkBuddy 智能助手">', "WorkBuddy 智能助手"],
	['<meta property="og:title" content="CodeBuddy"><meta property="og:description" content="编程助手">', "编程助手"],
	[
		'<script type="application/ld+json">bad</script><script type="application/ld+json">{"@graph":[{"description":"产品简介"}]}</script>',
		"产品简介",
	],
	["<main>下载桌面版</main>", "下载桌面版"],
	["<main></main><p>产品介绍</p>", "产品介绍"],
])("returns a partial static summary for %s", async (snippet, expected) => {
	mock.invoke.mockResolvedValueOnce(response(`${snippet}<script>privateState()</script>`));
	const result = await executeWeb({ action: "read", url }, ctx());
	expect(result).toMatchObject({ ok: true, content: expect.stringContaining(expected) });
	expect(result).toMatchObject({ content: expect.stringContaining("静态页面摘要") });
	expect(JSON.stringify(result)).not.toContain("privateState");
});

test("an empty app shell without metadata stays unreadable", async () => {
	mock.invoke.mockResolvedValueOnce(response('<div id="app"></div><script>render()</script>'));
	expect(await executeWeb({ action: "read", url }, ctx())).toMatchObject({ ok: false, code: "page_unreadable" });
});
