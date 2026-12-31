import { type ConversationGroupContext, classifyConversation } from "@yonder/chat-model";
import type { Conversation } from "@yonder/protocol";
import { Button, TextInput } from "@yonder/ui-components";
import {
	ApiError,
	chatCacheGeneration,
	useBot,
	useContacts,
	useConversations,
	useForwardMessage,
	usePerson,
} from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useInRouterContext, useNavigate } from "react-router";
import { conversationPath, isPeopleConversation, PEOPLE_ENABLED } from "../app/conversation-path.ts";
import { useAppNotice } from "../features/shared/notice.tsx";
import { SystemShareAction } from "../features/shared/share-actions.tsx";
import { copyText } from "../lib/clipboard.ts";
import { conversationTitle } from "./conversation-presentation.tsx";
import { sharedPlainText } from "./message-preview.ts";
import { RecipientPicker } from "./recipient-picker.tsx";

type ForwardPair = { conversation: Conversation; clientNonce: string; sourceId: string; note?: string };
type ForwardSource =
	| { meetingId: string }
	| { messageId: string; messageIds?: never }
	| { messageId?: never; messageIds: readonly string[] };

type ForwardProps = ForwardSource & {
	text?: string | undefined;
	minutesTitle?: string | undefined;
	personId: string | undefined;
	onClose: () => void;
	onComplete?: (() => void) | undefined;
};

export function canForwardTo(item: Conversation, viewer: ConversationGroupContext) {
	return !item.visit && (isPeopleConversation(item) || classifyConversation(item, viewer) === "own-bot");
}

export function ForwardMessageDialog(props: ForwardProps) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const [merged, setMerged] = useState<boolean>();
	const minutes = "meetingId" in props;
	const ids = minutes
		? [props.meetingId]
		: [...new Set(props.messageId === undefined ? props.messageIds : [props.messageId])];
	const count = ids.length;
	if (count > 1 && merged === undefined) {
		return (
			<Overlay open mode={mode} size="alert" title={t("chat.forwardBatchTitle", { count })} onClose={props.onClose}>
				<div className="flex flex-col gap-[var(--spacing-2)] p-[var(--spacing-3)]">
					<Button variant="ghost" onClick={() => setMerged(false)}>
						{t("chat.forwardIndividually")}
					</Button>
					<Button variant="ghost" disabled={count > 100} onClick={() => setMerged(true)}>
						{t("chat.forwardMerged")}
					</Button>
					{count > 100 && (
						<p role="alert" className="text-caption text-[var(--color-text-secondary)]">
							{t("chat.forwardMergeLimit")}
						</p>
					)}
					<Button onClick={props.onClose}>{t("app.cancel")}</Button>
				</div>
			</Overlay>
		);
	}
	const Dialog = PEOPLE_ENABLED ? PeopleForwardDialog : ForwardDialog;
	return <Dialog {...props} ids={ids} minutes={minutes} merged={Boolean(merged)} />;
}

export function TextCopyDialog({ body, title, onClose }: { body: string; title: string; onClose: () => void }) {
	const person = usePerson();
	return PEOPLE_ENABLED && person && body.trim() ? (
		<PeopleForwardDialog
			personId={person.id}
			onClose={onClose}
			copy={{ body, title }}
			minutes={false}
			merged={false}
			ids={[]}
		/>
	) : null;
}
type DeliveryProps = Pick<ForwardProps, "personId" | "onClose" | "onComplete" | "text" | "minutesTitle"> & {
	ids: string[];
	copy?: { body: string; title: string };
	minutes: boolean;
	merged: boolean;
};
function PeopleForwardDialog(props: DeliveryProps) {
	const bot = useBot();
	const contacts = useContacts();
	const viewer = { bot, contacts: contacts.data?.items, personId: props.personId };
	return useInRouterContext() ? (
		<RoutedForwardDialog {...props} viewer={viewer} />
	) : (
		<ForwardDialog {...props} viewer={viewer} />
	);
}
function RoutedForwardDialog(props: DeliveryProps & { viewer: ConversationGroupContext }) {
	const navigate = useNavigate();
	return (
		<ForwardDialog
			{...props}
			openMessage={(target, id) =>
				void navigate(conversationPath(target, props.viewer), { state: { statusMessageId: id } })
			}
		/>
	);
}

function ForwardDialog({
	ids,
	copy,
	personId,
	onClose,
	onComplete,
	viewer,
	minutes,
	merged,
	text: content,
	minutesTitle,
	openMessage,
}: DeliveryProps & { viewer?: ConversationGroupContext; openMessage?: (target: Conversation, id: string) => void }) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const notify = useAppNotice();
	const text =
		content && (minutes || minutesTitle)
			? [minutesTitle, sharedPlainText(content)].filter(Boolean).join("\n\n")
			: content;
	const conversations = useConversations();
	const forward = useForwardMessage();

	const [note, setNote] = useState("");
	const receipt = useRef<{ target: Conversation; id: string } | undefined>(undefined);
	const [selected, setSelected] = useState<string[]>([]);
	const [retry, setRetry] = useState<ForwardPair[]>([]);
	const [busy, setBusy] = useState(false);
	const [sharing, setSharing] = useState(false);
	const sending = useRef(false);
	const [tooLarge, setTooLarge] = useState(false);
	const eligible =
		conversations.data?.items.filter(
			(item) =>
				item.kind !== "system" &&
				(!copy || isPeopleConversation(item)) &&
				!item.closedReason &&
				(!item.hiddenFromMessages ||
					(viewer &&
						item.kind === "direct" &&
						item.members.some(
							(member) =>
								member.kind === "person" &&
								member.memberId !== personId &&
								viewer.contacts?.some((c) => c.id === member.memberId),
						))) &&
				item.visit?.role !== "host" &&
				item.visit?.state !== "denied" &&
				(!viewer || canForwardTo(item, viewer)),
		) ?? [];
	const retryTargets = [...new Map(retry.map(({ conversation }) => [conversation.id, conversation])).values()];
	const chosen = eligible.filter(({ id }) => selected.includes(id));
	const names = (retry.length ? retryTargets : chosen).map((c) => conversationTitle(c, personId)).join("、");
	const hasBot = chosen.some((c) => !isPeopleConversation(c));
	const invalidNote = Boolean(hasBot && note.trim());
	const unavailable =
		(!retry.length && chosen.length !== selected.length) ||
		retry.some(({ conversation }) => !eligible.some((item) => item.id === conversation.id));
	const dismiss = () => {
		if (!sending.current && !sharing) onClose();
	};

	async function submit() {
		if (sharing || sending.current || unavailable || invalidNote) return;
		const targets: ForwardPair[] = retry.length
			? retry
			: chosen.flatMap((conversation) => [
					...(copy
						? [{ conversation, clientNonce: crypto.randomUUID(), sourceId: "", note: copy.body }]
						: (merged ? ids.slice(0, 1) : ids).map((sourceId) => ({
								conversation,
								sourceId,
								clientNonce: crypto.randomUUID(),
							}))),
					...(note.trim() ? [{ conversation, clientNonce: crypto.randomUUID(), sourceId: "", note: note.trim() }] : []),
				]);
		if (!targets.length) return;
		const generation = chatCacheGeneration();
		sending.current = true;
		setBusy(true);
		const failed: ForwardPair[] = [];
		const blocked = new Set<string>();
		for (const target of targets) {
			if (generation !== chatCacheGeneration()) break;
			const conversationId = target.conversation.id;
			// Retrying one failed message must not move it behind later messages in that conversation.
			if (blocked.has(conversationId)) {
				failed.push(target);
				continue;
			}
			try {
				const response = await forward.mutateAsync({
					...(target.note
						? { note: target.note }
						: minutes
							? { meetingId: target.sourceId }
							: { messageId: target.sourceId, ...(merged ? { messageIds: ids } : {}) }),
					conversationId,
					clientNonce: target.clientNonce,
				});
				if (response?.message?.id && !receipt.current)
					receipt.current = { target: target.conversation, id: response.message.id };
			} catch (error) {
				if (!target.note && (merged || minutes) && error instanceof ApiError && error.status === 400) setTooLarge(true);
				blocked.add(conversationId);
				failed.push(target);
			}
		}
		sending.current = false;
		setBusy(false);
		if (generation !== chatCacheGeneration()) return onClose();
		setRetry(failed);
		const sent = receipt.current;
		notify({
			key: `message-forward-${crypto.randomUUID()}`,
			...(openMessage && sent && !failed.length && selected.length === 1
				? { action: { label: t("chat.forwardOpen"), run: () => openMessage(sent.target, sent.id) } }
				: {}),
			text:
				viewer && !failed.length && selected.length === 1
					? t("chat.forwardComplete", { names })
					: t("chat.forwardDeliveryResult", { success: targets.length - failed.length, failed: failed.length }),
			tone: failed.length ? "warning" : "info",
		});
		if (!failed.length) {
			onComplete?.();
			onClose();
		}
	}

	return (
		<Overlay
			open
			onClose={dismiss}
			title={
				copy
					? copy.title
					: minutes
						? t("chat.forwardMinutes")
						: merged
							? t("chat.forwardMerged")
							: ids.length > 1
								? t("chat.forwardBatchTitle", { count: ids.length })
								: t("chat.forwardTitle")
			}
			mode={mode}
			size="picker"
			closeLabel={t("app.close")}
			mobileBackLabel={t("app.back")}
			footer={
				<>
					{!chosen.length && !retry.length && text?.trim() && (
						<div className="me-auto flex flex-wrap items-center gap-[var(--spacing-1)]">
							<Button
								size="sm"
								variant="ghost"
								onClick={async () => {
									const ok = await copyText(text, { fallback: true });
									notify({
										key: "copy-selection",
										text: t(ok ? "app.copied" : "chat.forwardExternalFailed"),
										tone: ok ? "info" : "warning",
									});
								}}
							>
								{t(minutes || minutesTitle ? "chat.forwardCopyMinutes" : "chat.forwardCopyText")}
							</Button>
							<div className="forward-share-actions share-actions flex-wrap">
								<SystemShareAction
									content={{ text }}
									disabled={busy || sharing}
									onBusy={setSharing}
									onFailure={() =>
										notify({ key: "external-share", text: t("chat.externalShareFailed"), tone: "error" })
									}
								/>
							</div>
						</div>
					)}
					{viewer && chosen.length > 0 && (
						<div className="flex w-full min-w-0 flex-col gap-[var(--spacing-2)] sm:flex-1 sm:flex-row sm:items-center">
							<p title={names} className="truncate text-caption text-[var(--color-text-secondary)] sm:max-w-[40%]">
								{t("chat.forwardTo", { names })}
							</p>
							{(!hasBot || note) && (
								<TextInput
									className="min-w-0 sm:flex-1"
									aria-label={t("chat.forwardNote")}
									placeholder={t("chat.forwardNote")}
									disabled={busy || !!retry.length}
									maxLength={500}
									value={note}
									onChange={(e) => setNote(e.currentTarget.value)}
								/>
							)}
							{invalidNote && (
								<p role="alert" className="text-caption text-[var(--color-danger)]">
									{t("chat.forwardWithNote")}
								</p>
							)}
						</div>
					)}
					<Button disabled={busy || sharing} onClick={dismiss}>
						{t("app.cancel")}
					</Button>
					<Button
						variant="primary"
						loading={busy}
						disabled={
							invalidNote || tooLarge || unavailable || (!copy && !ids.length) || (!chosen.length && !retry.length)
						}
						onClick={() => void submit()}
					>
						{t(retry.length ? "app.retry" : copy ? "chat.sendCopy" : "chat.forward")}
					</Button>
				</>
			}
		>
			<div className="flex min-w-0 flex-col gap-[var(--spacing-4)] p-[var(--spacing-5)]">
				{copy ? (
					<div className="min-w-0">
						<p className="max-h-[20dvh] overflow-auto whitespace-pre-wrap break-words text-body">{copy.body}</p>
						<p className="mt-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]">
							{t("chat.copyHint")}
						</p>
					</div>
				) : minutes || minutesTitle ? (
					<div className="min-w-0">
						<p className="truncate text-body font-medium" title={minutesTitle}>
							{minutesTitle}
						</p>
						<p className="text-caption text-[var(--color-text-secondary)]">{t("chat.forwardMinutesHint")}</p>
					</div>
				) : viewer && (retry.length ? retryTargets : eligible).some(isPeopleConversation) ? (
					<p className="text-caption text-[var(--color-text-secondary)]">{t("people.forwardCopy")}</p>
				) : null}
				{tooLarge && (
					<p role="alert" className="text-caption text-[var(--color-danger)]">
						{t(minutes ? "chat.forwardMinutesLimit" : "chat.forwardMergeLimit")}
					</p>
				)}
				{unavailable ? (
					<p role="alert" className="text-caption text-[var(--color-danger)]">
						{t("friendRequests.chatUnavailable")}
					</p>
				) : null}
				<RecipientPicker
					dismiss={dismiss}
					peopleOnly={Boolean(copy)}
					personId={personId}
					conversations={conversations}
					eligible={retry.length ? retryTargets : eligible}
					busy={busy || sharing}
					locked={Boolean(retry.length)}
					selected={selected}
					setSelected={setSelected}
				/>
			</div>
		</Overlay>
	);
}
