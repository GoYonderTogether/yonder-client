import { ApiError, useOutwardActions } from "@yonder/ui-data";
import { useTranslation } from "react-i18next";

export interface VisitRelayInput {
	conversationId: string;
	messageId: string | undefined;
	pending: boolean;
}

export interface VisitRelayAction {
	run: () => void;
	disabled: boolean;
}

/** 「请 Bot 转达」 lives in the composer + menu; its progress and errors stay as one status line. */
export function useVisitRelay(relay: VisitRelayInput | undefined, disconnected: boolean) {
	const { t } = useTranslation();
	const { ask } = useOutwardActions(relay?.conversationId ?? "");
	if (!relay) return { action: undefined, status: null };
	const { messageId } = relay;
	const action: VisitRelayAction = {
		run: () => {
			if (messageId) ask.mutate(messageId);
		},
		disabled: disconnected || !messageId || ask.isPending || (ask.isSuccess && ask.variables === messageId),
	};
	const error = ask.error;
	const open = relay.pending || (ask.data?.state === "open" && ask.variables === messageId);
	const status =
		open || error ? (
			<p
				role={error ? "alert" : "status"}
				className={`text-caption ${error ? "text-[var(--color-danger)]" : "text-[var(--color-text-secondary)]"}`}
			>
				{error
					? t(
							error instanceof ApiError
								? error.status === 429
									? "visits.relayRateLimit"
									: error.code === "conflict_version"
										? "visits.relayAlreadyOpen"
										: error.messageKey
								: "app.loadFailed",
						)
					: t("visits.relayOpen")}
			</p>
		) : null;
	return { action, status };
}
