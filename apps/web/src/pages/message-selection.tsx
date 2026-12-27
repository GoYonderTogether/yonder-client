import { Button } from "@yonder/ui-components";
import type { CachedMessage } from "@yonder/ui-data";
import { type ComponentProps, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { messageCanForward } from "./conversation-message-menu-rows.tsx";
import { MessageActionIcon } from "./message-action-icon.tsx";
import "./message-selection.css";

export function useMessageSelection(items: readonly CachedMessage[]) {
	const [ids, setIds] = useState<ReadonlySet<string>>();
	const messages = ids ? items.filter((item) => ids.has(item.id) && messageCanForward(item)) : [];
	return {
		active: Boolean(ids),
		messages,
		has: (id: string) => ids?.has(id) ?? false,
		clear: () => setIds(undefined),
		toggle: (id: string) =>
			setIds((current) => {
				const next = new Set(current);
				if (!next.delete(id)) next.add(id);
				return next;
			}),
	};
}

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
	onChange: () => void;
	children: ReactNode;
}) {
	const control = useRef<HTMLInputElement>(null);
	const previous = useRef(false);
	useLayoutEffect(() => {
		if (active && !previous.current && checked) control.current?.focus({ preventScroll: true });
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
			<div className="message-selection-content" inert={active && selectable}>
				{children}
			</div>
			{active && selectable ? <SelectionControl ref={control} checked={checked} onChange={onChange} /> : null}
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
	count,
	onCancel,
	onForward,
	slot,
}: {
	count: number;
	onCancel: () => void;
	onForward: () => void;
	slot: HTMLElement | null;
}) {
	const { t } = useTranslation();
	const bar = (
		<div className="flex flex-wrap items-center justify-between gap-[var(--spacing-2)] rounded-[var(--radius-control)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] p-[var(--spacing-2)] shadow-[var(--shadow-sm)]">
			<span role="status" className="text-caption text-[var(--color-text-secondary)]">
				{t("chat.messagesSelected", { count })}
			</span>
			<div className="flex gap-[var(--spacing-2)]">
				<Button size="sm" onClick={onCancel}>
					{t("app.cancel")}
				</Button>
				<Button size="sm" variant="primary" disabled={!count} onClick={onForward}>
					{t("chat.forward")}
				</Button>
			</div>
		</div>
	);
	return slot ? createPortal(bar, slot) : bar;
}
