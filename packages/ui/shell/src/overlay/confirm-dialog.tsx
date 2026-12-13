import { Button } from "@yonder/ui-components";
import { Info, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useShellChrome } from "../layout/shell-context.tsx";
import { Overlay } from "./overlay.tsx";

export interface ConfirmDialogProps {
	open: boolean;
	title: string;
	body: ReactNode;
	/** The word on the button that does it, e.g. 删除, 解除连接. */
	confirmLabel: string;
	cancelLabel: string;
	closeLabel: string;
	/** Kept in the props so every caller has one shape; an alert has no header row, so there is no back control. */
	backLabel?: string;
	onConfirm: () => void;
	onCancel: () => void;
	/** `danger` commits something that cannot be undone; `primary` is an ordinary yes (restart, continue). */
	tone?: "danger" | "primary";
	/** Omit the icon for compact confirmations. */
	compact?: boolean;
	busy?: boolean | undefined;
	error?: string | null | undefined;
}

/**
 * Every destructive or hard-to-undo action asks here first (docs/settings-forms.md): one question,
 * not a form. A centred alert card on a desktop and a bottom sheet on a phone: an icon circle, the
 * question, one line of consequence, then two equal buttons; no header row, no X, no lines.
 */
export function ConfirmDialog({
	open,
	title,
	body,
	confirmLabel,
	cancelLabel,
	closeLabel,
	onConfirm,
	onCancel,
	tone = "danger",
	compact = false,
	busy = false,
	error,
}: ConfirmDialogProps) {
	const { mode } = useShellChrome();
	const danger = tone === "danger";
	const Icon = danger ? TriangleAlert : Info;
	return (
		<Overlay
			open={open}
			onClose={onCancel}
			title={title}
			mode={mode}
			size="alert"
			closeLabel={closeLabel}
			mobilePresentation="sheet"
			footer={
				<div className="grid w-full grid-cols-2 gap-[var(--spacing-3)]">
					<Button variant="secondary" pill onClick={onCancel} disabled={busy}>
						{cancelLabel}
					</Button>
					<Button variant={danger ? "destructive" : "primary"} pill onClick={onConfirm} loading={busy}>
						{confirmLabel}
					</Button>
				</div>
			}
		>
			<div className="flex flex-col items-center p-[var(--spacing-5)] text-center [overflow-wrap:anywhere]">
				{!compact ? (
					<span
						aria-hidden="true"
						className={
							danger
								? "flex size-[var(--control-lg)] shrink-0 items-center justify-center rounded-[var(--radius-full)] bg-[var(--color-danger-subtle)] text-[var(--color-danger)]"
								: "flex size-[var(--control-lg)] shrink-0 items-center justify-center rounded-[var(--radius-full)] bg-[var(--color-accent-subtle)] text-[var(--color-accent-text)]"
						}
					>
						<Icon className="size-[var(--icon-lg)]" />
					</span>
				) : null}
				<p className="text-h3 font-semibold text-[var(--color-text-primary)] not-first:mt-[var(--spacing-4)]">
					{title}
				</p>
				<p className="mt-[var(--spacing-1)] text-body text-[var(--color-text-secondary)]">{body}</p>
				{error ? (
					<p role="alert" className="mt-[var(--spacing-3)] text-caption text-[var(--color-danger)]">
						{error}
					</p>
				) : null}
			</div>
		</Overlay>
	);
}

export function DiscardChangesDialog(props: Pick<ConfirmDialogProps, "open" | "body" | "onConfirm" | "onCancel">) {
	const { t } = useTranslation();
	return (
		<ConfirmDialog
			{...props}
			title={t("app.discardChanges")}
			confirmLabel={t("app.discardChanges")}
			cancelLabel={t("app.cancel")}
			closeLabel={t("app.close")}
			backLabel={t("app.back")}
		/>
	);
}
