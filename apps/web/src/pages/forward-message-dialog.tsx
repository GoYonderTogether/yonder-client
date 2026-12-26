import { type ConversationGroupContext, classifyConversation } from "@yonder/chat-model";
import type { Conversation } from "@yonder/protocol";
import { Button, Checkbox, EmptyState, ListGroup, SearchInput } from "@yonder/ui-components";
import { chatCacheGeneration, useBot, useContacts, useConversations, useForwardMessage } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isPeopleConversation, PEOPLE_ENABLED } from "../app/conversation-path.ts";
import { useAppNotice } from "../features/shared/notice.tsx";
import { ConversationAvatar, conversationTitle } from "./conversation-presentation.tsx";

type ForwardPair = { conversation: Conversation; clientNonce: string; messageId: string };
type ForwardSource = { messageId: string; messageIds?: never } | { messageId?: never; messageIds: readonly string[] };

type ForwardProps = ForwardSource & {
	personId: string | undefined;
	onClose: () => void;
	onComplete?: (() => void) | undefined;
};

export function ForwardMessageDialog(props: ForwardProps) {
	return PEOPLE_ENABLED ? <PeopleForwardDialog {...props} /> : <ForwardDialog {...props} />;
}

function PeopleForwardDialog(props: ForwardProps) {
	const bot = useBot();
	const contacts = useContacts();
	return <ForwardDialog {...props} viewer={{ bot, contacts: contacts.data?.items, personId: props.personId }} />;
}

function ForwardDialog({
	messageId,
	messageIds,
	personId,
	onClose,
	onComplete,
	viewer,
}: ForwardProps & { viewer?: ConversationGroupContext }) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const notify = useAppNotice();
	const conversations = useConversations();
	const forward = useForwardMessage();
	const [query, setQuery] = useState("");
	const [selected, setSelected] = useState<string[]>([]);
	const [retry, setRetry] = useState<ForwardPair[]>([]);
	const [busy, setBusy] = useState(false);
	const sending = useRef(false);
	const ids = [...new Set(messageId === undefined ? messageIds : [messageId])];
	const eligible =
		conversations.data?.items.filter(
			(item) =>
				item.kind !== "system" &&
				!item.closedReason &&
				!item.hiddenFromMessages &&
				item.visit?.role !== "host" &&
				item.visit?.state !== "denied" &&
				(!viewer || (!item.visit && (isPeopleConversation(item) || classifyConversation(item, viewer) === "own-bot"))),
		) ?? [];
	const needle = query.trim().toLowerCase();
	const visible = retry.length
		? [...new Map(retry.map(({ conversation }) => [conversation.id, conversation])).values()]
		: eligible.filter((item) => conversationTitle(item, personId).toLowerCase().includes(needle));
	const chosen = eligible.filter(({ id }) => selected.includes(id));
	const unavailable = retry.some(({ conversation }) => !eligible.some((item) => item.id === conversation.id));
	const dismiss = () => {
		if (!sending.current) onClose();
	};

	async function submit() {
		if (sending.current || unavailable) return;
		const targets = retry.length
			? retry
			: chosen.flatMap((conversation) =>
					ids.map((messageId) => ({ conversation, messageId, clientNonce: crypto.randomUUID() })),
				);
		if (!targets.length) return;
		const generation = chatCacheGeneration();
		sending.current = true;
		setBusy(true);
		const failed: ForwardPair[] = [];
		const blocked = new Set<string>();
		for (const target of targets) {
			if (generation !== chatCacheGeneration()) break;
			const conversationId = target.conversation.id;
			// Retrying one failed message must not move it behind later messages in that conversation.
			if (blocked.has(conversationId)) {
				failed.push(target);
				continue;
			}
			try {
				await forward.mutateAsync({ messageId: target.messageId, conversationId, clientNonce: target.clientNonce });
			} catch {
				blocked.add(conversationId);
				failed.push(target);
			}
		}
		sending.current = false;
		setBusy(false);
		if (generation !== chatCacheGeneration()) return onClose();
		setRetry(failed);
		notify({
			key: `message-forward-${crypto.randomUUID()}`,
			text: t("chat.forwardResult", { success: targets.length - failed.length, failed: failed.length }),
			tone: failed.length ? "warning" : "info",
		});
		if (!failed.length) {
			onComplete?.();
			onClose();
		}
	}

	return (
		<Overlay
			open
			onClose={dismiss}
			title={ids.length > 1 ? t("chat.forwardBatchTitle", { count: ids.length }) : t("chat.forwardTitle")}
			mode={mode}
			size="landscape"
			closeLabel={t("app.close")}
			mobileBackLabel={t("app.back")}
			footer={
				<>
					<Button disabled={busy} onClick={dismiss}>
						{t("app.cancel")}
					</Button>
					<Button
						variant="primary"
						loading={busy}
						disabled={unavailable || !ids.length || (!chosen.length && !retry.length)}
						onClick={() => void submit()}
					>
						{t(retry.length ? "app.retry" : "chat.forward")}
					</Button>
				</>
			}
		>
			<div className="flex min-w-0 flex-col gap-[var(--spacing-4)] p-[var(--spacing-5)]">
				{!retry.length ? (
					<SearchInput
						value={query}
						aria-label={t("chat.forwardSearch")}
						placeholder={t("chat.forwardSearch")}
						onChange={(event) => setQuery(event.target.value)}
					/>
				) : null}
				{viewer && (retry.length ? visible : chosen).some(isPeopleConversation) ? (
					<p className="text-caption text-[var(--color-text-secondary)]">{t("people.forwardCopy")}</p>
				) : null}
				{unavailable ? (
					<p role="alert" className="text-caption text-[var(--color-danger)]">
						{t("friendRequests.chatUnavailable")}
					</p>
				) : null}
				{conversations.isLoading ? <p role="status">{t("app.loading")}</p> : null}
				{conversations.isError && !conversations.data ? (
					<Button variant="link" onClick={() => void conversations.refetch()}>
						{t("app.retry")}
					</Button>
				) : null}
				{conversations.isSuccess && !visible.length ? (
					<EmptyState variant="inline" title={t(eligible.length ? "people.noMatch" : "chat.forwardEmpty")} />
				) : null}
				{visible.length ? (
					<ListGroup>
						{visible.map((item) => (
							<li
								key={item.id}
								className="border-b border-dashed border-[var(--color-border)] last:border-b-0 hover:bg-[var(--color-bg-hover)]"
							>
								<Checkbox
									checked={retry.length > 0 || selected.includes(item.id)}
									disabled={busy || retry.length > 0}
									onChange={(event) =>
										setSelected(event.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id))
									}
									className="flex w-full items-center gap-[var(--spacing-3)] px-[var(--spacing-3)] py-[var(--spacing-2)] [&>span:last-child]:min-w-0"
								>
									<span className="flex min-w-0 items-center gap-[var(--spacing-3)]">
										<ConversationAvatar conversation={item} personId={personId} />
										<span className="truncate text-body text-[var(--color-text-primary)]">
											{conversationTitle(item, personId)}
										</span>
									</span>
								</Checkbox>
							</li>
						))}
					</ListGroup>
				) : null}
			</div>
		</Overlay>
	);
}
