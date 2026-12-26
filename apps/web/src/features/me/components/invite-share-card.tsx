import { BrandedQrCode, BrandIcon, Button, Logo } from "@yonder/ui-components";
import { GesturePanel, useDismiss } from "@yonder/ui-shell";
import { ChevronLeft, Copy, Download, Share2 } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { INVITE_CARD_FILENAME, renderInviteCard, saveInviteCard } from "./invite-card-image.ts";
import { InviteLifeIllustration } from "./invite-life-illustration.tsx";

/** The system share sheet, where the engine has one (iOS, Android, macOS WebKit, recent Chromium). */
export function canShareNatively(): boolean {
	return typeof navigator !== "undefined" && typeof navigator.share === "function";
}

/** Shares through the system sheet; closing the sheet is not a failure. */
export async function shareNatively(data: ShareData): Promise<void> {
	try {
		await navigator.share(data);
	} catch (error) {
		if (error instanceof DOMException && error.name === "AbortError") return;
		throw error;
	}
}

export function InviteShareCard({
	name,
	code,
	link,
	shareText,
	onClose,
	onCopy,
	copied,
}: {
	name: string;
	code: string;
	link: string;
	shareText: string;
	onClose: () => void;
	onCopy: () => void;
	copied: boolean;
}) {
	const { t, i18n } = useTranslation();
	const english = !(i18n.resolvedLanguage ?? i18n.language).startsWith("zh");
	const poster = useRef<SVGSVGElement>(null);
	const [saving, setSaving] = useState(false);
	const [sharing, setSharing] = useState(false);
	const [previewUrl, setPreviewUrl] = useState<string | null>(null);
	const [message, setMessage] = useState<
		"saved" | "longPressToSave" | "longPressToWeChat" | "saveFailed" | "shareFailed" | null
	>(null);
	useDismiss(true, onClose, 30);
	async function save(hintKey: "longPressToSave" | "longPressToWeChat" = "longPressToSave") {
		if (!poster.current) return;
		setSaving(true);
		setMessage(null);
		try {
			const result = await saveInviteCard(poster.current);
			if (result?.mode === "preview" && result.previewUrl) {
				setPreviewUrl(result.previewUrl);
				setMessage(hintKey);
			} else {
				setMessage("saved");
			}
		} catch {
			setMessage("saveFailed");
		} finally {
			setSaving(false);
		}
	}
	/** Share the PNG card via the system sheet (WeChat / Moments / AirDrop) or fall back to long-press PNG preview. */
	async function shareImage(viaWeChat = false) {
		if (!poster.current) return;
		if (!canShareNatively()) {
			await save(viaWeChat ? "longPressToWeChat" : "longPressToSave");
			return;
		}
		setSharing(true);
		setMessage(null);
		try {
			const file = new File([await renderInviteCard(poster.current)], INVITE_CARD_FILENAME, { type: "image/png" });
			if (navigator.canShare?.({ files: [file] })) {
				await shareNatively({ files: [file], text: shareText });
			} else {
				await shareNatively({ text: shareText, url: link });
			}
		} catch {
			setMessage("shareFailed");
		} finally {
			setSharing(false);
		}
	}
	const shortName = [...name].length > 11 ? `${[...name].slice(0, 10).join("")}…` : name;
	return (
		<div className="fixed inset-0 z-50 flex flex-col bg-invite-overlay backdrop-blur-xl">
			<button type="button" tabIndex={-1} onClick={onClose} aria-label={t("app.close")} className="absolute inset-0" />
			<GesturePanel
				open
				inline
				modal
				priority={30}
				layerKey="invitation-card"
				label={t("inviteExperience.shareCard")}
				onBack={onClose}
				className="relative z-10 flex min-h-0 flex-1 flex-col overflow-y-auto"
			>
				<div className="flex items-center justify-between px-[var(--spacing-4)] pb-[var(--spacing-2)] pt-[max(var(--spacing-4),env(safe-area-inset-top))]">
					<button
						type="button"
						onClick={onClose}
						aria-label={t("app.close")}
						className="flex size-[var(--control-md)] items-center justify-center rounded-full bg-white text-invite-ink shadow-sm transition-transform active:scale-95"
					>
						<ChevronLeft className="size-[var(--icon-md)]" aria-hidden="true" />
					</button>
					<span className="text-body font-semibold text-white">{t("inviteExperience.shareCard")}</span>
					<span className="size-[var(--control-md)]" aria-hidden="true" />
				</div>
				<div className="flex flex-1 flex-col items-center justify-between px-[var(--spacing-4)] pb-[max(var(--spacing-6),env(safe-area-inset-bottom))] pt-[var(--spacing-2)]">
					<div className="my-auto flex flex-col items-center gap-[var(--spacing-3)]">
						{previewUrl ? (
							<img
								src={previewUrl}
								alt={t("inviteExperience.shareCard")}
								className="h-auto max-w-full rounded-invite-poster shadow-[var(--shadow-floating-card)]"
								style={{ width: "min(56dvh, calc(var(--spacing-16) * 5.8), calc(100vw - var(--spacing-8)))" }}
							/>
						) : null}
						<svg
							ref={poster}
							viewBox="0 0 600 800"
							role="img"
							aria-label={t("inviteExperience.shareCard")}
							className={
								previewUrl ? "sr-only" : "h-auto max-w-full rounded-invite-poster shadow-[var(--shadow-floating-card)]"
							}
							style={{ width: "min(56dvh, calc(var(--spacing-16) * 5.8), calc(100vw - var(--spacing-8)))" }}
						>
							<title>{`${name} · ${t("inviteExperience.title")}`}</title>
							<rect width="600" height="800" fill="var(--color-bg-surface)" />
							<g transform="translate(36 28)">
								<Logo size={34} />
							</g>
							<text x="80" y="54" fill="var(--color-text-primary)" fontSize="25" fontWeight="600">
								Yonder
							</text>
							<text x="44" y="108" fill="var(--color-accent-text)" fontSize="22" fontWeight="500">
								{t("inviteExperience.posterInvitedBy", { name: shortName })}
							</text>
							<text
								x="44"
								y="176"
								fill="var(--color-text-primary)"
								fontSize={english ? 40 : 46}
								fontWeight="600"
								letterSpacing="-1.2"
							>
								<tspan x="44">{t("inviteExperience.posterTitleLine1")}</tspan>
								<tspan x="44" dy="55">
									{t("inviteExperience.posterTitleLine2")}
								</tspan>
							</text>
							<text x="44" y="273" fill="var(--color-text-secondary)" fontSize="22">
								{t("inviteExperience.posterValue")}
							</text>
							<g transform="translate(40 293)">
								<svg width="520" height="255" viewBox="0 0 520 285" aria-hidden="true">
									<InviteLifeIllustration />
								</svg>
							</g>
							<text x="44" y="573" fill="var(--color-text-secondary)" fontSize="20">
								<tspan x="44">{t("inviteExperience.posterPositionLine1")}</tspan>
								<tspan x="44" dy="30">
									{t("inviteExperience.posterPositionLine2")}
								</tspan>
							</text>
							<rect x="0" y="630" width="600" height="170" fill="var(--color-bg-chrome)" />
							<text x="36" y="684" fill="var(--color-text-primary)" fontSize="25" fontWeight="600">
								{t("inviteExperience.scan")}
							</text>
							<text x="36" y="726" fill="var(--color-text-secondary)" fontSize="18">
								{t("me.invite.code")}
							</text>
							<text x="36" y="755" fill="var(--color-text-primary)" fontSize="18">
								{code}
							</text>
							<g transform="translate(420 642)">
								<BrandedQrCode value={link} label={t("inviteExperience.scan")} size={144} />
							</g>
						</svg>
						{message ? (
							<p
								role={
									message === "saved" || message === "longPressToSave" || message === "longPressToWeChat"
										? "status"
										: "alert"
								}
								className="rounded-full bg-white/95 px-[var(--spacing-4)] py-[var(--spacing-2)] text-caption font-medium text-invite-ink shadow-sm"
							>
								{t(`inviteExperience.${message}`)}
							</p>
						) : null}
					</div>
					<div className="mt-[var(--spacing-4)] flex w-full max-w-[24rem] items-start justify-around gap-[var(--spacing-2)]">
						<button
							type="button"
							disabled={sharing}
							onClick={() => void shareImage(true)}
							className="flex flex-col items-center gap-[var(--spacing-2)] text-caption text-white/95 transition-transform active:scale-95"
						>
							<span className="flex size-12 items-center justify-center overflow-hidden rounded-full bg-white shadow-sm">
								<BrandIcon name="wechat" size={48} />
							</span>
							<span>{t("inviteExperience.wechat")}</span>
						</button>
						<button
							type="button"
							disabled={saving}
							onClick={() => void save("longPressToSave")}
							className="flex flex-col items-center gap-[var(--spacing-2)] text-caption text-white/95 transition-transform active:scale-95"
						>
							<span className="flex size-12 items-center justify-center rounded-full bg-white text-invite-ink shadow-sm">
								<Download size={22} aria-hidden="true" />
							</span>
							<span>{t("inviteExperience.saveImage")}</span>
						</button>
						<button
							type="button"
							onClick={onCopy}
							className="flex flex-col items-center gap-[var(--spacing-2)] text-caption text-white/95 transition-transform active:scale-95"
						>
							<span className="flex size-12 items-center justify-center rounded-full bg-white text-invite-ink shadow-sm">
								<Copy size={20} aria-hidden="true" />
							</span>
							<span>{copied ? t("app.copied") : t("inviteExperience.copyLink")}</span>
						</button>
						{canShareNatively() ? (
							<button
								type="button"
								disabled={sharing}
								onClick={() => void shareImage(false)}
								className="flex flex-col items-center gap-[var(--spacing-2)] text-caption text-white/95 transition-transform active:scale-95"
							>
								<span className="flex size-12 items-center justify-center rounded-full bg-white text-invite-ink shadow-sm">
									<Share2 size={20} aria-hidden="true" />
								</span>
								<span>{t("inviteExperience.moreShare")}</span>
							</button>
						) : null}
					</div>
				</div>
			</GesturePanel>
		</div>
	);
}
