import type { BriefResponse } from "@yonder/protocol";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { useTranslation } from "react-i18next";

/** Only an explicit menu action opens a summary. Keep the original message and scroll position intact. */
export function BriefDialog({
	request,
}: {
	request: { isPending: boolean; data: BriefResponse | undefined; reset: () => void };
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const { data, isPending } = request;
	const text = data?.status === "ready" && data.summary?.trim();
	return (
		<Overlay
			open
			title={t("tasks.briefTitle")}
			mode={mode}
			size="small"
			mobilePresentation="sheet"
			closeLabel={t("app.close")}
			onClose={request.reset}
		>
			<p role="status" className="p-[var(--spacing-5)] text-body leading-relaxed wrap-anywhere">
				{text ||
					t(
						isPending
							? "tasks.briefLoading"
							: data?.status === "pending"
								? "tasks.briefPending"
								: "tasks.briefUnavailable",
					)}
			</p>
		</Overlay>
	);
}
