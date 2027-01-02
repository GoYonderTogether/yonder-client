import type { MemorySource } from "@yonder/protocol";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PersonLinkedText } from "../person-linked-text.tsx";
import { SourceTag, useSourceTagIdentity } from "../source-tag.tsx";
import { PersonLinkNavigationContext } from "./memory-entity-link.tsx";
import { ChatDrawer } from "./timeline/timeline-drawer.tsx";

type Message = Required<Pick<MemorySource, "reference" | "messageAt" | "messageExcerpt" | "messageDirection">>;

export function isWeChatMessage(source: MemorySource): source is MemorySource & Message {
	const { reference, messageAt, messageDirection, messageExcerpt } = source;
	return (
		source.kind === "source" &&
		source.origin === "wechat" &&
		source.target === null &&
		source.count === 1 &&
		!!reference &&
		/^wx_[0-9a-f]{24}$/u.test(reference.threadId) &&
		/^mev_[0-9A-HJKMNP-TV-Z]{26}$/u.test(reference.messageId) &&
		(messageDirection === "incoming" || messageDirection === "outgoing" || messageDirection === "unknown") &&
		typeof messageAt === "string" &&
		/(?:Z|[+-]\d{2}:\d{2})$/u.test(messageAt) &&
		Number.isFinite(Date.parse(messageAt)) &&
		typeof messageExcerpt === "string" &&
		!!messageExcerpt.trim()
	);
}

/** Compare what the reader sees, including messages from different threads and UTC offsets. */
function citationTime(source: Message, messages: Message[], language: string) {
	const options = { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
	const minute = new Intl.DateTimeFormat(language, options);
	let time = minute.format(Date.parse(source.messageAt));
	let matches = messages.filter(
		(item) => item.messageDirection === source.messageDirection && minute.format(Date.parse(item.messageAt)) === time,
	);
	if (matches.length < 2) return time;
	if (matches.every((item) => /T\d{2}:\d{2}:\d{2}/u.test(item.messageAt))) {
		const second = new Intl.DateTimeFormat(language, { ...options, second: "2-digit" });
		time = second.format(Date.parse(source.messageAt));
		matches = matches.filter((item) => second.format(Date.parse(item.messageAt)) === time);
	}
	// A tie uses citation order, never guessed fractions of a second or part of a private identifier.
	const index = matches.findIndex((item) => item.reference.messageId === source.reference.messageId);
	return matches.length > 1 && index >= 0 ? `${time} #${(index + 1).toLocaleString(language)}` : time;
}

/** Only the messages cited on this entry, never a link into the external app. */
export function WeChatMessageTag({ source, sources }: { source: MemorySource; sources: MemorySource[] }) {
	const { t, i18n } = useTranslation();
	const { label } = useSourceTagIdentity("wechat");
	const [selected, setSelected] = useState<string>();
	if (!isWeChatMessage(source)) return <SourceTag origin="wechat" label="" />;
	const { threadId, messageId } = source.reference;
	const sender = {
		incoming: t("memory.otherSender"),
		outgoing: t("members.group.you"),
		unknown: t("memory.unknownSender"),
	};
	const messages = [
		...new Map(sources.filter(isWeChatMessage).map((item) => [item.reference.messageId, item])).values(),
	];
	const time = citationTime(source, messages, i18n.language);
	const tag = (
		<SourceTag
			origin="wechat"
			label={`${sender[source.messageDirection]} · ${time}`}
			dialog
			onClick={() => setSelected(messageId)}
		/>
	);
	if (selected !== messageId) return tag;
	const stamp = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "medium" });
	const lines = messages
		.filter((item) => item.reference.threadId === threadId)
		.sort((a, b) => Date.parse(a.messageAt) - Date.parse(b.messageAt))
		.map((item) => ({
			id: item.reference.messageId,
			who: sender[item.messageDirection],
			self: item.messageDirection === "outgoing",
			text: <PersonLinkedText text={item.messageExcerpt} />,
			at: stamp.format(new Date(item.messageAt)),
		}));
	return (
		<>
			{tag}
			<PersonLinkNavigationContext.Provider value={{ onBeforeNavigate: () => setSelected(undefined) }}>
				<ChatDrawer
					title={`${label} · ${t("memory.citedMessages")}`}
					brand="wechat"
					lines={lines}
					anchor={messageId}
					onClose={() => setSelected(undefined)}
				/>
			</PersonLinkNavigationContext.Provider>
		</>
	);
}
