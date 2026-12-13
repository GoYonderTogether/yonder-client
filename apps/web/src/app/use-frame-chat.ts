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
import { isLocalTaskId } from "../lib/local-task-route.ts";
import { macNotificationSendCallback } from "../lib/notification-permission.ts";
import { isDesktopExperience } from "../lib/platform.ts";
import { conversationTitle } from "../pages/conversation-presentation.tsx";
import { quoteInput } from "./composer-quote.tsx";
import { useChatDraft } from "./use-chat-draft.ts";
import { useDirectAttachmentSend } from "./use-direct-attachment-send.ts";
import type { useFrameMeeting } from "./use-frame-meeting.ts";

export function useFrameChat({
	meeting,
	personId,
	conversation,
	task: requestedTask,
	onCreated,
}: {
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
	const onDelivered = task ? undefined : macNotificationSendCallback();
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
	const compact = useCompactConversation(target?.id);
	const hasBot = creating || (target?.members.some((member) => member.kind === "bot") ?? false);

	const knownVoiceNonce = (nonce: string) =>
		history.data?.pages.some((page) => page.items.some((message) => message.clientNonce === nonce)) ?? false;

	async function submit() {
		if (!creating && !target) return;
		let createdId: string | undefined;
		const sent = await draft.submit(
			async (input) => {
				if (!creating) return send.enqueue({ ...input, recordingId }, onDelivered);
				const { attachments: _attachments, files: _files, replyTo: _replyTo, ...body } = input;
				const result = await create.mutateAsync(body);
				createdId = result.item.id;
			},
			undefined,
			!creating,
		);
		if (sent) clearOmission();
		if (sent && createdId) onCreated(createdId);
	}

	// Dictation is a separate text message. Do not send or clear an existing typed draft or its files.
	async function submitVoice(text: string, nonce: string) {
		if (!creating && !target) throw new Error("voice_conversation_missing");
		const input: SendMessageRequest = { type: "text", body: text, clientNonce: nonce };
		if (creating) {
			const result = await create.mutateAsync(input);
			onCreated(result.item.id);
		} else {
			await send.enqueue({ ...input, recordingId, ...quoteInput(draft.quote, text) }, onDelivered);
			clearOmission();
			if (draft.quote) draft.setQuote(undefined, draft.quote.replyTo.id);
		}
	}

	return {
		draft,
		editorRef,
		queueImageDrop: (drop: { conversationId: string; files: File[] }) => {
			if (personId) setImageDrop({ ...drop, personId });
		},
		quote: {
			recording: recordingId ? { id: recordingId, dismiss: () => omit(recordingId) } : undefined,
			conversationId: draft.loaded && !target?.closedReason && target?.visit?.role !== "host" ? target?.id : undefined,
			quote: draft.quote,
			setQuote: draft.setQuote,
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
		knownVoiceNonce,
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
