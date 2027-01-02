export { activeAgentSubtasks, agentChatStatus, isTwoPartyAgentChat } from "./agent-chat.ts";
export {
	BOT_FACE_IDS,
	type BotFaceId,
	botAvatarLook,
	botBubblePath,
	botFaceFor,
	botFacePaths,
	firstCharacter,
	tintFor,
} from "./avatar.ts";
export { BOT_ROLE_LIMIT, botRoleProblem, conversationBotOwner, ownedBotFor } from "./bot-label.ts";
export { chatHistoryTimeOffset, isNewChatHistoryCutoff } from "./chat-history-clear.ts";
export { choiceCardView } from "./choice-card.ts";
export { connectorRequestReason } from "./connector-requests.ts";
export { conversationDisplayTitle } from "./conversation-display-title.ts";
export * from "./conversation-groups.ts";
export { conversationPeer } from "./conversation-peer.ts";
export {
	type DeviceFileReference,
	deviceFileChild,
	deviceFileName,
	deviceFileScheme,
	linkedDeviceFileReference,
	plainDeviceFileReference,
	quotedDeviceFiles,
} from "./device-file-reference.ts";
export { fileType } from "./file-type.ts";
export {
	addableContacts,
	addableFor,
	canRemoveMember,
	filterContacts,
	GROUP_MEMBER_LIMIT,
	groupMemberRights,
	isOwnBot,
	ownLevelBots,
	recentContacts,
} from "./group-invites.ts";
export { openLegacyOptionId, optionCardAttachments, optionCardState } from "./option-cards.ts";
export {
	attachmentsOutsideQuestionCard,
	emptyQuestionDraft,
	emptyQuestionDraftAnswer,
	type QuestionDraft,
	type QuestionDraftAnswer,
	questionAnswerText,
	questionDraftAnswers,
	questionDraftPageReady,
} from "./question-cards.ts";
export { emptyRowReason, isAgentCardId, type RowRendering } from "./rendered-row.ts";
export {
	formatResourceSelectionLabel,
	type MessageResourceItem,
	normalizeMessageResources,
	resourceFromAttachment,
} from "./resource-ref.ts";
export {
	type FailureTone,
	isSilentFailure,
	runFailureText,
	scheduleFailureText,
} from "./run-failure.ts";
export { runSources, sourceFaviconUrl } from "./run-sources.ts";
export { isTextAttachment, splitTextAttachment } from "./text-attachment.ts";
export { visitAvatarOverlay, visitBot, visitRelayTarget } from "./visit-presentation.ts";

import type { Message } from "@yonder/protocol";

/** Older readers need this wire prefix. Only a server-projected delegation can replace it with a label. */
export function displayBody(message: { body: string | null; delegatedByBot?: Message["delegatedByBot"] }) {
	return message.delegatedByBot && message.body ? message.body.replace(/^\[AI 代发\]\n/, "") : message.body;
}

import { emptyRowReason, isCardAnswer, questionReceipts, type RowRendering } from "./rendered-row.ts";

/** Preserve a newer server message and an already received run when a snapshot omits it. */
export function mergeMessage<T extends Message>(old: T, incoming: T): T {
	if (!old.id.startsWith("temp_") && old.version > incoming.version) return old;
	// An outputless private failure is carried by the owner's input. The server explicitly clears it on retry.
	const clearedInputFailure =
		incoming.run === null &&
		incoming.version > old.version &&
		old.senderKind === "person" &&
		old.run?.status === "failed" &&
		!old.run.messageId;
	return {
		...incoming,
		...(incoming.run == null && old.run && !clearedInputFailure
			? { run: old.run }
			: incoming.run && old.run?.id === incoming.run.id && !incoming.run.activity && old.run.activity
				? { run: { ...incoming.run, activity: old.run.activity } }
				: {}),
	};
}

// Give short clips visible steps while keeping minutes-long recordings within a chat column.
export function voiceBubbleWidth(durationMs: number): string {
	const seconds = Math.max(1, Math.min(600, Math.floor(durationMs / 1000)));
	const short = Math.min(seconds, 15);
	return `min(${5 + 1.75 * Math.log(short) + Math.log(seconds / short)}em, 50vw)`;
}

// Old voice messages can retain transcription metadata even when the audio is no longer attached.
export function voicePresentation(message: Message, attachments: Message["attachments"]) {
	const voice = attachments.length && attachments.every(({ kind }) => kind === "audio") ? message.voice : undefined;
	return { voice, showVoice: !!voice && !(voice.transcription === "completed" && message.body?.trim()) };
}

/** A system-owned card caused by the owner's grant, not a message authored by the owner. */
export function isConnectorIntakeCard(message: Message): boolean {
	return (
		message.senderKind === "bot" &&
		Boolean(message.taskSession) &&
		/^task-entry:connector-intake:apple-(calendar|photos|notes|voice-memos)$/.test(message.clientNonce ?? "")
	);
}

/** A submitted recording entry. Older Bot summaries also link a recording and have a body. */
export function isRecordingNoteCard(message: Message): boolean {
	return Boolean(
		message.meeting &&
			!message.body?.trim() &&
			(message.senderKind === "person" || message.clientNonce === `meeting-task:${message.meeting.id}`),
	);
}

export function isReadableMessage(message: Message, personId: string, support: RowRendering = {}): boolean {
	return !(
		message.id.startsWith("temp_") ||
		message.senderId === personId ||
		message.streaming ||
		message.system?.event === "memory_updated" ||
		// A failure can draw a retry control without having delivered a reply.
		(message.type === "text" &&
			message.run?.status === "failed" &&
			!message.body?.trim() &&
			!message.attachments.length) ||
		emptyRowReason(message, support)
	);
}

/** A finished Bot reply can become readable after a message sent later in the chat. */
export function compareReadableMessages(a: Message, b: Message) {
	const at = a.readableAt ?? a.createdAt;
	const previous = b.readableAt ?? b.createdAt;
	if (at !== previous) return at > previous ? 1 : -1;
	return a.id === b.id ? 0 : a.id > b.id ? 1 : -1;
}

export function newestReadableMessage(
	items: readonly Message[],
	personId: string,
	support: RowRendering = {},
): string | undefined {
	let newest: Message | undefined;
	for (const message of items) {
		if (!isReadableMessage(message, personId, support)) continue;
		if (!newest || compareReadableMessages(message, newest) > 0) newest = message;
	}
	return newest?.id;
}

/** The surface decides when its newest message is in view. Only acknowledge readable messages. */
export function messageToMarkRead(input: {
	/** The chat is open, uncovered and ready to acknowledge its latest message. */
	active: boolean;
	/** The window has focus (desktop and web) or the app is in front (phone). */
	foreground: boolean;
	/** The list was fetched after this view opened and no fetch is running, so the newest message is known. */
	loaded: boolean;
	/** The conversation has something unread for this viewer. */
	unread: boolean;
	personId: string | undefined;
	items: readonly Message[] | undefined;
	support?: RowRendering;
}): string | undefined {
	const { active, foreground, loaded, unread, personId, items, support } = input;
	if (!active || !foreground || !loaded || !unread || !personId || !items?.length) return undefined;
	return newestReadableMessage(items, personId, support);
}

/**
 * `repeats` maps a failed reply's id to how many identical failures in a row it stands for (2 or
 * more). The server folds the Bot's own history by the same rule (server docs/architecture.md「系统行」).
 */
export type MessageBlock<T> =
	| { time: Date; messageId: string; atStart: boolean }
	| { run: T[]; repeats?: Map<string, number> };

/** A reply that failed and said nothing: the owner sees only the reason under it. */
function failedReason(message: Message): string | null {
	return message.type === "text" &&
		message.senderKind === "bot" &&
		message.run?.status === "failed" &&
		!message.body?.trim() &&
		!message.attachments.length
		? (message.run.failureReason?.trim() ?? "") || "unknown"
		: null;
}

/**
 * A time label breaks a sender run, and a system message stands on its own. Identical failures in a
 * row from the same Bot are one line with a count: the newest one stays, so its retry is the one shown.
 *
 * A row the surface draws nothing for is skipped before either is decided: an empty Bot reply, a row
 * with no words or files, and a system event with no sentence in the reader's language (`emptyRowReason`,
 * the same rule the entry draws by). Counting such a row would leave a divider over a gap.
 */
export function groupMessages<T extends Message>(
	items: readonly T[],
	hasFullHistory = false,
	rendering: RowRendering = {},
) {
	const blocks: MessageBlock<T>[] = [];
	const receipts = questionReceipts(items, rendering);
	let previous: Date | undefined;
	for (const item of items) {
		if (emptyRowReason(item, rendering) || isCardAnswer(item, receipts, rendering)) continue;
		const at = new Date(item.createdAt);
		const milliseconds = at.getTime();
		if (Number.isFinite(milliseconds)) {
			const atStart = hasFullHistory && blocks.length === 0;
			if (
				atStart ||
				(previous && (milliseconds - previous.getTime() >= 5 * 60_000 || at.toDateString() !== previous.toDateString()))
			) {
				blocks.push({ time: at, messageId: item.id, atStart });
			}
			previous = at;
		}
		const last = blocks.at(-1);
		const run = last && "run" in last ? last.run : undefined;
		const sender = run?.[0];
		const reason = failedReason(item);
		const earlier = run?.at(-1);
		if (
			last &&
			"run" in last &&
			run &&
			earlier &&
			reason !== null &&
			failedReason(earlier) === reason &&
			// A separate prompt needs its own quota continuation action.
			((reason !== "main_quota_exhausted" && reason !== "main_quota_floor") ||
				earlier.run?.userMessageId === item.run?.userMessageId) &&
			earlier.senderId === item.senderId
		) {
			const count = (last.repeats?.get(earlier.id) ?? 1) + 1;
			last.repeats ??= new Map();
			last.repeats.delete(earlier.id);
			last.repeats.set(item.id, count);
			run[run.length - 1] = item;
			continue;
		}
		if (
			run &&
			item.type !== "system" &&
			sender?.type !== "system" &&
			sender?.senderId === item.senderId &&
			(!rendering.connectorIntakeOwnerLayout || (!isConnectorIntakeCard(item) && !isConnectorIntakeCard(sender))) &&
			(!rendering.recordingNoteOwnerLayout || (!isRecordingNoteCard(item) && !isRecordingNoteCard(sender)))
		) {
			run.push(item);
		} else {
			blocks.push({ run: [item] });
		}
	}
	return blocks;
}

/** Only a server-accepted owner turn with a live, still-empty Bot response can show waiting dots. */
export function findPendingBotReply(
	items: readonly Message[] | undefined,
	botId: string,
	ownerId: string,
): Message | undefined {
	if (!items) return undefined;
	const accepted = new Set(
		items
			.filter((item) => item.senderId === ownerId && item.type === "text" && !item.id.startsWith("temp_"))
			.map(({ id }) => id),
	);
	return items.find(
		(message) =>
			message.senderId === botId &&
			(message.run?.status === "queued" || message.run?.status === "running") &&
			message.run.messageId === message.id &&
			accepted.has(message.run.userMessageId) &&
			message.type === "text" &&
			message.senderKind === "bot" &&
			emptyRowReason(message, { agentCards: true, recordingNotes: true, taskSessions: true }) === "no-content",
	);
}

export function isHttpLink(value: string): boolean {
	return /^https?:\/\//i.test(value);
}
