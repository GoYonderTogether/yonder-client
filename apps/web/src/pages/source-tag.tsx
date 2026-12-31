import { BRANDS } from "@yonder/protocol";
import { AppIcon, BrandIcon, ChatGlyph, RecordingGlyph, TaskGlyph } from "@yonder/ui-components";
import { FileText, Image, Mail, MapPin, Paperclip } from "lucide-react";
import { useTranslation } from "react-i18next";
import { sourceTarget } from "../lib/source-target.ts";
import "./source-tag.css";

export const sourceApps = {
	codex: "Codex",
	chatgpt: "ChatGPT",
	claude: "Claude",
	antigravity: "Antigravity",
};
const kinds = {
	chat: [ChatGlyph, "memory.sourceChat"],
	meeting: [RecordingGlyph, "memory.sourceMeeting"],
	task: [TaskGlyph, "memory.sourceTask"],
	source: [Paperclip, "memory.sources"],
	mail: [Mail, "memory.sourceMail"],
	photo: [Image, "memory.sourcePhoto"],
	document: [FileText, "memory.sourceDocument"],
	location: [MapPin, "memory.sourceLocation"],
	recording: [RecordingGlyph, "memory.sourceMeeting"],
} as const;

export type SourceTagOrigin =
	| keyof typeof sourceApps
	| keyof typeof kinds
	| "qq"
	| "qq-mail"
	| "wechat"
	| "wechat-moments"
	| "yonder";

export function useSourceTagIdentity(origin: SourceTagOrigin) {
	const { t, i18n } = useTranslation();
	if (origin === "yonder") return { label: t("app.name"), icon: <AppIcon size={18} /> };
	if (origin === "qq" || origin === "qq-mail" || origin === "wechat" || origin === "wechat-moments") {
		const brand = origin === "wechat-moments" ? "wechat" : origin;
		const names = BRANDS.find(({ id }) => id === brand)?.name;
		const label =
			origin === "wechat-moments"
				? t("memory.sourceMoments")
				: (names?.[i18n.language.startsWith("zh") ? "zh" : "en"] ?? brand);
		return { label, icon: <BrandIcon name={brand} size={18} title={label} /> };
	}
	if (Object.hasOwn(sourceApps, origin)) {
		const label = sourceApps[origin as keyof typeof sourceApps];
		return { label, icon: <BrandIcon name={origin} size={18} title={label} /> };
	}
	const [Icon, key] = Object.hasOwn(kinds, origin) ? kinds[origin as keyof typeof kinds] : kinds.source;
	return { label: t(key), icon: <Icon size={16} aria-hidden /> };
}

interface SourceTagProps {
	origin: SourceTagOrigin;
	label: string;
	href?: string | undefined;
	onClick?: (() => void) | undefined;
	dialog?: boolean;
}

/** An origin identifies evidence. It does not, by itself, provide a destination. */
export function SourceTag({ origin, label, href, onClick, dialog }: SourceTagProps) {
	const { label: app, icon } = useSourceTagIdentity(origin);
	const detail = label.trim();
	const text = !detail || detail === app ? app : detail.startsWith(`${app} · `) ? detail : `${app} · ${detail}`;
	const props = { "data-source-tag": origin, title: text, className: "source-tag" };
	const content = (
		<>
			{icon}
			<span className="truncate">{text}</span>
		</>
	);
	const target = href ? sourceTarget(href) : null;
	if (target?.origin === origin) {
		return (
			<a
				{...props}
				aria-label={text}
				href={target.href}
				target={origin === "codex" ? undefined : "_blank"}
				rel="noreferrer noopener"
				referrerPolicy="no-referrer"
			>
				{content}
			</a>
		);
	}
	if (onClick)
		return (
			<button
				{...props}
				aria-label={text}
				aria-haspopup={dialog ? "dialog" : undefined}
				type="button"
				onClick={onClick}
			>
				{content}
			</button>
		);
	return <span {...props}>{content}</span>;
}
