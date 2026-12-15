import type { Conversation, Message } from "@yonder/protocol";
import { Button, cn, IconButton, Listbox, MENU_ITEM, SearchInput } from "@yonder/ui-components";
import { LiquidLensBar, useDismiss, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { FileText, Image, Link2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ConversationNotificationSettings } from "../app/conversation-notification-settings.tsx";
import { usePreviewHistory } from "../preview/use-preview-history.ts";

import "./conversation-search.css";

export type HistoryProps = {
	conversation: Conversation;
	messages: readonly Message[];
	onJump: (id: string) => void;
	loadEarlier: (() => void) | undefined;
	pageCount: number;
	loading: boolean;
	failed: boolean;
};
const categories = ["messages", "file", "links", "image"] as const;
type Category = (typeof categories)[number];
const glyph = { messages: null, file: FileText, links: Link2, image: Image };

function candidates({ body, attachments, meeting, taskSession }: Message, category: Category) {
	if (category === "links")
		return (body?.match(/https?:\/\/[^\s<>"）)，。]+/giu) ?? []).map((text) => ({ text, detail: "" }));
	if (category !== "messages")
		return attachments
			.filter((a) => a.kind === category)
			.map((a) => ({ text: a.name, detail: `${a.mimeType} · ${Math.ceil(a.size / 1024)} KB` }));
	return [
		{
			text: [body, meeting?.title, taskSession?.title, ...attachments.map((a) => a.name)].filter(Boolean).join(" "),
			detail: "",
		},
	];
}

export function ConversationSearch({ close, ...history }: HistoryProps & { close: () => void }) {
	const { t } = useTranslation();
	const { desktop } = useShellChrome();
	const ref = useRef<HTMLDialogElement>(null);
	const dismiss = (jumpTo?: string) => {
		const dialog = ref.current;
		if (!dialog || dialog.hasAttribute("data-exiting")) return;
		dialog.setAttribute("data-exiting", "");
		// Wait for the fade only. Keyboard resize and lens springs run independently.
		const fade = dialog.getAnimations().find((a) => a instanceof CSSTransition && a.transitionProperty === "opacity");
		const finish = () => {
			if (!dialog.open) return;
			close();
			if (jumpTo) history.onJump(jumpTo);
		};
		if (fade) void fade.finished.then(finish, finish);
		else finish();
	};
	const cancel = () => dismiss();
	useDismiss(true, cancel, 19);
	usePreviewHistory(cancel, !desktop);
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
			className={cn(
				"fixed max-h-none max-w-none overflow-hidden bg-transparent p-0 text-[var(--color-text-primary)] backdrop:bg-[color-mix(in_srgb,var(--color-bg-page)_55%,transparent)] backdrop:backdrop-blur-2xl",
				desktop
					? "m-auto h-[min(70dvh,var(--width-reading))] w-[min(94vi,var(--width-sheet))]"
					: "m-0 top-[var(--app-offset-top,0px)] h-[var(--app-height,100dvh)] w-full",
			)}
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
	close,
}: HistoryProps & { close?: () => void }) {
	const { t, i18n } = useTranslation();
	const { desktop } = useShellChrome();
	const [query, setQuery] = useState("");
	const [kind, setKind] = useState<Category>("messages");
	const [sender, setSender] = useState("");
	const members = conversation.members.map((m) => ({ value: m.memberId, label: m.displayName }));
	const search = query.trim().toLowerCase();
	const show = !!search || kind !== "messages";
	const input = useRef<HTMLDivElement>(null);
	const focusSearch = () => input.current?.querySelector("input")?.focus({ preventScroll: true });
	const Icon = glyph[kind];
	const results = show
		? messages
				.flatMap((message) => {
					if (message.recalled || (sender && message.senderId !== sender)) return [];
					return candidates(message, kind).flatMap(({ text, detail }, index) => {
						const at = text.toLowerCase().indexOf(search);
						if (at < 0) return [];
						const start = Math.max(0, at - 18);
						return [
							{
								id: message.id,
								key: `${message.id}-${index}`,
								createdAt: message.createdAt,
								detail: detail
									? [members.find((m) => m.value === message.senderId)?.label, detail].filter(Boolean).join(" · ")
									: "",
								excerpt: (start ? "…" : "") + text.slice(start, at + search.length + 60),
							},
						];
					});
				})
				.reverse()
		: [];
	return (
		<div
			className={cn(
				"flex flex-col gap-[var(--spacing-2)]",
				close &&
					"h-full px-[var(--spacing-5)] pt-[max(var(--spacing-4),var(--safe-area-top,env(safe-area-inset-top)))] pb-[calc(var(--spacing-2)+var(--dock-bottom-inset,env(safe-area-inset-bottom)))]",
				close && desktop && "glass-sheet rounded-[var(--radius-panel)] p-[var(--spacing-5)]",
			)}
		>
			<div
				className={cn(
					close && "search-controls flex shrink-0 flex-col gap-[var(--spacing-2)]",
					close && !desktop && "order-last",
				)}
			>
				{close && (
					<LiquidLensBar
						ariaLabel={t("messages.searchHistory")}
						className="glass-control mb-0 max-w-none [--tabbar-height:var(--control-md)]"
						cellClassName="text-body font-medium"
						items={categories.map((k) => ({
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
						fieldSize={close ? "lg" : "md"}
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
				<ConversationNotificationSettings id={conversation.id} muted={Boolean(conversation.muted)} compact />
			)}
			<div
				key={JSON.stringify([kind, query, sender])}
				className={cn(close && "min-h-0 flex-1 overflow-y-auto overscroll-contain")}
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
								{t("messages.loadedMatches", { count: results.length })}
							</p>
						</div>
						{results.map(({ id, key, createdAt, excerpt, detail }) => (
							<button
								key={key}
								type="button"
								onClick={() => onJump(id)}
								className={cn(MENU_ITEM, "px-[var(--spacing-2)] py-[var(--spacing-3)]")}
							>
								{Icon && <Icon className="shrink-0 text-[var(--color-accent)]" size={ICON_SIZE.lg} aria-hidden />}
								<span className="min-w-0 flex-1">
									<span className="line-clamp-2 wrap-anywhere">{excerpt}</span>
									{detail && (
										<span className="block truncate text-caption text-[var(--color-text-secondary)]">{detail}</span>
									)}
								</span>
								<time dateTime={createdAt} className="shrink-0 text-caption text-[var(--color-text-secondary)]">
									{new Date(createdAt).toLocaleDateString(i18n.language, { month: "numeric", day: "numeric" })}
								</time>
							</button>
						))}
						{loadEarlier &&
							(loading ? (
								<p className="text-center text-caption text-[var(--color-text-secondary)]">
									{t("chat.loadingEarlier")}
								</p>
							) : failed ? (
								<Button variant="link" size="sm" onClick={loadEarlier}>
									{t("chat.retryEarlier")}
								</Button>
							) : (
								<SearchMore key={pageCount} load={loadEarlier} />
							))}
					</>
				)}
			</div>
		</div>
	);
}
