import { type Get, html, inspectDocument, type Page, type Read, safeSource } from "./pages.ts";

const row = (value: unknown): Record<string, unknown> =>
	value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
const list = (value: unknown) => (Array.isArray(value) ? value.map(row) : []);
const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const digits = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
function meta(author: unknown, seconds: unknown, metrics: Record<string, unknown>) {
	const date =
		typeof seconds === "number" && seconds > 0 && seconds < 1e11 ? new Date(seconds * 1000).toISOString() : "";
	const values = Object.entries(metrics)
		.filter(([, v]) => digits(v) || /^\d+(?:\.\d+)?万?$/.test(str(v)))
		.map(([k, v]) => `${k} ${v}`)
		.join(" · ");
	return [str(author), date, values].filter(Boolean).join(" · ");
}
function resources(addresses: unknown) {
	if (!Array.isArray(addresses)) return [];
	return addresses.flatMap((item) => {
		const src = safeSource(
			str(item) ||
				str(row(item).urlDefault) ||
				str(Array.isArray(row(item).url_list) ? (row(item).url_list as unknown[])[0] : null),
		);
		return src ? [src] : [];
	});
}
function snapshot(markup: string) {
	const root = html(markup);
	for (const script of root.querySelectorAll("script")) {
		const source = script.textContent?.trim() ?? "";
		if (!/^window\.(?:__INITIAL_STATE__|_ROUTER_DATA)\s*=/.test(source)) continue;
		const payload = source
			.slice(source.indexOf("=") + 1)
			.split(";(function")[0]
			?.trim()
			.replace(/;$/, "");
		if (!payload) continue;
		try {
			return row(
				JSON.parse(payload.replace(/"(?:[^"\\]|\\.)*"|\bundefined\b/g, (t) => (t === "undefined" ? "null" : t))),
			);
		} catch {}
	}
	return {};
}
function replies(items: unknown, inside = false): string {
	return list(items)
		.slice(0, inside ? 3 : 10)
		.map((c) => {
			if (c.isAuthorMuted || c.status === "DELETED") return "";
			const text = str(row(c.content).message) || str(c.content) || str(c.text);
			if (!text) return "";
			const by = str(row(c.user).nickname) || str(row(c.member).uname) || str(row(c.author).nickname);
			const details = meta(by, c.ctime ?? c.create_time, { 赞: c.like ?? c.digg_count ?? c.likeCount });
			const children = inside ? "" : replies(c.replies ?? c.reply_comment ?? c.subComments, true);
			return [inside ? " ↳ " : "", details && `${details}：`, text.slice(0, 500), children && `\n${children}`].join("");
		})
		.filter(Boolean)
		.join("\n");
}

async function discussion(url: URL, get: Get, p: number, comments: boolean): Promise<Page> {
	const fields = url.pathname.split("/");
	const api = `https://api.github.com/repos/${fields[1]}/${fields[2]}/issues/${fields[4]}`;
	const issue = row(JSON.parse((await get(api)).text));
	if (String(issue.number) !== fields[4] || !str(issue.title) || (fields[3] === "pull" && !issue.pull_request))
		throw Error("page_unreadable");
	const page: Page = {
		title: str(issue.title),
		text: [str(row(issue.user).login), str(issue.created_at), str(issue.state), str(issue.body)].join("\n"),
		images: [],
		captions: [],
		comments: true,
	};
	if (comments) {
		const items = list(JSON.parse((await get(`${api}/comments?per_page=10&page=${p}`)).text));
		page.text = items.map((c) => [str(row(c.user).login), str(c.created_at), str(c.body)].join("\n")).join("\n\n");
		if (items.length === 10 && Number(issue.comments) > p * 10 && p < 100) page.next = p + 1;
	}
	return page;
}

async function bilibili(page: Page, entry: Record<string, unknown>, url: URL, req: Read, get: Get) {
	const id = str(entry.bvid);
	const p = req.commentPage ?? 1;
	if (!/^BV[\da-z]+$/i.test(id) || !url.pathname.split("/").some((part) => part === id || part === `av${entry.aid}`))
		throw Error("page_unreadable");
	const endpoint = async (path: string) => {
		const json = row(JSON.parse((await get(`https://api.bilibili.com/x/${path}`)).text));
		if (json.code !== 0) return {};
		return row(json.data);
	};
	page.title = str(entry.title);
	page.comments = true;
	if (req.action === "comments") {
		if (!digits(entry.aid)) throw Error("no_public_comments");
		const result = await endpoint(`v2/reply?oid=${entry.aid}&type=1&pn=${p}&ps=10&sort=2`);
		page.text = replies(result.replies);
		if (list(result.replies).length === 10 && Number(row(result.page).count) > 10 * p && p < 100) page.next = p + 1;
		return;
	}
	const stats = row(entry.stat);
	const parts = list(entry.pages);
	const number = Number(url.searchParams.get("p") ?? 1);
	const selected = parts[number - 1];
	const cid = selected?.cid ?? (number === 1 ? entry.cid : undefined);
	const duration = selected?.duration ?? entry.duration;
	if (typeof duration === "number") page.duration = duration;
	page.text = [
		meta(row(entry.owner).name, entry.pubdate, {
			播放: stats.view,
			评论: stats.reply,
			点赞: stats.like,
			收藏: stats.favorite,
			转发: stats.share,
		}),
		str(entry.desc),
		str(entry.tname),
		...parts.slice(0, 100).map((v, i) => `P${i + 1} ${str(v.part)}`),
	].join("\n");
	if (!digits(cid) || entry.is_upower_exclusive || entry.is_upower_preview || row(entry.rights).pay === 1) return;
	const qs = `bvid=${id}&cid=${cid}`;
	const [play, captions] = await Promise.allSettled([
		endpoint(`player/playurl?${qs}&qn=16&fnval=1`),
		endpoint(`player/v2?${qs}`),
	]);
	if (play.status === "fulfilled" && !play.value.is_preview) {
		const files = list(play.value.durl);
		const href = safeSource(str(files[0]?.url));
		if (files.length === 1 && href) page.video = href;
	}
	if (captions.status === "fulfilled") {
		for (const track of list(row(captions.value.subtitle).subtitles)) {
			const href = safeSource(str(track.subtitle_url), url.href);
			if (href) page.captions.push({ url: href, lang: str(track.lan), preferred: track.is_default === true });
		}
	}
}

function note(entry: Record<string, unknown>, page: Page, req: Read) {
	const info = row(entry.interactInfo);
	const images = resources(entry.imageList);
	if (images.length) page.images = images;
	const video = row(row(row(entry.video).media).stream);
	const src = safeSource(str(list(video.h264)[0]?.masterUrl));
	if (src) page.video = src;
	const summary = meta(row(entry.user).nickname, Number(entry.time) / 1000, {
		赞: info.likedCount,
		收藏: info.collectedCount,
		评论: info.commentCount,
	});
	page.title = str(entry.title) || page.title;
	if (req.action !== "comments") page.text = [summary, str(entry.desc)].join("\n");
}

function youtube(url: URL, body: string): Page {
	const tree = html(body);
	const data = (key: string) => {
		for (const script of tree.querySelectorAll("script")) {
			const source = script.textContent?.trim() ?? "";
			if (!source.startsWith(`var ${key} = `)) continue;
			try {
				return row(
					JSON.parse(
						source
							.slice(source.indexOf("=") + 1)
							.trim()
							.replace(/;$/, ""),
					),
				);
			} catch {}
		}
		return {};
	};
	const player = data("ytInitialPlayerResponse");
	const details = row(player.videoDetails);
	const content = row(row(data("ytInitialData").contents).twoColumnWatchNextResults);
	const cards = list(row(row(content.results).results).contents);
	const find = (key: string) => row(cards.find((card) => card[key])?.[key]);
	const headline = find("videoPrimaryInfoRenderer");
	const secondary = find("videoSecondaryInfoRenderer");
	const description = str(details.shortDescription) || str(row(secondary.attributedDescription).content);
	const title =
		str(details.title) ||
		list(row(headline.title).runs)
			.map((r) => str(r.text))
			.join("");
	const author =
		str(details.author) || str(list(row(row(row(secondary.owner).videoOwnerRenderer).title).runs)[0]?.text);
	const status = str(row(player.playabilityStatus).status);
	if (
		!title ||
		(!description && !author) ||
		(details.videoId && url.searchParams.has("v") && url.searchParams.get("v") !== details.videoId)
	)
		throw Error("page_unreadable");
	const page: Page = {
		title,
		text: [author, status && status !== "OK" ? "仅取得公开说明，未读取音画。" : "", description]
			.filter(Boolean)
			.join("\n"),
		images: [],
		captions: [],
	};
	const length = Number(details.lengthSeconds);
	if (Number.isFinite(length) && length > 0) page.duration = length;
	if (status === "OK") {
		const tracks = list(row(row(player.captions).playerCaptionsTracklistRenderer).captionTracks);
		for (const t of tracks) {
			const link = safeSource(str(t.baseUrl));
			if (!link) continue;
			const track = new URL(link);
			track.searchParams.set("fmt", "vtt");
			page.captions.push({ url: track.href, lang: str(t.languageCode), preferred: false });
		}
	}
	return page;
}

// Public embedded data only. Never evaluate publisher scripts or follow private media keys.
function socialPage(root: DocumentFragment, url: URL, req: Read): Page | undefined {
	const raw = root.querySelector('script#__NEXT_DATA__[type="application/json"]')?.textContent;
	if (!raw) return;
	const data = row(row(row(JSON.parse(raw)).props).pageProps);
	const episode = row(data.episode);
	if (url.hostname === "www.xiaoyuzhoufm.com" && url.pathname.startsWith("/episode/")) {
		if (episode.eid !== url.pathname.split("/")[2] || episode.status !== "NORMAL") throw Error("page_unreadable");
		const podcast = row(episode.podcast);
		const items = list(data.comments).filter((c) => c.status === "NORMAL" && !c.isAuthorMuted);
		const page: Page = {
			title: str(episode.title),
			text: [
				str(podcast.title),
				str(episode.pubDate),
				meta(podcast.author, null, {
					播放: episode.playCount,
					评论: episode.commentCount,
					收藏: episode.favoriteCount,
				}),
				str(episode.description),
			]
				.filter(Boolean)
				.join("\n"),
			images: [],
			captions: [],
			comments: items.length > 0,
		};
		if (req.action === "comments") {
			if ((req.commentPage ?? 1) !== 1 || !items.length) throw Error("no_public_comments");
			page.text = replies(items);
			return page;
		}
		if (typeof episode.duration === "number" && episode.duration > 0) page.duration = episode.duration;
		if (episode.payType === "FREE" && episode.isPrivateMedia === false) {
			const audio = safeSource(root.querySelector('meta[property="og:audio"]')?.getAttribute("content") ?? null);
			if (audio) page.audio = audio;
		}
		return page;
	}
	if (url.hostname === "m.okjike.com" && url.pathname.startsWith("/topics/")) {
		const topic = row(data.topic);
		if (topic.id !== url.pathname.split("/")[2] || topic.isValid === false) throw Error("page_unreadable");
		const posts = list(data.posts).filter((post) => post.status === "NORMAL" && !post.isSuppressed);
		const images: string[] = [];
		const excerpts = posts.slice(0, 20).map((post) => {
			const urls = resources(list(post.pictures).map((pic) => pic.picUrl));
			const by = topic.isAnonymous ? "" : str(row(post.user).screenName);
			const index = images.length + 1;
			images.push(...urls);
			return [
				meta(by, null, { 赞: post.likeCount, 评论: post.commentCount }),
				str(post.createdAt),
				str(post.content),
				urls.length && `图 ${index}–${images.length}`,
			]
				.filter(Boolean)
				.join("\n");
		});
		return {
			title: str(topic.content),
			text: [str(topic.briefIntro), meta("", null, { 加入: topic.subscribersCount }), ...excerpts]
				.filter(Boolean)
				.join("\n\n"),
			images,
			captions: [],
		};
	}
}

function locationLink(target: URL): Page | undefined {
	const q = target.searchParams;
	const apple = target.hostname === "maps.apple.com";
	if (!apple && target.hostname !== "amap.com" && !target.hostname.endsWith(".amap.com")) return;
	const pair = (apple ? q.get("ll") : q.get("position") || q.get("location"))?.split(",");
	if (pair?.length !== 2 || !pair.every((v) => /^-?\d+(?:\.\d+)?$/.test(v))) return;
	const [longitude, latitude] = apple ? pair.reverse() : pair;
	if (Math.abs(Number(longitude)) > 180 || Math.abs(Number(latitude)) > 90) return;
	return {
		title: q.get(apple ? "q" : "name") || "地图坐标",
		text: `分享链接标注的坐标，经度 ${longitude}，纬度 ${latitude}`,
		images: [],
		captions: [],
	};
}
export async function visit(req: Read, get: Get): Promise<Page> {
	const url = new URL(req.url);
	const point = locationLink(url);
	if (point && req.action === "read") return point;
	const p = req.commentPage ?? 1;
	if (url.hostname === "github.com" && /^\/[a-z\d-]+\/[a-z\d._-]+\/(issues|pull)\/\d+\/?$/i.test(url.pathname))
		return discussion(url, get, p, req.action === "comments");
	const bvid =
		url.origin === "https://www.bilibili.com" && url.pathname.match(/^\/video\/(BV[a-zA-Z0-9]{10})\/?$/)?.[1];
	if (bvid) {
		const endpoint = `https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`;
		const result = await get(endpoint);
		if (result.url !== endpoint) throw Error("page_unreadable");
		const data = row(JSON.parse(result.text));
		const entry = row(data.data);
		if (data.code !== 0 || entry.bvid !== bvid || !str(entry.title)) throw Error("page_unreadable");
		const cover = safeSource(str(entry.pic).replace(/^http:/, "https:"));
		const page: Page = { title: "", text: "", images: cover ? [cover] : [], captions: [] };
		await bilibili(page, entry, url, req, get);
		return page;
	}
	const path = url.hostname === "www.douyin.com" ? url.pathname.match(/^\/video\/(\d+)\/?$/)?.[1] : null;
	let response = await get(path ? `https://www.iesdouyin.com/share/video/${path}/` : url.href);
	const redirect = new URL(response.url);
	if (url.hostname === "v.douyin.com" && redirect.hostname === "www.douyin.com") {
		const id = redirect.pathname.match(/^\/video\/(\d+)\/?$/)?.[1];
		if (id) response = await get(`https://www.iesdouyin.com/share/video/${id}/`);
	}
	const target = new URL(response.url);
	const host = target.hostname;
	const redirectedPoint = locationLink(target);
	if (redirectedPoint && req.action === "read") return redirectedPoint;
	if (
		["www.youtube.com", "m.youtube.com", "youtube.com"].includes(host) &&
		(/^\/shorts\//.test(target.pathname) || target.pathname === "/watch")
	)
		return youtube(target, response.text);
	if (host === "www.xiaoyuzhoufm.com" || host === "m.okjike.com") {
		const social = socialPage(html(response.text), target, req);
		if (social) return social;
	}
	const page = inspectDocument(response);
	const comments = req.action === "comments";
	if (comments) page.text = "";
	if (["www.bilibili.com", "m.bilibili.com"].includes(host) && target.pathname.includes("/video/")) {
		await bilibili(page, row(snapshot(response.text).videoData), target, req, get);
	} else if (["www.iesdouyin.com", "www.douyin.com"].includes(host)) {
		const id = target.pathname.match(/\/(?:video|note)\/(\d+)/)?.[1];
		if (!id) throw Error("page_unreadable");
		const nodes = Object.values(row(snapshot(response.text).loaderData));
		const item = nodes.flatMap((node) => list(row(row(node).videoInfoRes).item_list)).find((v) => v.aweme_id === id);
		if (!item) throw Error("page_unreadable");
		const video = row(item.video);
		const src = resources(row(video.play_addr).url_list)[0];
		if (src) page.video = src;
		if (typeof video.duration === "number") page.duration = video.duration / 1000;
		const stats = row(item.statistics);
		page.comments = list(item.comment_list).length > 0;
		page.images = resources(item.images);
		page.text = comments
			? p === 1
				? replies(item.comment_list)
				: ""
			: [
					meta(row(item.author).nickname, item.create_time, {
						点赞: stats.digg_count,
						评论: stats.comment_count,
						转发: stats.share_count,
						收藏: stats.collect_count,
					}),
					str(item.desc),
				].join("\n");
	} else if (host === "www.xiaohongshu.com" || host === "xiaohongshu.com") {
		const id = target.pathname.match(/^\/(explore|discovery\/item|search_result)\/([a-z\d]+)\/?$/i)?.[2];
		if (!id) throw Error("page_unreadable");
		const data = row(row(row(snapshot(response.text).note).noteDetailMap)[id]);
		if (!data.note) throw Error("page_unreadable");
		note(row(data.note), page, req);
		page.comments = list(row(data.comments).list).length > 0;
		if (comments) page.text = p === 1 ? replies(row(data.comments).list) : "";
	} else if (host === "mp.weixin.qq.com" && !html(response.text).querySelector("#js_content"))
		throw Error("page_unreadable");
	if (!page.text.trim() && !page.video && !page.audio && !page.images.length)
		throw Error(comments ? "no_public_comments" : "page_unreadable");
	if (comments && !page.text) throw Error("no_public_comments");
	return page;
}
