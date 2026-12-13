import { InteractionCard } from "@yonder/chat-presentation";
import type { MemberCard } from "@yonder/protocol";
import { Button, InlineError } from "@yonder/ui-components";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { MemberHeader } from "../features/members/index.ts";

/**
 * The owner's namecard draft: one row that opens the exact visitor card the action would publish.
 * The preview is the same read-only identity renderer a visitor sees, so nothing private leaks.
 */
export function NamecardReviewCard({
	title,
	preview,
	canPublish,
	busy,
	disconnected,
	error,
	onPublish,
	onRetry,
}: {
	title: string;
	preview: MemberCard;
	/** The card is open and still offers the publish action. */
	canPublish: boolean;
	busy: boolean;
	disconnected: boolean;
	error: "stale" | "failed" | undefined;
	onPublish: () => void;
	onRetry: () => void;
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const [reviewing, setReviewing] = useState(false);
	return (
		<section className="w-full min-w-0 max-w-[var(--width-form)]" aria-label={title}>
			<InteractionCard
				as="div"
				title={title}
				{...(canPublish
					? {
							onOpen: () => setReviewing(true),
							"aria-haspopup": "dialog" as const,
							detail: t("me.namecard.review"),
							marker: <ChevronRight aria-hidden size={ICON_SIZE.sm} />,
						}
					: {})}
			/>
			<Overlay
				open={reviewing && canPublish}
				onClose={() => !busy && setReviewing(false)}
				title={t("me.namecard.reviewTitle")}
				mode={mode}
				closeLabel={t("app.close")}
				mobileBackLabel={t("app.back")}
				footer={
					<>
						{error ? (
							<InlineError
								className="w-full"
								{...(error === "failed" && !disconnected ? { onRetry, retryLabel: t("app.retry") } : {})}
							>
								{t(`me.namecard.${error === "stale" ? "stale" : "publishFailed"}`)}
							</InlineError>
						) : null}
						<Button onClick={() => setReviewing(false)} disabled={busy}>
							{t("app.cancel")}
						</Button>
						<Button
							variant="primary"
							disabled={busy || disconnected || error === "stale"}
							loading={busy}
							onClick={onPublish}
						>
							{t("me.namecard.publish")}
						</Button>
					</>
				}
			>
				<MemberHeader card={preview} />
			</Overlay>
		</section>
	);
}
