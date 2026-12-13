import { InteractionCard, InteractionCardActions } from "@yonder/chat-presentation";
import type { OutwardRequestCard as Card, OutwardRequestAction } from "@yonder/protocol";
import { Button, InlineError, TextArea } from "@yonder/ui-components";
import { ApiError, useOutwardActions } from "@yonder/ui-data";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { MessagesSquare } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

export function OutwardRequestCard({
	card,
	conversationId,
	body,
	draft,
	canCancel,
	openLinked,
}: {
	card: Card;
	conversationId: string;
	body?: string | null;
	draft?: string | undefined;
	canCancel?: boolean;
	openLinked?: (() => void) | undefined;
}) {
	const { t } = useTranslation();
	const { act } = useOutwardActions(conversationId);
	const [reply, setReply] = useState("");
	const [confirmCancel, setConfirmCancel] = useState(false);
	const current = act.data?.id === card.id && card.state === "open" ? act.data : card;
	const owner = current.owner;
	const pending = current.state === "open";
	const submit = (input: OutwardRequestAction) => {
		if (pending && !act.isPending) act.mutate({ id: card.id, input });
	};
	const stateKey = {
		open: "relayOpen",
		answered: current.decision === "approve" ? "relayApproved" : "relayAnswered",
		expired: "relayExpired",
		cancelled: "relayCancelled",
		declined: "relayDeclined",
	}[current.state];
	const title = t("visits.relayTitle");
	const text = reply.trim();
	return (
		<InteractionCard
			as="div"
			title={owner ? t("visits.relayFrom", { name: owner.visitorName }) : title}
			label={title}
			glyph={<MessagesSquare aria-hidden size={ICON_SIZE.md} />}
			detail={<span role="status">{t(`visits.${stateKey}`)}</span>}
		>
			{owner || body ? (
				<div className="interaction-card-result whitespace-pre-wrap [overflow-wrap:anywhere]">
					<p>{owner ? owner.question : body}</p>
					{owner?.why ? <p>{owner.why}</p> : null}
					{owner?.priorReply ? (
						<p className="interaction-card-status">{t("visits.relayPrior", { reply: owner.priorReply })}</p>
					) : null}
				</div>
			) : null}
			{pending && owner ? (
				<>
					<TextArea
						className="min-h-[calc(3*var(--text-body--line-height))]!"
						rows={2}
						aria-label={t("visits.relayReply")}
						placeholder={t("visits.relayReply")}
						maxLength={8000}
						value={reply}
						disabled={act.isPending}
						onChange={(event) => setReply(event.target.value)}
					/>
					<InteractionCardActions as="div">
						{draft && draft !== reply ? (
							<Button variant="link" disabled={act.isPending} onClick={() => setReply(draft)}>
								{t("visits.relayUseDraft")}
							</Button>
						) : null}
						<Button disabled={act.isPending} onClick={() => submit({ action: "decline" })}>
							{t("visits.relayDecline")}
						</Button>
						<Button
							variant="primary"
							disabled={act.isPending}
							onClick={() => submit(text ? { action: "reply", text: reply } : { action: "approve" })}
						>
							{t(text ? "visits.relaySend" : "visits.relayApprove")}
						</Button>
					</InteractionCardActions>
				</>
			) : null}
			{pending && canCancel ? (
				<InteractionCardActions as="div">
					{confirmCancel ? (
						<>
							<span className="interaction-card-status self-center">{t("visits.relayCancelAsk")}</span>
							<Button variant="ghost" disabled={act.isPending} onClick={() => setConfirmCancel(false)}>
								{t("visits.relayKeep")}
							</Button>
							<Button variant="danger" loading={act.isPending} onClick={() => submit({ action: "cancel" })}>
								{t("visits.relayCancelConfirm")}
							</Button>
						</>
					) : (
						<Button disabled={act.isPending} onClick={() => setConfirmCancel(true)}>
							{t("visits.relayCancel")}
						</Button>
					)}
				</InteractionCardActions>
			) : null}
			{pending && act.error ? (
				<InlineError>{t(act.error instanceof ApiError ? act.error.messageKey : "app.loadFailed")}</InlineError>
			) : null}
			{openLinked ? (
				<Button size="sm" variant="link" className="self-start" onClick={openLinked}>
					{t(owner ? "visits.relayOpenVisit" : "visits.relayOpenMain")}
				</Button>
			) : null}
		</InteractionCard>
	);
}
