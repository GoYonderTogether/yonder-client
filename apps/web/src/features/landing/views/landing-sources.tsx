import type { BrandId } from "@yonder/protocol";
import { BrandIcon } from "@yonder/ui-components";
import { lazy, type RefObject, useEffect, useRef, useState } from "react";
import chenAvatar from "./media/avatars/chen.jpg";
import kaiAvatar from "./media/avatars/kai.jpg";
import lucaAvatar from "./media/avatars/luca.jpg";
import meAvatar from "./media/avatars/me.jpg";
import momAvatar from "./media/avatars/mom.jpg";
import telegram from "./media/telegram.svg";
import village from "./media/thumbs/0.webp";
import gelato from "./media/thumbs/1.webp";
import ferry from "./media/thumbs/2.webp";
import pasta from "./media/thumbs/3.webp";
export const thumbnails = [village, gelato, ferry, pasta] as const;

const ChatDrawer = lazy(async () => ({
	default: (await import("../../../pages/memory/timeline/timeline-drawer.tsx")).ChatDrawer,
}));

export function useNearViewport(ref: RefObject<HTMLElement | null>) {
	const [near, setNear] = useState(false);
	useEffect(() => {
		if (!ref.current) return;
		const observer = new IntersectionObserver(
			([entry]) => {
				if (!entry?.isIntersecting) return;
				setNear(true);
				observer.disconnect();
			},
			{ rootMargin: "360px 0px" },
		);
		observer.observe(ref.current);
		return () => observer.disconnect();
	}, [ref]);
	return near;
}

export type Copy = (zh: string, en: string) => string;
type Source = {
	brand?: BrandId;
	label: string;
	at: string;
	avatar: string;
	who: string;
	before: string;
	text: string;
	reply: string;
};
export type Detail = "settings" | "plan" | Source | number | null;
export interface Demo {
	t: Copy;
	open: (item: Detail | "source", event?: { currentTarget: HTMLElement }) => void;
	added: boolean;
	add: (next: boolean) => void;
	access: boolean;
	setAccess: (next: boolean) => void;
	blocked: boolean;
	period: number;
	paused: boolean;
	pause: (next: boolean) => void;
	phoneClock: React.RefObject<HTMLElement | null>;
}
export function sources(t: Copy): [Source, Source, Source, Source] {
	return [
		{
			brand: "wechat",
			label: t("微信", "WeChat"),
			at: "09:46",
			avatar: momAvatar,
			who: t("妈妈", "Mum"),
			before: t("还是开心果的最好吃。", "The pistachio is still my favorite."),
			text: t("明年生日，我们还来这里吃冰淇淋吧。", "Let’s come back for gelato on my birthday next year."),
			reply: t("说好了，明年我请。", "Deal. My treat next year."),
		},
		{
			brand: "apple-messages",
			label: "iMessage",
			at: "11:53",
			avatar: kaiAvatar,
			who: t("阿澈", "Kai"),
			before: t("你们还在码头吗？", "Are you still at the pier?"),
			text: t(
				"转角有家铺蓝格子桌布的店，试试手工番茄面。",
				"Try the handmade tomato pasta at the corner café with blue tablecloths.",
			),
			reply: t("找到了！靠窗正好还有两个座位。", "Found it! Two seats left by the window."),
		},
		{
			brand: "feishu",
			label: t("飞书", "Feishu"),
			at: "14:25",
			avatar: chenAvatar,
			who: t("陈屿", "Chen Yu"),
			before: t("周一的选题会，大家都带一个故事来。", "Bring one story to Monday’s pitch meeting."),
			text: t("你说的那本旅行食谱，周一带张样稿看看？", "Could we see a page from your travel cookbook on Monday?"),
			reply: t("好，我想先写和妈妈分的那盘番茄面。", "Sure. I’ll start with the pasta Mum and I shared."),
		},
		{
			label: "Telegram",
			at: "17:08",
			avatar: lucaAvatar,
			who: "Luca",
			before: t("今天的船票收好了吗？", "Do you have your tickets?"),
			text: t("晚班船改在 3 号码头上船，18:00 准时开。", "The evening ferry now leaves from Pier 3 at 18:00 sharp."),
			reply: t("收到，我们这就过去。", "Thanks. We’re on our way."),
		},
	];
}
export function Brand({ source, size = 32 }: { source: Source; size?: number }) {
	return source.brand ? (
		<BrandIcon name={source.brand} size={size} title={source.label} />
	) : (
		<img width={size} height={size} src={telegram} alt="Telegram" />
	);
}
export function Original({ source, t, open }: Pick<Demo, "t" | "open"> & { source: Source }) {
	const { who, at, brand, label } = source;
	const from = { who, avatarUrl: source.avatar, at };
	return (
		<ChatDrawer
			title={`${label} · ${who}`}
			brand={brand}
			icon={brand ? undefined : <Brand source={source} size={16} />}
			anchor="quote"
			onClose={() => open(null)}
			lines={[
				{ ...from, id: "context", text: source.before },
				{ ...from, id: "quote", text: source.text },
				{ who: t("我", "Me"), id: "reply", at, avatarUrl: meAvatar, text: source.reply, self: true },
			]}
		/>
	);
}
export function Sources({ t, open }: Pick<Demo, "t" | "open">) {
	const list = sources(t);
	const container = useRef<HTMLDivElement>(null);
	const nearby = useNearViewport(container);
	return (
		<section className="sources" id="sources">
			<div>
				<h2>{t("它为什么记得？", "How does it know?")}</h2>
				<p>
					{t(
						"那家店是谁推荐的，船在哪个码头开。点开消息，就能回到那句话。",
						"Who recommended the café? Which pier was it? Open a message to read the conversation.",
					)}
				</p>
				<small>
					{t(
						"消息引用示例，实际可用来源因设备与授权而异。",
						"Sample messages. Available sources depend on your device and permissions.",
					)}
				</small>
			</div>
			<div className="notices" ref={container}>
				{list.map((s) => (
					<button type="button" key={s.label} className="notice" onClick={() => open(s)}>
						<span className="notice-avatar">
							<img src={nearby ? s.avatar : undefined} alt="" />
							<Brand source={s} size={17} />
						</span>
						<span>
							<b>{s.who}</b>
							<small>{s.label}</small>
							<time>{s.at}</time>
							<span>{s.text}</span>
						</span>
					</button>
				))}
			</div>
		</section>
	);
}
