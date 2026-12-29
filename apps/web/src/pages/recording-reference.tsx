import { Fragment, type ReactNode, useCallback, useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { AskMainBotContext } from "../app/ask-main-bot.tsx";
import { ProductLinkContext, type ProductTarget, productTarget } from "../app/product-links.ts";
import { useAppNotice } from "../features/shared/notice.tsx";
import { copyText } from "../lib/clipboard.ts";
import { MessageActionIcon } from "./message-action-icon.tsx";
import { MessageMenu, type MessageMenuItem, type MessageMenuTarget } from "./message-menu.tsx";
import { type InlineRecordingQuote, ReferencePreview } from "./reference-preview.tsx";
import { SourceTag } from "./source-tag.tsx";
import { type MenuPoint, useLongPress } from "./use-long-press.ts";
import "./message-content.css";

const RECORDING_ORIGIN = "https://yonderbot.net";
const RECORDING_MARKDOWN_TOKEN = /\[([^\]\n]+)\]\(\s*(https?:\/\/[^)\s]+)\s*\)/gu;

export interface RecordingRef {
	recordingId: string;
	startMs: number;
	version?: string;
	href: string;
}

export function shortReferenceLabel(value: string, max = 15) {
	const chars = Array.from(value.trim().replace(/\s+/gu, " "));
	return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
}

/** True for any yonderbot.net `/open/recording` URL, valid or malformed, so invalid links never leave the app. */
export function isSiteRecordingLink(href: string): boolean {
	try {
		const url = new URL(href.trim());
		return (
			(url.protocol === "https:" || url.protocol === "http:") &&
			url.hostname === "yonderbot.net" &&
			(url.pathname === "/open/recording" || url.pathname.startsWith("/open/recording/"))
		);
	} catch {
		return false;
	}
}

export function canonicalRecordingHref(target: {
	recordingId: string;
	startMs: number;
	version?: string | undefined;
}): string {
	return `${RECORDING_ORIGIN}/open/recording/${target.recordingId}/${target.startMs}${target.version ? `?v=${target.version}` : ""}`;
}

export function parseRecordingLink(href: string): RecordingRef | null {
	const target = productTarget(href);
	if (!target || !isRecordingTarget(target)) return null;
	return {
		recordingId: target.recordingId,
		startMs: target.startMs,
		...(target.version ? { version: target.version } : {}),
		href: canonicalRecordingHref(target),
	};
}

export function isRecordingTarget(target: ProductTarget): target is ProductTarget & {
	recordingId: string;
	startMs: number;
	version?: string;
} {
	return typeof target.recordingId === "string" && typeof target.startMs === "number";
}

/** Inline recording moment reusing `ProductLinkContext` and `MessageMenu`. */
export function RecordingReference({
	href,
	label,
	wrap = true,
	quote,
}: {
	href: string;
	label: string;
	wrap?: boolean;
	quote?: InlineRecordingQuote | undefined;
}) {
	const links = useContext(ProductLinkContext);
	const parsed = parseRecordingLink(href);
	const target = links?.resolve(href);
	if (!links || !parsed || !target || !isRecordingTarget(target)) {
		return <span>{label}</span>;
	}
	if (
		target.recordingId !== parsed.recordingId ||
		target.startMs !== parsed.startMs ||
		target.version !== parsed.version
	) {
		return <span>{label}</span>;
	}
	const button = (
		<ReferenceButton
			label={label}
			href={canonicalRecordingHref(target)}
			onOpen={() => links.open(target)}
			quote={quote}
		/>
	);
	return wrap ? <span className="message-content">{button}</span> : button;
}

export function ReferenceButton({
	label,
	href,
	onOpen,
	canPreview = true,
	quote,
}: {
	label: string;
	href: string;
	onOpen: () => void;
	canPreview?: boolean;
	quote?: InlineRecordingQuote | undefined;
}) {
	const ask = useContext(AskMainBotContext);
	const [preview, setPreview] = useState(false);
	const { t } = useTranslation();
	const notice = useAppNotice();
	const [menu, setMenu] = useState<MessageMenuTarget | null>(null);
	const closeMenu = useCallback(() => setMenu(null), []);
	const shortLabel = shortReferenceLabel(label);
	const openMenu = useCallback(
		(point: MenuPoint) => {
			const labelText = label.trim();
			const onCopied = (ok: boolean) =>
				notice({
					key: "recording-reference-copy",
					text: t(ok ? "app.copied" : "landing.copyFailed"),
					tone: ok ? "success" : "error",
				});
			const items: MessageMenuItem[] = [
				{
					id: "open",
					label: t("chat.openReference"),
					icon: <MessageActionIcon name="open" />,
					run: onOpen,
				},
				{
					id: "copy",
					key: "copy-label",
					label: `${t("app.copy")} · ${shortLabel}`,
					icon: <MessageActionIcon name="copy" />,
					run: () => void copyText(labelText, { fallback: true }).then(onCopied),
				},
				{
					id: "copy",
					key: "copy-link",
					label: t("chat.copyLink"),
					icon: <MessageActionIcon name="copy" />,
					run: () => void copyText(href, { fallback: true }).then(onCopied),
				},
			];
			if (ask && canPreview)
				items.unshift({
					id: "open",
					key: "preview",
					label: t("chat.previewReference"),
					icon: <MessageActionIcon name="text" />,
					run: () => setPreview(true),
				});
			setMenu({ ...point, target: null, items });
		},
		[ask, canPreview, href, label, notice, onOpen, shortLabel, t],
	);
	const { handlers } = useLongPress(openMenu);
	return (
		<>
			{quote ? (
				<span {...handlers}>
					<SourceTag origin="recording" label={label} onClick={onOpen} />
				</span>
			) : (
				<button type="button" className="message-product-reference" title={label} {...handlers} onClick={onOpen}>
					{label}
				</button>
			)}
			{preview && ask ? (
				<ReferencePreview href={href} onOpen={onOpen} onClose={() => setPreview(false)} ask={ask} quote={quote} />
			) : null}
			{menu ? <MessageMenu target={menu} onClose={closeMenu} /> : null}
		</>
	);
}

/**
 * Renders inline Markdown recording references inside plain text while passing surrounding segments
 * through `renderText` so existing entity links and plain copy stay untouched.
 */
export function RecordingInlineText({
	text,
	renderText,
	renderChat,
}: {
	text: string;
	renderText?: (segment: string) => ReactNode;
	renderChat?: (href: string, label: string) => ReactNode;
}) {
	const links = useContext(ProductLinkContext);
	const parts: ReactNode[] = [];
	let last = 0;
	for (const match of text.matchAll(RECORDING_MARKDOWN_TOKEN)) {
		const [whole, label, href] = match;
		if (!label || !href || match.index === undefined) continue;
		const target = productTarget(href);
		const chat = target?.conversation && links;
		if (!chat && !isSiteRecordingLink(href)) continue;
		if (match.index > last) {
			const before = text.slice(last, match.index);
			parts.push(<Fragment key={`t:${last}`}>{renderText ? renderText(before) : before}</Fragment>);
		}
		parts.push(
			label.trim() && label.trim() !== href.trim() ? (
				chat ? (
					<Fragment key={`c:${match.index}`}>
						{renderChat ? (
							renderChat(href, label)
						) : (
							<ReferenceButton
								label={label}
								href={href}
								canPreview={Boolean(target.message)}
								onOpen={() => links.open(target)}
							/>
						)}
					</Fragment>
				) : (
					<RecordingReference key={`r:${match.index}`} href={href} label={label} />
				)
			) : (
				<span key={`r:${match.index}`}>{label}</span>
			),
		);
		last = match.index + whole.length;
	}
	if (last === 0) return <>{renderText ? renderText(text) : text}</>;
	if (last < text.length) {
		const after = text.slice(last);
		parts.push(<Fragment key={`t:${last}`}>{renderText ? renderText(after) : after}</Fragment>);
	}
	return <>{parts}</>;
}
