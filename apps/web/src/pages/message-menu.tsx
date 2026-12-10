import { MENU_ITEM, MENU_SURFACE } from "@yonder/ui-components";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { MessageActionIcon } from "./message-action-icon.tsx";
import type { MenuPoint } from "./use-long-press.ts";
import "./message-menu.css";

/**
 * Four groups at most, and a divider only where the kind of action really changes. A menu of seven
 * rows used to draw four rules — one after every single row — which read as a table rather than a
 * menu. Now: what you do with the message, how you rate it, and what you do to it (destructive last).
 * `stop` is a run control, so it keeps its own group at the top when a reply is running.
 */
const MENU_GROUPS = [
	{ id: "control", actions: ["stop"] },
	{ id: "content", actions: ["download", "copy", "quote", "forward", "select", "mention", "profile"] },
	{ id: "feedback", actions: ["like", "dislike"] },
	{ id: "manage", actions: ["recall", "delete"] },
] as const;

export type MessageMenuRowId = (typeof MENU_GROUPS)[number]["actions"][number];

export interface MessageMenuItem {
	id: MessageMenuRowId;
	key?: string;
	label: string;
	icon?: ReactNode;
	run: () => void;
}

export interface MessageMenuTarget extends MenuPoint {
	items: readonly MessageMenuItem[];
}

export function mentionMenuItem(label: string, run: () => void): MessageMenuItem {
	// The label already begins with @; preserve the icon slot without repeating it.
	return { id: "mention", label, run };
}

export function stopReplyMenuItem(label: string, run: () => void): MessageMenuItem {
	return { id: "stop", label, icon: <MessageActionIcon name="stop" />, run };
}

export function pauseReplyMenuItem(label: string, run: () => void): MessageMenuItem {
	return { id: "stop", label, icon: <MessageActionIcon name="pause" />, run };
}

const EDGE_PX = 8;
/**
 * How far above a finger the menu is lifted on touch. A long press puts the menu exactly under the
 * fingertip, which hid the first row ("复制") behind the thumb; this is the smallest lift that keeps
 * a full row visible without pushing the menu into the top of the screen.
 */
const TOUCH_LIFT = 56;

export function MessageMenu({ target, onClose }: { target: MessageMenuTarget; onClose: () => void }) {
	const { t } = useTranslation();
	const panel = useRef<HTMLDivElement>(null);
	const previousFocus = useRef(target.from);
	const groups = MENU_GROUPS.map(({ id, actions }) => ({
		id,
		items: actions.flatMap((action) => target.items.filter((item) => item.id === action)),
	})).filter(({ items }) => items.length);
	const close = (restoreFocus: boolean) => {
		onClose();
		if (restoreFocus) previousFocus.current.focus({ preventScroll: true });
	};

	useLayoutEffect(() => {
		const element = panel.current;
		if (!element) return;
		const previous = document.activeElement;
		if (!element.contains(previous))
			previousFocus.current = previous instanceof HTMLElement && previous !== document.body ? previous : target.from;

		const viewport = window.visualViewport;
		const touch = target.pointerType === "touch" || target.pointerType === "pen";
		const position = () => {
			const left = (viewport?.offsetLeft ?? 0) + EDGE_PX;
			const top = (viewport?.offsetTop ?? 0) + EDGE_PX;
			const width = Math.max(0, (viewport?.width ?? window.innerWidth) - 2 * EDGE_PX);
			const height = (viewport?.height ?? window.innerHeight) - 2 * EDGE_PX;
			const panelWidth = element.offsetWidth;
			const panelHeight = element.offsetHeight;
			element.style.setProperty("--message-menu-available-width", `${width}px`);
			element.style.maxWidth = `${width}px`;
			element.style.maxHeight = `${height}px`;
			if (touch) {
				// Keep the panel's top edge above the fingertip; if there is no room above, drop it below
				// the finger instead and keep it inside the viewport.
				const above = target.y - TOUCH_LIFT - panelHeight;
				const below = target.y + TOUCH_LIFT;
				const preferred = above >= top ? above : below + panelHeight <= top + height ? below : top;
				element.style.top = `${Math.max(top, Math.min(preferred, top + height - panelHeight))}px`;
			} else {
				element.style.top = `${Math.max(top, Math.min(target.y, top + height - panelHeight))}px`;
			}
			element.style.left = `${Math.max(left, Math.min(target.x, left + width - panelWidth))}px`;
		};
		position();
		const trigger = target.from.closest("[data-message-quick-actions]") ? target.from : undefined;
		trigger?.setAttribute("aria-expanded", "true");
		element.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({ preventScroll: true });

		const outside = (event: Event) => {
			if (event.target instanceof Node && !element.contains(event.target)) onClose();
		};
		document.addEventListener("pointerdown", outside, true);
		document.addEventListener("focusin", outside);
		window.addEventListener("resize", position);
		viewport?.addEventListener("resize", position);
		viewport?.addEventListener("scroll", position);
		return () => {
			trigger?.removeAttribute("aria-expanded");
			document.removeEventListener("pointerdown", outside, true);
			document.removeEventListener("focusin", outside);
			window.removeEventListener("resize", position);
			viewport?.removeEventListener("resize", position);
			viewport?.removeEventListener("scroll", position);
		};
	}, [target, onClose]);

	return createPortal(
		<div
			ref={panel}
			role="menu"
			aria-label={t("chat.messageMenu")}
			className={`message-context-menu fixed z-[var(--z-popover)] w-max overflow-auto ${MENU_SURFACE}`}
			onContextMenu={(event) => event.preventDefault()}
			onKeyDown={(event) => {
				const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
				const active = document.activeElement;
				const index = active instanceof HTMLButtonElement ? buttons.indexOf(active) : -1;
				const length = buttons.length;
				switch (event.key) {
					case "Escape":
						event.preventDefault();
						event.stopPropagation();
						close(true);
						break;
					case "ArrowDown":
					case "ArrowUp": {
						event.preventDefault();
						const step = event.key === "ArrowDown" ? 1 : -1;
						buttons[(index + step + length) % length]?.focus();
						break;
					}
					case "Home":
					case "End":
						event.preventDefault();
						buttons[event.key === "Home" ? 0 : length - 1]?.focus();
						break;
					case "Tab":
						close(false);
						break;
				}
			}}
		>
			{groups.map(({ id, items }) => (
				// biome-ignore lint/a11y/useSemanticElements: WAI-ARIA groups menuitems; this is not a form fieldset.
				<div key={id} role="group" aria-label={t(`chat.messageMenuGroup.${id}`)} data-message-menu-group={id}>
					{items.map((item) => (
						<button
							key={item.key ?? item.id}
							type="button"
							role="menuitem"
							tabIndex={-1}
							onClick={() => {
								close(true);
								item.run();
							}}
							className={`${MENU_ITEM} ${item.id === "delete" || item.id === "recall" ? "text-[var(--color-danger)]" : "text-[var(--color-text-primary)]"}`}
						>
							<span aria-hidden className="message-context-icon-slot">
								{item.icon}
							</span>
							<span className="min-w-0 wrap-anywhere">{item.label}</span>
						</button>
					))}
				</div>
			))}
		</div>,
		document.body,
	);
}
