import { Menu } from "@yonder/ui-components";
import { ArrowUpRight, ChevronDown, Download } from "lucide-react";
import { type MouseEventHandler, useState } from "react";
import { useTranslation } from "react-i18next";
import { copyText } from "../../../lib/clipboard.ts";
import type { resolveDownload } from "../downloads.ts";
import { LANDING_PLATFORM_ICONS } from "./landing-platform-icons.ts";

export type DownloadProps = {
	appPath: string | null;
	shareUrl: string;
	download: ReturnType<typeof resolveDownload>;
	onDownload: MouseEventHandler<HTMLAnchorElement>;
	open: ((url: string) => void) | undefined;
};
/** Installer options are public; embedded browsers only get the copy-to-browser action. */
export function DownloadControls({
	appPath,
	shareUrl,
	onDownload,
	open,
	download: { catalog, environment, recommended, href },
}: DownloadProps) {
	const { t } = useTranslation();
	const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
	const inApp = environment.type === "in-app";
	const RecommendedIcon = recommended ? LANDING_PLATFORM_ICONS[recommended.platform] : Download;
	const downloadOptions = Object.values(catalog).flatMap((entry) => {
		const item = entry.platform;
		if (item === "web" || !entry.url) return [];
		const name = t(`landing.platforms.${item}`);
		const requirement =
			item === "macos" ? t("landing.macRequirement") : item === "windows" ? t("landing.windowsRequirement") : "";
		const Icon = LANDING_PLATFORM_ICONS[item];
		return [
			{
				id: entry.url,
				label: requirement ? `${name} · ${requirement}` : name,
				icon: <Icon size={16} aria-hidden="true" />,
			},
		];
	});

	return (
		<div className="lp-download">
			{inApp ? (
				<p className="lp-download-hint">{t("landing.inApp", { app: t(`landing.apps.${environment.app}`) })}</p>
			) : null}
			<div className="lp-actions">
				{!inApp ? (
					<div className="lp-download-split">
						<a
							className={`pill lp-action ${appPath ? "lp-action-secondary" : "lp-action-primary"} lp-download-main`}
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
							onSelect={open ?? ((url) => window.location.assign(url))}
							trigger={(trigger) => (
								<button
									{...trigger}
									type="button"
									className={`lp-action ${appPath ? "lp-action-secondary" : "lp-action-primary"} lp-download-toggle`}
									aria-label={t("landingPage.downloadOptions")}
								>
									<ChevronDown size={16} aria-hidden="true" />
								</button>
							)}
						/>
					</div>
				) : (
					<button
						type="button"
						className={`pill lp-action ${appPath ? "lp-action-secondary" : "lp-action-primary"}`}
						onClick={() =>
							void copyText(shareUrl, { fallback: true }).then((ok) => setCopyStatus(ok ? "copied" : "failed"))
						}
					>
						{t("landing.copyLink")}
					</button>
				)}
				{/* A guest's one primary action is getting in (download, or copy-link inside WeChat); a signed-in visitor's is opening the app. */}
				<a
					className={`pill web-login lp-action ${appPath ? "lp-action-primary" : "lp-action-secondary"}`}
					href={appPath ?? "/sign-in"}
				>
					{t(appPath ? "landingPage.openApp" : "landingPage.hero.signIn")}
					<ArrowUpRight size={17} aria-hidden />
				</a>
			</div>
			{inApp ? (
				<span className="lp-download-note" role="status">
					{copyStatus === "copied" ? t("landing.copied") : copyStatus === "failed" ? t("landing.copyFailed") : null}
				</span>
			) : null}
		</div>
	);
}
