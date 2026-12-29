import type { CreateShareLinkInput, PublicShareLink } from "@yonder/protocol";
import { Button, IconButton, ListGroup, ListRow } from "@yonder/ui-components";
import { ApiError, chatCacheGeneration, useApi } from "@yonder/ui-data";
import { useDismiss } from "@yonder/ui-shell";
import { Link2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { copyText } from "../../lib/clipboard.ts";
import { ShareActions } from "./share-actions.tsx";

export function ShareLinkButton({ input, disabled = false }: { input: CreateShareLinkInput; disabled?: boolean }) {
	const { t } = useTranslation();
	const [review, setReview] = useState<CreateShareLinkInput>();
	if (import.meta.env.VITE_YONDER_PREVIEW === "1") return null;
	const open = () => setReview(input);
	return (
		<>
			{input.source.kind === "messages" ? (
				<button type="button" disabled={disabled} onClick={open}>
					<span>
						<Link2 size={21} aria-hidden />
					</span>
					{t("chat.shareLink")}
				</button>
			) : (
				<IconButton
					size="sm"
					variant="ghost"
					onClick={open}
					aria-label={t("chat.shareLink")}
					title={t("chat.shareLink")}
				>
					<Link2 aria-hidden />
				</IconButton>
			)}
			{review && <LinkDialog input={review} onClose={() => setReview(undefined)} />}
		</>
	);
}

export function ShareLinkSettings() {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	if (import.meta.env.VITE_YONDER_PREVIEW === "1") return null;
	return (
		<>
			<ListGroup>
				<ListRow leading={<Link2 aria-hidden />} title={t("chat.shareManage")} chevron onClick={() => setOpen(true)} />
			</ListGroup>
			{open && <LinkDialog onClose={() => setOpen(false)} />}
		</>
	);
}

// A recording can already be in a native modal. Keep its review in the same browser top layer.
function LinkDialog({ input, onClose }: { input?: CreateShareLinkInput; onClose: () => void }) {
	const { t, i18n } = useTranslation();
	const api = useApi();
	const dialog = useRef<HTMLDialogElement>(null);
	const [links, setLinks] = useState<PublicShareLink[]>();
	const [busy, setBusy] = useState(false);
	const [confirm, setConfirm] = useState<string>();
	const [feedback, setFeedback] = useState("");
	const [generation] = useState(chatCacheGeneration);
	const oversized =
		input &&
		((input.source.kind === "messages" && input.source.messageIds.length > 50) ||
			new TextEncoder().encode(input.text).length > 65536);
	const reviewing = input && !links;
	const title = t(!input ? "chat.shareManage" : reviewing ? "chat.sharePreview" : "chat.shareLink");
	const close = () => {
		if (!busy) onClose();
	};
	useDismiss(true, close, 35);
	useEffect(() => {
		const el = dialog.current;
		el?.showModal();
		return () => el?.close();
	}, []);
	useEffect(() => {
		if (input) return;
		let live = true;
		void api.listShareLinks().then(
			({ links }) => {
				if (live && generation === chatCacheGeneration()) setLinks(links);
			},
			() => {
				if (live) setFeedback(t("chat.shareFailure"));
			},
		);
		return () => {
			live = false;
		};
	}, [api, input, generation, t]);

	async function change(target?: PublicShareLink) {
		if (busy || generation !== chatCacheGeneration()) return;
		setBusy(true);
		setFeedback("");
		try {
			if (target) {
				await api.revokeShareLink(target.code);
				setLinks((current) => current?.filter((link) => link.code !== target.code));
				setConfirm(undefined);
				setFeedback(t("chat.shareRevoked"));
			} else if (input) {
				const created = await api.createShareLink(input);
				if (generation === chatCacheGeneration()) setLinks([created]);
			}
		} catch (error) {
			if (error instanceof ApiError && error.status === 409)
				setFeedback(t(error.code === "conflict_version" ? "chat.shareChanged" : "chat.shareLimit"));
			else if (error instanceof ApiError && [400, 403, 404].includes(error.status))
				setFeedback(t("chat.shareUnavailable"));
			else setFeedback(t("chat.shareFailure"));
		} finally {
			setBusy(false);
		}
	}

	return createPortal(
		<dialog
			ref={dialog}
			aria-label={title}
			onCancel={(e) => {
				e.preventDefault();
				close();
			}}
			className="m-auto w-[min(90vw,32rem)] max-h-[85dvh] rounded-[var(--radius-panel)] bg-[var(--color-bg-base)] text-[var(--color-text-primary)] backdrop:bg-[var(--color-bg-overlay)]"
		>
			<div className="flex max-h-[85dvh] flex-col gap-[var(--spacing-3)] p-[var(--spacing-5)]">
				<header className="flex items-center justify-between gap-[var(--spacing-2)]">
					<h2 className="text-h3 font-semibold">{title}</h2>
					<IconButton size="sm" variant="ghost" disabled={busy} aria-label={t("app.close")} onClick={close}>
						<X aria-hidden />
					</IconButton>
				</header>
				{reviewing && <p className="text-caption text-[var(--color-text-secondary)]">{t("chat.shareNotice")}</p>}
				<div className="min-h-0 overflow-y-auto overscroll-contain">
					{reviewing ? (
						<p className="whitespace-pre-wrap wrap-anywhere select-text">{input.text}</p>
					) : !links ? (
						!feedback && t("app.loading")
					) : !links.length ? (
						!feedback && t("chat.shareEmpty")
					) : (
						links.map((link) => {
							const url = `https://yonderbot.net/s/${link.code}`;
							const label = t(link.kind === "meeting" ? "meetingRecorder.archiveNotes" : "chat.shareLink");
							return (
								<section
									key={link.code}
									className="flex flex-col gap-[var(--spacing-2)] py-[var(--spacing-3)] border-b border-[var(--color-border)] last:border-0"
								>
									{link.text.length > 80 || link.text.includes("\n") ? (
										<details className="group">
											<summary className="cursor-pointer wrap-anywhere">
												{t("chat.shareFull")}
												<span className="line-clamp-2 group-open:hidden">{link.text}</span>
											</summary>
											<p className="whitespace-pre-wrap wrap-anywhere select-text">{link.text}</p>
										</details>
									) : (
										<p className="wrap-anywhere select-text">{link.text}</p>
									)}
									<p className="text-caption text-[var(--color-text-secondary)]">
										{t("chat.shareUntil", {
											date: new Date(link.expiresAt).toLocaleString(i18n.language, {
												dateStyle: "medium",
												timeStyle: "short",
											}),
										})}
									</p>
									{input && (
										<div className="share-actions flex flex-wrap gap-[var(--spacing-4)]">
											<ShareActions
												content={{ text: label, url }}
												disabled={busy}
												onBusy={setBusy}
												onFailure={() => setFeedback(t("chat.externalShareFailed"))}
											/>
										</div>
									)}
									<div className="flex flex-wrap items-center justify-end gap-[var(--spacing-2)]">
										{confirm === link.code ? (
											<>
												<Button size="sm" disabled={busy} onClick={() => setConfirm(undefined)}>
													{t("app.cancel")}
												</Button>
												<Button size="sm" disabled={busy} onClick={() => void change(link)}>
													{t("chat.shareConfirm")}
												</Button>
											</>
										) : (
											<>
												<Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm(link.code)}>
													{t("chat.shareRevoke")}
												</Button>
												<Button
													size="sm"
													variant="primary"
													disabled={busy}
													onClick={async () =>
														setFeedback(
															t((await copyText(url, { fallback: true })) ? "app.copied" : "landing.copyFailed"),
														)
													}
												>
													{t("chat.copyLink")}
												</Button>
											</>
										)}
									</div>
								</section>
							);
						})
					)}
				</div>
				{input && Boolean(links?.length) && (
					<p className="text-caption text-[var(--color-text-secondary)]">{t("chat.shareWhere")}</p>
				)}
				{(feedback || oversized) && (
					<p role="status" className="text-caption">
						{oversized ? t("chat.shareLength") : feedback}
					</p>
				)}
				{reviewing && (
					<Button pill variant="primary" disabled={busy || oversized} loading={busy} onClick={() => void change()}>
						{t("chat.sharePublish")}
					</Button>
				)}
			</div>
		</dialog>,
		document.body,
	);
}
