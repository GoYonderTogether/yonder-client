import { BRANDS, type BrandId, type BrandKind } from "@yonder/protocol";
import { AppWindow, Globe, MessageCircle, Smartphone } from "lucide-react";
import amap from "./amap.png";
import antigravity from "./antigravity.png";
import appleCalendar from "./apple-calendar.png";
import appleContacts from "./apple-contacts.png";
import appleMail from "./apple-mail.png";
import appleMessages from "./apple-messages.png";
import appleMusic from "./apple-music.png";
import appleNotes from "./apple-notes.png";
import applePhone from "./apple-phone.png";
import applePhotos from "./apple-photos.png";
import appleReminders from "./apple-reminders.png";
import appleVoiceMemos from "./apple-voice-memos.png";
import chatgpt from "./chatgpt.png";
import claude from "./claude.png";
import codex from "./codex.png";
import douyin from "./douyin.png";
import feishu from "./feishu.png";
import gmail from "./gmail.png";
import hackernews from "./hackernews.svg";
import lark from "./lark.png";
import luckin from "./luckin.png";
import mcdonalds from "./mcdonalds.png";
import notion from "./notion.png";
import qq from "./qq.png";
import qqMail from "./qq-mail.png";
import tencentMeeting from "./tencent-meeting.png";
import wechat from "./wechat.png";
import xiaohongshu from "./xiaohongshu.png";

/**
 * Official icons for registered brands, connectors and citations. Use the app icon at 128px or the
 * service’s own vector mark. Never use a hand-drawn copy or one brand’s icon standing in for
 * another. A registry id with no file here is not faked: `BrandIcon` falls back to the neutral icon
 * for that brand's `kind`. Adding a brand is one sourced file and one line here.
 */
// Official app listing IDs. These marks identify the connected services only.
// https://apps.apple.com/cn/app/id461703208 (高德), /id741292507 (小红书),
// /id1142110895 (抖音), /id1232780281 (Notion). Use the unbadged artwork from
// https://apps.apple.com/us/app/id922103212 (McDonald's) and /id6744305418 (Luckin).
// Hacker News uses its own https://news.ycombinator.com/y18.svg.
const connectorIcons = { amap, mcdonalds, luckin, notion, hackernews, xiaohongshu, douyin };
type IconId = keyof typeof connectorIcons | BrandId | "codex" | "chatgpt" | "claude" | "antigravity";
const ICONS: Partial<Record<IconId, string>> = {
	...connectorIcons,
	codex,
	chatgpt,
	claude,
	antigravity,
	wechat,
	qq,
	"qq-mail": qqMail,
	gmail,
	feishu,
	lark,
	"apple-calendar": appleCalendar,
	"apple-mail": appleMail,
	"apple-music": appleMusic,
	"apple-reminders": appleReminders,
	"apple-contacts": appleContacts,
	"apple-photos": applePhotos,
	"apple-notes": appleNotes,
	"apple-voice-memos": appleVoiceMemos,
	"apple-messages": appleMessages,
	"apple-phone": applePhone,
	"tencent-meeting": tencentMeeting,
};

/** The neutral icon a brand falls back to by `kind` when its own official icon is not bundled. */
const KIND_ICONS: Record<BrandKind, typeof MessageCircle> = {
	im: MessageCircle,
	app: AppWindow,
	device: Smartphone,
	platform: Globe,
};

const KIND_BY_ID = new Map<string, BrandKind>(BRANDS.map((brand) => [brand.id, brand.kind]));

export interface BrandIconProps {
	fallback?: React.ReactElement;
	/** Registry or citation icon id. Unknown ids use a neutral icon. */
	name: IconId | (string & {});
	size?: number;
	/** The brand's name in the reader's language. Without it the icon is decorative and hidden from readers. */
	title?: string;
	className?: string;
}

export function BrandIcon({ name, size = 28, title, className, fallback }: BrandIconProps) {
	const src = Object.hasOwn(ICONS, name) ? ICONS[name as IconId] : undefined;
	if (src) {
		return (
			<img
				src={src}
				width={size}
				height={size}
				alt={title ?? ""}
				aria-hidden={title ? undefined : true}
				draggable={false}
				className={`shrink-0 rounded-[var(--radius-control-sm)] ${className ?? ""}`.trim()}
			/>
		);
	}
	if (fallback) return fallback;
	const Icon = KIND_ICONS[KIND_BY_ID.get(name) ?? "platform"];
	return (
		<span
			{...(title ? { role: "img" as const, "aria-label": title } : { "aria-hidden": true as const })}
			className={`grid shrink-0 place-items-center text-[var(--color-text-secondary)] ${className ?? ""}`.trim()}
			style={{ width: size, height: size }}
		>
			<Icon aria-hidden className="size-full" />
		</span>
	);
}
