import type { Conversation } from "@yonder/protocol";
import { Button, Checkbox, EmptyState, Logo, SearchInput } from "@yonder/ui-components";
import { chatCacheGeneration, useConversations, useForwardMessage } from "@yonder/ui-data";
import { ConfirmDialog, Overlay, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { useMediaQuery } from "../app/use-media-query.ts";
import { useAppNotice } from "../features/shared/notice.tsx";
import { ShareItem, ShareStrip, SystemShareAction } from "../features/shared/share-actions.tsx";
import { copyText } from "../lib/clipboard.ts";
import { ConversationAvatar, conversationTitle } from "./conversation-presentation.tsx";

type ForwardPair = { conversation: Conversation; clientNonce: string; messageId: string };
type ForwardSource = { messageId: string; messageIds?: never } | { messageId?: never; messageIds: readonly string[] };

function recentIds(key: string): string[] {
	try {
		const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
		return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string").slice(0, 8) : [];
	} catch {
		return [];
	}
}

export function ForwardMessageDialog({
	sourceConversationId,
	messageId,
	messageIds,
	shareText,
	personId,
	onClose,
	onComplete,
}: ForwardSource & {
	sourceConversationId?: string;
	personId: string | undefined;
	shareText?: string | undefined;
	onClose: () => void;
	onComplete?: (() => void) | undefined;
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	// A landscape dialog caps its height at 70vw, clipping the channel labels in narrow desktop windows.
	const narrow = useMediaQuery("(max-width: 30rem)");
	const notify = useAppNotice();
	const conversations = useConversations();
	const forward = useForwardMessage();
	const [owner] = useState(personId);
	const [generation] = useState(chatCacheGeneration);
	const historyKey = owner ? `yonder:forwarded:${owner}` : undefined;
	const [recent] = useState(() => (historyKey ? recentIds(historyKey) : []));
	const [picker, setPicker] = useState(false);
	const [multi, setMulti] = useState(false);
	const [review, setReview] = useState<string[]>([]);
	const [query, setQuery] = useState("");
	const [selected, setSelected] = useState<string[]>([]);
	const [retry, setRetry] = useState<ForwardPair[]>([]);
	const [sharing, setSharing] = useState(false);
	const [busy, setBusy] = useState(false);
	const sending = useRef(false);
	const ids = [...new Set(messageId === undefined ? messageIds : [messageId])];
	const eligible =
		conversations.data?.items.filter(
			(item) =>
				item.kind !== "system" &&
				!item.closedReason &&
				!item.hiddenFromMessages &&
				item.visit?.role !== "host" &&
				item.visit?.state !== "denied",
		) ?? [];
	const needle = query.trim().toLowerCase();

	const visible = eligible.filter((item) => conversationTitle(item, personId).toLowerCase().includes(needle));
	const shortcuts = eligible.filter((item) => item.id !== sourceConversationId).slice(0, 12);
	const history = recent.flatMap((id) => eligible.find((item) => item.id === id) ?? []);
	const chosen = eligible.filter(({ id }) => review.includes(id));
	const stale = chosen.length !== review.length;
	const changedAccount = owner !== personId || generation !== chatCacheGeneration();
	useEffect(() => {
		if (changedAccount) onClose();
	}, [changedAccount, onClose]);
	if (changedAccount) return null;
	function toggleMulti() {
		setSelected([]);
		setMulti(!multi);
	}
	function pick(id: string) {
		if (!multi) return setReview([id]);
		setSelected((previous) => (previous.includes(id) ? previous.filter((key) => key !== id) : [...previous, id]));
	}
	function strip(items: Conversation[]) {
		return (
			<ShareStrip>
				{items.map((item) => (
					<ShareItem
						key={item.id}
						label={conversationTitle(item, personId)}
						icon={<ConversationAvatar conversation={item} personId={personId} />}
						selected={multi ? selected.includes(item.id) : undefined}
						disabled={sharing}
						onClick={() => pick(item.id)}
					/>
				))}
			</ShareStrip>
		);
	}
	function dismiss() {
		if (sending.current || review.length) return;
		if (multi) toggleMulti();
		else if (picker) {
			setPicker(false);
			setQuery("");
		} else onClose();
	}
	async function copy(text: string) {
		setSharing(true);
		const copied = await copyText(text, { fallback: true });
		setSharing(false);
		if (generation !== chatCacheGeneration()) return;
		notify({
			key: "forward-copy",
			text: t(copied ? "app.copied" : "landing.copyFailed"),
			tone: copied ? "info" : "error",
		});
		if (copied) onClose();
	}
	async function submit() {
		if (sending.current || stale || !owner || generation !== chatCacheGeneration()) return;
		const targets = retry.length
			? retry
			: chosen.flatMap((conversation) =>
					ids.map((messageId) => ({ conversation, messageId, clientNonce: crypto.randomUUID() })),
				);
		if (!targets.length) return;

		sending.current = true;
		setBusy(true);
		const failed: ForwardPair[] = [];
		const blocked = new Set<string>();
		for (const target of targets) {
			if (generation !== chatCacheGeneration()) break;
			const conversationId = target.conversation.id;
			// Retrying one failed message must not move it behind later messages in that conversation.
			if (blocked.has(conversationId)) {
				failed.push(target);
				continue;
			}
			try {
				await forward.mutateAsync({ messageId: target.messageId, conversationId, clientNonce: target.clientNonce });
			} catch {
				blocked.add(conversationId);
				failed.push(target);
			}
		}
		sending.current = false;
		setBusy(false);
		if (generation !== chatCacheGeneration()) return onClose();

		const delivered = chosen.filter((item) => !blocked.has(item.id)).map((item) => item.id);
		if (historyKey && delivered.length) {
			try {
				localStorage.setItem(
					historyKey,
					JSON.stringify([...new Set([...delivered, ...recentIds(historyKey)])].slice(0, 8)),
				);
			} catch {
				/* History is optional when storage is unavailable. */
			}
		}
		setRetry(failed);
		if (failed.length) setReview([...blocked]);
		notify({
			key: `message-forward-${crypto.randomUUID()}`,
			text: t("chat.forwardResult", { success: targets.length - failed.length, failed: failed.length }),
			tone: failed.length ? "warning" : "info",
		});
		if (!failed.length) {
			onComplete?.();
			onClose();
		}
	}
	return (
		<>
			<Overlay
				open
				onClose={dismiss}
				title={t(picker ? "chat.chooseChat" : "chat.shareTo")}
				mode={narrow ? "mobile" : mode}
				size={narrow ? "wide" : "landscape"}
				mobilePresentation={picker ? "large-sheet" : "sheet"}
				closeLabel={t(picker ? "app.back" : "app.close")}
				{...(picker ? { mobileBackLabel: t("app.back") } : {})}
				headerAction={
					picker && (
						<Button variant="link" onClick={toggleMulti}>
							{t(multi ? "app.cancel" : "chat.forwardMulti")}
						</Button>
					)
				}
				footer={
					multi && (
						<Button variant="primary" disabled={!selected.length} onClick={() => setReview(selected)}>
							{t("chat.forwardNext", { count: selected.length })}
						</Button>
					)
				}
			>
				<div hidden={picker}>
					{shortcuts.length > 0 && strip(shortcuts)}
					<ShareStrip className="forward-share-actions">
						<ShareItem
							label={t("chat.chooseChat")}
							icon={<Logo size={34} />}
							disabled={sharing}
							onClick={() => setPicker(true)}
						/>
						{shareText && (
							<>
								<SystemShareAction
									content={{ text: shareText }}
									disabled={sharing}
									onBusy={setSharing}
									onFailure={() =>
										notify({ key: "external-share", text: t("chat.externalShareFailed"), tone: "error" })
									}
								/>
								<ShareItem
									label={t("chat.forwardCopy")}
									icon={<Copy size={ICON_SIZE.md} strokeWidth={ICON_STROKE.normal} aria-hidden />}
									disabled={sharing}
									onClick={() => void copy(shareText)}
								/>
							</>
						)}
					</ShareStrip>
				</div>
				{picker && (
					<>
						<div className="sticky top-0 z-10 bg-[var(--color-bg-surface)] px-[var(--spacing-5)] pb-[var(--spacing-3)]">
							<SearchInput
								value={query}
								aria-label={t("chat.forwardSearch")}
								placeholder={t("chat.forwardSearch")}
								onChange={(event) => setQuery(event.target.value)}
							/>
						</div>
						{!needle && history.length > 0 && (
							<>
								<h3 className="px-[var(--spacing-5)] text-caption text-[var(--color-text-secondary)]">
									{t("chat.recentForwards")}
								</h3>
								{strip(history)}
							</>
						)}
						{conversations.isLoading && <p role="status">{t("app.loading")}</p>}
						{conversations.isError && !conversations.data && (
							<Button variant="link" onClick={() => void conversations.refetch()}>
								{t("app.retry")}
							</Button>
						)}
						{conversations.isSuccess && !visible.length && (
							<>
								<EmptyState variant="inline" title={t(eligible.length ? "people.noMatch" : "chat.forwardEmpty")} />
								{!eligible.length && (
									<div className="p-[var(--spacing-5)] text-center">
										<Link to="/me/invite" onClick={onClose} className="text-body text-[var(--color-accent)]">
											{t("inviteExperience.title")}
										</Link>
										<p className="mt-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]">
											{t("chat.forwardInviteOnly")}
										</p>
									</div>
								)}
							</>
						)}
						{!needle && visible.length > 0 && (
							<h3 className="px-[var(--spacing-5)] text-caption text-[var(--color-text-secondary)]">
								{t("chat.recentChats")}
							</h3>
						)}
						{visible.map((item) => {
							const content = (
								<>
									<ConversationAvatar conversation={item} personId={personId} />
									<span className="truncate text-body">{conversationTitle(item, personId)}</span>
								</>
							);
							const row =
								"flex w-full items-center gap-[var(--spacing-3)] px-[var(--spacing-5)] py-[var(--spacing-2)] hover:bg-[var(--color-bg-hover)]";
							return multi ? (
								<Checkbox
									key={item.id}
									checked={selected.includes(item.id)}
									onChange={() => pick(item.id)}
									className={`${row} [&>span:last-child]:min-w-0`}
								>
									<span className="flex items-center gap-[var(--spacing-3)]">{content}</span>
								</Checkbox>
							) : (
								<button key={item.id} type="button" className={row} onClick={() => pick(item.id)}>
									{content}
								</button>
							);
						})}
					</>
				)}
			</Overlay>
			{review.length > 0 && (
				<ConfirmDialog
					open
					tone="primary"
					busy={busy}
					title={t("chat.sendTo")}
					body={
						<>
							<p className="font-semibold text-[var(--color-text-primary)]">
								{chosen.map((item) => conversationTitle(item, personId)).join(" · ")}
							</p>
							<p className="mt-[var(--spacing-3)] whitespace-pre-wrap text-start">
								{retry.length
									? t("chat.forwardBatchTitle", { count: retry.length })
									: shareText ||
										(ids.length === 1 ? t("chat.forwardTitle") : t("chat.forwardBatchTitle", { count: ids.length }))}
							</p>
						</>
					}
					error={stale ? t("chat.forwardUnavailable") : null}
					closeLabel={t("app.close")}
					cancelLabel={t("app.cancel")}
					confirmLabel={t(retry.length ? "app.retry" : "chat.forwardSend")}
					onCancel={() => (retry.length ? onClose() : setReview([]))}
					onConfirm={() => void submit()}
				/>
			)}
		</>
	);
}
