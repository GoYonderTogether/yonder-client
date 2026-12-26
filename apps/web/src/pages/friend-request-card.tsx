import { InteractionCard } from "@yonder/chat-presentation";
import { Avatar, Button, InlineError, LoadingRow } from "@yonder/ui-components";
import { ApiError, useFriendRequest, useFriendRequestActions, usePerson } from "@yonder/ui-data";
import { useTranslation } from "react-i18next";
import { PEOPLE_ENABLED } from "../app/conversation-path.ts";
import { ActionError } from "./chat-actions/action-error.tsx";

/** Historic request state is independent of today's contact relationship. */
export function FriendRequestCard({ id }: { id: string }) {
	const { t } = useTranslation();
	const person = usePerson();
	const query = useFriendRequest(id);
	const { accept } = useFriendRequestActions();
	const request = query.isError ? undefined : query.data?.request;
	const incoming = request?.recipient.id === person?.id;
	const peer = incoming ? request?.sender : request?.recipient;
	const title = t("friendRequests.title");
	const accepted = request?.status === "accepted";
	const canAccept = request?.status === "pending" && incoming;
	return (
		<InteractionCard
			as="div"
			className={accepted ? "interaction-card-receipt" : undefined}
			label={title}
			title={peer?.displayName || title}
			glyph={peer ? <Avatar name={peer.displayName} src={peer.avatarUrl} kind={peer.kind} size={32} /> : undefined}
			detail={PEOPLE_ENABLED && canAccept ? t("people.directRead") : peer ? title : undefined}
			markerAside
			marker={
				canAccept ? (
					<Button
						variant="ghost"
						className="border border-[var(--color-border)] px-[var(--spacing-3)]!"
						loading={accept.isPending}
						onClick={() => accept.mutate(id)}
					>
						{t("friendRequests.accept")}
					</Button>
				) : request ? (
					<span role="status">{t(accepted ? "friendRequests.accepted" : "friendRequests.sent")}</span>
				) : null
			}
		>
			{query.isPending ? <LoadingRow label={t("app.loading")} /> : null}
			{query.isError ? (
				<InlineError onRetry={() => void query.refetch()} retryLabel={t("app.retry")}>
					{t(query.error instanceof ApiError ? query.error.messageKey : "app.loadFailed")}
				</InlineError>
			) : canAccept ? (
				<ActionError error={accept.error} />
			) : null}
		</InteractionCard>
	);
}
