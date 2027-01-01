import type { Storage } from "@yonder/ui-data";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronDown, ChevronUp } from "lucide-react";
import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useTranslation } from "react-i18next";
import "./long-message-collapse.css";

const OVERFLOW_HYSTERESIS_PX = 48;
const MAX_EXPANDED_MESSAGES = 200;

// Collapsed is the history default. Only keep the IDs of recently expanded messages.
function expandedMessages(storage: Storage, key: string, flushQueryCache: () => void) {
	let ids: string[] = [];
	try {
		const saved: unknown = JSON.parse(storage.get(key) ?? "[]");
		if (Array.isArray(saved)) ids = saved.slice(-MAX_EXPANDED_MESSAGES).filter((id) => typeof id === "string");
	} catch {
		// A damaged preference should not block reading the conversation.
	}
	return {
		has: (id: string) => ids.includes(id),
		remember(id: string, open: boolean) {
			if (ids.includes(id) === open) return;
			// A reload must not replay a cached streaming draft and auto-expand the reply just collapsed.
			if (!open) flushQueryCache();
			ids = open ? [...ids, id].slice(-MAX_EXPANDED_MESSAGES) : ids.filter((other) => other !== id);
			if (ids.length) storage.set(key, JSON.stringify(ids));
			else storage.remove(key);
		},
	};
}

const ExpandedMessages = createContext<ReturnType<typeof expandedMessages> | null>(null);

export function ConversationExpansions({
	storage,
	flushQueryCache,
	personId,
	conversationId,
	children,
}: {
	storage: Storage;
	flushQueryCache: () => void;
	personId: string | undefined;
	conversationId: string;
	children: ReactNode;
}) {
	const key = personId && `expanded-messages:${JSON.stringify([personId, conversationId])}`;
	const messages = useMemo(
		() => (key ? expandedMessages(storage, key, flushQueryCache) : null),
		[storage, key, flushQueryCache],
	);
	return (
		<ExpandedMessages key={key} value={messages}>
			{children}
		</ExpandedMessages>
	);
}

export function collapsedMaxHeight(viewportHeight: number, self: boolean): number {
	const height = viewportHeight > 0 ? viewportHeight : 800;
	if (self) return Math.round(Math.min(Math.max(height * 0.28, 180), 260));
	return Math.round(Math.min(Math.max(height * 0.5, 260), 520));
}

export function LongMessageCollapse({
	messageId,
	self,
	streaming,
	children,
}: {
	messageId: string;
	self: boolean;
	streaming: boolean;
	children: ReactNode;
}) {
	const { t } = useTranslation();
	const bodyRef = useRef<HTMLDivElement>(null);
	const messages = useContext(ExpandedMessages);
	const streamed = useRef(false);
	const [expanded, setExpanded] = useState(() => messages?.has(messageId) ?? false);
	const [maxHeight, setMaxHeight] = useState(() =>
		collapsedMaxHeight(typeof window === "undefined" ? 800 : window.innerHeight, self),
	);
	const [overflows, setOverflows] = useState(false);
	// Reserve the control on the render that crosses the height limit, before the chat follows the new bottom.
	const growingBody = messages && !self && streaming && !overflows ? children : null;

	useEffect(() => {
		if (typeof window === "undefined") return;
		const onResize = () => setMaxHeight(collapsedMaxHeight(window.innerHeight, self));
		onResize();
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, [self]);

	useLayoutEffect(() => {
		const el = bodyRef.current;
		if (!el || el.closest("[data-message-fullscreen]") || (streaming && (!messages || self))) {
			setOverflows(false);
			return;
		}
		if (streaming) {
			streamed.current = true;
			setExpanded(true);
		}
		const measure = () => {
			const tall = el.scrollHeight > maxHeight + OVERFLOW_HYSTERESIS_PX;
			setOverflows(tall);
			if (tall && streamed.current && !streaming) {
				streamed.current = false;
				messages?.remember(messageId, true);
			}
		};
		measure();
		if (growingBody || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	}, [growingBody, maxHeight, messages, messageId, self, streaming]);

	const collapsed = overflows && !expanded;

	return (
		<>
			<div
				ref={bodyRef}
				className={`long-message-body${collapsed ? " is-collapsed" : ""}`}
				style={collapsed ? { maxHeight: `${maxHeight}px` } : undefined}
				data-long-message-collapsed={collapsed ? "true" : undefined}
			>
				{children}
			</div>
			{overflows ? (
				<div
					className="long-message-actions"
					data-long-message-control=""
					style={streaming ? { visibility: "hidden" } : undefined}
				>
					<button
						type="button"
						className="long-message-action"
						disabled={streaming}
						aria-expanded={expanded}
						onClick={(event) => {
							if (!event.currentTarget.hasAttribute("data-reveal-excerpt")) messages?.remember(messageId, !expanded);
							setExpanded(!expanded);
						}}
					>
						{expanded ? (
							<>
								<ChevronUp size={ICON_SIZE.sm} aria-hidden="true" />
								<span>{t("chat.collapseMessage")}</span>
							</>
						) : (
							<>
								<ChevronDown size={ICON_SIZE.sm} aria-hidden="true" />
								<span>{t("chat.expandMessage")}</span>
							</>
						)}
					</button>
				</div>
			) : null}
		</>
	);
}
