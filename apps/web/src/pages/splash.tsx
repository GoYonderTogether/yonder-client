/**
 * Shown while the first refresh decides whether a session exists. Neutral on purpose: neither the
 * app nor the sign-in screen, so a returning user sees no flash of either.
 */
export function Splash() {
	return (
		<div className="flex min-h-dvh items-center justify-center bg-[var(--color-bg-base)]">
			<span
				role="status"
				aria-label="loading"
				className="size-6 animate-spin rounded-full border-2 border-[var(--color-border-default)] border-t-[var(--color-accent)]"
			/>
		</div>
	);
}

import { Button } from "@yonder/ui-components";
import { useTranslation } from "react-i18next";

export function SessionPending({ booting }: { booting: boolean }) {
	const { t } = useTranslation();
	if (booting) return <Splash />;
	return (
		<div className="flex min-h-dvh flex-col items-center justify-center gap-[var(--spacing-3)] bg-[var(--color-bg-base)]">
			<p role="alert">{t("app.sessionUnavailable")}</p>
			<Button variant="secondary" onClick={() => window.location.reload()}>
				{t("app.retry")}
			</Button>
		</div>
	);
}
