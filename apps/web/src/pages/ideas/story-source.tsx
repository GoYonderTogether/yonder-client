import { sourceFaviconUrl } from "@yonder/chat-model";
import { BrandIcon } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Globe } from "lucide-react";
import { useState } from "react";
import apple from "./favicons/apple.ico";
import github from "./favicons/github.png";
import ifanr from "./favicons/ifanr.ico";
import techcrunch from "./favicons/techcrunch.webp";
import themealdb from "./favicons/themealdb.ico";
import wikipedia from "./favicons/wikipedia.ico";

// The publisher's own favicon, available offline. ICOs retain the original 32px frame.
const sites = new Map([
	["apple.com", { name: "Apple", src: apple }], // https://www.apple.com/favicon.ico
	["developer.apple.com", { name: "Apple Developer", src: apple }],
	["github.com", { name: "GitHub", src: github }], // https://github.githubassets.com/favicons/favicon.png
	["techcrunch.com", { name: "TechCrunch", src: techcrunch }], // https://techcrunch.com/wp-content/uploads/2015/02/cropped-cropped-favicon-gradient.png?w=32
	["ifanr.com", { name: "爱范儿", src: ifanr }], // https://www.ifanr.com/favicon.ico
	["themealdb.com", { name: "TheMealDB", src: themealdb }], // https://www.themealdb.com/favicon.ico
	["wikipedia.org", { name: "Wikipedia", src: wikipedia }], // https://zh.wikipedia.org/favicon.ico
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
	const site = sites.get(host.endsWith(".wikipedia.org") ? "wikipedia.org" : host);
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
