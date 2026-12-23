import type { MemoryVisibility as Visibility } from "@yonder/protocol";
import { cn } from "@yonder/ui-components";
import { ConfirmDialog, useDismiss } from "@yonder/ui-shell";
import { ChevronDown, Globe, Lock, LockKeyhole } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export const VISIBILITY = {
	private: { Icon: LockKeyhole, label: "memory.private" },
	public: { Icon: Globe, label: "memory.public" },
	secret: { Icon: Lock, label: "memory.secret" },
} as const;

const LEVELS = ["private", "public", "secret"] as const;

/**
 * The quiet mark on a card or a list row (24 第三节、第五节). Private is the default and shows
 * nothing; public and secret each get one small icon, named on hover and to assistive tech.
 */
export function VisibilityMark({ visibility }: { visibility: Visibility | undefined }) {
	const { t } = useTranslation();
	if (!visibility || visibility === "private") return null;
	const { Icon, label } = VISIBILITY[visibility];
	return (
		<span title={t(label)} className="inline-flex shrink-0 text-[var(--color-text-tertiary)]">
			<Icon size={14} aria-label={t(label)} role="img" />
		</span>
	);
}

/**
 * The label on a file's own page, where visibility is changed (24 第五节). All three levels are
 * shown here. Public and secret each change who or what can read the file, so they ask once;
 * going back to private only narrows it and does not ask.
 */
export function VisibilityControl({
	visibility,
	disabled,
	busy,
	onChange,
}: {
	visibility: Visibility;
	disabled: boolean;
	busy: boolean;
	onChange: (visibility: Visibility) => void;
}) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const [asking, setAsking] = useState<"public" | "secret" | null>(null);
	const root = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const previous = useRef(visibility);
	useEffect(() => {
		if (busy || disabled || previous.current !== visibility) {
			setOpen(false);
			setAsking(null);
		}
		previous.current = visibility;
	}, [visibility, disabled, busy]);
	useEffect(() => {
		if (!open) return;
		const outside = (event: Event) => {
			if (!root.current?.contains(event.target as Node)) setOpen(false);
		};
		document.addEventListener("pointerdown", outside);
		return () => {
			document.removeEventListener("pointerdown", outside);
		};
	}, [open]);
	useDismiss(
		open,
		() => {
			setOpen(false);
			triggerRef.current?.focus();
		},
		30,
	);
	const { Icon, label } = VISIBILITY[visibility];
	const pick = (level: Visibility) => {
		setOpen(false);
		if (disabled || busy || level === visibility) return;
		if (level === "private") onChange(level);
		else {
			triggerRef.current?.focus();
			setAsking(level);
		}
	};
	return (
		<div ref={root} className="relative flex flex-col gap-[var(--spacing-2)]">
			<button
				ref={triggerRef}
				type="button"
				aria-haspopup="menu"
				aria-expanded={open}
				aria-label={`${t("memory.visibility")}: ${t(label)}`}
				disabled={disabled || busy}
				onClick={() => {
					if (disabled || busy) return;
					setOpen((prev) => !prev);
				}}
				className={cn(
					"inline-flex h-[var(--control-sm)] w-fit items-center gap-[var(--spacing-1)] rounded-[var(--radius-full)] px-[var(--spacing-3)] text-caption",
					"bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)]",
					"focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] disabled:cursor-not-allowed disabled:opacity-60",
				)}
			>
				<Icon size={14} aria-hidden />
				{t(label)}
				<ChevronDown size={14} aria-hidden />
			</button>
			{open ? (
				<div
					role="menu"
					aria-label={t("memory.visibility")}
					className="absolute top-full left-0 z-50 mt-[var(--spacing-1)] min-w-max rounded-[var(--radius-control)] glass-sheet p-[var(--spacing-1)]"
				>
					{LEVELS.map((level) => {
						const item = VISIBILITY[level];
						return (
							<button
								key={level}
								type="button"
								role="menuitemradio"
								aria-checked={level === visibility}
								disabled={disabled || busy}
								onClick={() => pick(level)}
								className="flex w-full items-center gap-[var(--spacing-3)] rounded-[var(--radius-control-sm)] px-[var(--spacing-3)] py-[var(--spacing-2)] text-start text-body text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)] focus-visible:bg-[var(--color-bg-hover)] aria-checked:font-medium"
							>
								<item.Icon size={16} aria-hidden />
								{t(item.label)}
							</button>
						);
					})}
				</div>
			) : null}
			{asking ? (
				<ConfirmDialog
					open
					title={t(asking === "public" ? "memory.makePublic" : "memory.makeSecret")}
					body={t(asking === "public" ? "memory.makePublicQuestion" : "memory.makeSecretQuestion")}
					confirmLabel={t(asking === "public" ? "memory.makePublic" : "memory.makeSecret")}
					cancelLabel={t("app.cancel")}
					closeLabel={t("app.close")}
					tone="primary"
					busy={busy}
					onCancel={() => {
						if (!busy) setAsking(null);
					}}
					onConfirm={() => {
						if (busy) return;
						if (disabled || asking === visibility) {
							setAsking(null);
							return;
						}
						onChange(asking);
						setAsking(null);
					}}
				/>
			) : null}
		</div>
	);
}
