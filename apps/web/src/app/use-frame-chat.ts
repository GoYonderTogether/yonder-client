import { conversationPeer, visitRelayTarget } from "@yonder/chat-model";
import type { Conversation, MeetingLiveCurrent, SendMessageRequest } from "@yonder/protocol";
import {
	keys,
	useCompactConversation,
	useCreateItem,
	useDataQueryClient,
	useItemSession,
	useMessages,
	useSendMessage,
} from "@yonder/ui-data";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { voiceDuration, voiceFiles } from "../lib/chat-voice.ts";
import type { LocalFilesContext } from "../lib/local-files.ts";
import { isLocalTaskId } from "../lib/local-task-route.ts";
import { notificationSendCallback } from "../lib/notification-permission.ts";
import { isDesktopExperience } from "../lib/platform.ts";
import { conversationTitle } from "../pages/conversation-presentation.tsx";
import type { ComposerProps } from "./composer-props.ts";
import { quoteInput } from "./composer-quote.tsx";
import { draftFile, outgoingFile } from "./draft-file.ts";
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
	meeting?: ReturnType<typeof useFrameMeeting>;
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
	// The recording surface subscribes to this same cache in the frame. Never start a second poll.
	const scene = queryClient.getQueryData<MeetingLiveCurrent | null>(keys.meetings.liveScene());
	const remote =
		meeting &&
		scene &&
		scene.captureState !== "ended" &&
		!meeting.recorder.state.recordings.some((r) => r.id === scene.clientRecordingId && r.state === "ended")
			? scene
			: null;
	const current = meeting?.active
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
	const draft = useChatDraft(personId, scope, () => {
		if (personId) void queryClient.invalidateQueries({ queryKey: keys.storageQuota(personId) });
	});
	const editorRef = useRef<HTMLTextAreaElement>(null);
	const [imageDrop, setImageDrop] = useState<{ personId: string; conversationId: string; files: File[] }>();
	const addDroppedImages = useEffectEvent((files: File[]) => {
		draft.addFiles(files);
		const editor = editorRef.current;
		if (!editor) return;
		editor.focus({ preventScroll: true });
		editor.setSelectionRange(editor.value.length, editor.value.length);
	});
	useEffect(() => {
		if (!imageDrop) return;
		if (imageDrop.personId !== personId) setImageDrop(undefined);
		else if (imageDrop.conversationId === scope && draft.loaded) {
			setImageDrop(undefined);
			addDroppedImages(imageDrop.files);
		}
	}, [imageDrop, personId, scope, draft.loaded]);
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
			history.data?.pages.some((page) => page.items.some((message) => message.clientNonce === nonce)) ?? false,
	});
	const create = useCreateItem(personId);
	const model = useNewTaskModel(creating, personId, localContext);
	const compact = useCompactConversation(target?.id);
	const hasBot = creating || (target?.members.some((member) => member.kind === "bot") ?? false);

	async function submit() {
		if (!creating && !target) return;
		if (creating && !model.accepts(!draft.files.length && !draft.bindings?.length)) return;
		let createdId: string | undefined;
		const sent = await draft.submit(
			async (input) => {
				if (!creating) return send.enqueue({ ...input, recordingId }, onDelivered);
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
		);
		if (sent) clearOmission();
		if (sent && createdId) onCreated(createdId);
	}

	// A hold never consumes a typed draft or its files. Only a missing final transcript needs audio.
	const voiceFlight = useRef<AbortController | null>(null);
	const [voiceBusy, setVoiceBusy] = useState(false);
	useEffect(() => {
		if (!personId || !scope) return;
		return () => voiceFlight.current?.abort();
	}, [personId, scope]);
	const submitVoice: NonNullable<ComposerProps["onSendVoice"]> = async (spoken, signal) => {
		if (voiceFlight.current || signal.aborted || (draft.unsentVoice && draft.unsentVoice.spoken.nonce !== spoken.nonce))
			return;
		const pending = draft.unsentVoice ?? { spoken, quote: draft.quote, recordingId };
		const controller = new AbortController();
		voiceFlight.current = controller;
		setVoiceBusy(true);
		const abort = () => controller.abort();
		signal.addEventListener("abort", abort, { once: true });
		try {
			// A new task has no outbox until its first message creates the conversation.
			if (creating && !draft.unsentVoice) await draft.setUnsentVoice(pending);
			const createdId = await deliverVoice(pending, controller.signal);
			if (creating || draft.unsentVoice) await draft.setUnsentVoice();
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
		{ spoken, quote: referenced, recordingId }: NonNullable<typeof draft.unsentVoice>,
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
			const quote = input.voice ? quoteInput(referenced) : quoteInput(referenced, input.body);
			await send.enqueue({ ...input, recordingId, ...quote, files: files.map(outgoingFile) }, onDelivered);
			clearOmission();
			if (referenced) draft.setQuote(undefined, referenced.replyTo.id);
		}
	}

	return {
		draft,
		newTaskModel: model.picker && { ...model.picker, busy: draft.sending || voiceBusy },
		editorRef,
		queueImageDrop: (drop: { conversationId: string; files: File[] }) => {
			if (personId) setImageDrop({ ...drop, personId });
		},
		quote: {
			recording: recordingId ? { id: recordingId, dismiss: () => omit(recordingId) } : undefined,
			conversationId: draft.loaded && !target?.closedReason && target?.visit?.role !== "host" ? target?.id : undefined,
			quote: draft.quote,
			setQuote: draft.setQuote,
			focusEditor: () => editorRef.current?.focus({ preventScroll: true }),
		},
		recipientName: task
			? target && conversationPeer(target, personId)?.displayName
			: conversation && conversationTitle(conversation, personId),
		scope,
		target,
		localTask,
		hasBot,
		itemSession,
		submit,
		submitVoice,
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
