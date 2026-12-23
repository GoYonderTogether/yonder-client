import { Button, ListGroup, ListRow, TextField } from "@yonder/ui-components";
import { useDevices, useSessionStore } from "@yonder/ui-data";
import { ChevronDown, Copy, Download } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";
import { resolveDownload } from "../features/landing/index.ts";
import "../features/landing/views/downloads.css";
import { LANDING_PLATFORM_ICONS } from "../features/landing/views/landing-platform-icons.ts";
import { TestFlightSteps } from "../features/landing/views/testflight-steps.tsx";
import { copyText } from "../lib/clipboard.ts";
import { BUILD_VERSION, PRODUCTION_API_ORIGIN } from "../lib/config.ts";
import { copyDeviceDownload, openDeviceDownload } from "../lib/connect-device-native.ts";
import { isTauri } from "../lib/keychain.ts";

function CopyDownload({ link }: { link: string }) {
	const { t } = useTranslation();
	const [copied, setCopied] = useState<boolean | null>(null);
	async function copy() {
		setCopied(null);
		if (isTauri()) {
			try {
				await copyDeviceDownload(link);
				setCopied(true);
				return;
			} catch {
				// Older shells may not include the device download plugin.
			}
		}
		setCopied(await copyText(link, { fallback: true }));
	}
	return (
		<div className="flex flex-col gap-[var(--spacing-3)]">
			<p className="text-body">{t("landing.deviceGuide")}</p>
			<Button variant="primary" className="sm:self-start" onClick={copy}>
				<Copy size={16} aria-hidden />
				{t("landing.copyDownloadLink")}
			</Button>
			{copied === true && (
				<p role="status" className="text-caption">
					{t("landing.downloadCopied")}
				</p>
			)}
			{copied === false && (
				<TextField label={t("landing.manualCopy")} value={link} readOnly onFocus={(e) => e.currentTarget.select()} />
			)}
		</div>
	);
}

export function ConnectDeviceDownloads() {
	const { t } = useTranslation();
	const [params] = useSearchParams();
	const signedIn = useSessionStore((state) => state.status === "signed-in");
	const devices = useDevices();
	const [expanded, setExpanded] = useState(false);
	const [failed, setFailed] = useState(false);
	const native = isTauri();
	const filters = params.getAll("platform");
	const { catalog, environment, testFlightPath } = resolveDownload(BUILD_VERSION, __YONDER_IOS_DOWNLOAD__);
	const browser = environment.type === "browser" ? environment.platform : "web";
	const installed = new Set(
		devices.data?.snapshotUnavailable ? [] : devices.data?.items.map((device) => device.platform),
	);
	const choices = Object.values(catalog)
		.flatMap(({ platform, url }) =>
			platform !== "web" && url && (!filters.length || filters.includes(platform)) ? [{ platform, url }] : [],
		)
		.sort((a, b) => Number(a.platform === browser) - Number(b.platform === browser));
	const other = choices.filter((item) => !installed.has(item.platform));
	const same = other.length ? choices.filter((item) => installed.has(item.platform)) : [];
	const share = new URL("/download?connect-device=1", PRODUCTION_API_ORIGIN);
	for (const entry of Object.values(catalog)) {
		if (entry.url && entry.platform !== "web" && filters.includes(entry.platform))
			share.searchParams.append("platform", entry.platform);
	}
	const link = share.href;
	const requirements = {
		macos: t("landing.macRequirement"),
		windows: t("landing.windowsRequirement"),
		android: t("landing.androidPackage"),
		ios: null,
	};
	function open(url: string) {
		setFailed(false);
		void openDeviceDownload(url).catch(() => setFailed(true));
	}
	function rows(entries: typeof choices) {
		return entries.map(({ platform, url }) => {
			const Icon = LANDING_PLATFORM_ICONS[platform];
			const label = t("landing.downloadFor", { platform: t(`landing.platforms.${platform}`) });
			if (url === testFlightPath)
				return (
					<li key={platform} className="p-[var(--spacing-3)]">
						<div className="mb-[var(--spacing-2)] flex items-center gap-[var(--spacing-3)] text-body">
							<Icon size={18} aria-hidden />
							{label}
						</div>
						<TestFlightSteps signedIn={signedIn} version={BUILD_VERSION} onOpen={native ? open : undefined} />
					</li>
				);
			if (native)
				return (
					<ListRow
						key={platform}
						title={label}
						aria-label={label}
						subtitle={requirements[platform]}
						leading={<Icon size={18} aria-hidden />}
						trailing={<Download size={16} aria-hidden />}
						onClick={() => open(url)}
					/>
				);
			return (
				<li key={platform} className="border-b border-dashed border-[var(--color-border)] last:border-b-0">
					<a
						href={url}
						aria-label={label}
						target={platform === "ios" ? "_blank" : undefined}
						rel="noopener noreferrer"
						className="flex items-center gap-[var(--spacing-3)] px-[var(--spacing-4)] py-[var(--spacing-3)] text-body hover:bg-[var(--color-bg-hover)]"
					>
						<Icon size={18} aria-hidden />
						<span className="flex flex-1 flex-col">
							{label}
							<span className="text-caption text-[var(--color-text-secondary)]">{requirements[platform]}</span>
						</span>
						<Download size={16} aria-hidden />
					</a>
				</li>
			);
		});
	}
	if (!choices.length) return <p role="status">{t("landing.unavailable")}</p>;
	return (
		<>
			<CopyDownload key={link} link={link} />
			{environment.type === "in-app" && !native ? (
				<p>{t("landing.inApp", { app: t(`landing.apps.${environment.app}`) })}</p>
			) : (
				<>
					<ListGroup title={filters.length ? t("landing.supportsConnector") : t("landing.chooseDownload")}>
						{rows(other.length ? other : choices)}
					</ListGroup>
					{same.length > 0 && (
						<>
							<Button
								variant="ghost"
								className="self-start"
								aria-expanded={expanded}
								onClick={() => setExpanded(!expanded)}
							>
								{t("landing.sameSystem")}
								<ChevronDown size={16} aria-hidden className={expanded ? "rotate-180" : undefined} />
							</Button>
							{expanded && <ListGroup>{rows(same)}</ListGroup>}
						</>
					)}
					{failed && (
						<p role="alert" className="text-caption text-[var(--color-danger)]">
							{t("landing.openDownloadFailed")}
						</p>
					)}
				</>
			)}
		</>
	);
}
