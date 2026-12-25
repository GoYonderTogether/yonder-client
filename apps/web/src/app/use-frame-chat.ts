import { conversationPeer, visitRelayTarget } from "@yonder/chat-model";
import type { Conversation, MeetingLiveCurrent, SendMessageRequest } from "@yonder/protocol";
import {
	keys,
	useApi,
	useCompactConversation,
	useConnectors,
	useCreateItem,
	useDataQueryClient,
	useItemSession,
	useMessages,
	useSendMessage,
} from "@yonder/ui-data";
import { useCallback, useEffect, useRef, useState } from "react";
import { voiceDuration, voiceFiles } from "../lib/chat-voice.ts";
import { invokeLocalFiles, type LocalFilesContext, localFilesSupported } from "../lib/local-files.ts";
import { isLocalTaskId } from "../lib/local-task-route.ts";
import { notificationSendCallback } from "../lib/notification-permission.ts";
import { isDesktopExperience } from "../lib/platform.ts";
import { conversationTitle } from "../pages/conversation-presentation.tsx";
import type { ComposerProps } from "./composer-props.ts";
import { type DraftQuote, quoteInput, type ReadingQuote, readingBody, sameReadingQuote } from "./composer-quote.tsx";
import { draftFile, isPastedTextFile, outgoingFile } from "./draft-file.ts";
import {
	canUseLocalChatCopy,
	findLocalFilesConnection,
	hasLocalFilesConnection,
	prepareLocalCopyInput,
	resolveLocalCopyMode,
} from "./local-chat-copy.ts";
import { useChatDraft } from "./use-chat-draft.ts";
import { useDirectAttachmentSend } from "./use-direct-attachment-send.ts";
import type { useFrameMeeting } from "./use-frame-meeting.ts";
import { useNewTaskModel } from "./use-new-task-model.ts";

export function useFrameChat({
	localContext,
	meeting,
	personId,
	conversation,
	task: requestedTask,
	onCreated,
}: {
	localContext: LocalFilesContext | null;
	meeting: ReturnType<typeof useFrameMeeting>;
	personId: string | undefined;
	conversation: Conversation | undefined;
	task: string | null;
	onCreated: (id: string) => void;
}) {
	const localTask = isLocalTaskId(requestedTask);
	const task = localTask ? null : requestedTask;
	const creating = task === "new";
	const itemSession = useItemSession(task && !creating ? task : null);
	const target = localTask ? undefined : task ? itemSession.data?.conversation : conversation;
	const scope = creating ? "new-item" : target?.id;
	const queryClient = useDataQueryClient();
	const api = useApi();
	// The recording surface subscribes to this same cache in the frame. Never start a second poll.
	const scene = queryClient.getQueryData<MeetingLiveCurrent | null>(keys.meetings.liveScene());
	const remote =
		scene &&
		scene.captureState !== "ended" &&
		!meeting.recorder.state.recordings.some((r) => r.id === scene.clientRecordingId && r.state === "ended")
			? scene
			: null;
	const current = meeting.active
		? {
				conversationId: meeting.active.conversationId,
				meetingId:
					meeting.live.meetingId ?? (remote?.clientRecordingId === meeting.active.id ? remote.meetingId : null),
			}
		: remote;
	const recording =
		!task && !localTask && target?.kind === "direct" && !target.visit && current?.conversationId === target.id
			? current.meetingId
			: null;
	const [omitted, omit] = useState<string | null>(null);
	const recordingId = recording && omitted !== recording ? recording : null;
	const clearOmission = () => {
		if (omitted && recording === omitted) omit((id) => (id === omitted ? null : id));
	};
	const allowReadingQuote = Boolean(
		!task &&
			!localTask &&
			personId &&
			target?.isPrimary &&
			target.kind === "direct" &&
			!target.visit &&
			!target.closedReason &&
			target.members.some((member) => member.kind === "person" && member.memberId === personId),
	);
	const draft = useChatDraft(personId, scope, allowReadingQuote);
	const editorRef = useRef<HTMLTextAreaElement>(null);
	const history = useMessages(target?.id ?? null);
	const send = useSendMessage(target?.id ?? null, personId);
	const onDelivered = notificationSendCallback(personId);
	const directAttachments = useDirectAttachmentSend({
		owner: isDesktopExperience() ? undefined : personId,
		conversation: target?.id,
		send: send.enqueue,
		recordingId,
		onSent: clearOmission,
		quote: draft.quote,
		onQuotedSend: (id) => draft.setQuote(undefined, id),
		knownNonce: (nonce) =>
			history.data?.pages.some((page) =>
				page.items.some(
					(message) =>
						message.clientNonce === nonce &&
						message.conversationId === target?.id &&
						message.senderKind === "person" &&
						message.senderId === personId &&
						!message.id.startsWith("temp_"),
				),
			) ?? false,
	});
	const create = useCreateItem(personId);
	const model = useNewTaskModel(creating, personId, localContext);
	const compact = useCompactConversation(target?.id);
	const hasBot = creating || (target?.members.some((member) => member.kind === "bot") ?? false);
	const localCopySupported = localFilesSupported();
	const localCopyGuarded =
		localCopySupported && !creating && !task && !localTask && target?.kind === "direct" && !target.visit && hasBot;
	const localCopyEligible = canUseLocalChatCopy({
		supported: localCopySupported,
		localContext,
		personId,
		creating,
		task,
		localTask,
		target,
		hasBot,
	});
	const connectors = useConnectors({ enabled: localCopyEligible });

	async function submit() {
		if (directAttachments.enabled && directAttachments.blocksSubmission()) return;
		if (!creating && !target) return;
		if (creating && !model.accepts(!draft.files.length && !draft.bindings?.length)) return;
		const connectorsLoaded = !connectors.isError && !connectors.isLoading && Array.isArray(connectors.data?.items);
		const localCopyConnectionId =
			localCopyEligible && connectorsLoaded ? findLocalFilesConnection(connectors.data?.items, localContext) : null;
		const localCandidateFiles = draft.files.filter((file) => !isPastedTextFile(file));
		const localCopyMode = localCandidateFiles.length
			? resolveLocalCopyMode({
					guarded: localCopyGuarded,
					eligible: localCopyEligible,
					connectorsLoaded,
					connectionId: localCopyConnectionId,
					connectionOffline:
						localCopyEligible &&
						connectorsLoaded &&
						!localCopyConnectionId &&
						hasLocalFilesConnection(connectors.data?.items, localContext),
					files: localCandidateFiles,
				})
			: undefined;
		let createdId: string | undefined;
		const linkedTopic = !creating && !task && target?.isPrimary ? draft.quote?.topic : undefined;
		let syncedBody: string | undefined;
		const sent = await draft.submit(
			async (input) => {
				if (!creating) {
					syncedBody = input.body;
					const inputFiles = input.files ?? [];
					const localFiles = inputFiles.filter((file) => !isPastedTextFile(file));
					const cloudFiles = inputFiles.filter(isPastedTextFile);
					const shouldLocalCopy =
						localCopyMode === "ready" && input.type !== "voice" && !input.voice && localFiles.length > 0;
					const payload = shouldLocalCopy
						? {
								...(await prepareLocalCopyInput(
									{ ...input, files: localFiles },
									{
										context: localContext,
										connectionId: localCopyConnectionId,
										invoke: invokeLocalFiles,
									},
								)),
								...(cloudFiles.length ? { files: cloudFiles } : {}),
							}
						: input;
					return send.enqueue({ ...payload, recordingId }, onDelivered);
				}
				if (model.local) {
					createdId = model.startLocal(input.body);
					return;
				}
				const { attachments: _attachments, files: _files, replyTo: _replyTo, ...body } = input;
				const result = await create.mutateAsync({ ...body, ...model.params });
				createdId = result.item.id;
				void onDelivered?.();
			},
			undefined,
			!creating || model.local,
			localCopyMode,
		);
		if (sent) {
			clearOmission();
			const followUp = syncedBody?.trim();
			if (linkedTopic && followUp) {
				void api
					.openItemSession(linkedTopic.id)
					.then(async (session) => {
						const sessionId = session?.conversation?.id;
						if (!sessionId || sessionId === target?.id) return;
						await api.sendMessage(sessionId, {
							type: "text",
							body: followUp,
							clientNonce: `main-sync:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`,
						});
						await queryClient.invalidateQueries({ queryKey: keys.messages.all(sessionId) });
					})
					.catch(() => undefined);
			}
		}
		if (sent && createdId) onCreated(createdId);
	}

	// A hold never consumes a typed draft or its files. Only a missing final transcript needs audio.
	const voiceFlight = useRef<AbortController | null>(null);
	const [voiceBusy, setVoiceBusy] = useState(false);
	const liveVoiceRef = useRef<VoiceContextSnapshot>({
		personId,
		scope,
		creating,
		targetId: target?.id,
		quote: draft.quote,
		readingQuote: draft.readingQuote,
		recordingId,
	});
	liveVoiceRef.current = {
		personId,
		scope,
		creating,
		targetId: target?.id,
		quote: draft.quote,
		readingQuote: draft.readingQuote,
		recordingId,
	};
	const lockedVoiceRef = useRef<(VoiceContextSnapshot & { active: boolean; destinationChanged: boolean }) | null>(null);
	if (lockedVoiceRef.current && !sameVoiceDestination(lockedVoiceRef.current, liveVoiceRef.current)) {
		lockedVoiceRef.current.destinationChanged = true;
	}
	const setVoiceActive = useCallback((active: boolean) => {
		if (active) {
			// Keep the initial lock if a mode reports active=true again before the gesture ends.
			if (!lockedVoiceRef.current?.active) {
				lockedVoiceRef.current = { ...liveVoiceRef.current, active: true, destinationChanged: false };
			}
			return;
		}
		// HoldToTalk notifies active=false before recognition.finish() and sendVoice(), so keep the snapshot until send.
		if (lockedVoiceRef.current) lockedVoiceRef.current.active = false;
	}, []);
	useEffect(() => {
		if (!personId || !scope) return;
		return () => voiceFlight.current?.abort();
	}, [personId, scope]);
	const submitVoice: NonNullable<ComposerProps["onSendVoice"]> = async (spoken, signal) => {
		if (directAttachments.enabled && directAttachments.blocksSubmission()) return;
		const unsent = draft.unsentVoice;
		const isRetry = Boolean(unsent && unsent.spoken.nonce === spoken.nonce);
		if (voiceFlight.current || signal.aborted || (unsent && !isRetry)) return;
		const live = liveVoiceRef.current;
		const locked = isRetry ? null : lockedVoiceRef.current;
		if (!isRetry) lockedVoiceRef.current = null;
		if (locked && (locked.destinationChanged || !sameVoiceDestination(locked, live))) return;
		const pending =
			unsent && isRetry
				? unsent
				: locked
					? {
							spoken,
							readingQuote: sameReadingQuote(locked.readingQuote, live.readingQuote) ? locked.readingQuote : undefined,
							quote: sameQuote(locked.quote, live.quote) ? locked.quote : undefined,
							recordingId: locked.recordingId === live.recordingId ? locked.recordingId : null,
						}
					: { spoken, readingQuote: live.readingQuote, quote: live.quote, recordingId: live.recordingId };
		const controller = new AbortController();
		voiceFlight.current = controller;
		setVoiceBusy(true);
		const abort = () => controller.abort();
		signal.addEventListener("abort", abort, { once: true });
		try {
			// A new task has no outbox until its first message creates the conversation.
			if (creating && !unsent) await draft.setUnsentVoice(pending);
			const createdId = await deliverVoice(pending, controller.signal);
			if (creating || unsent) await draft.setUnsentVoice();
			if (createdId && !controller.signal.aborted) onCreated(createdId);
		} catch {
			if (!controller.signal.aborted) await draft.setUnsentVoice(pending);
		} finally {
			signal.removeEventListener("abort", abort);
			voiceFlight.current = null;
			setVoiceBusy(false);
		}
	};
	async function deliverVoice(
		{ spoken, readingQuote, quote: referenced, recordingId }: NonNullable<typeof draft.unsentVoice>,
		signal: AbortSignal,
	) {
		if (!creating && !target) throw new Error("voice_conversation_missing");
		const files =
			"parts" in spoken
				? voiceFiles(spoken).map((file, index) => ({
						...draftFile(file),
						id: `${spoken.nonce}:${index}`,
					}))
				: [];
		const input: SendMessageRequest =
			"text" in spoken
				? { type: "text", body: spoken.text, clientNonce: spoken.nonce }
				: {
						type: "voice",
						body: "",
						clientNonce: spoken.nonce,
						voice: { durationMs: voiceDuration(spoken), ...(hasBot ? { transcribe: true } : {}) },
					};
		signal.throwIfAborted();
		if (creating) {
			if (!model.accepts(input.type === "text")) throw new Error("unsupported_input");
			if (model.local) return model.startLocal(input.body);
			const ids: string[] = [];
			for (const file of files) ids.push((await draft.uploadDirectFile(file, signal)).attachment.id);
			signal.throwIfAborted();
			const result = await create.mutateAsync({
				...input,
				...model.params,
				...(ids.length ? { attachmentIds: ids } : {}),
			});
			void onDelivered?.();
			return result.item.id;
		} else {
			const reading =
				!input.voice &&
				!referenced &&
				allowReadingQuote &&
				sameReadingQuote(readingQuote, liveVoiceRef.current.readingQuote)
					? readingQuote
					: undefined;
			const quote = input.voice ? quoteInput(referenced) : quoteInput(referenced, readingBody(reading, input.body));
			await send.enqueue({ ...input, recordingId, ...quote, files: files.map(outgoingFile) }, onDelivered);
			if (recordingId) clearOmission();
			if (reading) draft.setReadingQuote(undefined, reading);
			if (referenced) draft.setQuote(undefined, referenced.replyTo.id);
		}
	}

	return {
		draft,
		allowReadingQuote,
		newTaskModel: model.picker && { ...model.picker, busy: draft.sending || voiceBusy },
		editorRef,
		quote: {
			recording: recordingId ? { id: recordingId, dismiss: () => omit(recordingId) } : undefined,
			conversationId: draft.loaded && !target?.closedReason && target?.visit?.role !== "host" ? target?.id : undefined,
			quote: draft.quote,
			setQuote: draft.setQuote,
			readingQuote: draft.readingQuote,
			cancelReadingQuote: () => draft.setReadingQuote(),
			focusEditor: () => editorRef.current?.focus({ preventScroll: true }),
		},
		recipientName: task
			? target && conversationPeer(target, personId)?.displayName
			: conversation && conversationTitle(conversation, personId),
		scope,
		task,
		target,
		localTask,
		hasBot,
		itemSession,
		submit,
		submitVoice,
		setVoiceActive,
		voiceBusy,
		retryVoice: () => {
			if (draft.unsentVoice) void submitVoice(draft.unsentVoice.spoken, new AbortController().signal);
		},
		compact,
		directAttachments,
		visitRelay:
			target?.visit?.role === "visitor" && target.visit.state !== "denied"
				? {
						conversationId: target.id,
						...visitRelayTarget(history.data?.pages.toReversed().flatMap((page) => page.items) ?? [], personId),
					}
				: undefined,
		blocked:
			(!target && !creating) ||
			Boolean(target?.closedReason) ||
			!personId ||
			!draft.loaded ||
			draft.sending ||
			create.isPending,
	};
}

type VoiceContextSnapshot = {
	personId: string | undefined;
	scope: string | undefined;
	creating: boolean;
	targetId: string | undefined;
	quote: DraftQuote | undefined;
	readingQuote: ReadingQuote | undefined;
	recordingId: string | null;
};

function sameVoiceDestination(locked: VoiceContextSnapshot, live: VoiceContextSnapshot) {
	return (
		locked.personId === live.personId &&
		locked.scope === live.scope &&
		locked.creating === live.creating &&
		locked.targetId === live.targetId
	);
}

function sameQuote(a: DraftQuote | undefined, b: DraftQuote | undefined) {
	if (!a && !b) return true;
	if (!a || !b) return false;
	return a.replyTo.id === b.replyTo.id && a.excerpt === b.excerpt;
}
