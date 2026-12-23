import { type CachedMessage, chatCacheGeneration, type useSendMessage } from "@yonder/ui-data";
import { ConfirmDialog } from "@yonder/ui-shell";
import { Image, Paperclip } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MessageActionIcon } from "./message-action-icon.tsx";
import { MessageMenu, type MessageMenuTarget } from "./message-menu.tsx";

type Sender = ReturnType<typeof useSendMessage>;
type Review = Parameters<Sender["resolveQueued"]>[0];
export type AttachmentActions = {
	reviewQueued: (nonce: string) => Promise<Review | undefined>;
	remove: (message: CachedMessage, review: Review) => void;
};
export type AttachmentRequest = { message: CachedMessage; generation: number; discard?: Review };

export function failedAttachment(message: CachedMessage, owner?: string, conversation?: string) {
	return (
		message.queuedLocally &&
		message.sendFailed &&
		!message.pending &&
		!message.voice &&
		!message.sendType &&
		!message.recordingSync &&
		!message.questionCard &&
		!message.options?.length &&
		message.attachments.length > 0 &&
		message.senderKind === "person" &&
		message.senderId === owner &&
		message.conversationId === conversation &&
		message.clientNonce?.trim() &&
		!message.clientNonce.startsWith("option:") &&
		message.id === `temp_${message.clientNonce}`
	);
}

function independent(review: Review, message: CachedMessage) {
	return (
		review.generation === chatCacheGeneration() &&
		review.owner === message.senderId &&
		review.conversation === message.conversationId &&
		review.nonce === message.clientNonce &&
		review.createdAt === message.createdAt &&
		!review.following.length &&
		review.canDiscardAll
	);
}

export function AttachmentMenu({
	message,
	target,
	actions,
	close,
}: {
	message: CachedMessage;
	target: MessageMenuTarget;
	actions: AttachmentActions;
	close: () => void;
}) {
	const { t } = useTranslation();
	const [review, setReview] = useState<Review>();
	const nonce = message.clientNonce;
	const { reviewQueued } = actions;
	useEffect(() => {
		if (!nonce) return;
		let current = true;
		void reviewQueued(nonce).then(
			(value) => {
				if (current) setReview(value);
			},
			() => {
				if (current) setReview(undefined);
			},
		);
		return () => {
			current = false;
		};
	}, [nonce, reviewQueued]);
	const items = [...target.items];
	const tile = target.target instanceof Element ? target.target.closest<HTMLElement>("[data-attachment-id]") : null;
	const open = tile?.querySelector<HTMLButtonElement>(".message-attachment-open");
	if (open) {
		const image = message.attachments.find((file) => file.id === tile?.dataset.attachmentId)?.kind === "image";
		items.unshift({
			id: "open",
			label: t(image ? "composerAttachments.viewImage" : "composerAttachments.viewFile"),
			icon: image ? <Image size={16} /> : <Paperclip size={16} />,
			run: () => open.click(),
		});
	}
	if (review && independent(review, message))
		items.push({
			id: "delete",
			label: t("chat.deleteMessage"),
			icon: <MessageActionIcon name="delete" />,
			run: () => actions.remove(message, review),
		});
	return <MessageMenu target={{ ...target, items }} onClose={close} />;
}

export function AttachmentDecision({
	request,
	send,
	close,
	onDelivered,
}: {
	request: AttachmentRequest;
	send: Pick<Sender, "retryQueued" | "resolveQueued">;
	close: () => void;
	onDelivered: (() => void) | undefined;
}) {
	const { t } = useTranslation();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const locked = useRef(false);
	const { message, discard, generation } = request;
	const count = message.attachments.length;
	const images = !message.body?.trim() && message.attachments.every((file) => file.kind === "image");
	const title = discard
		? t("chat.deleteMessageTitle")
		: !images
			? t("composerAttachments.resendMessage")
			: count === 1
				? t("composerAttachments.resendImage")
				: t("composerAttachments.resendImages", { count });
	async function act() {
		if (locked.current || !message.clientNonce || generation !== chatCacheGeneration()) return;
		locked.current = true;
		setBusy(true);
		try {
			const ok = discard
				? independent(discard, message) && (await send.resolveQueued(discard, "discard"))
				: await send.retryQueued(message.clientNonce, onDelivered);
			if (ok) close();
			else setError(t("composerAttachments.queueChanged"));
		} catch {
			setError(t("chat.cacheFailed"));
		} finally {
			locked.current = false;
			setBusy(false);
		}
	}
	return (
		<ConfirmDialog
			open
			title={title}
			tone={discard ? "danger" : "primary"}
			confirmLabel={t(discard ? "chat.deleteMessage" : "composerAttachments.resendShort")}
			cancelLabel={t("app.cancel")}
			closeLabel={t("app.close")}
			busy={busy}
			error={error}
			onCancel={() => {
				if (!locked.current) close();
			}}
			onConfirm={() => void act()}
		/>
	);
}
