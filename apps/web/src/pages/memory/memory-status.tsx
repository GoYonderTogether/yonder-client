import { Button } from "@yonder/ui-components";
import { ApiError } from "@yonder/ui-data";
import { useTranslation } from "react-i18next";

/** Only translated causes belong in the UI. */
export function useErrorText() {
	const { t } = useTranslation();
	return (error: Error): string =>
		error instanceof ApiError
			? t(error.messageKey, { defaultValue: t("chatActions.failed") })
			: t("chatActions.failed");
}

export function MemoryError({ error, retry, title }: { error: Error; retry?: () => void; title?: string }) {
	const { t } = useTranslation();
	const text = useErrorText();
	return (
		<div
			role="alert"
			className="flex flex-col items-start gap-[var(--spacing-2)] rounded-[var(--radius-card)] bg-[var(--color-danger-subtle)] p-[var(--spacing-4)] text-caption text-[var(--color-danger)]"
		>
			{title ? <p className="font-medium">{title}</p> : null}
			<p className="wrap-anywhere">{text(error)}</p>
			{retry ? (
				<Button size="sm" variant="secondary" onClick={retry}>
					{t("app.retry")}
				</Button>
			) : null}
		</div>
	);
}

export function MemoryLoading() {
	const { t } = useTranslation();
	return (
		<p role="status" className="p-[var(--spacing-5)] text-caption text-[var(--color-text-tertiary)]">
			{t("app.loading")}
		</p>
	);
}
