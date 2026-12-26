import type { ItemState } from "@yonder/protocol";
import { cn } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Check, Circle, Minus, Pause, Undo2, X } from "lucide-react";
import { useTranslation } from "react-i18next";

export function ItemCheck({
	state,
	title,
	marked,
	onToggle,
}: {
	state: ItemState | "upcoming";
	title: string;
	marked: boolean;
	onToggle?: (() => void) | undefined;
}) {
	const { t } = useTranslation();
	const done = marked || state === "completed";
	const Glyph = done
		? Check
		: state === "paused"
			? Pause
			: state === "waiting_user"
				? Minus
				: state === "failed" || state === "cancelled"
					? X
					: Circle;
	const interactive = onToggle && (marked || (!done && state !== "cancelled"));
	const label = t(marked ? "tasks.activityUndoMark" : "tasks.activityMark");
	const icon = (
		<span
			aria-hidden
			className={cn(
				"grid size-3.5 place-items-center rounded-full",
				done
					? "bg-[var(--color-text-primary)] text-[var(--color-bg-surface)]"
					: state === "waiting_user"
						? "bg-[var(--color-pool-external)] text-white"
						: state === "failed"
							? "bg-[var(--color-danger)] text-[var(--color-bg-surface)]"
							: "text-[var(--color-text-tertiary)]",
				interactive && "group-hover/check:hidden group-focus-visible/check:hidden",
			)}
		>
			<Glyph size={Glyph === Circle ? ICON_SIZE.sm : ICON_SIZE.sm - 6} strokeWidth={Glyph === Circle ? 1.5 : 3} />
		</span>
	);
	const size = "grid size-8 shrink-0 place-items-center rounded-full pointer-coarse:size-11";
	if (!interactive)
		return (
			<span aria-hidden className={size}>
				{icon}
			</span>
		);
	const Hover = marked ? Undo2 : Check;
	return (
		<button
			type="button"
			className={cn(size, "group/check")}
			aria-label={`${label} · ${title}`}
			title={state === "running" && !marked ? t("tasks.activityRunningHint") : label}
			onClick={onToggle}
		>
			{icon}
			<span
				aria-hidden
				className="hidden size-3.5 place-items-center rounded-full bg-[var(--color-text-primary)] text-[var(--color-bg-surface)] group-hover/check:grid group-focus-visible/check:grid"
			>
				<Hover size={ICON_SIZE.sm - 6} strokeWidth={2.5} />
			</span>
		</button>
	);
}
