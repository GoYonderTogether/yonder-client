import { IconButton, Logo, Menu } from "@yonder/ui-components";
import type { Locale } from "@yonder/ui-i18n";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Globe } from "lucide-react";
import { type MouseEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { resolveDownload } from "../downloads.ts";
import { type DownloadListProps, downloadLink } from "./download-view.tsx";
import { ClosingSection } from "./landing-closing.tsx";
import { HeroSection } from "./landing-hero.tsx";
import { SpacesSection } from "./landing-spaces.tsx";
import { TrustSection } from "./landing-trust.tsx";
import { WhySection } from "./landing-why.tsx";
import "./landing.css";

const SECTIONS = ["why", "spaces", "trust"] as const;

export function LandingView({
	version,
	iosUrl,
	appPath,
	setLocale,
	...options
}: DownloadListProps & {
	appPath: string | null;
	setLocale: (locale: Locale) => void;
}) {
	const { t } = useTranslation();
	const language = t("common.language");
	const download = resolveDownload(version, iosUrl);
	const platforms = options.connectDevice ? (options.connectorPlatforms ?? []) : [];
	if (platforms.length && download.recommended && !platforms.includes(download.recommended.platform)) {
		download.recommended = null;
		download.href = "#get";
	}
	const [failed, setFailed] = useState(false);
	const { onNativeOpen, connectDevice } = options;
	const open = onNativeOpen
		? (url: string) => {
				setFailed(false);
				void onNativeOpen(url).catch(() => setFailed(true));
			}
		: undefined;
	function onDownload(event: MouseEvent<HTMLAnchorElement>) {
		if (!open || !download.recommended) return;
		event.preventDefault();
		open(download.href);
	}

	return (
		<div className="lp">
			<header className="lp-nav">
				<div className={appPath ? "lp-container lp-nav-inner lp-nav-signed-in" : "lp-container lp-nav-inner"}>
					<a className="lp-wordmark" href="/" aria-label={t("landing.backHome")}>
						<Logo size={24} fit="text" />
						<span>{t("app.name")}</span>
					</a>
					<nav aria-label={t("landingPage.nav.label")}>
						<ul className="lp-nav-links">
							{SECTIONS.map((section) => (
								<li key={section}>
									<a href={`#${section}`}>{t(`landingPage.nav.${section}`)}</a>
								</li>
							))}
						</ul>
					</nav>
					<div className="lp-nav-tools">
						<Menu
							label={language}
							items={[
								{ id: "zh-CN", label: t("common.locale.zhCN") },
								{ id: "en", label: t("common.locale.en") },
							]}
							onSelect={(id) => {
								if (id === "zh-CN" || id === "en") setLocale(id);
							}}
							trigger={(props) => (
								<IconButton {...props} aria-label={language} size="sm">
									<Globe className="text-[var(--lp-ink-2)]" size={ICON_SIZE.md} aria-hidden="true" />
								</IconButton>
							)}
						/>
						<a
							className={appPath ? "lp-action lp-action-primary lp-action-small" : "lp-nav-signin"}
							href={appPath ?? "/sign-in"}
						>
							{t(appPath ? "landingPage.openApp" : "landingPage.nav.signIn")}
						</a>
						<a
							className={`lp-action lp-action-small ${appPath ? "lp-action-secondary" : "lp-action-primary"}`}
							href={download.href}
							onClick={onDownload}
						>
							{t("landingPage.nav.download")}
						</a>
					</div>
				</div>
				{failed && (
					<p className="lp-download-error" role="alert">
						{t("landing.openDownloadFailed")}
					</p>
				)}
			</header>

			<main>
				<HeroSection
					download={download}
					appPath={appPath}
					onDownload={onDownload}
					open={open}
					shareUrl={downloadLink(connectDevice, platforms).href}
				/>
				<WhySection />
				<SpacesSection />
				<TrustSection />
				<ClosingSection
					version={version}
					iosUrl={iosUrl}
					appPath={appPath}
					{...options}
					connectorPlatforms={platforms}
				/>
			</main>

			<footer className="lp-footer">
				<div className="lp-container">
					<div className="lp-footer-grid">
						<div className="lp-footer-brand">
							<span className="lp-wordmark">
								<Logo size={24} fit="text" />
								<span>{t("app.name")}</span>
							</span>
							<p>{t("landingPage.footer.company")}</p>
						</div>
						<nav aria-labelledby="lp-footer-product">
							<h2 id="lp-footer-product">{t("landingPage.footer.product")}</h2>
							<ul>
								<li>
									<a href={download.href} onClick={onDownload}>
										{t("landingPage.footer.download")}
									</a>
								</li>
								{!appPath && (
									<li>
										<a href="/messages">{t("landingPage.footer.web")}</a>
									</li>
								)}
								<li>
									<a href={appPath ?? "/sign-in"}>{t(appPath ? "landingPage.openApp" : "landingPage.footer.signIn")}</a>
								</li>
							</ul>
						</nav>
						<nav aria-labelledby="lp-footer-legal">
							<h2 id="lp-footer-legal">{t("landingPage.footer.legal")}</h2>
							<ul>
								<li>
									<a href="/terms">{t("landingPage.footer.terms")}</a>
								</li>
								<li>
									<a href="/privacy">{t("landingPage.footer.privacy")}</a>
								</li>
							</ul>
						</nav>
					</div>
					<div className="lp-footer-base">
						<span>
							© {new Date().getFullYear()} {t("app.name")}
						</span>
						{window.location.hostname === "yonderbot.net" ? (
							<a className="underline" href="https://beian.miit.gov.cn/">
								{t("landingPage.footer.icp", { number: "鄂ICP备2026027205号-2" })}
							</a>
						) : null}
						<span>{t("landingPage.footer.scenes")}</span>
					</div>
				</div>
			</footer>
		</div>
	);
}
