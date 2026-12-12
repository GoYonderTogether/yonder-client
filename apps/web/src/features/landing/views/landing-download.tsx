import { Menu } from "@yonder/ui-components";
import { ChevronDown, Download } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { copyText } from "../../../lib/clipboard.ts";
import { createDownloadCatalog } from "../downloads.ts";
import type { DownloadPlatform, LandingStorage } from "../environment.ts";
import { detectEnvironment, readPlatformChoice, writePlatformChoice } from "../environment.ts";
import { LANDING_PLATFORM_ICONS } from "./landing-platform-icons.ts";
import type { PublicViewProps } from "./public-layout.tsx";

const PLATFORMS: DownloadPlatform[] = ["macos", "windows", "android", "ios", "web"];

async function copyLink(): Promise<boolean> {
	return copyText(window.location.href, { fallback: true });
}

/** Installer options are public; embedded browsers only get the copy-to-browser action. */
export function DownloadControls({
	version,
	iosUrl,
	appPath,
	storage,
}: PublicViewProps & { appPath: string | null; storage: LandingStorage }) {
	const { t } = useTranslation();
	const [environment] = useState(() => detectEnvironment(navigator.userAgent, navigator.maxTouchPoints));
	const [choice, setChoice] = useState(() => readPlatformChoice(storage));
	const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
	const catalog = createDownloadCatalog(version, { ...(iosUrl ? { iosUrl } : {}) });
	const platform = choice ?? (environment.type === "browser" ? environment.platform : "web");
	const download = environment.type === "browser" && platform !== "web" ? catalog[platform].url : null;
	const inApp = environment.type === "in-app";
	const RecommendedIcon = download ? LANDING_PLATFORM_ICONS[platform] : Download;
	const downloadOptions = PLATFORMS.flatMap((item) => {
		const entry = catalog[item];
		if (item === "web" || !entry.url) return [];
		const name = t(`landing.platforms.${item}`);
		const requirement =
			item === "macos" ? t("landing.macRequirement") : item === "windows" ? t("landing.windowsRequirement") : "";
		const Icon = LANDING_PLATFORM_ICONS[item];
		return [
			{
				id: entry.url,
				platform: item,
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
							className={`lp-action ${appPath ? "lp-action-secondary" : "lp-action-primary"} lp-download-main`}
							href={download ?? "/download"}
						>
							<RecommendedIcon size={16} aria-hidden="true" />
							{download
								? t("landing.downloadFor", { platform: t(`landing.platforms.${platform}`) })
								: t("landingPage.nav.download")}
						</a>
						<Menu
							className="lp-download-menu"
							label={t("landingPage.downloadOptions")}
							items={downloadOptions}
							onSelect={(url) => {
								const selected = downloadOptions.find((option) => option.id === url);
								if (!selected) return;
								if (!appPath) {
									writePlatformChoice(storage, selected.platform);
									setChoice(selected.platform);
								}
								window.location.assign(url);
							}}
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
						className={`lp-action ${appPath ? "lp-action-secondary" : "lp-action-primary"}`}
						onClick={() => void copyLink().then((ok) => setCopyStatus(ok ? "copied" : "failed"))}
					>
						{t("landing.copyLink")}
					</button>
				)}
				{/* A guest's one primary action is getting in (download, or copy-link inside WeChat); a signed-in visitor's is opening the app. */}
				<a
					className={`lp-action ${appPath ? "lp-action-primary" : "lp-action-secondary"}`}
					href={appPath ?? catalog.web.url ?? "/messages"}
				>
					{t(appPath ? "landingPage.openApp" : "landing.useWeb")}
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
