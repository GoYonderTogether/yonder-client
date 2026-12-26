import { runSources } from "@yonder/chat-model";
import type { Attachment, Conversation, Message } from "@yonder/protocol";
import { Button, cn, IconButton, Listbox, MENU_ITEM, SearchInput } from "@yonder/ui-components";
import { LiquidLensBar, useDismiss } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { FileText, Image, Link2, X } from "lucide-react";
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ConversationNotificationSettings } from "../app/conversation-notification-settings.tsx";
import { usePreviewHistory } from "../preview/use-preview-history.ts";

import { AttachmentSearchIcon, attachmentSearchDetail } from "./conversation-search-media.tsx";

import { searchDocument } from "./message-preview.ts";
import { highlightLabel, SearchMessageResult } from "./search-message-result.tsx";
import "./conversation-search.css";

export type SearchReturn = {
	conversationId: string;
	query: string;
	kind: Category | "all";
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
const categories = ["messages", "file", "links", "image"] as const;
type Category = (typeof categories)[number];
const allCategories = ["all", ...categories] as const;
const glyph = { messages: null, file: FileText, links: Link2, image: Image };

type Candidate = { text: string; attachment?: Attachment; doc?: ReturnType<typeof searchDocument> };

function candidates({ attachments }: Message, doc: ReturnType<typeof searchDocument>, category: Category): Candidate[] {
	if (category === "links") return doc.urls.map((text) => ({ text }));
	if (category !== "messages")
		return attachments.filter((a) => a.kind === category).map((attachment) => ({ text: attachment.name, attachment }));
	return [{ text: doc.value, doc }];
}

function linkSummary(text: string, run: Message["run"]) {
	try {
		const host = new URL(text).hostname;
		const title = runSources(run)
			.find((source) => source.url === text)
			?.title.trim();
		return { host, title: title || host };
	} catch {
		return { host: "", title: text };
	}
}

export function ConversationSearch({ close, ...history }: HistoryProps & { close: () => void }) {
	const { t } = useTranslation();
	const ref = useRef<HTMLDialogElement>(null);
	const dismiss = (jumpTo?: string, keyboard?: boolean) => {
		const dialog = ref.current;
		if (!dialog || dialog.hasAttribute("data-exiting")) return;
		dialog.setAttribute("data-exiting", "");
		// Wait for the fade only. Keyboard resize and lens springs run independently.
		const fade = dialog.getAnimations().find((a) => a instanceof CSSTransition && a.transitionProperty === "opacity");
		const finish = () => {
			if (!dialog.open) return;
			if (!jumpTo && history.resume) history.resume.current = null;
			close();
			if (jumpTo) history.onJump(jumpTo, keyboard);
		};
		if (fade) void fade.finished.then(finish, finish);
		else finish();
	};
	const cancel = () => dismiss();
	useDismiss(true, cancel, 19);
	usePreviewHistory(cancel, true);
	useLayoutEffect(() => {
		const dialog = ref.current;
		if (!dialog) return;
		dialog.showModal();
		dialog.querySelector("input")?.focus({ preventScroll: true });
		return () => dialog.close();
	}, []);
	return (
		<dialog
			ref={ref}
			aria-label={t("messages.searchHistory")}
			closedby="any"
			data-conversation-search
			onCancel={(event) => {
				event.preventDefault();
				cancel();
			}}
			className="fixed m-0 top-[var(--app-offset-top,0px)] h-[var(--app-height,100dvh)] w-full max-h-none max-w-none overflow-hidden bg-transparent p-0 text-[var(--color-text-primary)] backdrop:bg-[color-mix(in_srgb,var(--color-bg-page)_55%,transparent)] backdrop:backdrop-blur-2xl"
		>
			<ConversationActions {...history} close={cancel} onJump={dismiss} />
		</dialog>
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
	const previous = resume?.current?.conversationId === conversation.id ? resume.current : null;
	const list = useRef<HTMLDivElement>(null);
	const [query, setQuery] = useState(previous?.query ?? "");
	const [kind, setKind] = useState<Category | "all">(previous?.kind ?? (hasFilterBar ? "all" : "messages"));
	const [sender, setSender] = useState(previous?.sender ?? "");
	// The parent opens its modal in a layout effect. A closed dialog cannot scroll.
	useEffect(() => {
		const element = list.current;
		if (!element || !previous?.top) return;
		const { top } = previous;
		element.scrollTop = top;
		// Until the keyboard opens the taller list can clamp the saved position.
		let applied = element.scrollTop;
		if (applied >= top) return;
		const observer = new ResizeObserver(() => {
			if (element.scrollTop !== applied || list.current !== element) return observer.disconnect();
			element.scrollTop = top;
			applied = element.scrollTop;
			if (applied >= top) observer.disconnect();
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, [previous]);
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
	const input = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (compact) input.current?.querySelector("input")?.focus({ preventScroll: true });
	}, [compact]);
	const focusSearch = () => input.current?.querySelector("input")?.focus({ preventScroll: true });
	const matchingCategories = kind === "all" ? categories : [kind];
	const indexed = useMemo(
		() =>
			show
				? messages
						.filter((m) => !m.recalled)
						.map((message) => ({
							message,
							doc: searchDocument(
								[
									message.body,
									message.meeting?.title,
									message.taskSession?.title,
									...(kind === "messages" ? message.attachments.map((a) => a.name) : []),
								]
									.filter(Boolean)
									.join("\n\n"),
							),
						}))
				: [],
		[show, messages, kind],
	);
	const results = show
		? indexed
				.flatMap(({ message, doc }) => {
					if (message.recalled || (sender && message.senderId !== sender)) return [];
					return matchingCategories.flatMap((category) =>
						candidates(message, doc, category).flatMap(({ text, attachment, doc: resultDoc }, index) => {
							const at = text.toLowerCase().indexOf(search);
							if (at < 0) return [];

							const link = hasFilterBar && category === "links" ? linkSummary(text, message.run) : undefined;
							const fileDetail =
								attachment &&
								(hasFilterBar
									? attachmentSearchDetail(attachment)
									: [attachment.mimeType, `${Math.ceil(attachment.size / 1024)} KB`].join(" · "));
							return [
								{
									id: message.id,
									key: `${message.id}-${category}-${index}`,
									Icon: glyph[category],
									attachment,
									linkUrl: link ? text : undefined,
									createdAt: message.createdAt,
									doc: resultDoc,
									category,
									detail: link
										? [t("messages.searchTypes.links"), link.host === link.title ? "" : link.host]
												.filter(Boolean)
												.join(" · ")
										: fileDetail
											? [members.find((m) => m.value === message.senderId)?.label, fileDetail]
													.filter(Boolean)
													.join(" · ")
											: "",
									excerpt: link?.title ?? text,
								},
							];
						}),
					);
				})
				.reverse()
		: [];
	return (
		<div
			className={cn(
				"flex flex-col gap-[var(--spacing-2)]",
				close &&
					!compact &&
					"h-full px-[var(--spacing-5)] pt-[max(var(--spacing-4),var(--safe-area-top,env(safe-area-inset-top)))] pb-[calc(var(--spacing-2)+var(--dock-bottom-inset,env(safe-area-inset-bottom)))]",
				compact && "p-[var(--spacing-2)]",
			)}
		>
			<div
				className={cn(
					close && "search-controls flex shrink-0 flex-col gap-[var(--spacing-2)]",
					close && !compact && "order-last",
				)}
			>
				{close && (
					<LiquidLensBar
						ariaLabel={t("messages.searchHistory")}
						className="glass-control mb-0 max-w-none [--tabbar-height:var(--control-md)]"
						cellClassName="text-body font-medium"
						items={allCategories.map((k) => ({
							id: k,
							label: t(`messages.searchTypes.${k}`),
							selected: kind === k,
							render: (layer) => (
								<span className={cn("truncate", layer === "lens" && "text-[var(--color-accent-text)]")}>
									{t(`messages.searchTypes.${k}`)}
								</span>
							),
							onSelect: () => {
								setKind(k);
								focusSearch();
							},
						}))}
					/>
				)}
				<div ref={input} className="flex items-center gap-[var(--spacing-2)]">
					<SearchInput
						aria-label={t("messages.searchHistory")}
						placeholder={close ? t(`messages.searchHint.${kind}`) : t("messages.searchHistory")}
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						fieldSize={close && !compact ? "lg" : "md"}
						className={cn("flex-1", close && "glass-control [&_input::-webkit-search-cancel-button]:hidden")}
						trailing={
							close &&
							query && (
								<IconButton
									size="sm"
									aria-label={t("messages.clearSearch")}
									onMouseDown={(e) => e.preventDefault()}
									onClick={() => {
										setQuery("");
										focusSearch();
									}}
								>
									<X
										size={ICON_SIZE.md}
										className="rounded-full bg-[var(--color-text-tertiary)] text-[var(--color-bg-surface)] p-0.5"
										aria-hidden
									/>
								</IconButton>
							)
						}
					/>
					{close && (
						<IconButton className="glass-control size-[var(--control-lg)]!" aria-label={t("app.close")} onClick={close}>
							<X size={ICON_SIZE.lg} aria-hidden />
						</IconButton>
					)}
				</div>
			</div>
			{!close && !show && !conversation.closedReason && (
				<ConversationNotificationSettings conversation={conversation} compact />
			)}
			<div
				ref={list}
				key={JSON.stringify([kind, query, sender])}
				className={cn(close && !compact && "min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[var(--spacing-3)]")}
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
						{results.map(({ id, key, createdAt, excerpt, detail, Icon, attachment, linkUrl, doc, category }) =>
							doc ? (
								<SearchMessageResult
									key={key + search}
									doc={doc}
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
											{category === "links" && (!linkUrl || excerpt === new URL(linkUrl).hostname)
												? excerpt
												: highlightLabel(excerpt, query.trim())}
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
								<p className="text-center text-caption text-[var(--color-text-secondary)]">
									{t("chat.loadingEarlier")}
								</p>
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
			</div>
		</div>
	);
}
