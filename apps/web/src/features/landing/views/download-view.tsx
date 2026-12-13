import { Button, Menu } from "@yonder/ui-components";
import { ArrowUpRight, ChevronDown, Copy, Download } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { copyText } from "../../../lib/clipboard.ts";
import { resolveDownload } from "../downloads.ts";
import { LANDING_PLATFORM_ICONS } from "./landing-platform-icons.ts";
import type { PublicViewProps } from "./public-layout.tsx";
import "./public.css";
import "./downloads.css";

export type DownloadListProps = PublicViewProps & {
	arrival?: boolean;
	connectDevice?: boolean;
	testFlightSelection?: [boolean, (show: boolean) => void];
	connectorPlatforms?: readonly string[];
	onNativeOpen?: ((url: string) => Promise<void>) | undefined;
};

/** Copy only the public device filters. Page data, invitations and other query parameters stay private. */
export function downloadLink(connectDevice = false, platforms: readonly string[] = []) {
	const url = new URL("/download", window.location.origin);
	if (connectDevice || platforms.length) {
		url.searchParams.set("connect-device", "1");
		for (const key of ["macos", "windows", "android", "ios"]) {
			if (platforms.includes(key)) url.searchParams.append("platform", key);
		}
	}
	return url;
}

/** Consume the legacy link before navigating, so refresh, back and StrictMode cannot start it twice. */
function useDownloadArrival(
	arrival: boolean,
	search: string,
	url: string | null | undefined,
	onNativeOpen: DownloadListProps["onNativeOpen"],
) {
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		const { pathname, hash } = window.location;
		const arriving = arrival && /\/download\/?$/.test(pathname);
		if (!arriving && hash !== "#get") return;
		if (arriving) history.replaceState(history.state, "", `${pathname.replace(/download\/?$/, "")}${search}#get`);
		document.getElementById("get")?.scrollIntoView({ behavior: "instant", block: "start" });
		if (!arriving || !url) return;
		if (onNativeOpen) void onNativeOpen(url).catch(() => setFailed(true));
		else window.location.assign(url);
	}, [arrival, search, url, onNativeOpen]);
	return [failed, setFailed] as const;
}

export function DownloadList({
	version,
	iosUrl,
	connectorPlatforms = [],
	onNativeOpen,
	arrival = false,
	connectDevice,
	testFlightSelection,
}: DownloadListProps) {
	const { t } = useTranslation();
	const localSelection = useState(false);
	const [showTestFlight, setShowTestFlight] = testFlightSelection ?? localSelection;
	const { catalog, environment, recommended, testFlightUrl, href } = resolveDownload(version, iosUrl);
	const supports =
		connectorPlatforms.length === 0 || (recommended && connectorPlatforms.includes(recommended.platform));
	const share = downloadLink(connectDevice, connectorPlatforms);
	const [failed, setFailed] = useDownloadArrival(
		arrival,
		share.search,
		supports && href !== "#get" ? href : null,
		onNativeOpen,
	);
	const [copied, setCopied] = useState<boolean | null>(null);

	if (environment.type === "in-app" && !onNativeOpen) {
		return (
			<div className="downloads-list">
				<p>{t("landing.inApp", { app: t(`landing.apps.${environment.app}`) })}</p>
				<Button
					variant="primary"
					size="lg"
					pill
					className="downloads-primary"
					onClick={() => void copyText(share.href, { fallback: true }).then(setCopied)}
				>
					<Copy size={18} aria-hidden />
					{t("landing.copyDownloadLink")}
				</Button>
				{copied !== null && <p role="status">{t(copied ? "landing.copied" : "landing.copyFailed")}</p>}
			</div>
		);
	}

	const installers = Object.values(catalog).flatMap(({ platform, url, version }) =>
		platform !== "web" && url ? [{ platform, url, version }] : [],
	);
	const compatible = installers.filter((entry) => connectorPlatforms.includes(entry.platform));
	const chosen = showTestFlight && testFlightUrl ? catalog.ios : supports ? recommended : compatible[0];
	const invitation = chosen?.url === testFlightUrl ? testFlightUrl : null;
	const requirements = {
		macos: t("landing.macRequirement"),
		windows: t("landing.windowsRequirement"),
		android: t("landing.androidPackage"),
		ios: null,
		web: null,
	};
	const meta = [
		chosen?.version && t("landing.version", { version: chosen.version }),
		chosen && requirements[chosen.platform],
		chosen && connectorPlatforms.includes(chosen.platform) && t("landing.supportsConnector"),
	]
		.filter(Boolean)
		.join(" · ");
	const url = chosen?.url;
	const label = chosen && t("landing.downloadFor", { platform: t(`landing.platforms.${chosen.platform}`) });
	const options = installers
		.filter((entry) => entry.platform !== chosen?.platform)
		.map(({ platform, url }) => {
			const Icon = LANDING_PLATFORM_ICONS[platform];
			const name = t(`landing.platforms.${platform}`);
			return {
				id: url,
				label: connectorPlatforms.includes(platform) ? `${name} · ${t("landing.supportsConnector")}` : name,
				icon: <Icon size={16} aria-hidden />,
			};
		});
	function open(url: string) {
		setFailed(false);
		if (onNativeOpen) void onNativeOpen(url).catch(() => setFailed(true));
		else window.location.assign(url);
	}

	const menuLabel = t(chosen ? "landing.otherPlatforms" : "landing.chooseDownload");
	const action = (
		<>
			<Download size={18} aria-hidden />
			{label}
		</>
	);
	return (
		<div className="downloads-list">
			{!chosen && <p>{t("landing.noInstaller")}</p>}
			{meta && <p>{meta}</p>}
			{invitation ? (
				<TestFlightSteps invitation={invitation} onOpen={onNativeOpen ? open : undefined} />
			) : (
				chosen &&
				url &&
				(onNativeOpen ? (
					<Button variant="primary" size="lg" pill className="downloads-primary" onClick={() => open(url)}>
						{action}
					</Button>
				) : (
					<a
						className="public-action public-action-primary downloads-primary"
						href={url}
						target={chosen.platform === "ios" ? "_blank" : undefined}
						rel="noopener noreferrer"
					>
						{action}
					</a>
				))
			)}
			{failed && <p role="alert">{t("landing.openDownloadFailed")}</p>}
			<div className={chosen ? "downloads-links" : "downloads-choice"}>
				<Menu
					label={menuLabel}
					items={options}
					onSelect={(url) => {
						setFailed(false);
						setShowTestFlight(url === testFlightUrl);
						if (url !== testFlightUrl) open(url);
					}}
					align="start"
					trigger={(props) => (
						<Button
							{...props}
							variant={chosen ? "ghost" : "primary"}
							size={chosen ? "md" : "lg"}
							pill
							className={chosen ? "downloads-other" : "downloads-primary"}
						>
							{menuLabel}
							<ChevronDown size={15} aria-hidden />
						</Button>
					)}
				/>
			</div>
		</div>
	);
}

// Remove the pause notice once Apple accepts new testers through the public link again.
const acceptingTesters = false;
const testFlightStore = "https://apps.apple.com/app/testflight/id899247664";

function TestFlightSteps({ invitation, onOpen }: { invitation: string; onOpen: ((url: string) => void) | undefined }) {
	const { t } = useTranslation();
	return (
		<div className="downloads-ios">
			{!acceptingTesters && <p role="status">{t("landing.testFlightPaused")}</p>}
			<ol>
				{[testFlightStore, invitation].map((url, index) => {
					const label = t(index === 0 ? "landing.testFlightStore" : "landing.testFlightInvite");
					const action = (
						<>
							{label}
							<ArrowUpRight size={16} aria-hidden />
						</>
					);
					return (
						<li key={url}>
							{onOpen ? (
								<button type="button" onClick={() => onOpen(url)}>
									{action}
								</button>
							) : (
								<a href={url} target="_blank" rel="noopener noreferrer">
									{action}
								</a>
							)}
							<p>{t(index === 0 ? "landing.testFlightFirst" : "landing.testFlightSecond")}</p>
						</li>
					);
				})}
			</ol>
		</div>
	);
}
