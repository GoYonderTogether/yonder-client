import { InteractionCard, InteractionCardActions } from "@yonder/chat-presentation";
import type { OutwardRequestCard as Card, OutwardRequestAction } from "@yonder/protocol";
import { Button, InlineError, TextArea } from "@yonder/ui-components";
import { ApiError, useOutwardActions } from "@yonder/ui-data";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ArrowUpRight } from "lucide-react";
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
	const [composing, setComposing] = useState(false);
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
			className={pending ? undefined : "interaction-card-receipt"}
			marker={
				openLinked ? (
					<Button
						size="sm"
						variant="ghost"
						aria-label={t(owner ? "visits.relayOpenVisit" : "visits.relayOpenMain")}
						title={t(owner ? "visits.relayOpenVisit" : "visits.relayOpenMain")}
						onClick={openLinked}
					>
						<ArrowUpRight aria-hidden size={ICON_SIZE.md} />
					</Button>
				) : null
			}
			markerAside
			detail={pending && owner ? undefined : <span role="status">{t(`visits.${stateKey}`)}</span>}
		>
			{owner || body ? (
				<div className="interaction-card-result whitespace-pre-wrap [overflow-wrap:anywhere]">
					<p>{owner ? owner.question : body}</p>
					{owner?.why ? <p className="interaction-card-status">{owner.why}</p> : null}
					{owner?.priorReply ? (
						<p className="interaction-card-status">{t("visits.relayPrior", { reply: owner.priorReply })}</p>
					) : null}
				</div>
			) : null}
			{pending && owner && !composing ? (
				<InteractionCardActions as="div">
					<Button variant="ghost" disabled={act.isPending} onClick={() => setComposing(true)}>
						{t("questionCards.reply")}
					</Button>
					<Button disabled={act.isPending} onClick={() => submit({ action: "decline" })}>
						{t("visits.relayDecline")}
					</Button>
					<Button variant="primary" disabled={act.isPending} onClick={() => submit({ action: "approve" })}>
						{t("visits.relayApprove")}
					</Button>
				</InteractionCardActions>
			) : null}
			{pending && owner && composing ? (
				<>
					<TextArea
						className="min-h-[calc(3*var(--text-body--line-height))]! border border-[var(--color-border)] focus:border-[var(--color-text-primary)]"
						autoFocus
						rows={2}
						aria-label={t("visits.relayReply")}
						placeholder={t("visits.relayReply")}
						maxLength={8000}
						value={reply}
						disabled={act.isPending}
						onChange={(event) => setReply(event.target.value)}
					/>
					<InteractionCardActions as="div">
						{draft && !reply ? (
							<Button variant="ghost" disabled={act.isPending} onClick={() => setReply(draft)}>
								{t("visits.relayUseDraft")}
							</Button>
						) : null}
						<Button disabled={act.isPending} onClick={() => setComposing(false)}>
							{t("app.cancel")}
						</Button>
						<Button
							variant="primary"
							disabled={act.isPending || !text}
							onClick={() => submit({ action: "reply", text: reply })}
						>
							{t("visits.relaySend")}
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
		</InteractionCard>
	);
}
