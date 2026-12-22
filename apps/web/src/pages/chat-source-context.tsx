import { MessageRun, MessageTime } from "@yonder/chat-presentation";
import { Avatar, Button, ChatGlyph, Spinner } from "@yonder/ui-components";
import { useBot, useContacts, useConversations, useMessages, usePerson } from "@yonder/ui-data";
import { resolveLocale } from "@yonder/ui-i18n";
import { Overlay, SidePageActions, type SidePanelControls } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ArrowUpRight } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { conversationTitle } from "./conversation-presentation.tsx";
import { MessageContent } from "./message-content.tsx";
import { StaticMessageBubble } from "./static-message-bubble.tsx";

export interface ChatSourceRequest {
	conversationId: string;
	messageId?: string | undefined;
	openFullChat: () => void;
}

/** Pushes a read-only chat context onto the active side tab, or opens a right split pane when none is active. */
export function openChatSourcePanel(side: SidePanelControls, request: ChatSourceRequest, title: string): void {
	const key = `chat-source:${request.conversationId}${request.messageId ? `:${request.messageId}` : ""}`;
	side.push({
		key,
		title,
		icon: <ChatGlyph size={ICON_SIZE.sm} aria-hidden="true" />,
		content: (
			<ChatSourceContext
				conversationId={request.conversationId}
				messageId={request.messageId}
				onOpenFullChat={request.openFullChat}
				showTitleAction
			/>
		),
	});
}

function useChatSourceTitle(conversationId: string | undefined): string {
	const { t } = useTranslation();
	const person = usePerson();
	const conversations = useConversations();
	const conversation = conversationId
		? conversations.data?.items.find((item) => item.id === conversationId)
		: undefined;
	return (conversation ? conversationTitle(conversation, person?.id) : "") || t("memory.chatSourceTitle");
}

/** Mobile bottom sheet that previews the cited message in context without switching tabs or losing timeline scroll. */
export function ChatSourceSheet({ request, onClose }: { request: ChatSourceRequest | null; onClose: () => void }) {
	const { t } = useTranslation();
	const title = useChatSourceTitle(request?.conversationId);
	const openFull = () => {
		if (!request) return;
		const go = request.openFullChat;
		onClose();
		go();
	};
	return (
		<Overlay
			open={Boolean(request)}
			onClose={onClose}
			mode="mobile"
			mobilePresentation="large-sheet"
			title={title}
			closeLabel={t("app.close")}
			footer={
				request ? (
					<Button variant="secondary" onClick={openFull}>
						<span>{t("memory.continueInChat")}</span>
						<ArrowUpRight size={ICON_SIZE.sm} aria-hidden="true" />
					</Button>
				) : null
			}
		>
			{request ? (
				<ChatSourceContext
					conversationId={request.conversationId}
					messageId={request.messageId}
					onOpenFullChat={openFull}
					showTitleAction={false}
				/>
			) : null}
		</Overlay>
	);
}

/** Read-only conversation context centered and highlighted on the cited message. */
export function ChatSourceContext({
	conversationId,
	messageId,
	onOpenFullChat,
	showTitleAction = true,
}: {
	conversationId: string;
	messageId?: string | undefined;
	onOpenFullChat: () => void;
	showTitleAction?: boolean;
}) {
	const { t, i18n } = useTranslation();
	const locale = resolveLocale(i18n.resolvedLanguage ?? i18n.language);
	const person = usePerson();
	const bot = useBot();
	const contacts = useContacts().data?.items;
	const conversations = useConversations();
	const conversation = conversations.data?.items.find((item) => item.id === conversationId);
	const messages = useMessages(conversationId, false);
	const { fetchNextPage, hasNextPage, isFetching, isFetchNextPageError, isError, isLoading, data } = messages;

	const items = useMemo(
		() =>
			data?.pages
				.flatMap((page) => page.items)
				.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)) ?? [],
		[data],
	);

	const found = Boolean(messageId && items.some((item) => item.id === messageId));
	const locating = Boolean(
		messageId && !found && (hasNextPage || isLoading || isFetching) && !isFetchNextPageError && !isError,
	);
	const missing = Boolean(
		messageId && !found && !isLoading && !isFetching && !hasNextPage && !isFetchNextPageError && !isError,
	);

	useEffect(() => {
		if (!messageId || !data || found || isFetching || !hasNextPage || isFetchNextPageError) return;
		void fetchNextPage({ cancelRefetch: false });
	}, [data, fetchNextPage, found, hasNextPage, isFetchNextPageError, isFetching, messageId]);

	const listRef = useRef<HTMLOListElement>(null);
	const [highlightedId, setHighlightedId] = useState<string | null>(null);
	const scrolledFor = useRef<string | undefined>(undefined);

	useLayoutEffect(() => {
		if (!messageId) {
			scrolledFor.current = undefined;
			setHighlightedId(null);
			return;
		}
		if (scrolledFor.current === `${conversationId}:${messageId}`) return;
		if (!found) return;
		const target = listRef.current?.querySelector<HTMLElement>(`[data-source-message-id="${CSS.escape(messageId)}"]`);
		if (!target) return;
		const scroller = target.closest<HTMLElement>("[data-overlay-body], [data-frame-scroll]");
		if (scroller && scroller.clientHeight > 0) {
			const row = target.getBoundingClientRect();
			const viewport = scroller.getBoundingClientRect();
			scroller.scrollTop += row.top - viewport.top - (scroller.clientHeight - row.height) / 2;
		} else {
			target.scrollIntoView?.({ block: "center" });
		}
		scrolledFor.current = `${conversationId}:${messageId}`;
		setHighlightedId(messageId);
	}, [conversationId, found, messageId]);

	const resolveSender = (senderId: string) => {
		const member = conversation?.members.find((entry) => entry.memberId === senderId);
		if (member) return { name: member.displayName, avatarUrl: member.avatarUrl ?? undefined };
		if (senderId === person?.id) return { name: person.displayName, avatarUrl: person.avatarUrl ?? undefined };
		if (senderId === bot?.id) return { name: bot.displayName, avatarUrl: bot.avatarUrl ?? undefined };
		const contact = contacts?.find((entry) => entry.id === senderId);
		if (contact) return { name: contact.displayName, avatarUrl: contact.avatarUrl ?? undefined };
		return { name: t("chat.unknownSender"), avatarUrl: undefined };
	};

	const renderBody = (message: (typeof items)[number], self: boolean) => {
		if (message.recalled) {
			return <span className="text-caption italic text-[var(--color-text-tertiary)]">{t("chat.quoteRecalled")}</span>;
		}
		if (message.body?.trim()) {
			return <MessageContent body={message.body} fromPerson={self} enableReferences={false} />;
		}
		if (message.voice) {
			return <span className="text-caption text-[var(--color-text-secondary)]">{t("chat.voiceMessage")}</span>;
		}
		if (message.attachments.length) {
			return (
				<span className="text-caption text-[var(--color-text-secondary)]">
					{message.attachments.map((file) => file.name).join("、")}
				</span>
			);
		}
		if (message.meeting) {
			return (
				<span className="text-caption text-[var(--color-text-secondary)]">
					{message.meeting.title || t("meetingRecorder.defaultTitle")}
				</span>
			);
		}
		return null;
	};

	return (
		<div className="flex min-h-0 flex-1 flex-col gap-[var(--spacing-3)] px-[var(--spacing-4)] py-[var(--spacing-3)]">
			{showTitleAction ? (
				<SidePageActions placement="title">
					<Button size="sm" variant="link" onClick={onOpenFullChat} className="shrink-0">
						<span>{t("memory.openInFullChat")}</span>
						<ArrowUpRight size={ICON_SIZE.sm} aria-hidden="true" />
					</Button>
				</SidePageActions>
			) : null}

			{missing ? (
				<p
					role="status"
					className="rounded-[var(--radius-control)] bg-[var(--color-bg-subtle)] px-[var(--spacing-3)] py-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]"
				>
					{t("chat.quoteUnavailable")}
				</p>
			) : null}

			{locating ? (
				<div role="status" className="flex items-center justify-center gap-[var(--spacing-2)] py-[var(--spacing-2)]">
					<Spinner size="sm" label={t("memory.locatingMessage")} />
					<span className="text-caption text-[var(--color-text-secondary)]">{t("memory.locatingMessage")}</span>
				</div>
			) : isError || isFetchNextPageError ? (
				<div role="alert" className="flex items-center justify-center gap-[var(--spacing-2)] py-[var(--spacing-2)]">
					<span className="text-caption text-[var(--color-text-secondary)]">
						{t(isFetchNextPageError ? "chat.quoteLoadFailed" : "app.loadFailed")}
					</span>
					<Button
						size="sm"
						variant="link"
						onClick={() => void (isFetchNextPageError ? fetchNextPage({ cancelRefetch: false }) : messages.refetch())}
					>
						{t("app.retry")}
					</Button>
				</div>
			) : hasNextPage ? (
				<div className="flex justify-center">
					<Button size="sm" variant="link" onClick={() => void fetchNextPage({ cancelRefetch: false })}>
						{t("memory.loadEarlierContext")}
					</Button>
				</div>
			) : null}

			{isLoading && !items.length ? (
				<div role="status" className="flex flex-1 items-center justify-center py-[var(--spacing-6)]">
					<Spinner size="sm" label={t("chat.loadingHistory")} />
				</div>
			) : (
				<ol ref={listRef} className="flex flex-col gap-[var(--spacing-3)]">
					{items.map((message) => {
						const self = Boolean(person && message.senderId === person.id);
						const content = renderBody(message, self);
						if (!content && message.id !== messageId) return null;
						const sender = resolveSender(message.senderId);
						const highlighted = highlightedId === message.id;
						return (
							<li
								key={message.id}
								data-source-message-id={message.id}
								data-message-highlighted={highlighted ? "" : undefined}
								aria-current={highlighted ? "true" : undefined}
								className={
									highlighted
										? "rounded-[var(--radius-card)] p-[var(--spacing-1)] outline outline-offset-[var(--spacing-1)] outline-[var(--color-accent)]"
										: undefined
								}
							>
								<MessageRun
									as="div"
									self={self}
									avatar={self ? undefined : <Avatar name={sender.name} src={sender.avatarUrl} size={28} />}
									sender={
										<div className="flex items-baseline gap-[var(--spacing-2)] text-caption text-[var(--color-text-tertiary)]">
											<span>{sender.name}</span>
											<MessageTime
												at={new Date(message.createdAt)}
												locale={locale}
												atStart={false}
												render={(text) => <time dateTime={message.createdAt}>{text}</time>}
											/>
										</div>
									}
								>
									<StaticMessageBubble self={self}>
										{content ?? (
											<span className="text-caption text-[var(--color-text-secondary)]">
												{t("chat.quoteUnavailable")}
											</span>
										)}
									</StaticMessageBubble>
								</MessageRun>
							</li>
						);
					})}
				</ol>
			)}
		</div>
	);
}
