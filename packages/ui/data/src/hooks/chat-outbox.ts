import { type InfiniteData, onlineManager, type QueryClient } from "@tanstack/react-query";
import { ApiError, type Endpoints, isStorageLimitError, NetworkError } from "@yonder/api-client";
import { openLegacyOptionId } from "@yonder/chat-model";
import type {
	Attachment,
	MeResponse,
	Message,
	MessagePage,
	SendMessageRequest,
	SendMessageResponse,
} from "@yonder/protocol";
import { keys } from "../query/keys.ts";
import type { CachedMessage } from "../realtime/cached-message.ts";
import { removeMessage, updateMessage } from "../realtime/message-cache.ts";
import {
	chatCacheGeneration,
	LOCAL_OUTBOX_ATTACHMENT,
	listChatCache,
	outboxCacheKey,
	readChatCache,
	updateChatCache,
	writeChatCache,
} from "../storage/chat-cache.ts";
import {
	type AttachmentChoice,
	commitChoice,
	hasAttachments,
	ordered,
	ownedRecord,
	queueState,
	reviewQueue,
	stage,
} from "./attachment-queue.ts";

export type OutgoingFile = {
	/** Local native picker reference. Never included in the upload. */
	sourceToken?: string;
	nonce: string;
	name: string;
	mimeType: string;
	kind: Attachment["kind"];
	blob: Blob;
	optimize?: boolean | undefined;
	uploaded?: Attachment | undefined;
};
export type PrepareOutgoingFile = (file: OutgoingFile) => Promise<OutgoingFile>;
export type ForegroundLocation = {
	active: () => boolean;
	request: (live: () => boolean, messageId: string) => Promise<void>;
};
export type SendInput = SendMessageRequest & {
	attachments?: Attachment[];
	replyTo?: NonNullable<Message["replyTo"]>;
	files?: OutgoingFile[];
};
export type OutboxRecord = {
	message: CachedMessage;
	request: SendMessageRequest;
	files: OutgoingFile[];
	recoveredAttachments?: boolean;
	// Once submitted, a missing reply must never be interpreted as proof of non-delivery.
	stage?: "local" | "refused" | "submitted";
};

const MIN_RETRY_MS = 2_000;
const MAX_RETRY_MS = 30_000;

// A suspended WebView may never settle a read or storage request, even after abort.
async function boundedStep<T>(start: (signal: AbortSignal) => Promise<T>) {
	const controller = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<never>((_, reject) => {
		timer = setTimeout(() => {
			reject(new NetworkError(undefined));
			controller.abort();
		}, 30_000);
	});
	try {
		return await Promise.race([start(controller.signal), deadline]);
	} finally {
		clearTimeout(timer);
	}
}

// WebKit can close the database with an in-flight transaction when the app is suspended.
// Session changes, quota and user cancellation are not transient storage errors.
function interruptedStorage(error: unknown) {
	return error instanceof DOMException && ["UnknownError", "InvalidStateError", "TimeoutError"].includes(error.name);
}

const outboxes = new WeakMap<QueryClient, ChatOutbox>();

export function chatOutbox(client: QueryClient, api: Endpoints) {
	let outbox = outboxes.get(client);
	if (!outbox) {
		outbox = new ChatOutbox(client, api);
		outboxes.set(client, outbox);
	}
	return outbox;
}

export function outgoingMessage(conversationId: string, owner: string, input: SendInput): CachedMessage {
	return {
		id: `temp_${input.clientNonce}`,
		conversationId,
		senderId: owner,
		senderKind: "person",
		type: "text",
		body: input.body,
		attachments: input.attachments ?? [],
		...(input.voice ? { voice: { durationMs: input.voice.durationMs } } : {}),
		...(input.type === "voice" ? { sendType: input.type } : {}),
		replyToId: input.replyToId ?? null,
		...(input.replyTo ? { replyTo: input.replyTo } : {}),
		createdAt: new Date().toISOString(),
		editedAt: null,
		streaming: false,
		version: 0,
		clientNonce: input.clientNonce,
		pending: true,
		...(input.mentionedMemberIds ? { mentionedMemberIds: input.mentionedMemberIds } : {}),
	};
}

export function showOutgoingMessage(client: QueryClient, message: CachedMessage) {
	const history = keys.messages.latest(message.conversationId);
	if (!client.getQueryData(history))
		client.setQueryData<InfiniteData<MessagePage>>(
			history,
			{ pages: [{ items: [], nextCursor: null, hasMore: false }], pageParams: [undefined] },
			{ updatedAt: 0 },
		);
	updateMessage(client, message);
}

function matches(message: Message, owner: string, conversation: string, nonce: string) {
	return (
		message.senderKind === "person" &&
		message.senderId === owner &&
		message.conversationId === conversation &&
		message.clientNonce === nonce
	);
}

function verifiedReceipt(result: SendMessageResponse, owner: string, conversation: string, nonce: string) {
	const message = { ...result.message, clientNonce: result.message.clientNonce ?? result.clientNonce };
	if (message.id.startsWith("temp_") || result.clientNonce !== nonce || !matches(message, owner, conversation, nonce))
		throw new Error("message_receipt_mismatch");
	return message;
}

// Native transfers can continue after JS suspension. Bound staging and never decode several photos at once.
function uploadBatch(files: OutgoingFile[], first: number, background: boolean) {
	let end = first;
	if (background) {
		for (; end < files.length && end < first + 3; end++) {
			const file = files[end];
			if (!file || file.optimize || file.blob.size > 4 * 1024 * 1024) break;
		}
	}
	return files.slice(first, Math.max(first + 1, end));
}

class ChatOutbox {
	constructor(
		private readonly client: QueryClient,
		private readonly api: Endpoints,
	) {}

	private accessToken: (() => string | null) | undefined;
	private refreshSession: (() => Promise<boolean>) | undefined;
	private prepare: PrepareOutgoingFile | undefined;
	private backgroundUploads = false;
	private authenticated: { token: string; generation: number; member: Promise<string | undefined> } | undefined;
	private cleanup = new Set<string>();
	private direct = new Set<string>();
	private active = new Set<string>();
	private deliveryCallbacks = new Map<
		string,
		{ sent?: (() => void) | undefined; location?: ForegroundLocation | undefined }
	>();
	private timer: ReturnType<typeof setTimeout> | undefined;
	private retryDelay = MIN_RETRY_MS;
	private lastEnqueuedAt = 0;
	private onSent: ((owner: string, conversation: string) => void) | undefined;

	start(
		accessToken: () => string | null,
		refreshSession: () => Promise<boolean>,
		prepare?: PrepareOutgoingFile,
		backgroundUploads = false,
		onSent?: (owner: string, conversation: string) => void,
	) {
		this.onSent = onSent;
		this.accessToken = accessToken;
		this.refreshSession = refreshSession;
		this.prepare = prepare;
		this.backgroundUploads = backgroundUploads;
		this.resume();
		return () => {
			this.accessToken = undefined;
			this.refreshSession = undefined;
			this.authenticated = undefined;
			this.deliveryCallbacks.clear();
			this.onSent = undefined;
			clearTimeout(this.timer);
			this.timer = undefined;
		};
	}

	resume() {
		clearTimeout(this.timer);
		this.timer = undefined;
		this.retryDelay = MIN_RETRY_MS;
		this.flush();
	}

	private owner() {
		return this.client.getQueryData<MeResponse>(keys.me())?.member.id;
	}

	private confirmed(owner: string, conversation: string, nonce: string) {
		const history = this.client.getQueryData<InfiniteData<MessagePage>>(keys.messages.latest(conversation));
		for (const page of history?.pages ?? []) {
			const receipt = page.items.find((m) => !m.id.startsWith("temp_") && matches(m, owner, conversation, nonce));
			if (receipt) return receipt;
		}
	}

	private checkOpenOption(conversation: string, owner: string, pending: CachedMessage, nonce: string) {
		if (!nonce.startsWith("option:")) return;
		const history = this.client.getQueryData<InfiniteData<MessagePage>>(keys.messages.latest(conversation));
		const items = (history?.pages ?? [])
			.flatMap((page) => page.items)
			.filter((item) => item.id !== pending.id)
			.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
		if (openLegacyOptionId(items, owner, conversation) !== nonce.slice("option:".length))
			throw new Error("answer_expired");
	}

	async sendDirect(
		conversation: string,
		owner: string,
		generation: number,
		input: SendInput,
		retry: Set<string> | "draft",
	) {
		const inFlight = retry === "draft" ? undefined : retry;
		const { attachments: _attachments, files: _files, replyTo: _replyTo, ...request } = input;
		const nonce = request.clientNonce;
		const key = outboxCacheKey(owner, conversation, nonce);
		const lock = `${generation}:${key}`;
		const current = () => this.owner() === owner && generation === chatCacheGeneration();
		const token = this.accessToken?.();
		if (!token || !current()) throw new Error("session_changed");
		if (this.direct.has(lock)) throw new Error("send_in_progress");
		this.direct.add(lock);
		inFlight?.add(nonce);
		let interrupted = !onlineManager.isOnline() || globalThis.navigator?.onLine === false;
		const unsubscribe = onlineManager.subscribe((online) => {
			if (!online) interrupted = true;
		});
		try {
			// Let live history advance during authentication. Cancelling a fetch could restore an older question.
			let receipt = this.confirmed(owner, conversation, nonce);
			if (!receipt) {
				const pending = outgoingMessage(conversation, owner, input);
				// A failed enqueue leaves the draft as the only retry surface until a receipt arrives.
				if (inFlight) {
					void writeChatCache(key, pending, generation).catch(() => {});
					showOutgoingMessage(this.client, pending);
				}
				try {
					if (interrupted) throw new Error("offline");
					if ((await this.getAuthenticatedMember(token)) !== owner || !current() || this.accessToken?.() !== token)
						throw new Error("session_changed");
					if (!inFlight) {
						// Recheck the original tab's session fence after authentication. Never pass an older queued send.
						const waiting = await listChatCache<OutboxRecord | CachedMessage>(outboxCacheKey(owner, conversation));
						if (
							waiting.some((entry) => !("request" in entry) || entry.request.type !== "voice" || entry.message.pending)
						)
							throw new Error("outbox_pending");
						if (!current() || this.accessToken?.() !== token) throw new Error("session_changed");
					}
					if (interrupted || globalThis.navigator?.onLine === false) throw new Error("offline");
					receipt = this.confirmed(owner, conversation, nonce);
					if (!receipt) {
						this.checkOpenOption(conversation, owner, pending, nonce);
						const result = await this.api.sendMessage(conversation, request, { retried: true });
						receipt = verifiedReceipt(result, owner, conversation, nonce);
					}
				} catch (error) {
					if (!current()) throw error;
					receipt = this.confirmed(owner, conversation, nonce);
					if (!receipt) {
						if (inFlight) updateMessage(this.client, { ...pending, pending: false, sendFailed: true });
						throw error;
					}
				}
			}
			if (!current() || this.accessToken?.() !== token) throw new Error("session_changed");
			updateMessage(this.client, receipt);
			if (inFlight) void updateChatCache(key, () => undefined, generation).catch(() => {});
			void this.client.invalidateQueries({ queryKey: keys.conversations.list() });
			if (nonce.startsWith("option:") && receipt.body !== request.body) throw new Error("answer_conflict");
			this.onSent?.(owner, conversation);
			return { message: receipt, clientNonce: nonce };
		} finally {
			unsubscribe();
			this.direct.delete(lock);
			inFlight?.delete(nonce);
		}
	}

	async enqueue(
		conversation: string,
		owner: string,
		input: SendInput,
		onDelivered?: () => void,
		location?: ForegroundLocation,
		mode?: "interrupted",
	) {
		const generation = chatCacheGeneration();
		if (mode && (input.type !== "voice" || !input.voice || !input.files?.length)) throw new Error("voice_missing");
		if (input.clientNonce.startsWith("option:")) throw new Error("immediate_answer_required");
		if (this.owner() !== owner) throw new Error("session_changed");
		const { attachments, files = [], replyTo: _replyTo, ...request } = input;
		const key = outboxCacheKey(owner, conversation, request.clientNonce);
		const existing = await readChatCache<OutboxRecord | CachedMessage>(key);
		if (generation !== chatCacheGeneration() || this.owner() !== owner) throw new Error("session_changed");
		if (existing && "request" in existing) {
			if (!mode) this.flush();
			return;
		}
		const message = outgoingMessage(conversation, owner, input);
		message.queuedLocally = true;
		if (mode) {
			message.pending = false;
			message.sendFailed = true;
		}
		this.lastEnqueuedAt = Math.max(Date.now(), this.lastEnqueuedAt + 1);
		message.createdAt = new Date(this.lastEnqueuedAt).toISOString();
		const prefix = `${LOCAL_OUTBOX_ATTACHMENT}${encodeURIComponent(conversation)}:${encodeURIComponent(request.clientNonce)}:`;
		message.attachments = [
			...(attachments ?? []),
			...files.map(({ kind, name, mimeType, blob }, index) => ({
				id: `${prefix}${index}`,
				kind,
				name,
				mimeType,
				size: blob.size,
			})),
		];
		try {
			await writeChatCache(key, { message, request, files, stage: "local" } satisfies OutboxRecord, generation);
		} catch (error) {
			if (
				request.type !== "text" ||
				request.voice ||
				request.recordingId ||
				files.length ||
				request.attachmentIds?.length ||
				attachments?.length ||
				(error instanceof Error && error.message === "session_changed")
			)
				throw error;
			await this.sendDirect(conversation, owner, generation, input, "draft");
			onDelivered?.();
			return;
		}
		if (generation !== chatCacheGeneration() || this.owner() !== owner) throw new Error("session_changed");
		if (onDelivered || location) this.deliveryCallbacks.set(key, { sent: onDelivered, location });
		if (!this.confirmed(owner, conversation, request.clientNonce)) showOutgoingMessage(this.client, message);
		if (!mode) this.flush();
	}

	async review(conversation: string, owner: string, nonce: string) {
		const generation = chatCacheGeneration();
		if (owner !== this.owner()) return;
		const entries = await listChatCache<OutboxRecord | CachedMessage>(outboxCacheKey(owner, conversation));
		if (owner !== this.owner() || generation !== chatCacheGeneration() || this.confirmed(owner, conversation, nonce))
			return;
		return reviewQueue(entries, owner, conversation, nonce, generation);
	}

	async resolve(choice: AttachmentChoice, action: "continue" | "discard") {
		const { generation, conversation, owner, nonce, following } = choice;
		const valid = () =>
			owner === this.owner() &&
			generation === chatCacheGeneration() &&
			!this.active.has(`${generation}:${conversation}`) &&
			![nonce, ...following].some((n) => this.confirmed(owner, conversation, n));
		if (!valid() || !(await commitChoice(choice, action, valid))) return false;
		if (owner !== this.owner() || generation !== chatCacheGeneration()) return false;
		for (const n of action === "discard" ? [nonce, ...following] : [nonce]) {
			this.deliveryCallbacks.delete(outboxCacheKey(owner, conversation, n));
			removeMessage(this.client, conversation, `temp_${n}`);
		}
		this.flush();
		return true;
	}
	async retry(
		conversation: string,
		owner: string,
		nonce: string,
		onDelivered?: () => void,
		onChoice?: (choice: AttachmentChoice) => void,
	) {
		if (owner !== this.owner() || nonce.startsWith("option:")) return false;
		const key = outboxCacheKey(owner, conversation, nonce);
		const generation = chatCacheGeneration();
		if (onChoice) {
			const review = await this.review(conversation, owner, nonce);
			if (owner !== this.owner() || generation !== chatCacheGeneration()) return true;
			if (review) {
				onChoice(review);
				return true;
			}
		}
		const record = await updateChatCache<OutboxRecord | CachedMessage>(
			key,
			(current) =>
				ownedRecord(current, owner, conversation, nonce) &&
				current.message.sendFailed &&
				!this.confirmed(owner, conversation, nonce)
					? {
							...current,
							stage: stage(current) === "submitted" ? "submitted" : "refused",
							recoveredAttachments: false,
							message: { ...current.message, pending: true, sendFailed: false, storageBlocked: false },
						}
					: current,
			generation,
		);
		if (
			!ownedRecord(record, owner, conversation, nonce) ||
			owner !== this.owner() ||
			generation !== chatCacheGeneration()
		)
			return false;
		if (onDelivered) this.deliveryCallbacks.set(key, { sent: onDelivered });
		if (!this.confirmed(owner, conversation, nonce)) updateMessage(this.client, record.message);
		this.flush();
		return true;
	}

	private retryLater() {
		if (this.timer || !this.accessToken || globalThis.navigator?.onLine === false) return;
		this.timer = setTimeout(() => {
			this.timer = undefined;
			this.flush();
		}, this.retryDelay);
		this.retryDelay = Math.min(this.retryDelay * 2, MAX_RETRY_MS);
	}

	private flush() {
		const owner = this.owner();
		const token = this.accessToken?.();
		if (!owner || !token || this.timer || globalThis.navigator?.onLine === false) return;
		const generation = chatCacheGeneration();
		void boundedStep(() => listChatCache<OutboxRecord | CachedMessage>(`outbox:${owner}:`))
			.then(async (entries) => {
				const queued = ordered(entries, owner);
				if (
					!queued.length ||
					(await this.getAuthenticatedMember(token)) !== owner ||
					this.owner() !== owner ||
					generation !== chatCacheGeneration()
				)
					return;
				if (this.accessToken?.() !== token) {
					this.flush();
					return;
				}

				const blocked = new Set<string>();
				for (const entry of queued) {
					const { conversationId } = entry.message;
					const key = outboxCacheKey(owner, conversationId, entry.request.clientNonce);
					const cleanupKey = `${generation}:${key}`;
					if (this.cleanup.has(cleanupKey)) {
						void updateChatCache(key, () => undefined, generation)
							.then(() => this.cleanup.delete(cleanupKey))
							.catch(() => {});
						continue;
					}
					// A failed attachment is still ahead of later messages, including after a restart.
					if (blocked.has(conversationId)) continue;
					if (queueState(entry) !== "send" && !this.confirmed(owner, conversationId, entry.request.clientNonce)) {
						blocked.add(conversationId);
						continue;
					}
					const activeKey = `${generation}:${conversationId}`;
					if (this.active.has(activeKey)) continue;
					this.active.add(activeKey);
					void this.deliver(owner, entry, generation, token).finally(() => {
						this.active.delete(activeKey);
						this.flush();
					});
				}
			})
			.catch((error) => {
				if (
					(error instanceof NetworkError || interruptedStorage(error)) &&
					generation === chatCacheGeneration() &&
					this.owner() === owner
				)
					this.retryLater();
			});
	}

	private getAuthenticatedMember(token: string) {
		if (this.accessToken?.() !== token) return undefined;
		const generation = chatCacheGeneration();
		if (this.authenticated?.token !== token || this.authenticated.generation !== generation) {
			const member = boundedStep((signal) => this.api.me(signal)).then(
				(me) => me.member.id,
				() => {
					if (this.authenticated?.member === member) {
						this.authenticated = undefined;
						if (this.accessToken?.() === token && generation === chatCacheGeneration()) this.retryLater();
					}
					return undefined;
				},
			);
			this.authenticated = { generation, token, member };
		}
		return this.authenticated.member;
	}

	private async deliver(owner: string, entry: OutboxRecord, generation: number, token: string) {
		const { conversationId } = entry.message;
		const key = outboxCacheKey(owner, conversationId, entry.request.clientNonce);
		const currentSession = () => this.owner() === owner && generation === chatCacheGeneration();
		const authorized = () => currentSession() && this.accessToken?.() === token;
		const receipt = () => this.confirmed(owner, conversationId, entry.request.clientNonce);
		let submitted = entry;
		const saveRecord = (update: (record: OutboxRecord) => OutboxRecord) =>
			boundedStep((signal) =>
				updateChatCache<OutboxRecord>(
					key,
					(record) =>
						!signal.aborted &&
						currentSession() &&
						ownedRecord(record, owner, conversationId, entry.request.clientNonce) &&
						record.message.pending
							? update(record)
							: record,
					generation,
				),
			);
		const finish = async (message: Message) => {
			updateMessage(this.client, message, submitted);
			if (hasAttachments(submitted)) void this.client.invalidateQueries({ queryKey: ["storage-quota"] });
			// A failed local delete must never turn an acknowledged write into a failed send.
			await boundedStep(() => updateChatCache(key, () => undefined, generation)).catch(() =>
				this.cleanup.add(`${generation}:${key}`),
			);
			if (!currentSession()) return;
			this.retryDelay = MIN_RETRY_MS;
			this.onSent?.(owner, conversationId);
			void this.client.invalidateQueries({ queryKey: keys.conversations.list() });
			const onDelivered = this.deliveryCallbacks.get(key)?.sent;
			this.deliveryCallbacks.delete(key);
			if (onDelivered)
				void Promise.resolve()
					.then(() => {
						if (authorized()) return onDelivered();
					})
					.catch(() => {});
		};
		let postingWithCachedAttachments = false;
		try {
			const current = await boundedStep(() => readChatCache<OutboxRecord>(key));
			if (!authorized()) return;
			submitted = current ?? entry;
			const confirmed = receipt();
			if (confirmed) return finish(confirmed);
			if (!ownedRecord(current, owner, conversationId, entry.request.clientNonce) || queueState(current) !== "send") {
				this.deliveryCallbacks.delete(key);
				return;
			}
			if (stage(current) === "submitted" && hasAttachments(current)) {
				// An incomplete history page can prove success but never proves that a request failed.
				const page = await boundedStep((signal) =>
					this.api.messages(conversationId, undefined, { markRead: false, signal }),
				);
				if (!authorized()) return;
				const prior =
					receipt() ??
					page.items.find(
						(m) => !m.id.startsWith("temp_") && matches(m, owner, conversationId, current.request.clientNonce),
					);
				if (prior) return finish(prior);
			}
			const remoteIds = [...(current.request.attachmentIds ?? [])];
			const upload = async (file: OutgoingFile, index: number, signal?: AbortSignal) => {
				const save = (update: OutgoingFile) =>
					saveRecord((record) => {
						const files = [...record.files];
						files[index] = update;
						return { ...record, files };
					});
				const cached = file.uploaded?.id ? file.uploaded : undefined;
				const prepared = !cached && this.prepare ? await this.prepare(file) : file;
				if (prepared !== file && !(await save(prepared))) return;
				const stored = await boundedStep(() => readChatCache(key));
				if (!authorized() || receipt() || !stored || signal?.aborted) return;
				const attachment =
					cached ??
					(await this.api
						.uploadAttachment(
							new File([prepared.blob], prepared.name, { type: prepared.mimeType }),
							prepared.nonce,
							signal,
							{ retried: true },
						)
						.catch((error) => {
							// A truncated 2xx upload reply can follow a successful write. Reuse the original upload nonce.
							if (error instanceof SyntaxError) throw new NetworkError(undefined);
							throw error;
						}));
				if (typeof attachment?.id !== "string" || !attachment.id) throw new NetworkError(undefined);
				if (!currentSession() || (!cached && !(await save({ ...prepared, uploaded: attachment })))) return;
				return attachment.id;
			};
			for (let index = 0; index < current.files.length; ) {
				const batch = uploadBatch(current.files, index, this.backgroundUploads);
				const controller = batch.length > 1 ? new AbortController() : undefined;
				const pending = batch.map((file, offset) => upload(file, index + offset, controller?.signal));
				try {
					const ids = await Promise.all(pending);
					if (!authorized()) return;
					const received = receipt();
					if (received) return finish(received);
					for (const id of ids) {
						if (!id) return;
						remoteIds.push(id);
					}
				} catch (error) {
					controller?.abort();
					// Do not re-enter this conversation until successful siblings have persisted their receipts.
					await Promise.allSettled(pending);
					throw error;
				}
				index += batch.length;
			}
			const stored = await saveRecord((record) => (authorized() ? { ...record, stage: "submitted" } : record));
			if (!authorized()) return;
			if (stored) submitted = stored;
			const received = receipt();
			if (received) return finish(received);
			if (
				!ownedRecord(stored, owner, conversationId, current.request.clientNonce) ||
				!stored.message.pending ||
				stored.stage !== "submitted"
			)
				return;
			postingWithCachedAttachments = !current.recoveredAttachments && current.files.some((file) => file.uploaded);
			// A refresh cookie can belong to a different account in another tab. Let the next
			// worker pass verify the refreshed identity before retrying this write.
			// Only the first HTTP attempt has the in-memory capability. Replaying the outbox,
			// restoring the chat or receiving a realtime event cannot prompt the device.
			const callbacks = this.deliveryCallbacks.get(key);
			const location = callbacks?.location;
			if (callbacks) delete callbacks.location;
			const foreground =
				location?.active() &&
				stage(current) === "local" &&
				current.request.type === "text" &&
				!hasAttachments(current) &&
				!current.request.replyToId &&
				!current.request.recordingId;
			const result = await this.api.sendMessage(
				conversationId,
				{ ...current.request, ...(remoteIds.length ? { attachmentIds: remoteIds } : {}) },
				{ retried: true, ...(foreground ? { foregroundLocation: true } : {}) },
			);
			if (!currentSession()) return;
			const message = verifiedReceipt(result, owner, conversationId, entry.request.clientNonce);
			if (
				location &&
				foreground &&
				result.requestCurrentLocation === true &&
				authorized() &&
				location.active() &&
				callbacks &&
				this.deliveryCallbacks.get(key) === callbacks &&
				message.body === current.request.body
			) {
				// Don't race the post-send notification prompt with the location prompt.
				delete callbacks.sent;
				void location.request(authorized, message.id).catch(() => {});
			}
			await finish(message);
		} catch (error) {
			if (!currentSession()) return;
			const confirmed = receipt();
			if (confirmed) return finish(confirmed);
			if (error instanceof ApiError && error.status === 401) {
				if (!authorized()) return;
				this.authenticated = undefined;
				try {
					if (await this.refreshSession?.()) this.retryLater();
				} catch {
					this.retryLater();
				}
				return;
			}
			// The server expires uploads that never reached a message. Refresh saved IDs once with the same bytes and nonces.
			if (
				postingWithCachedAttachments &&
				error instanceof ApiError &&
				error.status === 400 &&
				error.code === "upload_invalid"
			) {
				const recovered = await updateChatCache<OutboxRecord>(
					key,
					(record) =>
						record && {
							...record,
							recoveredAttachments: true,
							files: record.files.map(({ uploaded: _uploaded, ...file }) => file),
						},
					generation,
				).catch(() => undefined);
				if (recovered) return;
			}
			// Voice fallback stays on its bubble for an explicit retry using the same upload and message nonces.
			if (
				entry.request.type !== "voice" &&
				(error instanceof NetworkError ||
					interruptedStorage(error) ||
					(error instanceof ApiError && (error.status >= 500 || error.code === "compact_busy")))
			) {
				this.retryLater();
				return;
			}
			this.deliveryCallbacks.delete(key);
			const failed = await updateChatCache<OutboxRecord>(
				key,
				(record) =>
					record && {
						...record,
						stage:
							stage(record) === "local" && error instanceof ApiError && error.status !== 408
								? "refused"
								: stage(record),
						message: {
							...record.message,
							pending: false,
							sendFailed: true,
							storageBlocked: isStorageLimitError(error),
						},
					},
				generation,
			).catch(() => undefined);
			if (failed && currentSession()) updateMessage(this.client, failed.message);
		}
	}
}
