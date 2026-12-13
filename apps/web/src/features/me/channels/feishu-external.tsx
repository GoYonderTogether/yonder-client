import { MessageRun } from "@yonder/chat-presentation";
import type { ChannelConversationAction, ExternalChannelConversation } from "@yonder/protocol";
import {
	Avatar,
	Button,
	ConversationList,
	ConversationRow,
	cn,
	EmptyState,
	IconButton,
	Menu,
	SearchInput,
} from "@yonder/ui-components";
import { useChannelConversations, useChannelMessages, useChannels } from "@yonder/ui-data";
import { PageFrame, useOptionalSidePanel } from "@yonder/ui-shell";
import { Ellipsis, Users } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StaticMessageBubble } from "../../../pages/static-message-bubble.tsx";
import { ChannelLoadFailure, findBotChannel } from "./channel-directory.tsx";

type Props = {
	botId: string;
	chatId?: string | undefined;
	onOpen?: (id: string) => void;
};

export function FeishuExternalConversations(props: Props) {
	const { t } = useTranslation();
	const channels = useChannels();
	const connection = findBotChannel(channels.data?.items, props.botId, "feishu");
	const frame = (body: ReactNode, title = t("channels.externalConversations")) =>
		props.onOpen ? <PageFrame title={<h1 className="truncate">{title}</h1>}>{body}</PageFrame> : body;
	if (channels.isPending) return frame(<p role="status">{t("app.loading")}</p>);
	if (channels.isError && !channels.data) return frame(<ChannelLoadFailure onRetry={() => void channels.refetch()} />);
	return connection ? (
		<ExternalConversationList key={connection.id} connectionId={connection.id} frame={frame} {...props} />
	) : (
		frame(<p className="text-caption text-[var(--color-text-secondary)]">{t("channels.disconnected")}</p>)
	);
}

function ExternalConversationList({
	connectionId,
	botId,
	chatId,
	onOpen,
	frame,
}: Props & {
	connectionId: string;
	frame: (body: ReactNode, title?: string) => ReactNode;
}) {
	const { t, i18n } = useTranslation();
	const { list, change } = useChannelConversations(connectionId);
	const side = useOptionalSidePanel();
	const [search, setSearch] = useState("");
	if (list.isPending) return frame(<p role="status">{t("app.loading")}</p>);
	if (list.isError && !list.data) return frame(<ChannelLoadFailure onRetry={() => void list.refetch()} />);
	const items = list.data?.items ?? [];
	const title = (item: ExternalChannelConversation) =>
		item.title?.trim() || `${t(`channels.chat_${item.kind}`)} · ${item.id.slice(-6)}`;
	if (chatId) {
		const item = items.find((item) => item.id === chatId);
		if (!item) return frame(<EmptyState variant="inline" title={t("channels.noMatches")} />);
		const actions: { id: ChannelConversationAction; label: string }[] = [];
		if (item.state === "pending")
			actions.push(
				{ id: "temporary", label: t("channels.approveTemporary") },
				{ id: "allow", label: t("channels.approveOpen") },
			);
		actions.push(
			item.state === "closed"
				? { id: "reset", label: t("channels.resetChat") }
				: { id: "close", label: t(item.state === "pending" ? "channels.rejectChat" : "channels.closeChat") },
		);
		return frame(
			<>
				<div className="flex items-center gap-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
					<span className="me-auto">
						{t(`channels.chat_${item.kind}`)} · {t("channels.readOnly")}
					</span>
					{item.state !== "open" && <span>{t(`channels.chat_${item.state}`)}</span>}
					<Menu
						label={t("channels.manage")}
						items={actions}
						onSelect={(id) => {
							const action = actions.find((action) => action.id === id);
							if (action) change.mutate({ id: item.id, action: action.id });
						}}
						trigger={(props) => (
							<IconButton {...props} aria-label={t("channels.manage")} disabled={change.isPending} size="sm">
								<Ellipsis />
							</IconButton>
						)}
					/>
				</div>
				{change.isError && <p role="alert">{t("channels.failed")}</p>}
				<ExternalTranscript key={item.id} chat={item} />
			</>,
			title(item),
		);
	}
	if (!items.length) return frame(<EmptyState variant="inline" title={t("channels.noConversations")} />);
	const term = search.trim().toLocaleLowerCase();
	const matches = items.filter((item) =>
		[title(item), t(`channels.chat_${item.kind}`), item.lastMessage].some((value) =>
			value?.toLocaleLowerCase().includes(term),
		),
	);
	const today = new Date();
	const time = new Intl.DateTimeFormat(i18n.resolvedLanguage, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
	const date = new Intl.DateTimeFormat(i18n.resolvedLanguage, { month: "short", day: "numeric" });
	return frame(
		<div className="flex min-w-0 flex-col gap-[var(--spacing-3)]">
			<SearchInput
				placeholder={t("channels.searchChats")}
				value={search}
				onChange={(event) => setSearch(event.target.value)}
			/>
			{!matches.length ? (
				<EmptyState variant="inline" title={t("channels.noMatches")} />
			) : (
				<ConversationList fullWidth label={t("channels.externalConversations")}>
					{matches.map((item) => {
						const at = new Date(item.lastMessageAt);
						const name = title(item);
						const group = item.kind === "group";
						return (
							<ConversationRow
								key={item.id}
								leading={<Avatar size={40} name={name} src={item.avatarUrl} />}
								title={
									<span className="flex items-center gap-[var(--spacing-1)]">
										<span className="truncate">{name}</span>
										{group && (
											<Users
												className="size-[var(--icon-sm)] shrink-0 text-[var(--color-text-tertiary)]"
												aria-label={t("channels.chat_group")}
											/>
										)}
									</span>
								}
								preview={item.lastMessage || t(`channels.chat_${item.kind}`)}
								meta={
									<time dateTime={item.lastMessageAt}>
										{(at.toDateString() === today.toDateString() ? time : date).format(at)}
									</time>
								}
								badge={
									item.state === "pending" ? (
										<span className="text-micro">{t("channels.chat_pending")}</span>
									) : undefined
								}
								onClick={() =>
									onOpen
										? onOpen(item.id)
										: side?.push({
												key: `feishu:${connectionId}:${item.id}`,
												title: name,
												content: (
													<div className="flex flex-col p-[var(--spacing-4)]">
														<FeishuExternalConversations botId={botId} chatId={item.id} />
													</div>
												),
											})
								}
							/>
						);
					})}
				</ConversationList>
			)}
		</div>,
	);
}

function ExternalTranscript({ chat }: { chat: ExternalChannelConversation }) {
	const { t, i18n } = useTranslation();
	const messages = useChannelMessages(chat.id);
	const date = new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: "short", timeStyle: "short" });
	const items = messages.data?.pages.toReversed().flatMap((page) => page.items);
	const end = useRef<HTMLDivElement>(null);
	const loaded = Boolean(items?.length);
	useLayoutEffect(() => {
		if (loaded) end.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [loaded]);
	return (
		<section aria-label={t("channels.readOnly")} className="flex min-w-0 flex-col gap-[var(--spacing-4)]">
			{messages.hasNextPage && (
				<Button
					className="self-center"
					variant="link"
					size="sm"
					loading={messages.isFetchingNextPage}
					onClick={() => void messages.fetchNextPage()}
				>
					{t("channels.olderMessages")}
				</Button>
			)}
			{messages.isPending && <p role="status">{t("app.loading")}</p>}
			{messages.isError && <ChannelLoadFailure onRetry={() => void messages.refetch()} />}
			{messages.isSuccess && !items?.length && <EmptyState variant="inline" title={t("channels.noMessages")} />}
			{items?.map((item) => {
				const bot = item.sender === "bot";
				const speaker = bot
					? t("channels.botSpeaker")
					: item.name?.trim() || (chat.kind === "direct" && chat.title) || t("channels.externalSpeaker");
				return (
					<article key={item.id}>
						<MessageRun
							as="div"
							self={bot}
							avatar={
								<Avatar
									name={speaker}
									kind={bot ? "bot" : "person"}
									src={!bot && chat.kind === "direct" ? chat.avatarUrl : null}
								/>
							}
						>
							<div className={cn("flex min-w-0 flex-col gap-[var(--spacing-1)]", bot ? "items-end" : "items-start")}>
								<header className="flex max-w-full items-baseline gap-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
									<span className="truncate">{speaker}</span>
									<time className="shrink-0" dateTime={item.createdAt}>
										{date.format(new Date(item.createdAt))}
									</time>
								</header>
								<StaticMessageBubble self={bot}>
									<p className="message-content whitespace-pre-wrap [overflow-wrap:anywhere]">{item.text}</p>
								</StaticMessageBubble>
								{bot && (
									<span
										className={cn(
											"text-micro",
											item.delivery === "failed" ? "text-[var(--color-danger)]" : "text-[var(--color-text-tertiary)]",
										)}
									>
										{t(`channels.delivery_${item.delivery ?? "unknown"}`)}
									</span>
								)}
							</div>
						</MessageRun>
					</article>
				);
			})}
			<div ref={end} />
		</section>
	);
}
