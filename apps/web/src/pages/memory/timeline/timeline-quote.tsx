import { BRANDS, type BrandId, type MemoryEntry } from "@yonder/protocol";
import { BrandIcon } from "@yonder/ui-components";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { EntityText } from "../memory-entity-link.tsx";
import { isDateOnly, memoryFormat } from "../memory-format.ts";
import { ChatDrawer } from "./timeline-drawer.tsx";
import { quoteText } from "./timeline-metadata.ts";

/**
 * The brand a quote came from (§4.1 原话). The source line says who it was said to ("你发给爸爸",
 * "你的朋友圈"), so only the app it was said in can be read from it. Anything not recognised keeps
 * plain text and draws no icon — a brand is never guessed.
 */
const SOURCE_BRANDS: readonly [RegExp, BrandId][] = [
	[/^(?:微信(?:聊天|群聊|私聊|朋友圈)?|(?:你的)?朋友圈|WeChat(?: Moments)?|Moments)$/iu, "wechat"],
	[/^(?:语音备忘录|Voice Memos)$/iu, "apple-voice-memos"],
	[/^(?:信息|iMessage|Messages)$/iu, "apple-messages"],
	[/^(?:飞书|Feishu|Lark)$/iu, "feishu"],
	[/^QQ\s*(?:邮箱|Mail)$/iu, "qq-mail"],
	[/^QQ$/iu, "qq"],
];

export function brandOfQuoteSource(source: string): BrandId | undefined {
	// Only the app label is evidence. A conversation about an app is still a Yonder conversation.
	const labels = source.split(/[·|｜：:]/u).map((label) => label.trim());
	if (labels.some((label) => /^(?:小未|Yonder)(?:\s|$)/iu.test(label))) return;
	return SOURCE_BRANDS.find(([pattern]) => labels.some((label) => pattern.test(label)))?.[1];
}

/** The owner's own words, quoted inside the card: the brand's official icon, the line, who it was for. */
export function QuoteBlock({
	quote,
	entities,
	metadata,
	entryAt,
}: {
	entities?: MemoryEntry["entities"];
	entryAt?: string;
	quote: { text: string; source: string };
	metadata?: { fromOwner?: boolean | null; sourceUrl?: string; sender?: string; group?: boolean } | undefined;
}) {
	const { t, i18n } = useTranslation();
	const [opened, setOpened] = useState(false);
	const stamp =
		opened && entryAt
			? isDateOnly(entryAt)
				? memoryFormat.date(entryAt, i18n.language, true)
				: memoryFormat.time(entryAt, i18n.language)
			: "";
	const line = <EntityText entities={entities} text={quoteText(quote.text)} preferText />;
	const self = metadata?.fromOwner === true;
	const sender = self ? t("members.group.you") : typeof metadata?.sender === "string" ? metadata.sender : "";
	const brand = brandOfQuoteSource(quote.source);
	const named = brand ? BRANDS.find((item) => item.id === brand)?.name : undefined;
	const title = named ? (i18n.language.startsWith("zh") ? named.zh : named.en) : undefined;
	return (
		<figure
			className="tl-quote"
			data-direction={
				brand === "wechat" && !/朋友圈|Moments/iu.test(quote.source)
					? metadata?.fromOwner === true
						? "out"
						: metadata?.fromOwner === false
							? "in"
							: "unknown"
					: undefined
			}
		>
			{metadata?.fromOwner !== true && sender && !quote.source.includes(sender) ? (
				<figcaption className="tl-quote-source">
					<EntityText entities={entities} text={sender} />
				</figcaption>
			) : null}
			<blockquote className="tl-quote-text">
				<EntityText
					entities={entities}
					text={quoteText(quote.text)}
					preferText
					sourceUrl={metadata?.sourceUrl && /^https?:\/\//iu.test(metadata.sourceUrl) ? metadata.sourceUrl : undefined}
				/>
			</blockquote>
			<figcaption className="tl-quote-source">
				{brand ? <BrandIcon name={brand} size={16} {...(title ? { title } : {})} /> : null}
				<EntityText entities={entities} text={quote.source} />
				<button
					type="button"
					className="tl-quote-open"
					aria-haspopup="dialog"
					aria-label={t("memory.previewQuote", { source: quote.source })}
					onClick={() => setOpened(true)}
				>
					<ChevronRight aria-hidden size={14} />
				</button>
			</figcaption>
			{opened ? (
				<ChatDrawer
					title={quote.source || t("memory.sources")}
					brand={brand}
					lines={[
						{
							id: "quote",
							who: sender,
							self,
							text: line,
							at: stamp ? `${t("memory.timeline")} · ${stamp}` : "",
						},
					]}
					anchor="quote"
					onClose={() => setOpened(false)}
				/>
			) : null}
		</figure>
	);
}
