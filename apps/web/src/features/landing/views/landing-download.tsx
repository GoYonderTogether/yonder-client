import { DEVICE_PLATFORM_ICONS, Menu } from "@yonder/ui-components";
import { ChevronDown, Download } from "lucide-react";
import { type MouseEventHandler, useState } from "react";
import { useTranslation } from "react-i18next";
import { copyText } from "../../../lib/clipboard.ts";
import type { resolveDownload } from "../downloads.ts";

export type DownloadProps = {
	selection: string | null;
	onSelect: (url: string) => void;
	shareUrl: string;
	download: ReturnType<typeof resolveDownload>;
	onDownload: MouseEventHandler<HTMLAnchorElement>;
	open: ((url: string) => void) | undefined;
};
/** Installer options are public; embedded browsers only get the copy-to-browser action. */
export function DownloadControls({
	selection,
	onSelect,
	shareUrl,
	onDownload,
	open,
	download: { catalog, environment, recommended, href, testFlightPath },
}: DownloadProps) {
	const { t } = useTranslation();
	const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
	const copyOnly = environment.type !== "browser";
	const RecommendedIcon = recommended ? DEVICE_PLATFORM_ICONS[recommended.platform] : Download;
	const downloadOptions = Object.values(catalog).flatMap((entry) => {
		const item = entry.platform;
		if (item === "web" || !entry.url) return [];
		const name = t(`landing.platforms.${item}`);
		const requirement =
			item === "macos" ? t("landing.macRequirement") : item === "windows" ? t("landing.windowsRequirement") : "";
		const Icon = DEVICE_PLATFORM_ICONS[item];
		return [
			{
				id: entry.url,
				label: requirement ? `${name} · ${requirement}` : name,
				icon: <Icon size={16} aria-hidden="true" />,
			},
		];
	});

	return (
		<div className={copyOnly ? "lp-download lp-download-inapp" : "lp-download"}>
			{copyOnly ? (
				<div className="lp-inapp-card">
					<p className="lp-download-hint">
						{environment.type === "unsupported-windows"
							? t("landing.unsupportedWindows")
							: t("landing.inApp", { app: t(`landing.apps.${environment.app}`) })}
					</p>
					<div className="lp-actions">
						<button
							type="button"
							className="pill lp-action lp-action-primary"
							onClick={() =>
								void copyText(shareUrl, { fallback: true }).then((ok) => setCopyStatus(ok ? "copied" : "failed"))
							}
						>
							{t(environment.type === "unsupported-windows" ? "landing.copyDownloadLink" : "landing.copyLink")}
						</button>
					</div>
					<span className="lp-download-note" role="status">
						{copyStatus === "copied" ? t("landing.copied") : copyStatus === "failed" ? t("landing.copyFailed") : null}
					</span>
				</div>
			) : (
				<>
					<div className="lp-actions">
						<div className="lp-download-split">
							<a
								className="pill lp-action lp-action-primary lp-download-main"
								href={href}
								title={
									recommended
										? t("landing.downloadFor", { platform: t(`landing.platforms.${recommended.platform}`) })
										: undefined
								}
								onClick={onDownload}
							>
								<RecommendedIcon size={16} aria-hidden="true" />
								{t("landingPage.hero.download")}
							</a>
							<Menu
								className="lp-download-menu"
								label={t("landingPage.downloadOptions")}
								items={downloadOptions}
								onSelect={(url) => {
									onSelect(url);
									if (url === testFlightPath) window.location.hash = "get";
									else if (open) open(url);
									else window.location.assign(url);
								}}
								trigger={(trigger) => (
									<button
										{...trigger}
										type="button"
										className="lp-action lp-action-primary lp-download-toggle"
										aria-label={t("landingPage.downloadOptions")}
									>
										<ChevronDown size={16} aria-hidden="true" />
									</button>
								)}
							/>
						</div>
					</div>
					<InstallGuide catalog={catalog} url={selection} />
				</>
			)}
		</div>
	);
}

export function InstallGuide({ catalog, url }: { catalog: DownloadProps["download"]["catalog"]; url: string | null }) {
	const { t } = useTranslation();
	const platform = url && Object.values(catalog).find((entry) => entry.url === url)?.platform;
	if (platform !== "windows" && platform !== "macos" && platform !== "android") return null;
	return (
		<span className="lp-download-note" role="status">
			{t(`landing.install.${platform}`)}
		</span>
	);
}
