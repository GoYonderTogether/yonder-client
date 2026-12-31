import { compareReadableMessages, isReadableMessage, type RowRendering } from "@yonder/chat-model";
import type { useMessages } from "@yonder/ui-data";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppNotice, useDismissAppNotice } from "../features/shared/notice.tsx";
import { highlightMessageExcerpt, messageJumpTarget, revealMessageExcerpt } from "./message-jump-target.ts";
import { isAtEnd } from "./message-scroll-rules.ts";
import { revealMessageRow } from "./use-message-window.ts";

type Origin = { id: string; button: HTMLElement; offset: number; fromEnd: boolean };
type Unread = { count: number; remaining: number; pages: number; first?: string | undefined };
type Jump = {
	conversationId: string;
	id: string | null;
	newMessages?: true;
	keyboard: boolean;
	excerpt?: string | undefined;
	origin?: Origin | undefined;
	errorAt: number;
};

function focusTarget(target: HTMLElement) {
	if (target.tabIndex < 0 && !target.hasAttribute("tabindex")) {
		target.tabIndex = -1;
		target.addEventListener("blur", () => target.removeAttribute("tabindex"), { once: true });
	}
	target.focus({ preventScroll: true });
}

export function useMessageQuoteJump(
	conversationId: string | null,
	bottom: RefObject<HTMLDivElement | null>,
	atBottom: boolean,
	{
		data,
		fetchNextPage,
		hasNextPage,
		isFetching,
		isFetchedAfterMount,
		isFetchNextPageError,
		errorUpdatedAt,
	}: ReturnType<typeof useMessages>,
	{ count, personId, support }: { count: number | undefined; personId: string | undefined; support: RowRendering },
	scrollToMessage: (top: number, onArrive: () => void) => void,
) {
	const { t } = useTranslation();
	const notice = useAppNotice();
	const dismiss = useDismissAppNotice();
	const noticeKey = `message-quote-jump-${conversationId}`;
	const [request, setRequest] = useState<Jump>();
	const [unread, setUnread] = useState<Unread | null>();
	const [origin, setOrigin] = useState<Origin>();
	const [highlight, setHighlight] = useState<{ row: HTMLElement; target: HTMLElement; range: Range | undefined }>();
	const jumpBar = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (atBottom) setOrigin(undefined);
	}, [atBottom]);

	const reset = () => {
		dismiss(noticeKey);
		setRequest(undefined);
		setOrigin(undefined);
		setHighlight(undefined);
	};
	useLayoutEffect(() => {
		setRequest(undefined);
		setUnread(undefined);
		setOrigin(undefined);
		setHighlight(undefined);
		return () => dismiss(noticeKey);
	}, [noticeKey, dismiss]);

	// Capture even a zero on entry. The read receipt clears the list count, and live arrivals
	// must not displace the first unread row while the reader loads older pages.
	useLayoutEffect(() => {
		if (!conversationId || count === undefined || !personId) return;
		if (unread === undefined) {
			setUnread(count > 1 ? { count, remaining: count, pages: 0 } : null);
			return;
		}
		if (!unread || unread.first || !data || !isFetchedAfterMount || isFetching || unread.pages >= data.pages.length)
			return;
		const rows = data.pages
			.slice(unread.pages)
			.flatMap((page) => page.items)
			.filter((message) => isReadableMessage(message, personId, support))
			.sort(compareReadableMessages);
		const first = rows.at(-unread.remaining)?.id;
		setUnread(
			first || hasNextPage
				? { count: unread.count, remaining: unread.remaining - rows.length, pages: data.pages.length, first }
				: null,
		);
	}, [conversationId, count, data, hasNextPage, isFetchedAfterMount, isFetching, personId, support, unread]);

	useLayoutEffect(() => {
		if (!unread?.first || request || count === undefined || !data) return;
		const scroll = bottom.current?.closest<HTMLElement>("[data-conversation-scroll]");
		if (!scroll) return;
		const row = scroll.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(unread.first)}"]`);
		if (!row) return setUnread(null);
		const check = () => {
			const top = scroll.getBoundingClientRect().top + (parseFloat(getComputedStyle(scroll).paddingTop) || 0);
			if (scroll.clientHeight && row.getBoundingClientRect().top >= top - 1) setUnread(null);
		};
		check();
		const resize = new ResizeObserver(check);
		resize.observe(scroll);
		scroll.addEventListener("scroll", check);
		return () => {
			resize.disconnect();
			scroll.removeEventListener("scroll", check);
		};
	}, [bottom, count, data, request, unread]);

	// A slow history page may still be loading when the reader takes over.
	useLayoutEffect(() => {
		const scroll = bottom.current?.closest<HTMLElement>("[data-conversation-scroll]");
		if (!request?.newMessages || !scroll) return;
		const controller = new AbortController();
		const cancel = () => setRequest(undefined);
		for (const event of ["wheel", "touchstart", "pointerdown", "keydown"])
			scroll.addEventListener(event, cancel, { passive: true, signal: controller.signal });
		return () => controller.abort();
	}, [bottom, request]);

	// A manual history load can recover the same page before the shortcut expires.
	useLayoutEffect(() => {
		if (!isFetchNextPageError) dismiss(noticeKey);
	}, [isFetchNextPageError, dismiss, noticeKey]);

	useLayoutEffect(() => {
		if (!request || request.conversationId !== conversationId || !data) return;
		// A null target means the opening shortcut is still counting back through history.
		if (request.id === null && unread && !unread.first && unread.pages < data.pages.length) return;
		const id = request.id ?? unread?.first;
		const row =
			id && bottom.current?.parentElement?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
		if (!row) {
			if (isFetching) return;
			// A previous failure must not poison the next click. Only stop for a new failure.
			const needEarlier = !request.newMessages || (unread && !id);
			if (hasNextPage && needEarlier && (!isFetchNextPageError || request.errorAt === errorUpdatedAt)) {
				void fetchNextPage({ cancelRefetch: false });
				return;
			}
			notice({
				key: noticeKey,
				text: t(
					isFetchNextPageError
						? request.newMessages
							? "chat.earlierLoadFailed"
							: "chat.quoteLoadFailed"
						: "chat.quoteUnavailable",
				),
				tone: "error",
				...(isFetchNextPageError && {
					action: { label: t("app.retry"), run: () => setRequest({ ...request, errorAt: errorUpdatedAt }) },
				}),
			});
			setRequest(undefined);
			return;
		}
		// Run after history prepends and the initial scroll to the end.
		const frame = requestAnimationFrame(() => {
			const scroll = bottom.current?.closest<HTMLElement>(".overflow-y-auto");
			if (!scroll || !row.isConnected) return;
			revealMessageRow(row);
			const target = messageJumpTarget(row);
			const range = revealMessageExcerpt(target, request.excerpt);
			const rect = (range ?? target).getBoundingClientRect();
			const viewport = scroll.getBoundingClientRect();
			const padding = getComputedStyle(scroll);
			const top = parseFloat(padding.paddingTop) || 0;
			const end = Math.min(
				viewport.bottom - (parseFloat(padding.paddingBottom) || 0),
				jumpBar.current?.getBoundingClientRect().top ?? viewport.bottom,
			);
			const height = end - viewport.top - top;
			const wasVisible = rect.top >= viewport.top + top && rect.bottom <= end;
			setRequest(undefined);
			const previousTop = scroll.scrollTop;
			const arrive = () => {
				if (!row.isConnected) return;
				if (!wasVisible) {
					if (scroll.scrollTop !== previousTop) setOrigin(isAtEnd(scroll) ? undefined : request.origin);
					scroll.dispatchEvent(
						isAtEnd(scroll) ? new Event("scroll") : new CustomEvent("scroll", { detail: { messageTarget: row } }),
					);
				}
				if (request.keyboard) focusTarget(target);
				setHighlight({ row, target, range });
				setUnread(null);
			};
			if (wasVisible) return arrive();
			const destination = previousTop + rect.top - viewport.top - top - Math.max(0, (height - rect.height) / 2);
			if (request.newMessages) return scrollToMessage(destination, arrive);
			scroll.scrollTop = destination;
			arrive();
		});
		return () => cancelAnimationFrame(frame);
	}, [
		bottom,
		conversationId,
		data,
		errorUpdatedAt,
		fetchNextPage,
		hasNextPage,
		isFetchNextPageError,
		isFetching,
		notice,
		noticeKey,
		request,
		scrollToMessage,
		t,
		unread,
	]);

	useLayoutEffect(() => {
		if (!highlight) return;
		const { row, target, range } = highlight;
		const clearExcerpt = highlightMessageExcerpt(range);
		row.setAttribute("data-message-highlighted", "jump");
		if (!clearExcerpt) target.setAttribute("data-message-jump-target", "");
		// Matches the hold and fade in message-jump-target.css, including static reduced-motion feedback.
		const timer = setTimeout(() => setHighlight(undefined), 1100);
		return () => {
			clearTimeout(timer);
			clearExcerpt?.();
			row.removeAttribute("data-message-highlighted");
			target.removeAttribute("data-message-jump-target");
		};
	}, [highlight]);

	function jump(id: string, keyboard = false, button?: HTMLElement, excerpt?: string) {
		if (!conversationId) return;
		// Preserve the way back until another jump actually moves the reader.
		dismiss(noticeKey);
		setHighlight(undefined);
		const scroll = bottom.current?.closest<HTMLElement>(".overflow-y-auto");
		// Keep the quote's viewport offset, not scrollTop: history loading prepends rows.
		const source = button?.closest<HTMLElement>("[data-message-id]")?.dataset.messageId;
		const origin =
			source && button && scroll?.contains(button) && (button.matches("[data-message-quote]") || !isAtEnd(scroll))
				? {
						id: source,
						button,
						fromEnd: isAtEnd(scroll),
						offset: button.getBoundingClientRect().top - scroll.getBoundingClientRect().top,
					}
				: undefined;
		setRequest({ conversationId, id, keyboard, origin, excerpt, errorAt: errorUpdatedAt });
	}

	function goBack(keyboard: boolean) {
		reset();
		const scroll = bottom.current?.closest<HTMLElement>(".overflow-y-auto");
		if (!origin || !scroll) return;
		const row = bottom.current?.parentElement?.querySelector<HTMLElement>(
			`[data-message-id="${CSS.escape(origin.id)}"]`,
		);
		if (!row) return;
		revealMessageRow(row);
		// Prepending a page can regroup rows and remount the original control.
		const button = row.contains(origin.button)
			? origin.button
			: (row.querySelector<HTMLElement>(
					origin.button.matches("[data-message-quote]") ? "[data-message-quote]" : ".message-sources-trigger",
				) ?? messageJumpTarget(row));
		scroll.scrollTop += button.getBoundingClientRect().top - scroll.getBoundingClientRect().top - origin.offset;
		scroll.dispatchEvent(new Event("scroll"));
		if (button.matches("[data-message-quote]")) setHighlight({ row, target: button, range: undefined });
		if (keyboard) focusTarget(button);
	}
	return {
		jumpBar,
		jump,
		unreadAbove: !request && unread?.pages ? unread.count : 0,
		jumpToUnread: (keyboard: boolean, id?: string) => {
			if (!conversationId) return;
			reset();
			setRequest({ conversationId, id: id ?? null, newMessages: true, keyboard, errorAt: errorUpdatedAt });
		},
		reset,
		backToQuote: origin?.button.matches("[data-message-quote]"),
		fromEnd: origin?.fromEnd,
		goBack: origin ? goBack : undefined,
	};
}
