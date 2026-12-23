import { Button } from "@yonder/ui-components";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useShellChrome } from "../layout/shell-context.tsx";
import { Overlay } from "./overlay.tsx";

export interface ConfirmDialogProps {
	open: boolean;
	title: string;
	body?: ReactNode;
	/** The word on the button that does it, e.g. 删除, 解除连接. */
	confirmLabel: string;
	cancelLabel: string;
	closeLabel: string;
	/** Kept in the props so every caller has one shape; a confirm card has no header row, so there is no back control. */
	backLabel?: string;
	onConfirm: () => void;
	onCancel: () => void;
	/** `danger` commits something that cannot be undone; `primary` is an ordinary yes (restart, continue). */
	tone?: "danger" | "primary";
	/** Kept for compatibility; confirm dialogs never render a decorative icon. */
	compact?: boolean;
	busy?: boolean | undefined;
	error?: string | null | undefined;
}

/**
 * Every destructive or hard-to-undo action asks here first (docs/settings-forms.md): one question,
 * not a form. A centred confirm card on both mobile and desktop: the question, optional consequence,
 * then two action buttons; no header row, no decorative icon, no X, no lines.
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
	busy = false,
	error,
}: ConfirmDialogProps) {
	const { mode } = useShellChrome();
	const danger = tone === "danger";
	const hasBody = body != null && body !== false && body !== true && body !== "";
	const handleCancel = () => {
		if (busy) return;
		onCancel();
	};
	const handleConfirm = () => {
		if (busy) return;
		onConfirm();
	};
	return (
		<Overlay
			open={open}
			onClose={handleCancel}
			title={title}
			mode={mode}
			size="confirm"
			closeLabel={closeLabel}
			footer={
				<div className="flex w-full flex-wrap gap-[var(--spacing-3)]">
					<Button
						variant="secondary"
						pill
						onClick={handleCancel}
						disabled={busy}
						className="h-auto! min-h-[44px] min-w-[min(100%,96px)] flex-1 whitespace-normal py-[var(--spacing-2)] text-center [overflow-wrap:anywhere]"
					>
						{cancelLabel}
					</Button>
					<Button
						variant={danger ? "destructive" : "primary"}
						pill
						onClick={handleConfirm}
						loading={busy}
						disabled={busy}
						className="h-auto! min-h-[44px] min-w-[min(100%,96px)] flex-1 whitespace-normal py-[var(--spacing-2)] text-center [overflow-wrap:anywhere]"
					>
						{confirmLabel}
					</Button>
				</div>
			}
		>
			<div className="flex flex-col items-center p-[var(--spacing-5)] text-center [overflow-wrap:anywhere]">
				<p className="text-h3 font-semibold text-[var(--color-text-primary)]">{title}</p>
				{hasBody ? (
					<div className="mt-[var(--spacing-1)] text-body text-[var(--color-text-secondary)]">{body}</div>
				) : null}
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
