import type {
	AnswerQuestionCardRequest,
	Attachment,
	AttachmentTextPreview,
	BotStatusHistory,
	CompactConversationRequest,
	CompactConversationResponse,
	Conversation,
	LocalConfirmHandoffResponse,
	Message,
	MessagePage,
	MessagePersonReferences,
	OutwardRequestAction,
	OutwardRequestCard,
	QuestionCardActionInput,
	QuestionCardActionResponse,
	ResetConversationResponse,
	SendMessageRequest,
	SendMessageResponse,
} from "@yonder/protocol";
import { chatWrite } from "./chat-write.ts";
import type { ApiClient, RequestOptions } from "./client.ts";
import { uploadFile } from "./direct-upload.ts";

/**
 * The mark-unread route belongs to the server lane (REPORT-A.md was not available when this was
 * written, so this is the path the task brief fixed). If the server lands on another shape, change it here only.
 */
export const conversationUnreadPath = (conversationId: string) =>
	`/v1/conversations/${encodeURIComponent(conversationId)}/unread`;

/** Conversations, messages, attachments and voice: what the chat view reads and sends. */
export function conversationEndpoints(client: ApiClient) {
	return {
		openVoiceSocket(meeting?: { meetingId: string; sourceId?: string }): WebSocket {
			if (!client.accessToken) throw new Error("Missing access token");
			const url = new URL("/v1/audio/transcriptions/realtime", client.baseUrl || globalThis.location.origin);
			url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
			url.searchParams.set("token", client.accessToken);
			if (meeting) {
				url.searchParams.set("meetingId", meeting.meetingId);
				if (meeting.sourceId) url.searchParams.set("sourceId", meeting.sourceId);
			}
			return new WebSocket(url);
		},

		botStatus(
			botId: string,
			conversationId: string | undefined,
			since: string,
			before?: string,
		): Promise<BotStatusHistory & { nextBefore?: string | null }> {
			const search = new URLSearchParams({ since, view: "activity" });
			if (before) search.set("before", before);
			if (conversationId) search.set("conversationId", conversationId);
			return client.request(`/v1/bots/${encodeURIComponent(botId)}/status?${search}`);
		},

		conversations(): Promise<{ items: Conversation[] }> {
			return client.request("/v1/conversations");
		},

		messages(
			conversationId: string,
			cursor?: string,
			options?: { markRead?: boolean; limit?: number; signal?: AbortSignal },
		): Promise<MessagePage> {
			const query = new URLSearchParams();
			if (cursor) query.set("cursor", cursor);
			if (options?.markRead === false) query.set("markRead", "false");
			if (options?.limit !== undefined) query.set("limit", String(options.limit));
			const search = query.size ? `?${query.toString()}` : "";
			return client.request(
				`/v1/conversations/${encodeURIComponent(conversationId)}/messages${search}`,
				options?.signal ? { signal: options.signal } : {},
			);
		},

		recordingQuote(
			messageId: string,
			signal: AbortSignal,
		): Promise<{ text: string; startMs: number; reference: string }> {
			return client.request(`/v1/messages/${encodeURIComponent(messageId)}/recording-quote`, { signal });
		},

		async conversationPersonReferences(
			conversationId: string,
			messageIds: readonly string[],
			signal?: AbortSignal,
		): Promise<{ items: MessagePersonReferences[] }> {
			const unique = [...new Set(messageIds)];
			if (!unique.length) return { items: [] };
			const items: MessagePersonReferences[] = [];
			for (let i = 0; i < unique.length; i += 50) {
				const params = new URLSearchParams();
				for (const id of unique.slice(i, i + 50)) params.append("messageId", id);
				const page = await client.request<{ items: MessagePersonReferences[] }>(
					`/v1/conversations/${encodeURIComponent(conversationId)}/person-references?${params.toString()}`,
					signal ? { signal } : {},
				);
				items.push(...page.items);
			}
			return { items };
		},

		markConversationRead(conversationId: string, messageId: string): Promise<{ ok: true }> {
			return client.request(`/v1/conversations/${encodeURIComponent(conversationId)}/read`, { body: { messageId } });
		},

		/** Moves the read position back one message so the row shows 1. Route shape: conversationUnreadPath. */
		markConversationUnread(conversationId: string): Promise<{ ok: true; changed: boolean }> {
			return client.request(conversationUnreadPath(conversationId), { body: {} });
		},

		setConversationMuted(conversationId: string, muted: boolean): Promise<{ ok: true }> {
			return client.request(`/v1/conversations/${encodeURIComponent(conversationId)}/preferences`, {
				method: "PATCH",
				body: { muted },
			});
		},

		setConversationPinned(conversationId: string, pinned: boolean): Promise<{ ok: true }> {
			return client.request(`/v1/conversations/${encodeURIComponent(conversationId)}/preferences`, {
				method: "PATCH",
				body: { pinned },
			});
		},

		setGroupRemark(
			conversationId: string,
			groupRemark: string | null,
		): Promise<{ ok: true; conversation: Conversation }> {
			return client.request(`/v1/conversations/${encodeURIComponent(conversationId)}/preferences`, {
				method: "PATCH",
				body: { groupRemark },
			});
		},

		removeConversationFromMessages(conversationId: string): Promise<{ ok: true }> {
			return client.request(`/v1/conversations/${encodeURIComponent(conversationId)}`, { method: "DELETE" });
		},

		askOwner(messageId: string): Promise<OutwardRequestCard> {
			return client.request(`/v1/messages/${encodeURIComponent(messageId)}/ask-owner`, {
				body: {},
				idempotencyKey: messageId,
			});
		},

		actOnOutwardRequest(id: string, body: OutwardRequestAction): Promise<OutwardRequestCard> {
			return client.request(`/v1/outward-requests/${encodeURIComponent(id)}`, { body, idempotencyKey: id });
		},

		compactConversation(
			conversationId: string,
			body: CompactConversationRequest,
		): Promise<CompactConversationResponse> {
			return client.request(`/v1/conversations/${encodeURIComponent(conversationId)}/compact`, {
				body,
				idempotencyKey: body.clientNonce,
			});
		},

		resetConversation(conversationId: string, clearHistory: boolean): Promise<ResetConversationResponse> {
			return client.request(`/v1/conversations/${encodeURIComponent(conversationId)}/reset`, {
				body: { clearHistory },
			});
		},

		sendMessage(
			conversationId: string,
			body: SendMessageRequest,
			options: Pick<RequestOptions, "retried" | "foregroundLocation"> = {},
		): Promise<SendMessageResponse> {
			return chatWrite(client, `/v1/conversations/${encodeURIComponent(conversationId)}/messages`, {
				body,
				idempotencyKey: body.clientNonce,
				...options,
			});
		},

		recallMessage(messageId: string): Promise<Message> {
			return client.request(`/v1/messages/${encodeURIComponent(messageId)}/recall`, { method: "POST" });
		},

		deleteMessage(messageId: string): Promise<{ ok: true }> {
			return client.request(`/v1/messages/${encodeURIComponent(messageId)}`, { method: "DELETE" });
		},

		messageFeedback(messageId: string, value: NonNullable<Message["feedback"]> | null): Promise<Message> {
			return client.request(`/v1/messages/${encodeURIComponent(messageId)}/feedback`, {
				method: "PUT",
				body: { value },
			});
		},

		forwardMessage(
			messageId: string,
			body: { conversationId: string; clientNonce: string; messageIds?: readonly string[] },
		): Promise<SendMessageResponse> {
			const action = body.messageIds ? "forward-merged" : "forward";
			return client.request(`/v1/messages/${encodeURIComponent(messageId)}/${action}`, {
				body,
				idempotencyKey: body.clientNonce,
			});
		},

		questionCard(messageId: string): Promise<Message> {
			return client.request(`/v1/messages/${encodeURIComponent(messageId)}/question`);
		},

		answerQuestionCard(
			messageId: string,
			body: AnswerQuestionCardRequest,
			options: Pick<RequestOptions, "retried"> = {},
		): Promise<QuestionCardActionResponse> {
			return chatWrite(client, `/v1/messages/${encodeURIComponent(messageId)}/question`, {
				body,
				idempotencyKey: body.clientNonce,
				...options,
			});
		},

		skipQuestionCard(
			messageId: string,
			body: QuestionCardActionInput,
			options: Pick<RequestOptions, "retried"> = {},
		): Promise<QuestionCardActionResponse> {
			return chatWrite(client, `/v1/messages/${encodeURIComponent(messageId)}/question`, {
				body: { ...body, action: "skip" },
				idempotencyKey: body.clientNonce,
				...options,
			});
		},

		handoffLocalQuestionCard(messageId: string): Promise<LocalConfirmHandoffResponse> {
			return client.request(`/v1/messages/${encodeURIComponent(messageId)}/question/handoff-local`, { body: {} });
		},

		uploadAttachment(
			file: File,
			clientNonce: string = crypto.randomUUID(),
			signal?: AbortSignal,
			options: Pick<RequestOptions, "retried"> = {},
		): Promise<Attachment> {
			return uploadFile(client, "/v1/attachments", file, signal, { clientNonce, ...options });
		},

		attachmentContent(id: string): Promise<Blob> {
			return client.request(`/v1/attachments/${encodeURIComponent(id)}/content`, { responseType: "blob" });
		},

		attachmentDownload(id: string, variant: "thumb" | "original"): Promise<{ url: string | null }> {
			return client.request(`/v1/attachments/${encodeURIComponent(id)}/download?variant=${variant}`);
		},

		/** A bounded thumbnail prefix; never store it as the complete attachment Blob. */
		attachmentPrefix(id: string, maxBytes = 4096, signal?: AbortSignal): Promise<Blob> {
			if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 4096)
				throw new RangeError("attachment prefix must be 1–4096 bytes");
			return client.request(`/v1/attachments/${encodeURIComponent(id)}/content`, {
				responseType: "blob",
				range: `bytes=0-${maxBytes - 1}`,
				...(signal ? { signal } : {}),
			});
		},

		attachmentPreviewText(id: string, signal?: AbortSignal): Promise<AttachmentTextPreview> {
			return client.request(`/v1/attachments/${encodeURIComponent(id)}/preview`, { ...(signal ? { signal } : {}) });
		},

		previewAttachmentText(file: File, signal?: AbortSignal): Promise<AttachmentTextPreview> {
			const form = new FormData();
			form.set("file", file);
			return client.request("/v1/attachments/preview", { raw: { bytes: form }, ...(signal ? { signal } : {}) });
		},

		transcribeAudio(file: File, signal?: AbortSignal): Promise<{ text: string }> {
			const form = new FormData();
			form.set("file", file);
			return client.request("/v1/audio/transcriptions", { raw: { bytes: form }, ...(signal ? { signal } : {}) });
		},

		stopMessage(messageId: string): Promise<{ ok: true }> {
			return client.request(`/v1/messages/${encodeURIComponent(messageId)}/stop`, { body: {} });
		},

		retryMessage(messageId: string, idempotencyKey: string): Promise<SendMessageResponse> {
			return client.request(`/v1/messages/${encodeURIComponent(messageId)}/retry`, { body: {}, idempotencyKey });
		},
	};
}
