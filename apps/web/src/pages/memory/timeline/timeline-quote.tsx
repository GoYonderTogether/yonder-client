import { BRANDS, type BrandId } from "@yonder/protocol";
import { BrandIcon } from "@yonder/ui-components";
import { useTranslation } from "react-i18next";
import { EntityText } from "../memory-entity-link.tsx";

/**
 * The brand a quote came from (§4.1 原话). The source line says who it was said to ("你发给爸爸",
 * "你的朋友圈"), so only the app it was said in can be read from it. Anything not recognised keeps
 * plain text and draws no icon — a brand is never guessed.
 */
const SOURCE_BRANDS: readonly [RegExp, BrandId][] = [
	[/微信|朋友圈|WeChat|Moments/iu, "wechat"],
	[/语音备忘录|Voice Memos/iu, "apple-voice-memos"],
	[/信息|iMessage|Messages/iu, "apple-messages"],
	[/飞书|Feishu|Lark/iu, "feishu"],
	[/QQ/iu, "qq"],
];

export function brandOfQuoteSource(source: string): BrandId | undefined {
	return SOURCE_BRANDS.find(([pattern]) => pattern.test(source))?.[1];
}

/** The owner's own words, quoted inside the card: the brand's official icon, the line, who it was for. */
export function QuoteBlock({
	quote,
	metadata,
}: {
	quote: { text: string; source: string };
	metadata?: { fromOwner?: boolean | null; sourceUrl?: string; sender?: string; group?: boolean } | undefined;
}) {
	const { i18n } = useTranslation();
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
			{metadata?.group && metadata.fromOwner === false && metadata.sender ? (
				<figcaption className="tl-quote-source">
					<EntityText text={metadata.sender} />
				</figcaption>
			) : null}
			<blockquote className="tl-quote-text">
				{metadata?.sourceUrl ? (
					<a href={metadata.sourceUrl} referrerPolicy="no-referrer" rel="noreferrer">
						<EntityText text={quote.text} />
					</a>
				) : (
					<EntityText text={quote.text} />
				)}
			</blockquote>
			<figcaption className="tl-quote-source">
				{brand ? <BrandIcon name={brand} size={16} {...(title ? { title } : {})} /> : null}
				<EntityText text={quote.source} />
			</figcaption>
		</figure>
	);
}
