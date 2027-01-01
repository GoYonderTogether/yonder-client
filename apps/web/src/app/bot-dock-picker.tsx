import { Avatar, cn, useDragScroll } from "@yonder/ui-components";
import { useDismiss } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Check, Plus } from "lucide-react";
import { motion, useIsPresent, useReducedMotion } from "motion/react";
import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { UnreadBadge } from "../pages/unread-badge.tsx";
import { usePreviewHistory } from "../preview/use-preview-history.ts";
import { useBotChoices } from "./use-bot-choices.tsx";

const row =
	"flex w-full shrink-0 items-center gap-[var(--spacing-3)] rounded-[var(--radius-panel)] p-[var(--spacing-2)] text-start text-body font-medium motion-safe:transition active:scale-95 active:bg-[var(--color-bg-active)]";

export function BotDockPicker({ current, close }: { current: string | undefined; close: () => void }) {
	const { t } = useTranslation();
	const { choices, open, create } = useBotChoices();
	const present = useIsPresent();
	const reduce = useReducedMotion();
	const drag = useDragScroll<HTMLDivElement>("y");
	const list = useRef<HTMLDivElement>(null);
	useDismiss(present, close, 19);
	usePreviewHistory(close, present);
	useLayoutEffect(() => {
		const el = list.current;
		if (!el) return;
		const selected = el.querySelector<HTMLButtonElement>("[aria-current=true]");
		(selected ?? el.querySelector("button"))?.focus({ preventScroll: true });
		if (selected && selected.offsetTop + selected.offsetHeight > el.clientHeight)
			el.scrollTop = selected.offsetTop - el.clientHeight / 2;
		return drag(el);
	}, [drag]);
	return (
		<div
			inert={!present}
			className="pointer-events-auto absolute inset-x-[var(--spacing-3)] bottom-[calc(var(--tabbar-height)+var(--spacing-6)+var(--dock-bottom-inset,env(safe-area-inset-bottom)))] mx-auto max-w-[var(--width-form)]"
		>
			<motion.button
				type="button"
				tabIndex={-1}
				aria-label={t("app.close")}
				className="fixed inset-x-0 top-0 bottom-[calc(var(--tabbar-height)+var(--spacing-4)+var(--dock-bottom-inset,env(safe-area-inset-bottom)))] touch-none bg-linear-to-b from-[color-mix(in_srgb,var(--color-bg-overlay)_16%,transparent)] from-85% to-transparent"
				onClick={close}
				initial={{ opacity: 0 }}
				animate={{ opacity: 1 }}
				exit={{ opacity: 0 }}
				transition={{ duration: reduce ? 0 : 0.14 }}
			/>
			<motion.div
				ref={list}
				data-bot-dock-list
				role="group"
				aria-label={t("bots.switchBot")}
				className="glass-sheet relative flex max-h-[min(58dvh,calc(var(--app-height,100dvh)-var(--native-root-dock-height)-var(--safe-area-top,0px)))] w-[min(100%,var(--width-menu)*0.8)] select-none touch-pan-y flex-col gap-[var(--spacing-1)] overflow-y-auto overscroll-contain rounded-[calc(var(--radius-panel)+var(--spacing-2))] p-[var(--spacing-1)] [scrollbar-width:none] [@media(prefers-reduced-transparency:no-preference)_and_(prefers-contrast:no-preference)]:bg-[color-mix(in_srgb,var(--color-bg-surface)_76%,transparent)]! backdrop-blur-2xl backdrop-saturate-150"
				style={{ originX: 0.2, originY: 1 }}
				initial={reduce ? false : { opacity: 0, scale: 0.72, y: 12 }}
				animate={{ opacity: 1, scale: 1, y: 0 }}
				exit={reduce ? {} : { opacity: 0, scale: 0.84, y: 8, transition: { duration: 0.13 } }}
				transition={{ type: "spring", stiffness: 460, damping: 31, mass: 0.73, opacity: { duration: 0.12 } }}
			>
				{choices.map((bot) => {
					const active = bot.id === current;
					return (
						<button
							type="button"
							key={bot.id}
							aria-current={active || undefined}
							title={bot.displayName}
							className={cn(row, active && "bg-[var(--color-bg-selected)]")}
							onClick={() => {
								close();
								if (!active) open(bot.id);
							}}
						>
							<Avatar
								name={bot.displayName}
								src={bot.avatarUrl}
								color={bot.avatarColor}
								kind="bot"
								size={36}
								className="shrink-0 rounded-full!"
							/>
							<span className="flex min-w-0 flex-1 flex-col">
								<span className="truncate">{bot.displayName}</span>
								{bot.botRoleLabel?.trim() && (
									<span className="truncate text-caption font-normal text-[var(--color-text-secondary)]">
										{bot.botRoleLabel.trim()}
									</span>
								)}
							</span>
							{active ? (
								<Check
									size={ICON_SIZE.md}
									className="me-[var(--spacing-1)] shrink-0 text-[var(--color-accent-text)]"
									aria-hidden
								/>
							) : bot.unread > 0 ? (
								<UnreadBadge count={bot.unread} dot={bot.muted} />
							) : null}
						</button>
					);
				})}
				<button
					type="button"
					className={cn(row, "text-[var(--color-text-secondary)]")}
					onClick={() => {
						close();
						create();
					}}
				>
					<span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--color-bg-subtle)]">
						<Plus size={ICON_SIZE.md} aria-hidden />
					</span>
					<span className="truncate">{t("chatActions.createBot")}</span>
				</button>
			</motion.div>
		</div>
	);
}
