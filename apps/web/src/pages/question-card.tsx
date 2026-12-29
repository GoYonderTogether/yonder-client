import { emptyQuestionDraftAnswer, questionDraftAnswers, questionDraftPageReady } from "@yonder/chat-model";
import { InteractionCardActions, useQuestionCountdown } from "@yonder/chat-presentation";
import {
	type Attachment,
	type DesktopPermission,
	isSettingId,
	type QuestionCard as QuestionCardView,
	SETTINGS_CATALOG,
} from "@yonder/protocol";
import { Button, InlineError, LoadingRow } from "@yonder/ui-components";
import { useData, useDevices, useQuestionCardAction, useQuestionCardLocalHandoff, useSessions } from "@yonder/ui-data";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { TriangleAlert, WifiOff } from "lucide-react";
import { type ReactNode, useEffect, useReducer, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { hasLiveDeviceSnapshot } from "../lib/device-presence.ts";
import { focusSameHostDesktop } from "../lib/host-bridge-runtime.tsx";
import { isTauri } from "../lib/keychain.ts";
import { CardReceipt, QuestionCardAnswers, QuestionCardFields, QuestionFrame } from "./question-card-fields.tsx";
import { SettingAction } from "./setting-action.tsx";
import { useQuestionDraft } from "./use-question-draft.ts";

// Legacy options send text on tap. Fixed actions in AgentCardMessage must only send action IDs.
export function WrittenReply({ send }: { send: ((body: string) => void) | undefined }) {
	const { t } = useTranslation();
	const [answer, change] = useState(emptyQuestionDraftAnswer);
	const body = answer.text.trim();
	return (
		<>
			<QuestionCardFields
				question={{ id: "reply", kind: "single", question: t("questionCards.custom") }}
				answer={answer}
				change={change}
				disabled={!send}
			/>
			{answer.custom ? (
				<InteractionCardActions as="div">
					<Button variant="primary" disabled={!send || !body} onClick={() => send?.(body)}>
						{t("questionCards.reply")}
					</Button>
				</InteractionCardActions>
			) : null}
		</>
	);
}

function OnDevice({
	cardId,
	target,
	connectorTitle,
	children,
}: {
	cardId: string;
	target: QuestionCardView["settingDevice"];
	connectorTitle: string | undefined;
	children: ReactNode;
}) {
	const { t } = useTranslation();
	const sessions = useSessions({ enabled: !!target });
	const local =
		!!target?.id && sessions.data?.items.some((session) => session.current && session.deviceId === target.id);
	const remoteConnector = connectorTitle !== undefined && !!target && local === false;
	const devices = useDevices({ enabled: remoteConnector || (!!target && !isTauri()), live: remoteConnector });
	const handoff = useQuestionCardLocalHandoff(cardId);
	const [sent, setSent] = useState(false);
	if (!target) return children;
	if (sessions.isPending) return <LoadingRow label={t("app.loading")} />;
	if (sessions.isError)
		return (
			<InlineError onRetry={() => void sessions.refetch()} retryLabel={t("app.retry")}>
				{t("questionCards.useDevice", { device: target.name })}
			</InlineError>
		);
	if (!local) {
		const available = hasLiveDeviceSnapshot(devices);
		const device = available ? devices.data?.items.find((item) => item.id === target.id) : undefined;
		if (connectorTitle !== undefined) {
			if (devices.isPending && !devices.isPaused) return <LoadingRow label={t("app.loading")} />;
			if (!available)
				return (
					<InlineError onRetry={() => void devices.refetch()} retryLabel={t("app.retry")}>
						{t("connectors.requestDevicesFault")}
					</InlineError>
				);
			if (!device || device.status === "offline") {
				const Icon = device ? WifiOff : TriangleAlert;
				const message = !device
					? "connectors.unavailable"
					: device.platform === "ios" || device.platform === "android"
						? "me.devices.offline"
						: "connectors.requestDeviceOffline";
				return (
					<InlineError>
						<span className="flex items-start gap-[var(--spacing-2)]">
							<Icon aria-hidden size={ICON_SIZE.md} className="shrink-0" />
							<span className="min-w-0 [overflow-wrap:anywhere]">
								{connectorTitle.includes(target.name) ? null : `${target.name} · `}
								{t(message)}
							</span>
						</span>
					</InlineError>
				);
			}
		}
		const sameHostConnected =
			!isTauri() && !!target.id && device?.status === "online" && device.topology?.sameHostWithCurrent === true;
		if (sameHostConnected) {
			return (
				<div className="flex flex-col gap-[var(--spacing-2)]">
					{sent ? (
						<p className="interaction-card-status" role="status">
							{t("questionCards.handoffSent", { device: target.name })}
						</p>
					) : null}
					<InteractionCardActions as="div">
						<Button
							variant="primary"
							loading={handoff.isPending}
							onClick={() => {
								handoff.mutate(undefined, {
									onSuccess: (response) => {
										setSent(true);
										if (response.bridgePort && response.focusNonce) {
											void focusSameHostDesktop(response.bridgePort, response.focusNonce);
										}
									},
								});
							}}
						>
							{t("questionCards.openOnDesktop", { device: target.name })}
						</Button>
					</InteractionCardActions>
				</div>
			);
		}
		return (
			<p className="interaction-card-status" role="status">
				{t("questionCards.useDevice", { device: target.name })}
			</p>
		);
	}
	return children;
}

export function QuestionCard({
	createdAt,
	id,
	conversationId,
	personId,
	botId,
	card,
	attachments,
	disconnected,
}: {
	id: string;
	conversationId: string;
	personId: string | undefined;
	botId?: string;
	card: QuestionCardView;
	createdAt?: string;
	attachments: readonly Attachment[];
	disconnected: boolean;
}) {
	const { t } = useTranslation();
	const mutation = useQuestionCardAction(id, conversationId, personId);
	const submitting = useRef(false);
	const attempt = useRef<{ signature: string; nonce: string } | null>(null);
	const { storage } = useData();
	const permission = (card as QuestionCardView & { settingPermission?: DesktopPermission }).settingPermission;
	const desktop =
		card.settingDevice &&
		(card.setting === "system-permissions" || (card.setting === "connector-desktop" && permission === "accessibility"));
	// The continuation is created just after its message. Start the same ten-minute window conservatively.
	const expires = desktop && createdAt ? Date.parse(createdAt) + 10 * 60_000 : NaN;
	const remaining = useQuestionCountdown(card.state === "waiting" ? card.deadlineAt : undefined);
	const expired = Date.now() >= expires;
	const [, recheck] = useReducer((n: number) => n + 1, 0);
	useEffect(() => {
		if (card.state !== "open" || !Number.isFinite(expires) || expired) return;
		const timer = setTimeout(recheck, Math.max(0, expires - Date.now()));
		return () => clearTimeout(timer);
	}, [expires, expired, card.state]);
	const resumeKey =
		desktop && personId && Number.isFinite(expires)
			? JSON.stringify(["desktop-permission", personId, conversationId, id, card.settingDevice?.id])
			: undefined;
	const settled = card.state !== "waiting" && card.state !== "open";
	useEffect(() => {
		if (resumeKey && (settled || expired)) storage.remove(resumeKey);
	}, [storage, resumeKey, settled, expired]);
	const { draft, save } = useQuestionDraft(
		card.setting !== undefined ? undefined : personId,
		conversationId,
		id,
		settled,
	);
	const page = Math.min(draft?.page ?? 0, card.questions.length - 1);
	const answers = card.questions.flatMap((question) => {
		const answer = card.answers?.find((answer) => answer.questionId === question.id);
		return answer ? [{ question, answer }] : [];
	});
	const question = (settled ? answers[0]?.question : card.questions[page]) ?? card.questions[0];
	if (!question) return null;

	const multiple = card.questions.length > 1;
	const last = page === card.questions.length - 1;
	const late = Boolean(card.deadlineAt && (card.state === "open" || remaining === 0));
	const disabled = mutation.isPending || !personId;
	const selected = draft?.answers[question.id] ?? emptyQuestionDraftAnswer;
	const setting = isSettingId(card.setting) ? card.setting : undefined;
	const outgoing = setting
		? [{ questionId: "setting", optionIds: ["confirm"] }]
		: draft
			? questionDraftAnswers(card.questions, draft)
			: [];
	const pageReady = draft && questionDraftPageReady(question, draft);
	const canSubmit =
		Boolean(setting) ||
		(outgoing.length > 0 && draft && card.questions.every((item) => questionDraftPageReady(item, draft)));
	const time = card.answeredLate
		? t("questionCards.lateAnswer")
		: late
			? t("questionCards.lateAvailable")
			: remaining !== null
				? `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`
				: "";
	const marker = (
		<span className="flex flex-wrap items-baseline gap-[var(--spacing-2)]">
			{multiple && !settled ? (
				<span>
					{page + 1} / {card.questions.length}
				</span>
			) : null}
			{time ? (
				<span role={late ? "status" : settled ? undefined : "timer"}>
					{!late && !settled ? <span className="sr-only">{t("questionCards.timeRemaining")} </span> : null}
					{time}
				</span>
			) : null}
		</span>
	);

	function submit(action: "answer" | "skip") {
		if (submitting.current || settled || disconnected || disabled || (action === "answer" && !canSubmit)) return;
		if (action === "answer" && Date.now() >= expires) return;
		if (resumeKey && action === "skip") storage.remove(resumeKey);
		const signature = JSON.stringify(action === "answer" ? outgoing : action);
		if (attempt.current?.signature !== signature) attempt.current = { signature, nonce: crypto.randomUUID() };
		const core = { version: card.version, clientNonce: attempt.current.nonce };
		submitting.current = true;
		mutation.mutate(action === "answer" ? { ...core, action, answers: outgoing } : { ...core, action }, {
			onSettled: () => {
				submitting.current = false;
			},
		});
	}

	const skip = (
		<Button
			variant="secondary"
			disabled={disabled || disconnected}
			loading={mutation.isPending && mutation.variables?.action === "skip"}
			onClick={() => submit("skip")}
		>
			{t("questionCards.skip")}
		</Button>
	);
	return (
		<QuestionFrame
			question={question}
			setting={card.setting !== undefined}
			settled={settled}
			marker={(multiple && !settled) || time ? marker : undefined}
		>
			{settled ? (
				card.state === "answered" && setting ? (
					<CardReceipt
						label={t(
							"connectorId" in SETTINGS_CATALOG[setting] || permission || desktop
								? "questionCards.permissionGranted"
								: SETTINGS_CATALOG[setting].mode === "panel"
									? "questionCards.settingsOpened"
									: "questionCards.settingsUpdated",
						)}
					/>
				) : card.state === "answered" ? (
					<QuestionCardAnswers answers={answers} />
				) : (
					<p className="interaction-card-status" role="status">
						{t(`questionCards.${card.state}`)}
					</p>
				)
			) : expired ? (
				<p className="interaction-card-status" role="status">
					{t("questionCards.permissionExpired")}
				</p>
			) : setting && !desktop && mutation.isError && mutation.variables?.action === "answer" ? (
				<InteractionCardActions as="div">
					<Button disabled={disabled || disconnected} onClick={() => submit("answer")}>
						{t("app.retry")}
					</Button>
				</InteractionCardActions>
			) : setting ? (
				<OnDevice
					cardId={id}
					target={card.settingDevice}
					connectorTitle={"connectorId" in SETTINGS_CATALOG[setting] ? question.question : undefined}
				>
					<SettingAction
						settingCardId={id}
						resumeKey={resumeKey}
						settingPermission={permission}
						panelQuestion={personId ? { conversationId, personId, version: card.version } : undefined}
						deviceId={card.settingDevice?.id}
						setting={setting}
						botId={botId}
						skip={skip}
						disabled={disabled || disconnected}
						onApplied={() => submit("answer")}
					/>
				</OnDevice>
			) : card.setting !== undefined ? (
				<InteractionCardActions as="div">{skip}</InteractionCardActions>
			) : !draft && personId ? (
				<LoadingRow label={t("app.loading")} />
			) : (
				<>
					<QuestionCardFields
						question={question}
						answer={selected}
						attachments={attachments}
						disabled={disabled}
						change={(answer) => {
							if (draft) save({ ...draft, answers: { ...draft.answers, [question.id]: answer } });
						}}
					/>
					<InteractionCardActions as="div">
						{skip}
						{draft && page > 0 ? (
							<Button disabled={disabled} onClick={() => save({ ...draft, page: page - 1 })}>
								{t("questionCards.back")}
							</Button>
						) : null}
						<Button
							variant="primary"
							loading={mutation.isPending && mutation.variables?.action === "answer"}
							disabled={disabled || (last && disconnected) || !(last ? canSubmit : pageReady)}
							onClick={() => {
								if (last) submit("answer");
								else if (draft) save({ ...draft, page: page + 1 });
							}}
						>
							{t(last ? (multiple ? "questionCards.submit" : "questionCards.reply") : "questionCards.next")}
						</Button>
					</InteractionCardActions>
				</>
			)}
			{!settled && mutation.isError ? <InlineError>{t("questionCards.submitFailed")}</InlineError> : null}
		</QuestionFrame>
	);
}
