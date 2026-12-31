import type { Conversation, Message } from "@yonder/protocol";
import { Button, cn, Listbox, MENU_ITEM } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { FileText, Image, Link2 } from "lucide-react";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ConversationNotificationSettings } from "../app/conversation-notification-settings.tsx";
import { allCategories, indexConversation, type SearchKind, searchConversation } from "./conversation-search-index.ts";
import { AttachmentSearchIcon, attachmentSearchDetail } from "./conversation-search-media.tsx";
import { highlightLabel, SearchMessageResult } from "./search-message-result.tsx";
import { SearchDialog, SearchPanel } from "./search-surface.tsx";

export type SearchReturn = {
	conversationId: string;
	query: string;
	kind: SearchKind;
	sender: string;
	top: number;
};
export type HistoryProps = {
	resume?: RefObject<SearchReturn | null>;
	conversation: Conversation;
	messages: readonly Message[];
	onJump: (id: string, keyboard?: boolean) => void;
	loadEarlier: (() => void) | undefined;
	pageCount: number;
	loading: boolean;
	failed: boolean;
};
const glyph = { messages: null, file: FileText, links: Link2, image: Image, minutes: null, history: null };

export function ConversationSearch({ close, ...history }: HistoryProps & { close: () => void }) {
	const { t } = useTranslation();
	return (
		<SearchDialog
			label={t("messages.searchHistory")}
			onDismiss={(after) => {
				if (!after && history.resume) history.resume.current = null;
				close();
				after?.();
			}}
		>
			{({ close, choose }) => (
				<ConversationActions
					{...history}
					close={close}
					onJump={(id, keyboard) => choose(() => history.onJump(id, keyboard))}
				/>
			)}
		</SearchDialog>
	);
}

// A sparse filter may need several pages before the sentinel scrolls out of view.
function SearchMore({ load }: { load: () => void }) {
	const sentinel = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const target = sentinel.current;
		if (!target) return;
		const observer = new IntersectionObserver(([entry]) => {
			if (!entry?.isIntersecting || !target.isConnected) return;
			observer.disconnect();
			load();
		});
		// Ignore transient queries as the user types.
		const timer = window.setTimeout(() => observer.observe(target), 150);
		return () => {
			window.clearTimeout(timer);
			observer.disconnect();
		};
	}, [load]);
	return <div ref={sentinel} aria-hidden className="h-px" />;
}

export function ConversationActions({
	conversation,
	messages,
	loadEarlier,
	pageCount,
	loading,
	failed,
	onJump,
	resume,
	close,
	compact = false,
}: HistoryProps & { close?: () => void; compact?: boolean }) {
	const { t, i18n } = useTranslation();
	const hasFilterBar = Boolean(close);
	const [previous] = useState(() => (resume?.current?.conversationId === conversation.id ? resume.current : null));
	const list = useRef<HTMLDivElement>(null);
	const [query, setQuery] = useState(previous?.query ?? "");
	const [kind, setKind] = useState<SearchKind>(previous?.kind ?? "all");
	const [sender, setSender] = useState(previous?.sender ?? "");
	const jump = (id: string, keyboard: boolean) => {
		if (resume)
			resume.current = { conversationId: conversation.id, query, kind, sender, top: list.current?.scrollTop ?? 0 };
		onJump(id, keyboard);
	};
	const [autoBasePage, setAutoBasePage] = useState(pageCount);
	const filterKey = `${kind}\0${query}\0${sender}`;
	const prevFilterKey = useRef(filterKey);
	if (prevFilterKey.current !== filterKey) {
		prevFilterKey.current = filterKey;
		setAutoBasePage(pageCount);
	}
	const autoPagesUsed = pageCount - autoBasePage;
	const MAX_AUTO_PAGES = 2;
	const members = conversation.members.map((m) => ({ value: m.memberId, label: m.displayName }));
	const search = query.trim().toLowerCase();
	const show = !!search || (kind !== "messages" && kind !== "all");
	useEffect(() => {
		if (compact && resume) resume.current = null;
	}, [compact, resume]);
	const indexed = useMemo(() => (show ? indexConversation(messages, kind) : []), [show, messages, kind]);
	const results = searchConversation(indexed, query, sender).map(
		({ message, category, text, attachment, doc }, index) => {
			const author = members.find((m) => m.value === message.senderId)?.label;
			const minutes = message.sharedMinutes;
			const title =
				category === "minutes" && minutes
					? t("chat.sharedMinutes", { title: minutes.title })
					: category === "history"
						? t("chat.forwardedHistory", { count: message.forwardedMessages?.length ?? 0 })
						: "";
			const source =
				category === "minutes" && minutes
					? t("messages.recordedBy", {
							name: minutes.authorName,
							date: new Date(minutes.startedAt).toLocaleDateString(i18n.language, { month: "numeric", day: "numeric" }),
						})
					: "";
			const attribution = [
				source && minutes?.authorName === author ? undefined : author,
				message.delegatedByBot && t("messages.delegated"),
				source,
			]
				.filter(Boolean)
				.join(" · ");
			const linkUrl = category === "links" ? text : undefined;
			const fileDetail =
				attachment &&
				(hasFilterBar
					? attachmentSearchDetail(attachment)
					: [attachment.mimeType, `${Math.ceil(attachment.size / 1024)} KB`].join(" · "));
			return {
				id: message.id,
				key: `${message.id}-${category}-${index}`,
				title,
				attribution,
				Icon: glyph[category],
				attachment,
				linkUrl,
				createdAt: message.createdAt,
				doc,
				detail:
					linkUrl && hasFilterBar
						? t("messages.searchTypes.links")
						: fileDetail
							? [attribution, fileDetail].filter(Boolean).join(" · ")
							: "",
				excerpt: text,
			};
		},
	);
	return (
		<SearchPanel
			searchFirst={compact && !!close}
			label={t("messages.searchHistory")}
			compact={compact}
			close={close}
			query={query}
			onQuery={setQuery}
			placeholder={close ? t(`messages.searchHint.${kind}`) : t("messages.searchHistory")}
			options={allCategories.map((id) => ({ id, label: t(`messages.searchTypes.${id}`) }))}
			selected={kind}
			onSelect={setKind}
			list={list}
			previousTop={previous?.top}
			listKey={JSON.stringify([kind, query, sender])}
			show={show}
			beforeList={
				!close &&
				!show &&
				!conversation.closedReason && <ConversationNotificationSettings conversation={conversation} compact />
			}
		>
			{show && (
				<>
					<div className="flex items-center justify-between px-[var(--spacing-2)]">
						{close && (
							<Listbox
								className="max-w-[44%]"
								triggerClassName="min-h-[var(--control-md)]"
								label={t("messages.searchSender")}
								value={sender}
								onChange={setSender}
								options={[{ value: "", label: t("messages.anySender") }, ...members]}
							/>
						)}
						<p role="status" className="text-caption text-[var(--color-text-secondary)]">
							{t(loadEarlier ? "messages.loadedMatchesPartial" : "messages.loadedMatches", {
								count: results.length,
							})}
						</p>
					</div>
					{results.map(({ id, key, createdAt, excerpt, detail, Icon, attachment, linkUrl, doc, title, attribution }) =>
						doc ? (
							<SearchMessageResult
								key={key + search}
								doc={doc}
								title={title}
								attribution={attribution}
								query={query.trim()}
								createdAt={createdAt}
								locale={i18n.language}
								jump={(event) => jump(id, event.detail === 0)}
							/>
						) : (
							<button
								key={key}
								type="button"
								onClick={(event) => jump(id, event.detail === 0)}
								className={cn(MENU_ITEM, "px-[var(--spacing-2)] py-[var(--spacing-3)]")}
							>
								{hasFilterBar && attachment ? (
									<AttachmentSearchIcon file={attachment} />
								) : (
									Icon && <Icon className="shrink-0 text-[var(--color-accent)]" size={ICON_SIZE.lg} aria-hidden />
								)}
								<span className="min-w-0 flex-1">
									<span
										className="line-clamp-2 wrap-anywhere"
										title={linkUrl ?? (hasFilterBar ? attachment?.name : undefined)}
									>
										{highlightLabel(excerpt, query.trim())}
									</span>
									{detail && (
										<span className="block truncate text-caption text-[var(--color-text-secondary)]">{detail}</span>
									)}
								</span>
								<time dateTime={createdAt} className="shrink-0 text-caption text-[var(--color-text-secondary)]">
									{new Date(createdAt).toLocaleDateString(i18n.language, { month: "numeric", day: "numeric" })}
								</time>
							</button>
						),
					)}
					{loadEarlier &&
						(loading ? (
							<p className="text-center text-caption text-[var(--color-text-secondary)]">{t("chat.loadingEarlier")}</p>
						) : failed ? (
							<Button variant="link" size="sm" onClick={loadEarlier}>
								{t("chat.retryEarlier")}
							</Button>
						) : autoPagesUsed >= MAX_AUTO_PAGES ? (
							<div className="flex justify-center py-[var(--spacing-2)]">
								<Button
									variant="secondary"
									size="sm"
									onClick={() => {
										setAutoBasePage(pageCount);
										loadEarlier();
									}}
								>
									{t("messages.searchContinueEarlier")}
								</Button>
							</div>
						) : (
							<SearchMore key={pageCount} load={loadEarlier} />
						))}
				</>
			)}
		</SearchPanel>
	);
}
