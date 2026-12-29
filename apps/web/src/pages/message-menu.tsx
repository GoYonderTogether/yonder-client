import { MENU_ITEM, MENU_SURFACE } from "@yonder/ui-components";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { copyText } from "../lib/clipboard.ts";
import { haptic } from "../lib/haptics.ts";
import { MessageActionIcon } from "./message-action-icon.tsx";
import { MessageExcerpt } from "./message-excerpt.tsx";
import { liftMessage } from "./message-menu-preview.ts";
import { messageLink } from "./message-press-target.ts";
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
	{
		id: "content",
		actions: [
			"open",
			"viewInChat",
			"viewItem",
			"resend",
			"download",
			"copy",
			"quote",
			"text",
			"forward",
			"record",
			"select",
			"mention",
			"profile",
		],
	},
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
	onQuote?: ((selection?: string) => void) | undefined;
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
	const touch = target.pointerType === "touch" || target.pointerType === "pen";
	const hit = touch && target.target instanceof Element ? target.target : null;
	const link = hit && messageLink(hit);
	const reference = hit?.closest<HTMLButtonElement>("[data-message-reference]");
	const code = hit?.closest<HTMLElement>(".message-code-block pre");
	const attachment = hit?.closest<HTMLElement>("[data-attachment-id]");
	const bubble = !link && !code && !reference && !attachment ? hit?.closest<HTMLElement>(".message-bubble") : null;
	const selectionRoot =
		bubble ??
		(!touch && target.onQuote && target.target instanceof Element ? target.target.closest(".message-bubble") : null);
	const content =
		target.items.some((item) => item.id === "copy") && selectionRoot?.querySelector<HTMLElement>(".message-content");
	const surface = bubble ?? attachment;
	const self = target.from.dataset.messageSender === "self";
	const [selecting, setSelecting] = useState(Boolean(target.selectText));
	const excerpt = selecting && content;
	const items: MessageMenuItem[] = [];
	if (link || reference) {
		const trigger = link ?? reference;
		items.push({
			id: "open",
			label: t(link ? "chat.openLink" : "chat.openReference"),
			icon: <MessageActionIcon name="open" />,
			run: () => trigger?.click(),
		});
		if (link)
			items.push({
				id: "copy",
				label: t("chat.copyLink"),
				icon: <MessageActionIcon name="copy" />,
				run: () => void copyText(link.href),
			});
	} else if (code) {
		items.push({
			id: "copy",
			label: t("chat.copyCode"),
			icon: <MessageActionIcon name="copy" />,
			run: () => void copyText(code.textContent ?? ""),
		});
	} else if (attachment && !target.items.some((item) => item.id === "resend")) {
		items.push(
			...target.items.filter(
				({ id }) =>
					id === "viewInChat" ||
					id === "viewItem" ||
					id === "download" ||
					id === "forward" ||
					id === "select" ||
					id === "quote",
			),
		);
	} else items.push(...target.items);
	if (content)
		items.push({
			id: "text",
			label: t("chat.selectText"),
			icon: <MessageActionIcon name="text" />,
			run: () => setSelecting(true),
		});
	const quick =
		touch && self && content
			? items.filter(({ id }) => id === "quote" || id === "copy" || id === "forward")
			: undefined;
	const buzz = useRef(false);

	const previousFocus = useRef(target.from);
	const groups = MENU_GROUPS.map(({ id, actions }) => ({
		id,
		items: actions.flatMap((action) => items.filter((item) => item.id === action && !quick?.includes(item))),
	})).filter(({ items }) => items.length);
	if (quick?.length) groups.unshift({ id: "content", items: quick });
	const close = (restoreFocus: boolean) => {
		onClose();
		if (restoreFocus) previousFocus.current.focus({ preventScroll: true });
	};

	useLayoutEffect(() => {
		if (excerpt) {
			if (target.from === document.activeElement) target.from.blur();
			return;
		}
		const element = panel.current;
		if (!element) return;
		const previous = document.activeElement;
		if (!element.contains(previous))
			previousFocus.current = previous instanceof HTMLElement && previous !== document.body ? previous : target.from;

		const viewport = window.visualViewport;
		if (touch && !buzz.current) {
			if (target.from === document.activeElement) target.from.blur();
			buzz.current = true;
			haptic("medium");
		}
		const preview = surface && liftMessage(surface, element);
		const position = () => {
			const left = (viewport?.offsetLeft ?? 0) + EDGE_PX;
			const safe = getComputedStyle(document.documentElement);
			const inset = (side: string) => (touch ? parseFloat(safe.getPropertyValue(`--safe-area-${side}`)) || 0 : 0);
			const top = (viewport?.offsetTop ?? 0) + EDGE_PX + inset("top");
			const width = Math.max(0, (viewport?.width ?? window.innerWidth) - 2 * EDGE_PX);
			const height = (viewport?.height ?? window.innerHeight) - 2 * EDGE_PX - inset("top") - inset("bottom");

			element.style.setProperty("--message-menu-available-width", `${width}px`);
			element.style.maxWidth = `${width}px`;
			element.style.maxHeight = `${preview ? height * 0.62 : height}px`;
			if (preview) return preview.position(left, top, width, height, target.y, self);
			const panelWidth = element.offsetWidth;
			const panelHeight = element.offsetHeight;
			if (touch) {
				// Keep the panel's top edge above the fingertip; if there is no room above, drop it below
				// the finger instead and keep it inside the viewport.
				const above = target.y - TOUCH_LIFT - panelHeight;
				const below = target.y + TOUCH_LIFT;
				const preferred =
					above >= top ? above : below + panelHeight <= top + height ? below : target.y - panelHeight / 2;
				element.style.top = `${Math.max(top, Math.min(preferred, top + height - panelHeight))}px`;
			} else {
				element.style.top = `${Math.max(top, Math.min(target.y, top + height - panelHeight))}px`;
			}
			const x = touch ? target.x - panelWidth / 2 : target.x;
			element.style.left = `${Math.max(left, Math.min(x, left + width - panelWidth))}px`;
		};
		position();
		const trigger = target.from.closest("[data-message-quick-actions]") ? target.from : undefined;
		trigger?.setAttribute("aria-expanded", "true");
		if (touch) element.focus({ preventScroll: true });
		else element.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({ preventScroll: true });

		const outside = (event: Event) => {
			if (event.target instanceof Node && !element.contains(event.target)) onClose();
		};
		document.addEventListener("pointerdown", outside, true);
		document.addEventListener("focusin", outside);
		window.addEventListener("resize", position);
		viewport?.addEventListener("resize", position);
		viewport?.addEventListener("scroll", position);
		return () => {
			preview?.dispose();
			trigger?.removeAttribute("aria-expanded");
			document.removeEventListener("pointerdown", outside, true);
			document.removeEventListener("focusin", outside);
			window.removeEventListener("resize", position);
			viewport?.removeEventListener("resize", position);
			viewport?.removeEventListener("scroll", position);
		};
	}, [target, onClose, self, surface, excerpt, touch]);
	if (excerpt) return <MessageExcerpt point={target} content={excerpt} onQuote={target.onQuote} onClose={onClose} />;

	return createPortal(
		<>
			{touch && <div aria-hidden className="message-context-shade" />}
			<div
				ref={panel}
				role="menu"
				tabIndex={-1}
				aria-label={t("chat.messageMenu")}
				data-touch-menu={touch || undefined}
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
							close(!touch);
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
				{link && (
					<div className="truncate px-[var(--spacing-3)] py-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
						{link.hostname}
					</div>
				)}
				{groups.map(({ id, items }, index) => (
					// biome-ignore lint/a11y/useSemanticElements: WAI-ARIA groups menuitems; this is not a form fieldset.
					<div
						key={items[0]?.id}
						data-quick={(quick && index === 0) || undefined}
						role="group"
						aria-label={t(`chat.messageMenuGroup.${id}`)}
						data-message-menu-group={id}
					>
						{items.map((item) => (
							<button
								key={item.key ?? item.id}
								type="button"
								role="menuitem"
								tabIndex={-1}
								onClick={() => {
									if (item.id !== "text") close(!touch && item.id !== "quote");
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
			</div>
		</>,
		document.body,
	);
}
