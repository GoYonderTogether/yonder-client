import type { MemorySource } from "@yonder/protocol";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SourceTag, useSourceTagIdentity } from "../source-tag.tsx";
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
	const time = new Intl.DateTimeFormat(i18n.language, {
		month: "numeric",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
	}).format(new Date(source.messageAt));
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
	const lines = sources
		.filter(isWeChatMessage)
		.filter((item) => item.reference.threadId === threadId)
		.sort((a, b) => Date.parse(a.messageAt) - Date.parse(b.messageAt))
		.map((item) => ({
			id: item.reference.messageId,
			who: sender[item.messageDirection],
			self: item.messageDirection === "outgoing",
			text: item.messageExcerpt,
			at: stamp.format(new Date(item.messageAt)),
		}));
	return (
		<>
			{tag}
			<ChatDrawer
				title={`${label} · ${t("memory.citedMessages")}`}
				brand="wechat"
				lines={lines}
				anchor={messageId}
				onClose={() => setSelected(undefined)}
			/>
		</>
	);
}
