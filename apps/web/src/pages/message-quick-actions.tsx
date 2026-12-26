import { type MouseEvent, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MessageActionIcon } from "./message-action-icon.tsx";
import type { MessageMenuItem, MessageMenuTarget } from "./message-menu.tsx";
import "./message-quick-actions.css";

export function messageQuickActions(rows: readonly MessageMenuItem[] | undefined) {
	return rows?.filter(({ id }) => id === "copy" || id === "quote" || id === "forward") ?? [];
}

export function MessageQuickActions({
	items,
	rows,
	onMenu,
}: {
	items: readonly MessageMenuItem[];
	rows: readonly MessageMenuItem[];
	onMenu: (target: MessageMenuTarget) => void;
}) {
	const { t } = useTranslation();
	const strip = useRef<HTMLDivElement>(null);
	const [inline, setInline] = useState(false);
	useLayoutEffect(() => {
		const element = strip.current;
		const bubble = element?.closest(".message-bubble");
		const row = bubble?.closest("[data-message-has-quick-actions]");
		if (!element || !bubble || !row) return;
		const measure = () => {
			const button = element.querySelector("button:last-of-type");
			if (!button) return;
			const gap = parseFloat(getComputedStyle(element).columnGap) || 0;
			const width = button.getBoundingClientRect().width * (items.length + 1) + gap * (items.length + 2);
			const bounds = bubble.getBoundingClientRect();
			const runway = row.getBoundingClientRect();
			const rowStyle = getComputedStyle(row);
			const space = rowStyle.direction === "rtl" ? bounds.left - runway.left : runway.right - bounds.right;
			const wideEnough = runway.width >= (parseFloat(rowStyle.getPropertyValue("--width-sheet")) || 0);
			setInline(wideEnough && width > 0 && space >= width);
		};
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(bubble);
		observer.observe(row);
		observer.observe(element);
		return () => observer.disconnect();
	}, [items.length]);

	const available = rows.filter(
		(row) => row.id !== "viewInChat" && (!inline || !items.some(({ id }) => id === row.id)),
	);
	const more = (event: MouseEvent<HTMLButtonElement>) => {
		const from = event.currentTarget;
		const box = from.getBoundingClientRect();
		if (available.length) onMenu({ from, target: from, x: box.left, y: box.bottom, items: available });
	};
	return (
		<div ref={strip} data-message-quick-actions data-inline={inline} className="message-quick-actions">
			{items.map(({ id, label, icon, run }) => (
				<button
					key={id}
					type="button"
					data-message-shortcut={id}
					aria-label={label}
					className="message-quick-action"
					onClick={run}
				>
					{icon}
					<span aria-hidden="true" data-label={label} className="message-quick-action-tip" />
				</button>
			))}
			<button
				type="button"
				aria-label={t("app.more")}
				aria-haspopup="menu"
				className="message-quick-action"
				disabled={!available.length}
				onClick={more}
			>
				<MessageActionIcon name="more" />
				<span aria-hidden="true" data-label={t("app.more")} className="message-quick-action-tip" />
			</button>
		</div>
	);
}
