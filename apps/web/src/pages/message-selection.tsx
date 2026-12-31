import { Button, IconButton } from "@yonder/ui-components";
import type { CachedMessage } from "@yonder/ui-data";
import { useDismiss } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ListChecks, Search } from "lucide-react";
import {
	type ComponentProps,
	createContext,
	type ReactNode,
	useContext,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { splitExcerpt } from "../app/composer-quote.tsx";
import { useAppNotice } from "../features/shared/notice.tsx";
import { copyText } from "../lib/clipboard.ts";
import { messageCanForward, messageCanSelect } from "./conversation-message-menu-rows.tsx";
import { ConversationSearch, type HistoryProps } from "./conversation-search.tsx";
import { MessageActionIcon } from "./message-action-icon.tsx";
import "./message-selection.css";

export function SelectionSearch(history: HistoryProps) {
	const { t } = useTranslation();
	const [searching, setSearching] = useState(false);
	return (
		<>
			<IconButton aria-label={t("messages.searchHistory")} onClick={() => setSearching(true)}>
				<Search aria-hidden />
			</IconButton>
			{searching && <ConversationSearch {...history} close={() => setSearching(false)} />}
		</>
	);
}

export const SelectionDock = createContext<{
	setSelecting: (active: boolean) => void;
	slot: HTMLElement | null;
} | null>(null);

export function useMessageSelection(conversationId: string | null, items: readonly CachedMessage[], enabled: boolean) {
	const [state, setState] = useState<{
		conversationId: string | null;
		ids: Set<string>;
		anchor: string;
		range: boolean;
	}>();
	if (state && (state.conversationId !== conversationId || !enabled)) setState(undefined);
	const messages = state ? items.filter((item) => state.ids.has(item.id) && messageCanSelect(item)) : [];
	const clear = () => setState(undefined);
	useDismiss(!!state, clear, 15);
	return {
		active: !!state,
		messages,
		range: !!state?.range,
		toggleRange: () => state && setState({ ...state, range: !state.range }),
		has: (id: string) => !!state?.ids.has(id),
		clear,
		toggle: (id: string, range?: readonly string[]) => {
			const ids = new Set(messages.map((item) => item.id));
			const start = state && range && ids.has(state.anchor) ? range.indexOf(state.anchor) : -1;
			if (range && start >= 0) {
				const end = range.indexOf(id);
				for (const selected of range.slice(Math.min(start, end), Math.max(start, end) + 1)) ids.add(selected);
			} else if (!ids.delete(id)) ids.add(id);
			setState({ conversationId, ids, anchor: ids.has(id) ? id : (Array.from(ids).at(-1) ?? ""), range: false });
		},
	};
}

export type MessageSelection = ReturnType<typeof useMessageSelection>;

export function SelectableMessage({
	active,
	self,
	selectable,
	checked,
	onChange,
	children,
}: {
	active: boolean;
	self: boolean;
	selectable: boolean;
	checked: boolean;
	onChange: (shift: boolean) => void;
	children: ReactNode;
}) {
	const control = useRef<HTMLInputElement>(null);
	const previous = useRef(false);
	const origin = useRef<HTMLElement | null>(null);
	useLayoutEffect(() => {
		if (active && !previous.current && checked && control.current) {
			origin.current =
				control.current.parentElement?.querySelector<HTMLElement>(".message-bubble, .message-attachment-open") ?? null;
			control.current.focus({ preventScroll: true });
		}
		if (!active && previous.current && origin.current) {
			origin.current.focus({ preventScroll: true });
			origin.current = null;
		}
		previous.current = active;
	}, [active, checked]);
	return (
		<div
			className="message-selection-row"
			data-message-selecting={active || undefined}
			data-message-selected={(active && checked) || undefined}
			data-message-selectable={selectable || undefined}
			data-message-selection-side={self ? "end" : "start"}
		>
			<div className="message-selection-content" inert={active}>
				{children}
			</div>
			{active && selectable ? (
				<SelectionControl
					ref={control}
					checked={checked}
					onChange={(event) => onChange((event.nativeEvent as MouseEvent).shiftKey)}
				/>
			) : null}
			{selectable ? (
				<span className="message-selection-indicator" aria-hidden>
					{active && checked ? <MessageActionIcon name="check" /> : null}
				</span>
			) : null}
		</div>
	);
}

function SelectionControl(props: Pick<ComponentProps<"input">, "ref" | "checked" | "onChange">) {
	const { t } = useTranslation();
	return (
		<input
			{...props}
			data-focus-proxy
			type="checkbox"
			className="message-selection-control"
			aria-label={t("chat.selectMessage")}
			tabIndex={0}
		/>
	);
}

export function MessageSelectionBar({
	selection,
	onForward,
	onDelete,
}: {
	selection: MessageSelection;
	onForward: () => void;
	onDelete: () => void;
}) {
	const { t } = useTranslation();
	const notice = useAppNotice();
	const { messages, clear, range, toggleRange } = selection;
	const { setSelecting, slot } = useContext(SelectionDock) ?? {};
	useLayoutEffect(() => {
		setSelecting?.(true);
		return () => setSelecting?.(false);
	}, [setSelecting]);
	const copy = async () => {
		const ok = await copyText(
			messages.map(({ replyTo, body }) => (replyTo && body ? (splitExcerpt(body)?.text ?? body) : body)).join("\n\n"),
			{ fallback: true },
		);
		notice({
			key: "message-menu-copy",
			text: t(ok ? "app.copied" : "landing.copyFailed"),
			tone: ok ? "info" : "error",
		});
		if (ok) clear();
	};
	const empty = messages.length === 0;
	const forwardable = messages.every(messageCanForward);
	const bar = (
		<div
			data-message-selection-bar
			className="rounded-[var(--radius-control)] bg-[var(--color-bg-base)] text-[var(--color-text-primary)]"
		>
			{range ? (
				<p role="status" className="text-center text-caption">
					{t("chat.selectRangeEnd")}
				</p>
			) : !forwardable ? (
				<p role="status" className="text-center text-caption">
					{t("chat.unforwardableSelection")}
				</p>
			) : null}
			<div className="flex min-h-[var(--hit-target)] items-center justify-around">
				<IconButton
					aria-label={t("chat.forward")}
					title={t("chat.forward")}
					disabled={empty || !forwardable}
					onClick={onForward}
				>
					<MessageActionIcon name="forward" size={ICON_SIZE.lg} />
				</IconButton>
				<IconButton
					aria-label={t("app.copy")}
					title={t("app.copy")}
					disabled={empty || !messages.every((item) => item.body?.trim() && !item.attachments.length)}
					onClick={copy}
				>
					<MessageActionIcon name="copy" size={ICON_SIZE.lg} />
				</IconButton>
				<Button variant="ghost" aria-pressed={range} disabled={empty} onClick={toggleRange}>
					<ListChecks aria-hidden size={ICON_SIZE.md} />
					{t("chat.selectRange")}
				</Button>
				<IconButton
					aria-label={t("chat.deleteMessage")}
					title={t("chat.deleteMessage")}
					disabled={empty}
					onClick={onDelete}
				>
					<MessageActionIcon name="delete" size={ICON_SIZE.lg} />
				</IconButton>
			</div>
		</div>
	);
	return slot ? createPortal(bar, slot) : bar;
}
