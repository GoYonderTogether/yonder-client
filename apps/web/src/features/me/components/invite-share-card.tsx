import { BrandedQrCode, Logo } from "@yonder/ui-components";
import { useShellChrome } from "@yonder/ui-shell";
import { Copy, Download, Link2, Share } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { INVITE_CARD_FILENAME, renderInviteCard, saveInviteCard } from "./invite-card-image.ts";
import sky from "./sky.svg?inline";
import wechat from "./wechat.svg";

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
	full,
	children,
	onCopy,
	copied,
}: {
	name: string;
	code: string;
	link: string;
	shareText: string;
	full: boolean;
	children: ReactNode;
	onCopy: (what: "link" | "code") => void;
	copied: "link" | "code" | null;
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
	const panorama = useShellChrome().mode === "wide" && !previewUrl;
	const busy = full || saving || sharing;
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
		<>
			{panorama && (
				<div className="invite-panorama">
					<div className="invite-brand">
						<Logo size={29} />
						Yonder
					</div>
					<div className="invite-flight" aria-hidden="true" />
					<p className="invite-by">
						<b>{shortName}</b> {t("inviteExperience.headline")}
					</p>
					<h2>{t("inviteExperience.together")}</h2>
					<div className="invite-scan">
						<div>
							<h3>{t("inviteExperience.scan")}</h3>
							<p>
								{t("inviteExperience.code")} <b>{code}</b>
							</p>
						</div>
						<BrandedQrCode value={link} label={t("inviteExperience.scan")} size={174} />
					</div>
				</div>
			)}
			{/* The portrait artwork also supplies the PNG on wide screens. */}
			<svg
				ref={poster}
				viewBox="0 0 600 760"
				role="img"
				aria-label={t("inviteExperience.shareCard")}
				aria-hidden={panorama || !!previewUrl}
				className={panorama || previewUrl ? "invite-poster-offscreen" : "invite-poster"}
				data-theme="light"
				fill="var(--color-text-primary)"
			>
				<title>{shortName} · Yonder</title>
				<rect width="600" height="760" fill="var(--color-app-icon-bg)" />
				<image href={sky} width="600" height="530" />
				<g transform="translate(33 28)" color="var(--color-app-icon-fg)">
					<Logo size={46} />
				</g>
				<text x="83" y="61" fontSize="28" fontWeight="bold" letterSpacing="-1">
					Yonder
				</text>
				<g textAnchor="middle">
					<text x="300" y="405" fontSize={english ? 26 : 30}>
						<tspan fill="var(--color-accent-text)" fontWeight="600">
							{shortName}
						</tspan>{" "}
						{t("inviteExperience.headline")}
					</text>
					<text x="300" y="480" fontSize={english ? 44 : 52} fontWeight="bold">
						{t("inviteExperience.together")}
					</text>
				</g>
				<path d="M42 545H558" stroke="var(--color-border-strong)" strokeWidth="2" strokeDasharray="6 7" />
				<text x="48" y="627" fontSize="30" fontWeight="600">
					{t("inviteExperience.scan")}
				</text>
				<text x="48" y="682" fontSize={code.length > 12 ? 18 : 23} fill="var(--color-text-secondary)">
					{t("inviteExperience.code")}{" "}
					<tspan fontFamily="monospace" fontWeight="bold" letterSpacing="1">
						{code}
					</tspan>
				</text>
				<g transform="translate(396 564)">
					<BrandedQrCode value={link} label={t("inviteExperience.scan")} size={174} />
				</g>
			</svg>
			{previewUrl && (
				<img
					src={previewUrl}
					className="invite-poster"
					alt={t("inviteExperience.shareCard")}
					style={{ userSelect: "auto" }}
				/>
			)}
			{children}
			<button className="invite-primary" type="button" disabled={busy} onClick={() => void shareImage()}>
				<Share size={19} />
				{t("inviteExperience.shareNow")}
			</button>
			<div className="invite-actions">
				<button type="button" disabled={busy} onClick={() => void shareImage(true)}>
					<span>
						<img width="22" height="22" src={wechat} alt="" />
					</span>
					{t("inviteExperience.wechat")}
				</button>
				<button type="button" disabled={busy} onClick={() => void save()}>
					<span>
						<Download size={21} />
					</span>
					{t("inviteExperience.saveImage")}
				</button>
				<button type="button" disabled={full} onClick={() => onCopy("link")}>
					<span>
						<Link2 size={21} />
					</span>
					{copied === "link" ? t("app.copied") : t("inviteExperience.copyLink")}
				</button>
				<button type="button" disabled={full} onClick={() => onCopy("code")}>
					<span>
						<Copy size={21} />
					</span>
					{copied === "code" ? t("app.copied") : t("inviteExperience.copyCode")}
				</button>
			</div>
			{message && (
				<p
					role={message === "saveFailed" || message === "shareFailed" ? "alert" : "status"}
					className="mt-[var(--spacing-2)] text-caption"
				>
					{t(`inviteExperience.${message}`)}
				</p>
			)}
		</>
	);
}
