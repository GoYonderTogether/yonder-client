import { IconButton } from "@yonder/ui-components";
import { ArrowDown } from "lucide-react";
import { createContext, type ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

const NEAR_END = 48;

// Expanding a chat line is a reading gesture. Anchor it before the resize observer can jump to the end.
export const MeetingReading = createContext<(() => void) | null>(null);

type ReaderAnchor = { row: Element; top: number };

function distanceFromEnd(scroll: HTMLElement) {
	return scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop;
}

function captureAnchor(scroll: HTMLElement): ReaderAnchor | null {
	const top = scroll.getBoundingClientRect().top;
	const rows = scroll.querySelectorAll("[role=log] > *, [data-topic-paragraph]");
	for (const row of rows) {
		const rect = row.getBoundingClientRect();
		if (rect.bottom > top) return { row, top: rect.top - top };
	}
	return null;
}

export function MeetingTranscriptScroll({
	content,
	photos,
	summary = false,
	children,
}: {
	content: unknown;
	photos: readonly unknown[];
	summary?: boolean;
	children: ReactNode;
}) {
	const { t } = useTranslation();
	const thread = useRef<HTMLElement>(null);
	const mode = useRef<"live" | "expanded" | "manual">("live");
	const anchor = useRef<ReaderAnchor | null>(null);
	const commandedTop = useRef<number | undefined>(undefined);
	const lastTop = useRef(0);
	const [detached, setDetached] = useState(false);

	const pauseForReading = useCallback(() => {
		const node = thread.current;
		if (mode.current !== "live" || !node?.clientHeight || distanceFromEnd(node) <= 1) return;
		mode.current = "expanded";
		anchor.current = captureAnchor(node);
		setDetached(true);
	}, []);

	const update = useCallback(() => {
		const node = thread.current;
		if (!node?.clientHeight) return;
		// A collapsed message can return a live reader to the bottom. Never resume a manual pause.
		if (mode.current === "expanded" && distanceFromEnd(node) <= 1) {
			mode.current = "live";
			anchor.current = null;
			setDetached(false);
		}
		if (mode.current === "live") {
			const previousTop = node.scrollTop;
			node.scrollTop = node.scrollHeight;
			if (node.scrollTop !== previousTop) commandedTop.current = node.scrollTop;
			lastTop.current = node.scrollTop;
			return;
		}
		// Shrinking the content or growing the viewport may clamp scrollTop without input.
		if (node.scrollTop < lastTop.current && distanceFromEnd(node) <= 1) commandedTop.current = node.scrollTop;
		const old = anchor.current;
		if (old?.row.isConnected) {
			// A delayed turn can move a saved photo above the reader. Anchor the same visible row.
			const offset = old.row.getBoundingClientRect().top - node.getBoundingClientRect().top;
			if (Math.abs(offset - old.top) > 0.5) {
				node.scrollTop += offset - old.top;
				commandedTop.current = node.scrollTop;
			}
		}
		// Keep the anchor when late items arrive while reading.
		lastTop.current = node.scrollTop;
		anchor.current = captureAnchor(node);
	}, []);

	useLayoutEffect(() => {
		if (content || photos.length) update();
	}, [update, content, photos]);
	useLayoutEffect(() => {
		const node = thread.current;
		const content = node?.firstElementChild;
		if (!node || !content || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(update);
		observer.observe(node);
		observer.observe(content);
		return () => observer.disconnect();
	}, [update]);

	return (
		<div className={summary ? "meeting-summary-panel" : "meeting-transcript-panel"}>
			<section
				className={summary ? "meeting-live-summary scroll-focus" : "meeting-transcript scroll-focus"}
				ref={thread}
				aria-label={t(summary ? "meetingRecorder.liveSummary" : "meetingRecorder.liveTitle")}
				// biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users need to read and scroll this region
				tabIndex={0}
				onScroll={({ currentTarget }) => {
					if (!currentTarget.clientHeight) return;
					const top = currentTarget.scrollTop;
					const wasClamped = mode.current !== "live" && top < lastTop.current && distanceFromEnd(currentTarget) <= 1;
					lastTop.current = top;
					const fromUpdate = top === commandedTop.current;
					commandedTop.current = undefined;
					if (fromUpdate || wasClamped) return;
					const live = distanceFromEnd(currentTarget) <= NEAR_END;
					mode.current = live ? "live" : "manual";
					setDetached(!live);
					anchor.current = live ? null : captureAnchor(currentTarget);
				}}
			>
				<div className="meeting-transcript-inner">
					<MeetingReading value={pauseForReading}>{children}</MeetingReading>
				</div>
			</section>
			{detached ? (
				<IconButton
					aria-label={t("chat.jumpToLatest")}
					variant="secondary"
					className="meeting-transcript-jump"
					onClick={() => {
						mode.current = "live";
						anchor.current = null;
						setDetached(false);
						update();
						thread.current?.focus({ preventScroll: true });
					}}
				>
					<ArrowDown size={16} aria-hidden="true" />
				</IconButton>
			) : null}
		</div>
	);
}
