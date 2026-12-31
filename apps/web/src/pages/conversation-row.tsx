import { conversationBotOwner, ownedBotFor, visitBot } from "@yonder/chat-model";
import type { Conversation, Member } from "@yonder/protocol";
import { ConversationRow, type RowAction } from "@yonder/ui-components";
import { BellOff } from "lucide-react";
import { type DragEvent, useRef, useState } from "react";
import { BotName, type Translate } from "../features/members/index.ts";
import { isImageFile } from "../lib/prepare-image.ts";
import { ConversationAvatar, conversationPeer, conversationTitle } from "./conversation-presentation.tsx";
import { rowPreview } from "./message-preview.ts";
import { UnreadBadge } from "./unread-badge.tsx";

function isImageDrag({ dataTransfer }: DragEvent<HTMLButtonElement>) {
	if (!dataTransfer.types.includes("Files")) return false;
	// The browser may hide a file's type until drop, especially in WebKit.
	return (
		!dataTransfer.items.length ||
		Array.from(dataTransfer.items).some((item) => item.kind === "file" && (!item.type || isImageFile("", item.type)))
	);
}

/**
 * One row of the People or visits list (19 第三节): who, the last line of the conversation in the
 * reader's language, when, and the small state marks. A person and their Bot share one row: the
 * preview comes from whichever chat is newer, the unread counts add up. The row's actions are built by the list so a pending
 * delete or pin can disable them together. Split out of messages-page.tsx to stay under the file
 * limit once both the row actions and the older-page loader landed.
 */
export function ConversationEntry({
	conversation,
	current,
	personId,
	bot,
	pair,
	ownerOfBot = false,
	contacts,
	locale,
	actions,
	swipeActions,
	onOpen,
	onDropImages,
	t,
}: {
	conversation: Conversation;
	/** The open conversation id, so the row shows as selected. */
	current: string | null;
	personId: string | undefined;
	bot: Member | null | undefined;
	/** The person's Bot chat folded into this row. */
	pair?: Conversation | undefined;
	/** A stranger's Bot with no person chat: the row is titled and pictured as the Bot's owner. */
	ownerOfBot?: boolean;
	contacts: readonly Member[] | undefined;
	locale: string;
	swipeActions?: readonly RowAction[] | undefined;
	actions: readonly RowAction[];
	t: Translate;
	onOpen: () => void;
	/** Desktop only: dropping image files on the row opens it and puts them in its draft. */
	onDropImages?: ((files: File[]) => void) | undefined;
}) {
	const dragDepth = useRef(0);
	const [dragOver, setDragOver] = useState(false);
	const peer = conversation.kind === "direct" ? conversationPeer(conversation, personId) : undefined;
	const owner = ownerOfBot && peer?.kind === "bot" ? peer.botOwner : undefined;
	const title =
		conversation.kind === "system"
			? t("friendRequests.notifications")
			: (owner?.displayName ?? conversationTitle(conversation, personId));
	const latest =
		pair && (pair.lastMessage?.createdAt ?? "") > (conversation.lastMessage?.createdAt ?? "") ? pair : conversation;
	const unread = conversation.unreadCount + (pair?.unreadCount ?? 0);
	const mentioned = conversation.unreadMention || Boolean(pair?.unreadMention);
	const selected = current !== null && (conversation.id === current || pair?.id === current);
	const inbound = conversation.visit?.role === "host";
	const visiting = inbound && conversation.visit?.state === "pending";
	const muted = inbound || Boolean(conversation.muted);
	const preview = rowPreview(latest, t);
	return (
		<ConversationRow
			actions={actions}
			swipeActions={swipeActions}
			leading={
				<ConversationAvatar conversation={conversation} personId={personId} pair={pair} ownerOfBot={ownerOfBot} />
			}
			title={
				peer?.kind === "bot" && !owner ? (
					<BotName
						name={title}
						ownedBot={ownedBotFor(peer.memberId, personId, bot ?? undefined, contacts)}
						owner={conversationBotOwner(peer, conversation)}
						compact="list"
					/>
				) : (
					title
				)
			}
			preview={
				mentioned && unread > 0 && !inbound ? (
					<>
						<span className="text-[var(--color-danger)]">{t("messages.mentioned")}</span> {preview}
					</>
				) : inbound ? (
					<>
						{t("visits.incomingFor", { name: visitBot(conversation)?.displayName ?? t("bots.title") })}
						{conversation.lastMessage && preview ? <> · {preview}</> : null}
					</>
				) : (
					preview
				)
			}
			meta={
				latest.lastMessage?.createdAt
					? new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(
							new Date(latest.lastMessage.createdAt),
						)
					: undefined
			}
			badge={
				unread || muted || visiting ? (
					<span className="flex items-center gap-[var(--spacing-1)]">
						{visiting ? (
							<span className="rounded-[var(--radius-control-sm)] bg-[var(--color-bg-subtle)] px-[var(--spacing-1)] text-micro text-[var(--color-text-secondary)]">
								{t("visits.waitingForYou")}
							</span>
						) : null}
						{muted && !inbound ? <BellOff size={13} aria-label={t("messages.muted")} /> : null}
						<UnreadBadge count={unread} dot={muted && !inbound} muted={inbound} />
					</span>
				) : undefined
			}
			pinned={conversation.pinned || Boolean(pair?.pinned)}
			aria-description={conversation.pinned || pair?.pinned ? t("messages.pinned") : undefined}
			selected={selected}
			onClick={onOpen}
			data-image-drag-over={Boolean(onDropImages && dragOver) || undefined}
			className={onDropImages && !selected ? "data-[image-drag-over]:bg-[var(--color-bg-hover)]" : undefined}
			onDragEnter={(event) => {
				if (!onDropImages || !isImageDrag(event)) return;
				event.preventDefault();
				dragDepth.current += 1;
				setDragOver(true);
			}}
			onDragOver={(event) => {
				if (!onDropImages || !isImageDrag(event)) return;
				event.preventDefault();
				event.dataTransfer.dropEffect = "copy";
			}}
			onDragLeave={() => {
				if (!dragDepth.current) return;
				dragDepth.current -= 1;
				if (!dragDepth.current) setDragOver(false);
			}}
			onDrop={(event) => {
				if (!event.dataTransfer.types.includes("Files")) return;
				event.preventDefault();
				event.stopPropagation();
				if (!onDropImages) return;
				dragDepth.current = 0;
				setDragOver(false);
				const images = Array.from(event.dataTransfer.files).filter((file) => isImageFile(file.name, file.type));
				if (images.length) onDropImages(images);
			}}
		/>
	);
}
