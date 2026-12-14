import { type PointerEvent, type ReactNode, type Touch, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { copyText } from "../lib/clipboard.ts";
import { currentPlatform } from "../lib/platform.ts";
import { MessageActionIcon } from "./message-action-icon.tsx";

function sameTap(start: Touch | null, point: Touch) {
	return (
		start?.identifier === point.identifier &&
		Math.hypot(point.clientX - start.clientX, point.clientY - start.clientY) <= 8
	);
}

function ExcerptAction({ children, onClick }: { children: ReactNode; onClick: () => void }) {
	const tap = useRef<Touch | null>(null);
	return (
		<button
			type="button"
			onClick={onClick}
			onTouchStart={({ touches }) => {
				tap.current = touches.length === 1 ? touches.item(0) : null;
			}}
			onTouchMove={({ touches }) => {
				if (touches.length !== 1 || !sameTap(tap.current, touches.item(0))) tap.current = null;
			}}
			onTouchCancel={() => {
				tap.current = null;
			}}
			onTouchEnd={(event) => {
				// A handle drag can suppress the next compatibility click. Consume the tap here
				// so a delayed click cannot land on the chat after the panel has closed.
				if (!event.cancelable) return;
				event.preventDefault();
				const start = tap.current;
				tap.current = null;
				const end = event.changedTouches.item(0);
				if (event.touches.length || !sameTap(start, end)) return;
				if (event.currentTarget.contains(document.elementFromPoint(end.clientX, end.clientY))) onClick();
			}}
		>
			{children}
		</button>
	);
}

function caret(content: HTMLElement, x: number, y: number) {
	const point = document.caretPositionFromPoint?.(x, y);
	const fallback = point ? null : document.caretRangeFromPoint?.(x, y);
	const node = point?.offsetNode ?? fallback?.startContainer;
	const offset = point?.offset ?? fallback?.startOffset;
	if (!node || offset === undefined || !content.contains(node)) return;
	return { node, offset };
}

type PressPoint = { x: number; y: number; selectText?: boolean };

function initialExcerpt(content: HTMLElement, point: PressPoint) {
	const range = document.createRange();
	// Keep explicit selection of a short message convenient. Double taps start at a word,
	// and a long transcript never creates a full-message selection or an enormous quote.
	if (!point.selectText && content.offsetHeight < window.innerHeight / 2 && content.textContent.length <= 1024) {
		range.selectNodeContents(content);
		return range;
	}
	const rect = content.getBoundingClientRect();
	const hit = caret(
		content,
		Math.max(rect.left + 1, Math.min(point.x, rect.right - 1)),
		Math.max(rect.top + 1, Math.min(point.y, rect.bottom - 1)),
	);
	const text =
		hit?.node instanceof Text ? hit.node : document.createTreeWalker(content, NodeFilter.SHOW_TEXT).nextNode();
	if (!(text instanceof Text) || !text.length) return range;
	let index = Math.min(hit?.node === text ? hit.offset : 0, text.length - 1);
	// A pasted log can be a single, very long unbroken token. Segment only near the tap.
	const base = Math.max(0, index - 64);
	const nearby = text.substringData(base, 129);
	if (/\s/.test(nearby[index - base] ?? "")) {
		const before = nearby.slice(0, index - base).trimEnd().length;
		const after = nearby.slice(index - base).search(/\S/);
		if (before) index = base + before - 1;
		else if (after >= 0) index += after;
	}
	const word =
		typeof Intl.Segmenter === "function"
			? new Intl.Segmenter(undefined, { granularity: "word" }).segment(nearby).containing(index - base)
			: null;
	const start = word ? base + word.index : index;
	range.setStart(text, start);
	range.setEnd(text, start + (word?.segment.length ?? 1));
	return range;
}

function dragBoundary(range: Range, content: HTMLElement, edge: "start" | "end", event: PointerEvent) {
	const hit = caret(content, event.clientX, event.clientY);
	if (!hit) return;
	const { node, offset } = hit;
	const next = range.cloneRange();
	if (edge === "start") next.setStart(node, offset);
	else next.setEnd(node, offset);
	return next.toString().trim() ? next : undefined;
}

export function MessageExcerpt({
	point,
	content,
	onQuote,
	onClose,
}: {
	point: PressPoint;
	content: HTMLElement;
	onQuote: ((text?: string) => void) | undefined;
	onClose: () => void;
}) {
	const { t } = useTranslation();
	const [range, setRange] = useState<Range>();
	// Hit-test after React removes the raised preview and shade. During render they still
	// cover the original text, so a caret lookup would jump to the first word off screen.
	useLayoutEffect(() => {
		setRange(initialExcerpt(content, point));
	}, [content, point]);
	// iOS WebKit can register a Highlight on user-select:none text without painting it.
	const paintRects = currentPlatform() === "ios" || !globalThis.Highlight;
	const fallback = useRef<HTMLDivElement>(null);
	const [drag, setDrag] = useState(false);
	const panel = useRef<HTMLDivElement>(null);
	const layer = useRef<HTMLDivElement>(null);
	const text = range?.toString().trim() ?? "";
	useLayoutEffect(() => {
		const quote = text === content.textContent?.trim() ? undefined : text;
		if (!drag && text) onQuote?.(quote);
	}, [content, text, onQuote, drag]);
	useLayoutEffect(() => {
		if (range && !paintRects) {
			const highlight = new Highlight(range);
			CSS.highlights.set("bubble-excerpt", highlight);
			return () => {
				if (CSS.highlights.get("bubble-excerpt") === highlight) CSS.highlights.delete("bubble-excerpt");
			};
		}
	}, [range, paintRects]);
	useLayoutEffect(() => {
		// A floating composer can overlap even a list already at its scroll limit.
		const log = content.closest<HTMLElement>('[role="log"]');
		if (!log) return;
		const original = log.style.paddingBottom;
		const reveal = requestAnimationFrame(() => {
			const composer = document.querySelector("[data-message-quote-draft]");
			if (!composer) return;
			const rect = content.getBoundingClientRect();
			const shift = Math.ceil(rect.bottom + 22 - composer.getBoundingClientRect().top);
			if (shift <= 0 || rect.height > innerHeight / 2) return;
			let scroll = log.parentElement;
			while (scroll && !/^(auto|scroll)$/.test(getComputedStyle(scroll).overflowY)) scroll = scroll.parentElement;
			if (!scroll) return;
			const needed = shift - (scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop);
			if (needed > 0) log.style.paddingBottom = `${needed}px`;
			scroll.scrollTop += shift;
		});
		return () => {
			cancelAnimationFrame(reveal);
			log.style.paddingBottom = original;
		};
	}, [content]);
	useLayoutEffect(() => {
		const container = layer.current,
			menu = panel.current;
		if (!container || !menu || !range) return;
		const position = () => {
			const rects = Array.from(range.getClientRects()).filter((r) => r.width && r.height);
			const first = rects[0],
				last = rects.at(-1);
			if (!content.isConnected || !first || !last) {
				onClose();
				return;
			}
			// Never put the selection into WebKit's system edit / speech menu.
			if (fallback.current) {
				fallback.current.replaceChildren(
					...rects
						.filter((r) => r.bottom >= 0 && r.top <= innerHeight)
						.map((r) => {
							const mark = document.createElement("span");
							Object.assign(mark.style, {
								left: `${r.left}px`,
								top: `${r.top}px`,
								width: `${r.width}px`,
								height: `${r.height}px`,
							});
							return mark;
						}),
				);
			}
			const bounds = range.getBoundingClientRect();
			const editor = document.querySelector("[data-message-quote-draft]");
			const safe = getComputedStyle(document.documentElement);
			const v = window.visualViewport,
				top = (v?.offsetTop ?? 0) + 12 + (parseFloat(safe.getPropertyValue("--safe-area-top")) || 0),
				left = (v?.offsetLeft ?? 0) + 10;
			const bottom =
				Math.min(editor?.getBoundingClientRect().top ?? Infinity, (v?.offsetTop ?? 0) + (v?.height ?? innerHeight)) -
				12;
			const width = menu.offsetWidth,
				height = menu.offsetHeight;
			const above = first.top - height - 22;
			menu.style.top = `${Math.max(top, Math.min(bottom - height, above >= top ? above : last.bottom + 22))}px`;
			menu.style.left = `${Math.max(
				left,
				Math.min(left + (v?.width ?? innerWidth) - width - 20, (bounds.left + bounds.right - width) / 2),
			)}px`;
			for (const [edge, rect] of [
				["start", first],
				["end", last],
			] as const) {
				const handle = container.querySelector<HTMLElement>(`[data-excerpt-handle="${edge}"]`);
				if (!handle) continue;
				handle.hidden = rect.bottom > bottom || rect.top < top;
				handle.style.left = `${edge === "start" ? rect.left : rect.right}px`;
				handle.style.top = `${rect.top}px`;
				handle.style.height = `${rect.height}px`;
			}
		};
		position();
		const outside = (e: Event) => {
			if (e.target instanceof Node && !container.contains(e.target)) onClose();
		};
		const closeKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
		};
		document.addEventListener("pointerdown", outside, true);
		document.addEventListener("keydown", closeKey);
		document.addEventListener("scroll", position, true);
		window.addEventListener("resize", position);
		window.visualViewport?.addEventListener("resize", position);
		const observer = new ResizeObserver(position);
		observer.observe(content);
		observer.observe(menu);
		const composer = document.querySelector("[data-message-quote-draft]");
		if (composer) observer.observe(composer);
		return () => {
			observer.disconnect();
			window.visualViewport?.removeEventListener("resize", position);
			document.removeEventListener("pointerdown", outside, true);
			document.removeEventListener("keydown", closeKey);
			document.removeEventListener("scroll", position, true);
			window.removeEventListener("resize", position);
		};
	}, [range, onClose, content]);
	if (!range) return null;
	return createPortal(
		<div ref={layer}>
			{paintRects && <div aria-hidden className="message-excerpt-fallback" ref={fallback} />}
			<div
				ref={panel}
				data-excerpt-menu=""
				className="bubble-glass"
				style={{ visibility: drag ? "hidden" : "visible" }}
			>
				<ExcerptAction
					onClick={() => {
						void copyText(text);
						onClose();
					}}
				>
					<MessageActionIcon name="copy" />
					{t("app.copy")}
				</ExcerptAction>
				{onQuote && (
					<ExcerptAction
						onClick={() => {
							onClose();
							document
								.querySelector<HTMLTextAreaElement>("[data-message-quote-draft] ~ * textarea")
								?.focus({ preventScroll: true });
						}}
					>
						<MessageActionIcon name="quote" />
						{t("chat.followUp")}
					</ExcerptAction>
				)}
			</div>
			{(["start", "end"] as const).map((edge) => (
				<button
					type="button"
					key={edge}
					aria-hidden
					tabIndex={-1}
					data-excerpt-handle={edge}
					onPointerDown={(event) => {
						event.preventDefault();
						event.currentTarget.setPointerCapture(event.pointerId);
						setDrag(true);
					}}
					onPointerMove={(event) => {
						if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
						const next = dragBoundary(range, content, edge, event);
						if (next) setRange(next);
					}}
					onLostPointerCapture={() => setDrag(false)}
				/>
			))}
		</div>,
		document.body,
	);
}
