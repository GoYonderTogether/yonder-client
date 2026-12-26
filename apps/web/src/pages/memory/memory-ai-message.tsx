import type { MemorySource } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { copyText } from "../../lib/clipboard.ts";
import { sourceTarget } from "../../lib/source-target.ts";
import { SourceTag, sourceApps, useSourceTagIdentity } from "../source-tag.tsx";
import { memoryFormat } from "./memory-format.ts";
import { ChatDrawer } from "./timeline/timeline-drawer.tsx";

type AIMessage = MemorySource & { origin: keyof typeof sourceApps };

export function isAIMessage(source: MemorySource): source is AIMessage {
	return source.kind === "source" && !!source.origin && Object.hasOwn(sourceApps, source.origin);
}

const validId = (id: string) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,160}$/u.test(id);

/** The imported excerpt is available locally, even if the app has no supported link scheme. */
export function AIMessageTag({ source }: { source: AIMessage }) {
	const { t, i18n } = useTranslation();
	const [opened, setOpened] = useState(false);
	const { origin, messageAt, messageExcerpt, reference } = source;
	const { icon, label } = useSourceTagIdentity(origin);
	const detail = source.title.trim();
	const title = detail === label || detail === reference?.threadId || detail === reference?.messageId ? "" : detail;
	const time = messageAt && Number.isFinite(Date.parse(messageAt)) ? memoryFormat.time(messageAt, i18n.language) : "";
	if (
		!reference ||
		!validId(reference.threadId) ||
		!validId(reference.messageId) ||
		!messageAt ||
		!time ||
		!messageExcerpt?.trim()
	)
		return <SourceTag origin={origin} label={title} />;
	return (
		<>
			<SourceTag origin={origin} label={title ? `${title} · ${time}` : time} dialog onClick={() => setOpened(true)} />
			{opened ? (
				<ChatDrawer
					title={title ? `${label} · ${title}` : label}
					icon={icon}
					lines={[
						{
							id: "message",
							who: t("members.group.you"),
							self: true,
							text: messageExcerpt,
							at: new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "medium" }).format(
								new Date(messageAt),
							),
						},
					]}
					anchor="message"
					footer={<MessageActions origin={origin} reference={reference} />}
					onClose={() => setOpened(false)}
				/>
			) : null}
		</>
	);
}

function MessageActions({
	origin,
	reference,
}: {
	origin: AIMessage["origin"];
	reference: NonNullable<AIMessage["reference"]>;
}) {
	const { t } = useTranslation();
	const [copied, setCopied] = useState<boolean>();
	const thread = origin === "codex" ? sourceTarget(`codex://threads/${reference.threadId}`) : null;
	return (
		<>
			<Button size="sm" onClick={() => void copyText(reference.messageId, { fallback: true }).then(setCopied)}>
				{copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
				<span aria-live="polite">{t(copied ? "app.copied" : "memory.copyMessageId")}</span>
			</Button>
			{copied === false ? (
				<span role="alert" className="text-caption text-[var(--color-danger)]">
					{t("landing.copyFailed")}
				</span>
			) : null}
			{thread ? <SourceTag origin={thread.origin} label={t("memory.openInFullChat")} href={thread.href} /> : null}
		</>
	);
}
