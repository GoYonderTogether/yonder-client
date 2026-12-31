import type { ConversationGroupContext } from "@yonder/chat-model";
import type { Conversation } from "@yonder/protocol";
import { AppIcon, Button, Checkbox, EmptyState, SearchInput } from "@yonder/ui-components";
import { chatCacheGeneration, useConversations, useForwardMessage } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Copy } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { useMediaQuery } from "../app/use-media-query.ts";
import { useAppNotice } from "../features/shared/notice.tsx";
import { ShareItem, ShareStrip, SystemShareAction } from "../features/shared/share-actions.tsx";
import { copyText } from "../lib/clipboard.ts";
import { ConversationAvatar, conversationTitle } from "./conversation-presentation.tsx";
import { canForwardTo, ForwardMessageDialog } from "./forward-message-dialog.tsx";

type ForwardPair = { conversationId: string; clientNonce: string; messageId: string };
type ForwardSource = { messageId: string; messageIds?: never } | { messageId?: never; messageIds: readonly string[] };

function recentIds(key: string): string[] {
	try {
		const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
		return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string").slice(0, 8) : [];
	} catch {
		return [];
	}
}

export function ChatShareDialog({
	sourceConversationId,
	viewer,
	messageId,
	messageIds,
	text,
	personId,
	onClose,
	onComplete,
}: ForwardSource & {
	sourceConversationId?: string;
	viewer?: ConversationGroupContext | undefined;
	personId: string | undefined;
	text?: string | undefined;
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
				(!viewer || canForwardTo(item, viewer)) &&
				!item.closedReason &&
				!item.hiddenFromMessages &&
				item.visit?.role !== "host" &&
				item.visit?.state !== "denied",
		) ?? [];
	const needle = query.trim().toLowerCase();

	const visible = eligible.filter((item) => conversationTitle(item, personId).toLowerCase().includes(needle));
	const shortcuts = eligible.filter((item) => item.id !== sourceConversationId).slice(0, 12);
	const history = recent.flatMap((id) => eligible.find((item) => item.id === id) ?? []);
	const retrying = retry.length > 0;
	const locked = busy || sharing;
	const recipients = retrying ? [...new Set(retry.map((pair) => pair.conversationId))] : selected;
	const chosen = eligible.filter((item) => recipients.includes(item.id));
	const stale = chosen.length !== recipients.length;
	const changedAccount = !owner || owner !== personId || generation !== chatCacheGeneration();
	// Each await can span a logout or a recipient losing eligibility.
	const live = useRef<Set<string> | null>(null);
	useLayoutEffect(() => {
		live.current = changedAccount ? null : new Set(eligible.map((item) => item.id));
		return () => {
			live.current = null;
		};
	});
	useEffect(() => {
		if (changedAccount) onClose();
	}, [changedAccount, onClose]);
	if (changedAccount) return null;
	if (picker && viewer)
		return (
			<ForwardMessageDialog
				messageIds={ids}
				personId={personId}
				text={text}
				onClose={onClose}
				onComplete={onComplete}
			/>
		);
	function toggleMulti() {
		setSelected([]);
		setMulti(!multi);
	}
	function pick(id: string) {
		if (locked || retrying) return;
		if (!multi) return void submit([id]);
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
						disabled={locked}
						onClick={() => pick(item.id)}
					/>
				))}
			</ShareStrip>
		);
	}
	function dismiss() {
		if (sending.current || sharing) return;
		if (retrying) return onClose();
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
	async function submit(targetIds: string[]) {
		if (
			sending.current ||
			sharing ||
			generation !== chatCacheGeneration() ||
			targetIds.some((id) => !live.current?.has(id))
		)
			return;
		const targets = retry.length
			? retry
			: targetIds.flatMap((conversationId) =>
					ids.map((messageId) => ({ conversationId, messageId, clientNonce: crypto.randomUUID() })),
				);
		if (!targets.length) return;

		sending.current = true;
		setBusy(true);
		const failed: ForwardPair[] = [];
		const blocked = new Set<string>();
		for (const target of targets) {
			if (!live.current) return;
			if (generation !== chatCacheGeneration()) return onClose();
			const { conversationId } = target;
			// Retrying one failed message must not move it behind later messages in that conversation.
			if (blocked.has(conversationId) || !live.current.has(conversationId)) {
				blocked.add(conversationId);
				failed.push(target);
				continue;
			}
			try {
				await forward.mutateAsync(target);
			} catch {
				blocked.add(conversationId);
				failed.push(target);
			}
		}
		if (!live.current) return;
		if (generation !== chatCacheGeneration()) return onClose();

		const delivered = targetIds.filter((id) => !blocked.has(id));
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
		if (failed.length) {
			sending.current = false;
			setBusy(false);
			setRetry(failed);
		} else {
			notify({ key: "message-forward", text: t("chat.forwardResult"), tone: "success" });
			onComplete?.();
			onClose();
		}
	}
	return (
		<Overlay
			open
			onClose={dismiss}
			title={t(picker ? "chat.chooseChat" : "chat.shareTo")}
			mode={narrow ? "mobile" : mode}
			size={narrow ? "wide" : "landscape"}
			mobilePresentation={picker ? "large-sheet" : "sheet"}
			closeLabel={t(picker && !retrying ? "app.back" : "app.close")}
			{...(picker && !retrying ? { mobileBackLabel: t("app.back") } : {})}
			headerAction={
				picker &&
				!retrying && (
					<Button disabled={locked} variant="link" onClick={toggleMulti}>
						{t(multi ? "app.cancel" : "chat.forwardMulti")}
					</Button>
				)
			}
			footer={
				(multi || retrying) && (
					<>
						{stale && (
							<span role="alert" className="text-caption text-[var(--color-danger)]">
								{t("chat.forwardUnavailable")}
							</span>
						)}
						<Button
							variant="primary"
							loading={busy}
							disabled={locked || stale || !recipients.length}
							onClick={() => void submit(chosen.map((item) => item.id))}
						>
							{retrying ? t("app.retry") : t("chat.forwardSend", { count: selected.length })}
						</Button>
					</>
				)
			}
		>
			{retrying ? (
				<div className="p-[var(--spacing-5)]">
					<p role="status" className="text-body">
						{t("chat.forwardFailed", { count: retry.length })}
					</p>
					<p className="text-caption text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">
						{chosen.map((item) => conversationTitle(item, personId)).join(" · ")}
					</p>
				</div>
			) : (
				<>
					<div hidden={picker}>
						{shortcuts.length > 0 && strip(shortcuts)}
						<ShareStrip className="forward-share-actions">
							<ShareItem
								label={t("chat.chooseChat")}
								icon={<AppIcon size={48} />}
								disabled={locked}
								onClick={() => setPicker(true)}
							/>
							{text && (
								<>
									<SystemShareAction
										content={{ text }}
										disabled={locked}
										onBusy={setSharing}
										onFailure={() =>
											notify({ key: "external-share", text: t("chat.externalShareFailed"), tone: "error" })
										}
									/>
									<ShareItem
										label={t("chat.forwardCopy")}
										icon={<Copy size={ICON_SIZE.md} strokeWidth={ICON_STROKE.normal} aria-hidden />}
										disabled={locked}
										onClick={() => void copy(text)}
									/>
								</>
							)}
						</ShareStrip>
					</div>
					{picker && (
						<>
							<div className="sticky top-0 z-10 bg-[var(--color-bg-surface)] px-[var(--spacing-5)] pb-[var(--spacing-3)]">
								<SearchInput
									disabled={locked}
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
								<Button disabled={locked} variant="link" onClick={() => void conversations.refetch()}>
									{t("app.retry")}
								</Button>
							)}
							{conversations.isSuccess && !visible.length && (
								<>
									<EmptyState variant="inline" title={t(eligible.length ? "people.noMatch" : "chat.forwardEmpty")} />
									{!eligible.length && !locked && (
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
										disabled={locked}
										key={item.id}
										checked={selected.includes(item.id)}
										onChange={() => pick(item.id)}
										className={`${row} [&>span:last-child]:min-w-0`}
									>
										<span className="flex items-center gap-[var(--spacing-3)]">{content}</span>
									</Checkbox>
								) : (
									<button disabled={locked} key={item.id} type="button" className={row} onClick={() => pick(item.id)}>
										{content}
									</button>
								);
							})}
						</>
					)}
				</>
			)}
		</Overlay>
	);
}
