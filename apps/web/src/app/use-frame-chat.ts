import { conversationPeer, visitRelayTarget } from "@yonder/chat-model";
import type { Conversation, SendMessageRequest } from "@yonder/protocol";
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

export function useFrameChat({
	personId,
	conversation,
	task: requestedTask,
	onCreated,
}: {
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
				if (!creating) return send.enqueue(input, onDelivered);
				const { attachments: _attachments, files: _files, replyTo: _replyTo, ...body } = input;
				const result = await create.mutateAsync(body);
				createdId = result.item.id;
			},
			undefined,
			!creating,
		);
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
			await send.enqueue({ ...input, ...quoteInput(draft.quote, text) }, onDelivered);
			if (draft.quote) draft.setQuote(undefined, draft.quote.replyTo.id);
		}
	}

	/** A plain text line into the same conversation, used by the recording panel's phone composer. */
	async function sendText(text: string) {
		const trimmed = text.trim();
		if (!trimmed || (!target && !creating)) return;
		const input: SendMessageRequest = { type: "text", body: trimmed, clientNonce: crypto.randomUUID() };
		if (!creating) return send.enqueue(input);
		const result = await create.mutateAsync(input);
		onCreated(result.item.id);
	}

	return {
		sendText,
		draft,
		editorRef,
		queueImageDrop: (drop: { conversationId: string; files: File[] }) => {
			if (personId) setImageDrop({ ...drop, personId });
		},
		quote: {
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
