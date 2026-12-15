import { sourceFaviconUrl } from "@yonder/chat-model";
import { BrandIcon } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Globe } from "lucide-react";
import { useState } from "react";
import apple from "./favicons/apple.ico";
import bilibili from "./favicons/bilibili.ico";
import douyin from "./favicons/douyin.ico";
import github from "./favicons/github.png";
import ifanr from "./favicons/ifanr.ico";
import techcrunch from "./favicons/techcrunch.webp";
import themealdb from "./favicons/themealdb.ico";
import wikipedia from "./favicons/wikipedia.ico";
import xiaohongshu from "./favicons/xiaohongshu.ico";
import youtube from "./favicons/youtube.png";
import zhihu from "./favicons/zhihu.ico";

// The publisher's own favicon, available offline. ICOs retain the original 32px frame.
const sites = new Map([
	["apple.com", { name: "Apple", src: apple }], // https://www.apple.com/favicon.ico
	["developer.apple.com", { name: "Apple Developer", src: apple }],
	["bilibili.com", { name: "哔哩哔哩", src: bilibili }], // https://www.bilibili.com/favicon.ico
	["douyin.com", { name: "抖音", src: douyin }], // https://www.douyin.com/favicon.ico
	["github.com", { name: "GitHub", src: github }], // https://github.githubassets.com/favicons/favicon.png
	["techcrunch.com", { name: "TechCrunch", src: techcrunch }], // https://techcrunch.com/wp-content/uploads/2015/02/cropped-cropped-favicon-gradient.png?w=32
	["ifanr.com", { name: "爱范儿", src: ifanr }], // https://www.ifanr.com/favicon.ico
	["themealdb.com", { name: "TheMealDB", src: themealdb }], // https://www.themealdb.com/favicon.ico
	["wikipedia.org", { name: "Wikipedia", src: wikipedia }], // https://zh.wikipedia.org/favicon.ico
	["xiaohongshu.com", { name: "小红书", src: xiaohongshu }], // https://fe-video-qc.xhscdn.com/fe-platform/ed8fe781ce9e16c1bfac2cd962f0721edabe2e49.ico
	["youtube.com", { name: "YouTube", src: youtube }], // https://www.youtube.com/s/desktop/b7a00249/img/favicon_32x32.png
	["zhihu.com", { name: "知乎", src: zhihu }], // https://static.zhihu.com/heifetz/favicon.ico
]);
const aliases = new Map([
	["m.bilibili.com", "bilibili.com"],
	["m.youtube.com", "youtube.com"],
	["youtu.be", "youtube.com"],
	["zhuanlan.zhihu.com", "zhihu.com"],
]);
const brands = new Map([
	["mp.weixin.qq.com", "wechat"],
	["feishu.cn", "feishu"],
	["larksuite.com", "lark"],
]);
const size = "size-[var(--icon-sm)] shrink-0";

export function StorySource({ url, source }: { url: string; source: string }) {
	const [failed, setFailed] = useState<string>();
	const favicon = sourceFaviconUrl(url);
	const host = favicon ? new URL(favicon).hostname.replace(/^www\./, "") : "";
	const site = sites.get(host.endsWith(".wikipedia.org") ? "wikipedia.org" : (aliases.get(host) ?? host));
	const newsroom = host === "apple.com" && /^\/(?:[a-z]{2}\/)?newsroom\//.test(new URL(url).pathname);
	const brand = brands.get(host);
	const src = site?.src ?? favicon;
	return (
		<>
			{brand ? (
				<BrandIcon name={brand} size={ICON_SIZE.sm} className={size} />
			) : src && src !== failed ? (
				<img
					alt=""
					src={src}
					className={`${size} rounded-[var(--spacing-1)] bg-[var(--color-app-icon-bg)] object-contain`}
					loading="lazy"
					referrerPolicy="no-referrer"
					onError={() => setFailed(src)}
				/>
			) : (
				<Globe aria-hidden className={size} />
			)}
			<span className="truncate" title={host}>
				{newsroom ? "Apple Newsroom" : (site?.name ?? (host || source))}
			</span>
		</>
	);
}
