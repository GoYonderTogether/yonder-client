import type { Attachment, SendMessageRequest } from "@yonder/protocol";
import {
	ApiError,
	attachmentCacheKey,
	chatCacheGeneration,
	type OutgoingFile,
	readChatCache,
	removeChatCache,
	updateChatCache,
	useApi,
	useDataQueryClient,
	writeChatCache,
} from "@yonder/ui-data";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { looksLikeMcp } from "../features/me/connectors/mcp-config.ts";
import { pcm16WavDurationMs } from "../lib/browser-meeting-wav.ts";
import type { Spoken } from "../lib/chat-voice.ts";
import { isImageFile, type PreparedImage, prepareImage } from "../lib/prepare-image.ts";
import { replayVoice, savedVoicePcm } from "../lib/replay-voice.ts";
import {
	boundMemberIds,
	boundSkillIds,
	type CompletionBinding,
	type CompletionMarker,
	reconcileBindings,
	type TextEditRange,
} from "./completion/bindings.ts";
import { completionHistory } from "./completion/history.ts";
import { type DraftQuote, quoteInput, type ReadingQuote, readingBody, sameReadingQuote } from "./composer-quote.tsx";
import {
	CHAT_ATTACHMENT_LIMIT,
	CHAT_ATTACHMENT_MAX_BYTES,
	canAttachFile,
	createPastedTextFile,
	type DraftFile,
	draftFile,
	MAX_MESSAGE_TEXT_LENGTH,
	outgoingFile,
	selectedDraftFile,
} from "./draft-file.ts";
import { type PresetDraft, takePreset, withPreset } from "./draft-preset.ts";
import { AttachmentTooLargeError, sendErrorMessageKey } from "./draft-send-error.ts";
import { useComposerNotice } from "./use-composer-notice.ts";

export {
	CHAT_ATTACHMENT_LIMIT,
	CHAT_ATTACHMENT_MAX_BYTES,
	canAttachFile,
	type DraftFile,
	draftFile,
	selectedDraftFile,
} from "./draft-file.ts";
export { AttachmentTooLargeError, sendErrorMessageKey } from "./draft-send-error.ts";

/** A draft just loaded: a preset aimed at this chat applies now, if the draft is still empty. */
function withPresetFor(key: string, draft: Draft): Draft {
	const phrase = takePreset(key, draft as PresetDraft);
	return phrase ? (withPreset(draft as PresetDraft, phrase) as Draft) : draft;
}

interface Draft {
	unsentVoice?:
		| {
				spoken: Spoken;
				sendFailed?: boolean;
				readingQuote?: ReadingQuote | undefined;
				quote: DraftQuote | undefined;
				recordingId: string | null;
		  }
		| undefined;
	text: string;
	files: DraftFile[];
	clientNonce?: string | undefined;
	revision: number;
	bindings?: CompletionBinding[];
	quote?: DraftQuote | undefined;
	readingQuote?: ReadingQuote | undefined;
}
const empty = (): Draft => ({ text: "", files: [], revision: 0 });
export function useChatDraft(
	owner: string | undefined,
	conversation: string | undefined,
	allowReadingQuote = false,
	conversationId?: string,
) {
	const api = useApi();
	const queryClient = useDataQueryClient();
	const key = owner && conversation ? `draft:${owner}:${conversation}` : "";
	const liveKey = useRef(key);
	liveKey.current = key;
	const current = useRef({ key, value: empty(), loaded: false });
	const [state, setState] = useState(current.current);
	const [error, setError] = useState("");
	const [cacheFailed, setCacheFailed] = useState(false);
	// An edit must survive a chat switch even while its disk write is pending or refused.
	const sessionGeneration = chatCacheGeneration();
	const unsaved = useMemo(
		() => ({
			owner,
			generation: sessionGeneration,
			drafts: new Map<string, { value: Draft; saved: Promise<boolean> }>(),
		}),
		[owner, sessionGeneration],
	);
	const selectionNotice = useComposerNotice(key, "selection");
	const [sending, setSending] = useState(false);
	const [localUploading, setLocalUploading] = useState<{ key: string; ids: ReadonlySet<string> } | null>(null);
	const inFlightSend = useRef<{ controller: AbortController; preparingVoiceKey: string | undefined } | null>(null);
	const finishSend = useCallback((controller: AbortController) => {
		if (inFlightSend.current?.controller !== controller) return;
		inFlightSend.current = null;
		setSending(false);
		setLocalUploading(null);
	}, []);
	const bindingHistory = useRef(completionHistory());
	const preparations = useRef(new Map<string, Promise<PreparedImage | undefined>>());
	// ponytail: serialize image encoding to bound canvas memory; parallelize only if it becomes a measured wait.
	const imageQueue = useRef<Promise<unknown>>(Promise.resolve());
	const resumeImages = useEffectEvent((files: DraftFile[], scope: string) => {
		for (const file of files)
			if (isImageFile(file.name, file.mimeType) && !file.imagePrepared) void prepare(file, scope);
	});

	useEffect(() => {
		let active = true;
		const initial = { key, value: empty(), loaded: !key };
		current.current = initial;
		preparations.current.clear();
		setState(initial);
		setError("");
		setCacheFailed(false);
		setLocalUploading(null);
		const pendingDraft = unsaved.drafts.get(key);
		if (key)
			void (pendingDraft ? Promise.resolve(pendingDraft.value) : readChatCache<Draft>(key))
				.then((saved) => {
					if (!active) return;
					const loaded = saved
						? {
								...saved,
								files: saved.files.map((file) => ({
									...file,
									status: file.status === "uploading" || file.status === "preparing" ? ("ready" as const) : file.status,
								})),
							}
						: empty();
					current.current = { key, value: withPresetFor(key, loaded), loaded: true };
					setState(current.current);
					if (pendingDraft) {
						const snapshot = current.current;
						void pendingDraft.saved.then((ok) => {
							if (active && current.current === snapshot) setCacheFailed(!ok);
						});
					}
					resumeImages(current.current.value.files, key);
				})
				.catch(() => {
					if (!active) return;
					current.current = { key, value: withPresetFor(key, empty()), loaded: true };
					setState(current.current);
					setCacheFailed(true);
				});
		return () => {
			active = false;
			const pending = inFlightSend.current;
			if (pending && pending.preparingVoiceKey === key) {
				pending.controller.abort();
				finishSend(pending.controller);
			}
		};
	}, [key, finishSend, unsaved]);

	function persist(scope: string, value: Draft) {
		if (!unsaved.owner || unsaved.generation !== chatCacheGeneration()) return Promise.resolve(false);
		const saved = writeChatCache(scope, value, unsaved.generation).then(
			() => {
				if (unsaved.drafts.get(scope)?.saved === saved) unsaved.drafts.delete(scope);
				return true;
			},
			() => false,
		);
		unsaved.drafts.set(scope, { value, saved });
		return saved;
	}

	function change(update: (draft: Draft) => Draft, scope = key, inputType?: string) {
		if (!scope || current.current.key !== scope || !current.current.loaded) return;
		const before = current.current.value;
		let value = update(before);
		if (value.text !== before.text && looksLikeMcp(value.text)) return;
		const restored = bindingHistory.current(scope, before, value, inputType);
		if (restored) value = { ...value, bindings: restored };
		// Persist each edited draft with the nonce it will send, including the attachment selection.
		if (value.revision !== before.revision) {
			value = { ...value, clientNonce: value.text || value.files.length ? crypto.randomUUID() : undefined };
			if (!value.files.some((file) => file.status === "failed")) setError("");
		}
		const snapshot = { key: scope, value, loaded: true };
		current.current = snapshot;
		setState(snapshot);
		return persist(scope, value).then((saved) => {
			if (current.current === snapshot) setCacheFailed(!saved);
		});
	}

	function addFiles(files: File[], voiceTranscript?: string | null) {
		if (!current.current.loaded || current.current.key !== key) return;
		const accepted = files.filter((file) => canAttachFile(file));
		const available = Math.max(0, CHAT_ATTACHMENT_LIMIT - current.current.value.files.length);
		selectionNotice(
			accepted.length !== files.length
				? "chat.fileTooLarge"
				: accepted.length > available
					? "chat.tooManyFiles"
					: undefined,
		);
		const additions = accepted.slice(0, available).map((file) => draftFile(file, voiceTranscript));
		if (!additions.length) return;
		change((draft) => ({
			...draft,
			revision: draft.revision + 1,
			files: [...draft.files, ...additions],
		}));
		for (const file of additions) if (isImageFile(file.name, file.mimeType)) void prepare(file, key);
	}

	function prepare(file: DraftFile, scope?: string): Promise<PreparedImage | undefined> {
		if (file.imagePrepared) return Promise.resolve(file.optimized);
		const existing = preparations.current.get(file.id);
		if (existing) return existing;
		const generation = chatCacheGeneration();
		const operation = imageQueue.current.then(async () => {
			if (generation !== chatCacheGeneration()) return;
			let optimized: PreparedImage | undefined;
			let failed = false;
			try {
				optimized = await prepareImage(file.blob, file.name, CHAT_ATTACHMENT_MAX_BYTES);
			} catch {
				failed = true;
			}
			if (generation !== chatCacheGeneration()) return;
			// A direct send has fixed bytes. Keep the same upload identity even if preparation ran again after restart.
			if (!scope) return optimized && { ...optimized, nonce: file.id };
			const apply = (draft = empty()): Draft => ({
				...draft,
				files: draft.files.map((item) =>
					item.id === file.id
						? {
								...item,
								optimized,
								imagePrepared: true,
								imageError: failed,
								status: item.status === "preparing" ? "ready" : item.status,
							}
						: item,
				),
			});
			if (current.current.key === scope) change(apply, scope);
			else await updateChatCache<Draft>(scope, apply, generation).catch(() => {});
			return optimized;
		});
		if (scope) preparations.current.set(file.id, operation);
		imageQueue.current = operation.then(
			() => {},
			() => {},
		);
		return operation;
	}

	async function upload(file: DraftFile, scope: string | undefined, signal?: AbortSignal) {
		const cacheGeneration = chatCacheGeneration();
		const optimized =
			!file.sendOriginal && isImageFile(file.name, file.mimeType) ? await prepare(file, scope) : file.optimized;
		if (signal?.aborted) throw new DOMException("Attachment upload canceled", "AbortError");
		if (cacheGeneration !== chatCacheGeneration()) throw new Error("session_changed");
		const selected = selectedDraftFile({ ...file, optimized });
		// An optimized image and its original have distinct nonces. Reuse only the exact upload.
		if (scope && file.uploaded && file.uploadedNonce === selected.nonce)
			return { attachment: file.uploaded, blob: selected.blob };
		if (scope)
			change(
				(draft) => ({
					...draft,
					files: draft.files.map((item) => (item.id === file.id ? { ...item, status: "uploading" } : item)),
				}),
				scope,
			);
		try {
			if (selected.blob.size > CHAT_ATTACHMENT_MAX_BYTES) throw new AttachmentTooLargeError();
			const attachment = await api.uploadAttachment(
				new File([selected.blob], selected.name, { type: selected.mimeType }),
				selected.nonce,
				signal,
			);
			// The blob cache only speeds up a resend; a full or blocked store must not fail an upload the server took.
			if (owner && scope)
				void writeChatCache(attachmentCacheKey(owner, attachment.id), selected.blob, cacheGeneration).catch(() => {});
			if (cacheGeneration !== chatCacheGeneration()) return { attachment, blob: selected.blob };
			if (attachment.expiresAt) void queryClient.invalidateQueries({ queryKey: ["storage-quota"] });
			if (scope)
				change(
					(draft) => ({
						...draft,
						files: draft.files.map((item) =>
							item.id === file.id
								? { ...item, status: "ready", uploaded: attachment, uploadedNonce: selected.nonce }
								: item,
						),
					}),
					scope,
				);
			return { attachment, blob: selected.blob };
		} catch (error) {
			if (cacheGeneration !== chatCacheGeneration()) throw error;
			// A cancelled upload is not a failure: the file stays ready so the draft can be sent again.
			if (scope)
				change(
					(draft) => ({
						...draft,
						files: draft.files.map((item) =>
							item.id === file.id ? { ...item, status: signal?.aborted ? "ready" : "failed" } : item,
						),
					}),
					scope,
				);
			throw error;
		}
	}

	async function submit(
		send: (
			input: SendMessageRequest & { attachments: Attachment[]; files?: OutgoingFile[] } & ReturnType<typeof quoteInput>,
		) => Promise<unknown>,
		voice?: { file: File; transcribe: boolean },
		local = false,
		localCopyMode?: "ready" | "blocked",
	) {
		if (
			inFlightSend.current ||
			!key ||
			liveKey.current !== key ||
			!current.current.loaded ||
			current.current.key !== key
		)
			return;
		if (voice) {
			const { text, files } = current.current.value;
			addFiles([voice.file], voice.transcribe ? null : "");
			// A draft may have arrived while recording. Keep the audio without auto-sending that draft.
			if (text.trim() || files.length) return;
		}
		const draft = current.current.value;
		if (looksLikeMcp(draft.text)) return;
		const skillIds = boundSkillIds(draft.text, draft.bindings ?? []);
		const mentionedMemberIds = boundMemberIds(draft.text, draft.bindings ?? []);
		if (!draft.text.trim() && !draft.files.length) return;
		const readingQuote = allowReadingQuote && !draft.quote && draft.text.trim() ? draft.readingQuote : undefined;
		const trimmedText = readingBody(readingQuote, draft.text.trim());
		const convertTextToFile =
			trimmedText.length > MAX_MESSAGE_TEXT_LENGTH && draft.files.length < CHAT_ATTACHMENT_LIMIT;
		const filesToSend = convertTextToFile
			? [...draft.files, draftFile(createPastedTextFile(trimmedText))]
			: draft.files;
		const bodyText = convertTextToFile ? "" : trimmedText;
		const scope = key;
		const cacheGeneration = chatCacheGeneration();
		const nonce = draft.clientNonce ?? crypto.randomUUID();
		const controller = new AbortController();
		const hasVoice = filesToSend.some((file) => file.voiceTranscript !== undefined);
		const hasPlain = filesToSend.some((file) => file.voiceTranscript === undefined);
		const hasLocalCopyOnly = filesToSend.some((file) => file.localCopyOnly);
		if (
			(localCopyMode && hasPlain && (localCopyMode === "blocked" || hasVoice || !local)) ||
			(hasLocalCopyOnly && (localCopyMode !== "ready" || hasVoice || !local))
		) {
			if (localCopyMode === "blocked" || hasLocalCopyOnly) setError("chat.uploadFailed");
			return;
		}
		const queueFiles = local && !hasVoice;
		const localUploadingIds =
			localCopyMode === "ready" && queueFiles && hasPlain
				? new Set(draft.files.filter((file) => file.voiceTranscript === undefined).map((file) => file.id))
				: null;
		const interrupted = () =>
			cacheGeneration !== chatCacheGeneration() || controller.signal.aborted || (hasVoice && liveKey.current !== scope);
		const pending = { controller, preparingVoiceKey: hasVoice ? scope : undefined };
		inFlightSend.current = pending;
		setSending(true);
		setError("");
		if (localUploadingIds?.size) setLocalUploading({ key: scope, ids: localUploadingIds });
		let submitted = false;
		try {
			const localCopyOnlyIds =
				localCopyMode === "ready" && queueFiles && hasPlain
					? new Set(
							draft.files
								.filter((file) => file.voiceTranscript === undefined && !file.localCopyOnly)
								.map((file) => file.id),
						)
					: null;
			// Old drafts and presets applied during load may still need their first nonce.
			if (!draft.clientNonce || localCopyOnlyIds?.size)
				await change(
					(value) => ({
						...value,
						...(value.clientNonce ? {} : { clientNonce: nonce }),
						...(localCopyOnlyIds?.size
							? {
									files: value.files.map((item) =>
										localCopyOnlyIds.has(item.id) ? { ...item, localCopyOnly: true } : item,
									),
								}
							: {}),
					}),
					scope,
				);
			const attachments: Attachment[] = [];
			const transcripts: string[] = [];
			for (const file of queueFiles ? [] : filesToSend) {
				if (interrupted()) return;
				let transcript = file.voiceTranscript;
				if (transcript === null) {
					const pcm = await savedVoicePcm(file.blob);
					const recognized = await replayVoice(pcm, api.openVoiceSocket, controller.signal, undefined, conversationId);
					if (cacheGeneration !== chatCacheGeneration()) return;
					transcript = recognized;
					const saveTranscript = (value = empty()): Draft => ({
						...value,
						files: value.files.map((item) => (item.id === file.id ? { ...item, voiceTranscript: recognized } : item)),
					});
					if (current.current.key === scope) change(saveTranscript, scope);
					else await updateChatCache<Draft>(scope, saveTranscript, cacheGeneration);
				}
				if (transcript) transcripts.push(transcript);
				if (interrupted()) return;
				attachments.push((await upload(file, scope, controller.signal)).attachment);
			}
			if (interrupted()) return;
			const recording = draft.files[0];
			const durationMs =
				draft.files.length === 1 && !draft.text.trim() && recording?.voiceTranscript !== undefined
					? pcm16WavDurationMs(recording.blob.size)
					: 0;
			pending.preparingVoiceKey = undefined;
			submitted = true;
			await send({
				type: "text",
				...quoteInput(draft.quote, [bodyText, ...transcripts].filter(Boolean).join("\n")),
				clientNonce: nonce,
				attachmentIds: attachments.map((file) => file.id),
				attachments,
				...(queueFiles && filesToSend.length
					? { files: filesToSend.map((file) => outgoingFile(localCopyMode ? { ...file, sendOriginal: true } : file)) }
					: {}),
				...(durationMs > 0 && durationMs <= 120_000 && attachments[0]?.kind === "audio"
					? { voice: { durationMs } }
					: {}),
				...(skillIds?.length ? { skillIds } : {}),
				...(mentionedMemberIds.length ? { mentionedMemberIds } : {}),
			});
			const sentIds = new Set(draft.files.map((file) => file.id));
			const sentBindings = new Set(
				(draft.bindings ?? []).filter((binding) => binding.kind === "skill").map((binding) => binding.key),
			);
			for (const id of sentIds) preparations.current.delete(id);
			// The server holds the bytes now, so the resend copy in the blob cache is no longer needed.
			if (owner)
				for (const attachment of attachments)
					void removeChatCache(attachmentCacheKey(owner, attachment.id)).catch(() => {});
			const clearSent = (value = empty()): Draft => {
				const clearText =
					value.revision === draft.revision || (Boolean(draft.text.trim()) && value.text.trim() === draft.text.trim());
				return {
					unsentVoice: value.unsentVoice,
					text: clearText ? "" : value.text,
					readingQuote: sameReadingQuote(readingQuote, value.readingQuote) ? undefined : value.readingQuote,
					quote:
						value.quote?.replyTo.id === draft.quote?.replyTo.id && value.quote?.excerpt === draft.quote?.excerpt
							? undefined
							: value.quote,
					files: value.files.filter((file) => !sentIds.has(file.id)),
					bindings: clearText ? [] : (value.bindings ?? []).filter((binding) => !sentBindings.has(binding.key)),
					revision: value.revision + 1,
				};
			};
			if (cacheGeneration !== chatCacheGeneration()) return;
			if (current.current.key === scope) change(clearSent, scope);
			else {
				const pendingDraft = unsaved.drafts.get(scope)?.value;
				if (pendingDraft) await persist(scope, clearSent(pendingDraft));
				else await updateChatCache<Draft>(scope, clearSent, cacheGeneration);
			}
			return true;
		} catch (error) {
			// Cancelling keeps the draft silently; any other failure says it was preserved, and a refusal
			// the server named says its real reason instead of the generic sentence.
			if (current.current.key !== scope || controller.signal.aborted) return;
			// Like outbox, discard expired server receipts without changing the original bytes or retry nonce.
			if (submitted && error instanceof ApiError && error.status === 400 && error.code === "upload_invalid") {
				change(
					(value) => ({
						...value,
						files: value.files.map(({ uploaded: _upload, uploadedNonce: _nonce, ...file }) => file),
					}),
					scope,
				);
			}
			const message = sendErrorMessageKey(error);
			setError(
				!submitted &&
					message === "chat.sendPreserved" &&
					current.current.value.files.some((file) => file.status === "failed")
					? "chat.uploadFailed"
					: message,
			);
		} finally {
			finishSend(controller);
		}
	}

	function cancelSend() {
		const controller = inFlightSend.current?.controller;
		if (controller && !controller.signal.aborted) controller.abort();
	}
	async function preserveBeforeReload(): Promise<boolean> {
		const snapshot = current.current;
		if (inFlightSend.current || snapshot.key !== liveKey.current || !snapshot.loaded) return false;
		if (!snapshot.key) return true;
		const generation = chatCacheGeneration();
		const saved = await persist(snapshot.key, snapshot.value);
		if (current.current === snapshot) setCacheFailed(!saved);
		return (
			saved &&
			current.current === snapshot &&
			liveKey.current === snapshot.key &&
			chatCacheGeneration() === generation &&
			!inFlightSend.current
		);
	}
	const value = state.key === key ? state.value : empty();
	const files =
		localUploading?.key === key
			? value.files.map((file) => (localUploading.ids.has(file.id) ? { ...file, status: "uploading" as const } : file))
			: value.files;
	return {
		...value,
		readingQuote: allowReadingQuote ? value.readingQuote : undefined,
		setReadingQuote: (readingQuote?: ReadingQuote, sent?: ReadingQuote) => {
			if (!allowReadingQuote) return;
			void change((draft) =>
				sent && !sameReadingQuote(sent, draft.readingQuote)
					? draft
					: { ...draft, readingQuote, quote: readingQuote ? undefined : draft.quote, revision: draft.revision + 1 },
			);
		},
		files,
		skillIds: boundSkillIds(value.text, value.bindings ?? []),
		loaded: state.key === key && state.loaded,
		reloadSnapshot: state,
		canDiscardDraft: () =>
			state.loaded &&
			current.current === state &&
			liveKey.current === state.key &&
			sessionGeneration === chatCacheGeneration() &&
			!inFlightSend.current,
		preserveBeforeReload,
		error: state.key === key ? error : "",
		cacheFailed:
			state.key === key &&
			cacheFailed &&
			Boolean(value.text || value.files.length || value.unsentVoice || value.quote || value.readingQuote),
		sending,
		setUnsentVoice: async (unsentVoice?: Draft["unsentVoice"]) => {
			if (!key || sessionGeneration !== chatCacheGeneration()) return;
			if (current.current.key === key && current.current.loaded) return change((draft) => ({ ...draft, unsentVoice }));
			// A system interruption can arrive after navigation. Only touch the original draft.
			if (!unsentVoice) return;
			const save = (draft = empty()) => (draft.unsentVoice ? draft : { ...draft, unsentVoice });
			const pending = unsaved.drafts.get(key);
			if (pending) await persist(key, save(pending.value));
			else await updateChatCache<Draft>(key, save, sessionGeneration);
		},
		editVoiceText: (nonce: string, text: string) =>
			change((draft) =>
				draft.unsentVoice?.spoken.nonce === nonce
					? {
							...draft,
							revision: draft.revision + 1,
							text: [draft.text, text].filter(Boolean).join("\n"),
							unsentVoice: undefined,
						}
					: draft,
			),
		setQuote: (quote?: DraftQuote, sentQuoteId?: string) =>
			void change((draft) =>
				sentQuoteId && draft.quote?.replyTo.id !== sentQuoteId
					? draft
					: { ...draft, quote, readingQuote: quote ? undefined : draft.readingQuote, revision: draft.revision + 1 },
			),
		setText: (text: string, edit?: TextEditRange) =>
			void change(
				(draft) => ({
					...draft,
					revision: draft.revision + 1,
					text,
					bindings: reconcileBindings(draft.text, text, draft.bindings ?? [], edit),
				}),
				key,
				edit?.inputType,
			),
		acceptCompletion: (text: string, marker: CompletionMarker, edit?: TextEditRange) =>
			void change((draft) => {
				const bindings = reconcileBindings(draft.text, text, draft.bindings ?? [], edit).filter(
					(binding) => binding.end <= marker.start || binding.start >= marker.end,
				);
				if (
					marker.kind === "skill" &&
					!boundSkillIds(text, bindings).includes(marker.id) &&
					boundSkillIds(text, bindings).length >= 5
				)
					return draft;
				return {
					...draft,
					text,
					bindings: [...bindings, { ...marker, key: crypto.randomUUID() }],
					revision: draft.revision + 1,
				};
			}),
		appendText: (text: string) =>
			void change((draft) => ({
				...draft,
				revision: draft.revision + 1,
				text: [draft.text, text].filter(Boolean).join("\n"),
			})),
		addFiles,
		uploadDirectFile: (file: DraftFile, signal: AbortSignal) => upload(file, undefined, signal),
		toggleOriginal: (id: string, sendOriginal: boolean) =>
			void change((draft) => ({
				...draft,
				revision: draft.revision + 1,
				files: draft.files.map((file) =>
					file.id === id && (!sendOriginal || file.blob.size <= CHAT_ATTACHMENT_MAX_BYTES)
						? { ...file, sendOriginal }
						: file,
				),
			})),
		removeFile: (id: string) => {
			preparations.current.delete(id);
			const removed = current.current.value.files.find((file) => file.id === id);
			// Drop the cached bytes with the draft entry, or they stay in IndexedDB until sign-out.
			if (owner && removed?.uploaded)
				void removeChatCache(attachmentCacheKey(owner, removed.uploaded.id)).catch(() => {});
			change((draft) => ({
				...draft,
				revision: draft.revision + 1,
				files: draft.files.filter((file) => file.id !== id),
			}));
		},
		submit,
		cancelSend,
	};
}
