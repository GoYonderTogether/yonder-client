import type { SendMessageRequest } from "@yonder/protocol";
import {
	chatCacheGeneration,
	type OutgoingFile,
	outboxCacheKey,
	readChatCache,
	updateChatCache,
	writeChatCache,
} from "@yonder/ui-data";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { type DraftQuote, quoteInput } from "./composer-quote.tsx";
import { CHAT_ATTACHMENT_LIMIT, canAttachFile, type DraftFile, draftFile, outgoingFile } from "./draft-file.ts";
import { useComposerNotice } from "./use-composer-notice.ts";

type Upload = { recordingId?: string | null; nonce: string; files: DraftFile[]; quote?: DraftQuote | undefined };
type Failure = { key: string; upload: Upload };

function removeUpload(key: string, nonce: string, generation = chatCacheGeneration()) {
	return updateChatCache<Upload>(key, (upload) => (upload?.nonce === nonce ? undefined : upload), generation);
}

export function useDirectAttachmentSend({
	owner,
	conversation,
	send,
	recordingId,
	onSent,
	quote,
	onQuotedSend,
	knownNonce,
}: {
	recordingId?: string | null;
	onSent?: () => void;
	owner: string | undefined;
	conversation: string | undefined;
	send: (
		request: SendMessageRequest & { files: OutgoingFile[] } & ReturnType<typeof quoteInput>,
		topic?: DraftQuote["topic"],
	) => Promise<unknown>;
	quote?: DraftQuote | undefined;
	onQuotedSend?: (id: string) => void;
	knownNonce: (nonce: string) => boolean;
}) {
	const key = owner && conversation ? `direct-attachment-upload:${owner}:${conversation}` : "";
	const selectionNotice = useComposerNotice(key, "selection");
	const visibleKey = useRef(key);
	visibleKey.current = key;
	const [loadedKey, setLoadedKey] = useState("");
	const [failed, setFailed] = useState<Failure>();
	const [error, setError] = useState<{ key: string; message: string }>();
	const [busyKey, setBusyKey] = useState<string>();
	const inFlight = useRef<string | undefined>(undefined);

	useLayoutEffect(() => {
		if (!owner || !conversation || !key) return;
		let active = true;
		void (async () => {
			try {
				const upload = await readChatCache<Upload>(key);
				if (!active || !upload) return;
				const queued = await readChatCache(outboxCacheKey(owner, conversation, upload.nonce));
				if (!active) return;
				if (queued) {
					await removeUpload(key, upload.nonce);
				} else setFailed({ key, upload });
			} catch {
				if (active) setError({ key, message: "chat.cacheFailed" });
			} finally {
				if (active) setLoadedKey(key);
			}
		})();
		return () => {
			active = false;
			setFailed(undefined);
			setError(undefined);
			setLoadedKey("");
		};
	}, [conversation, key, owner]);

	const uploadToRetry = loadedKey === key && failed?.key === key ? failed.upload : undefined;
	const postedNonce = uploadToRetry && knownNonce(uploadToRetry.nonce) ? uploadToRetry.nonce : undefined;
	const currentFailure = useRef<Failure | undefined>(undefined);
	useLayoutEffect(() => {
		currentFailure.current = uploadToRetry && !postedNonce ? failed : undefined;
		return () => {
			currentFailure.current = undefined;
		};
	}, [failed, uploadToRetry, postedNonce]);
	useEffect(() => {
		if (!postedNonce) return;
		setFailed((previous) => (previous === failed ? undefined : previous));
		setError(undefined);
		void removeUpload(key, postedNonce).catch(() => {});
	}, [postedNonce, key, failed]);

	async function run(upload: Upload) {
		if (!key || visibleKey.current !== key || inFlight.current) return;
		const generation = chatCacheGeneration();
		const visible = () => visibleKey.current === key && generation === chatCacheGeneration();
		inFlight.current = key;
		setBusyKey(key);
		setError(undefined);
		try {
			const input = {
				type: "text" as const,
				...quoteInput(upload.quote, ""),
				clientNonce: upload.nonce,
				recordingId: upload.recordingId ?? null,
				files: upload.files.map(outgoingFile),
			};
			if (upload.quote?.topic) await send(input, upload.quote.topic);
			else await send(input);
			if (visible()) {
				onSent?.();
				if (upload.quote) onQuotedSend?.(upload.quote.replyTo.id);
				setFailed(undefined);
			}
			void removeUpload(key, upload.nonce, generation).catch(() => {});
		} catch {
			if (generation === chatCacheGeneration()) {
				if (visible()) setFailed({ key, upload });
				await writeChatCache(key, upload, generation).catch(() => {
					if (visible()) setError({ key, message: "chat.cacheFailed" });
				});
			}
		} finally {
			inFlight.current = undefined;
			setBusyKey(undefined);
		}
	}

	return {
		enabled: Boolean(key),
		ready: !key || loadedKey === key,
		failed: Boolean(uploadToRetry && !postedNonce),
		files: postedNonce ? undefined : uploadToRetry?.files,
		busy: busyKey === key,
		// Voice recognition can finish through a callback captured before the handoff failed.
		blocksSubmission: () =>
			visibleKey.current !== key ||
			loadedKey !== key ||
			inFlight.current === key ||
			currentFailure.current?.key === key,
		error: error?.key === key ? error.message : "",
		send: (files: File[], sendOriginal: boolean) => {
			if (!files.length || uploadToRetry || visibleKey.current !== key) return;
			if (files.length > CHAT_ATTACHMENT_LIMIT || files.some((file) => !canAttachFile(file, sendOriginal))) {
				selectionNotice(files.length > CHAT_ATTACHMENT_LIMIT ? "chat.tooManyFiles" : "chat.fileTooLarge");
				return;
			}
			selectionNotice();
			void run({
				nonce: crypto.randomUUID(),
				recordingId: recordingId ?? null,
				quote,
				files: files.map((file) => ({ ...draftFile(file), sendOriginal })),
			});
		},
		retry: () => {
			if (uploadToRetry && currentFailure.current === failed) void run(uploadToRetry);
		},
		discard: () => {
			if (!uploadToRetry || currentFailure.current !== failed || inFlight.current || visibleKey.current !== key) return;
			inFlight.current = key;
			setBusyKey(key);
			void removeUpload(key, uploadToRetry.nonce).then(
				() => {
					inFlight.current = undefined;
					setBusyKey(undefined);
					if (currentFailure.current !== failed) return;
					setFailed(undefined);
					setError(undefined);
				},
				() => {
					inFlight.current = undefined;
					setBusyKey(undefined);
					if (currentFailure.current === failed) setError({ key, message: "chat.cacheFailed" });
				},
			);
		},
	};
}
