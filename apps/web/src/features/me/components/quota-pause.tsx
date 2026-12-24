import { SystemNotice } from "@yonder/chat-presentation";
import { Button } from "@yonder/ui-components";
import { useQuota, useRunActions } from "@yonder/ui-data";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { dailyQuota, ResetButton } from "./quota-daily.tsx";

export function QuotaPause({
	messageId,
	userMessageId,
	runId,
	legacy,
}: {
	messageId: string;
	userMessageId: string;
	runId: string;
	legacy: ReactNode;
}) {
	const { t } = useTranslation();
	const { data } = useQuota();
	const { retry } = useRunActions();
	if (!data || !dailyQuota(data)) return legacy;
	const exhausted = data.pools.main.remaining <= 0;
	const resume = () => retry.mutate({ messageId: userMessageId, runId });
	return (
		<SystemNotice
			as="div"
			role="alert"
			tone="action"
			messageId={messageId}
			action={
				retry.isSuccess ? null : exhausted ? (
					<ResetButton quota={data} resume={resume} />
				) : (
					<Button variant="link" size="sm" loading={retry.isPending} onClick={resume}>
						{t("me.quota.continueTask")}
					</Button>
				)
			}
		>
			{t(
				retry.isSuccess
					? "me.quota.continued"
					: retry.isError
						? "me.quota.resumeError"
						: exhausted
							? "me.quota.paused"
							: "me.quota.pausedTask",
			)}
		</SystemNotice>
	);
}
