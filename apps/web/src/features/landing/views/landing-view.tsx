import { Menu } from "@yonder/ui-components";
import type { Locale } from "@yonder/ui-i18n";
import { ArrowRight, Download, Globe, LockKeyhole, Menu as MenuIcon, Plus, X } from "lucide-react";
import { lazy, type MouseEvent, type ReactNode, Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { copyText } from "../../../lib/clipboard.ts";
import { resolveDownload } from "../downloads.ts";
import { DownloadList, type DownloadListProps, type DownloadSelection, downloadLink } from "./download-view.tsx";
import { Daylight } from "./landing-daylight.tsx";
import { Scene } from "./landing-devices.tsx";
import { DownloadControls } from "./landing-download.tsx";
import { landingPhotos } from "./landing-photos.ts";
import { Examples, Story } from "./landing-scene.tsx";
import { type Copy, type Demo, type Detail, Original, Sources, sources } from "./landing-sources.tsx";
import "./landing.css";

const PhotoViewer = lazy(async () => ({ default: (await import("../../../preview/photo-viewer.tsx")).PhotoViewer }));
const Modal = lazy(() => import("./landing-modal.tsx"));

function InviteNote({ code, t }: { code: string; t: Copy }) {
	const [copied, setCopied] = useState<boolean | null>(null);
	return (
		<p className="invite-note" role="status">
			<span>{t("你的邀请码", "Your invitation code")}</span>
			<code>{code}</code>
			<button type="button" onClick={() => void copyText(code, { fallback: true }).then(setCopied)}>
				{copied === null ? t("复制", "Copy") : copied ? t("已复制", "Copied") : t("复制失败", "Copy failed")}
			</button>
			<small>{t("安装小未后，注册时填写这个邀请码。", "Install 小未, then enter this code when you sign up.")}</small>
		</p>
	);
}

export function LandingView({
	version,
	iosUrl,
	setLocale,
	inviteCode,
	accountMenu,
	...options
}: DownloadListProps & {
	setLocale: (locale: Locale) => void;
	/** From a shared `/i/<code>` link: the code to type into the app when registering. */
	inviteCode?: string;
	accountMenu?: ReactNode;
}) {
	const { t: translate, i18n } = useTranslation();
	const en = i18n.language === "en";
	const language = translate("common.language");
	const platforms = options.connectDevice ? (options.connectorPlatforms ?? []) : [];
	const download = resolveDownload(version, iosUrl, platforms);
	const downloadHref = accountMenu && download.environment.type === "in-app" ? "/download" : download.href;
	const [selection, select] = useState<DownloadSelection>(() => {
		const started = document.querySelector<HTMLElement>("[data-landing-intro]")?.dataset.downloading;
		if (started && started === download.href) return { url: started, hero: !options.arrival };
		return download.testFlightPath &&
			!options.connectDevice &&
			new URLSearchParams(window.location.search).get("platform") === "ios"
			? { url: download.testFlightPath }
			: null;
	});
	const [failed, setFailed] = useState(false);
	const { onNativeOpen, connectDevice } = options;
	const openNative = onNativeOpen
		? (url: string) => {
				setFailed(false);
				void onNativeOpen(url).catch(() => setFailed(true));
			}
		: undefined;
	function onDownload(event: MouseEvent<HTMLAnchorElement>) {
		toggle(false);
		select({ url: downloadHref, hero: !event.currentTarget.closest("footer") });
		if (!openNative || downloadHref === "#get") return;
		event.preventDefault();
		openNative(download.href);
	}
	const [menu, toggle] = useState(false);
	const [value, setValue] = useState<Detail>(null);
	const [period, setPeriod] = useState(0);
	const [paused, pause] = useState(() => matchMedia("(prefers-reduced-motion:reduce)").matches);
	const [scrolled, setScrolled] = useState(false);
	const bar = useRef<HTMLElement>(null);
	const headline = useRef<HTMLHeadingElement>(null);
	const phoneClock = useRef<HTMLElement>(null);
	const origin = useRef<HTMLElement | undefined>(undefined);
	const open: Demo["open"] = (item, event) => {
		if (typeof item === "number") {
			const target = event?.currentTarget;
			origin.current = target?.querySelector("img") ?? target;
		}
		setValue(item === "source" ? sources(t)[0] : item);
	};
	const [added, add] = useState(false);
	const [access, setAccess] = useState(false);
	const t: Copy = (z, e) => (en ? e : z);
	const props = {
		open,
		t,
		added,
		add,
		access,
		setAccess,
		period,
		phoneClock,
		paused,
		pause,
		blocked: value !== null || menu,
	};
	const photos = [
		t("海边小镇", "Coastal village"),
		t("开心果冰淇淋", "Pistachio gelato"),
		t("六月的渡轮", "The June ferry"),
		t("手工番茄面", "Handmade tomato pasta"),
	];
	useEffect(() => {
		const header = bar.current;
		const heading = headline.current;
		if (!header || !heading) return;
		// Reload can restore a partial scroll within the static hero before its fragment target exists.
		// Only complete that jump while the headline is still onscreen, never on history traversal.
		const { hash, pathname } = window.location;
		let fragmentFrame = 0;
		if (pathname === "/" && ["#demo", "#story", "#sources", "#trust"].includes(hash)) {
			const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
			if (navigation?.type !== "back_forward") {
				fragmentFrame = requestAnimationFrame(() => {
					if (window.location.hash === hash && heading.getBoundingClientRect().bottom > 0) {
						document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: "instant", block: "start" });
					}
				});
			}
		}
		// Let the header scroll away with the title, then bring back the compact navigation.
		let lastOffset = -1;
		const update = () => {
			const y = window.scrollY;
			const offset = Math.max(0, Math.min(y, 84, heading.getBoundingClientRect().bottom + 84));
			if (offset !== lastOffset) {
				header.style.setProperty("--bar-offset", `-${offset}px`);
				lastOffset = offset;
			}
			setScrolled(y > 32);
		};
		const resize = new ResizeObserver(update);
		resize.observe(heading);
		const close = (e: KeyboardEvent | PointerEvent) => {
			if (
				("key" in e && e.key === "Escape") ||
				(e.type === "pointerdown" && e.target instanceof Element && !e.target.closest(".bar"))
			)
				toggle(false);
		};
		update();
		window.addEventListener("scroll", update, { passive: true });
		document.addEventListener("keydown", close);
		document.addEventListener("pointerdown", close);
		return () => {
			cancelAnimationFrame(fragmentFrame);
			resize.disconnect();
			window.removeEventListener("scroll", update);
			document.removeEventListener("keydown", close);
			document.removeEventListener("pointerdown", close);
		};
	}, []);
	const appName = translate("app.name");
	const title = t("把聊过的事，接着做下去", "helps you follow through.");
	useEffect(() => {
		const lang = en ? "en" : "zh-CN";

		document.documentElement.lang = lang;
		document.title = `${appName} · ${title}`;
	}, [appName, en, title]);
	const downloadLabel = translate("landingPage.footer.download");
	const closeMenu = () => toggle(false);
	const links = (
		<>
			<a onClickCapture={closeMenu} href="#demo">
				{t("时间线", "Timeline")}
			</a>
			<a onClickCapture={closeMenu} href="#story">
				{t("聊完以后", "How it works")}
			</a>
			<a onClickCapture={closeMenu} href="#sources">
				{t("消息来源", "Sources")}
			</a>
			<a onClickCapture={closeMenu} href="#trust">
				{t("隐私", "Privacy")}
			</a>
		</>
	);
	const logo = (
		<a onClickCapture={closeMenu} href="#top" className="wordmark">
			<img src="/favicon.svg" alt="" />
			{appName}
		</a>
	);
	return (
		<div className="landing lp">
			<header ref={bar} className={scrolled || menu ? "bar lp-nav scrolled glass-pill" : "bar lp-nav"}>
				{logo}
				<nav>{links}</nav>
				<div className="tools">
					{accountMenu ?? (
						<Menu
							label={language}
							items={[
								{ id: "zh-CN", label: translate("common.locale.zhCN") },
								{ id: "en", label: translate("common.locale.en") },
							]}
							onSelect={(id) => {
								if (id === "zh-CN" || id === "en") setLocale(id);
							}}
							trigger={(props) => (
								<button type="button" {...props} aria-label={language} className="lang">
									<Globe size={16} aria-hidden="true" />
								</button>
							)}
						/>
					)}
					<a className="pill" href={downloadHref} onClick={onDownload}>
						<Download size={15} aria-hidden />
						{translate("landingPage.nav.download")}
					</a>
					<button
						type="button"
						className="menu"
						aria-label={t("菜单", "Menu")}
						aria-expanded={menu}
						onClick={() => toggle(!menu)}
					>
						{menu ? <X size={19} /> : <MenuIcon size={19} />}
					</button>
				</div>
				{menu && <div className="flyout glass-pill">{links}</div>}
				{failed && <p role="alert">{translate("landing.openDownloadFailed")}</p>}
			</header>
			<main id="top">
				<section className="hero lp-hero">
					<div className="intro">
						<h1 ref={headline}>
							<span className="wordmark">
								<img src="/favicon.svg" alt="" />
								{appName}
							</span>{" "}
							<span>
								{en ? (
									<>
										helps you <em>follow through.</em>
									</>
								) : (
									title
								)}
							</span>
						</h1>
						<p>
							{t("从一段录音开始，找回当时的原话，", "Find the exact words in a recording.")}
							<br />
							{t("对照过去的想法，写好下一步的草稿。", "Compare earlier ideas and draft your next step.")}
						</p>
						{inviteCode && <InviteNote code={inviteCode} t={t} />}
						<div className="hero-actions">
							<DownloadControls
								download={download}
								selection={!failed && selection?.hero ? selection.url : null}
								onSelect={(url) => select({ url, hero: true })}
								onDownload={onDownload}
								open={openNative}
								shareUrl={
									inviteCode
										? new URL(`/i/${encodeURIComponent(inviteCode)}`, window.location.origin).href
										: (options.handoff ?? downloadLink(connectDevice, platforms).href)
								}
							/>
						</div>
						<Daylight t={t} blocked={props.blocked} {...{ paused, pause, setPeriod, phoneClock }} />
					</div>
					<Scene {...props} meOpen={value === "settings"} />
				</section>
				<div className="caption">
					{t(
						"拖动声波，回看这一天。点开照片看大图，点开消息读原文。",
						"Drag the waveform through the day. Open a photo or read a message.",
					)}
				</div>
				<Story {...props} />
				<Examples t={t} />
				<Sources t={t} open={open} />
				<section id="trust" className="trust">
					<div>
						<LockKeyhole size={26} />
						<h2>
							{t("你决定，", "You choose")}
							<br />
							{t("让它了解多少。", "what to share.")}
						</h2>
					</div>
					<div>
						{[
							[
								t("我需要一次接入所有 App 吗？", "Do I have to connect every app?"),
								t(
									"可以从一张照片或一段对话开始。碰到需要其他资料的事，先看看小未为什么需要它，再决定要不要授权。",
									"Start with one photo or conversation. When 小未 suggests adding a source, review why it needs it before deciding.",
								),
							],
							[
								t("记忆会一直留在本地吗？", "Does everything stay on my device?"),
								t(
									"小未支持整理本地资料。使用云端模型或跨设备服务时，相关内容可能会传到云端。请按你愿意分享的范围选择资料和服务。",
									"小未 can work with local files. Cloud models and cross-device features may send relevant content to cloud services. Choose the sources and services you’re comfortable with.",
								),
							],
							[
								t("我能核对它记住的事吗？", "Can I check a memory?"),
								t(
									"点开时间线里的照片或聊天记录，回到当时的内容。试试看，找到妈妈说「明年生日」的那句话。",
									"Open a photo or message in the timeline to see the original. Try finding Mum’s birthday wish.",
								),
							],
						].map(([q, a], i) => (
							<details key={q} open={i === 0}>
								<summary>
									{q}
									<Plus size={19} />
								</summary>
								<p>{a}</p>
								{i === 2 && (
									<button type="button" className="inline-action" onClick={() => open("source")}>
										{t("看原话", "View message")}
										<ArrowRight size={16} />
									</button>
								)}
							</details>
						))}
					</div>
				</section>
				<section id="get" className="outro" aria-labelledby="download-heading">
					<h2 id="download-heading">{t("从下一次对话开始。", "Start with your next conversation.")}</h2>
					{connectDevice && <p>{translate("landing.deviceGuide")}</p>}
					<DownloadList
						version={version}
						iosUrl={iosUrl}
						downloadSelection={[selection, select]}
						{...options}
						connectorPlatforms={platforms}
					/>
				</section>
			</main>

			<footer>
				<div className="footgrid">
					<div>
						{logo}
						<p>{t("未至之境（武汉）科技有限公司", "Yonder (Wuhan) Technology Co., Ltd.")}</p>
					</div>
					<nav>
						<h3>{t("产品", "Product")}</h3>
						<a onClick={onDownload} href={downloadHref}>
							{downloadLabel}
						</a>
						{downloadHref !== "#get" && <a href="#get">{t("其他平台", "Other platforms")}</a>}
					</nav>
					<nav>
						<h3>{t("法律信息", "Legal")}</h3>
						<a href="/terms">{t("服务条款", "Terms of service")}</a>
						<a href="/privacy">{t("隐私政策", "Privacy policy")}</a>
						<button type="button" onClick={() => open("settings")}>
							{t("关于本演示", "About this demo")}
						</button>
					</nav>
				</div>
				<div className="credit">
					<span>
						© {new Date().getFullYear()} {appName}
					</span>
					{location.hostname === "yonderbot.net" && (
						<a href="https://beian.miit.gov.cn/">
							{translate("landingPage.footer.icp", { number: "鄂ICP备2026027205号-2" })}
						</a>
					)}
					<span>{t("对话、录音、照片与草稿均为场景示例。", "Chats, recordings, photos and drafts are examples.")}</span>
					<a onClickCapture={closeMenu} href="#top">
						{t("回到顶部 ↑", "Back to top ↑")}
					</a>
				</div>
			</footer>
			<Suspense fallback={null}>
				{typeof value === "number" ? (
					<PhotoViewer
						alt={`${photos[value]} · ${value + 1} / 4`}
						src={landingPhotos[value] ?? landingPhotos[0]}
						origin={origin.current}
						onSwipe={(d) => setValue((v) => (typeof v === "number" ? (v + d + 4) % 4 : v))}
						onClose={() => open(null)}
					/>
				) : value && typeof value === "object" ? (
					<Original source={value} {...{ t, open }} />
				) : (
					value !== null && <Modal value={value} {...props} />
				)}
			</Suspense>
		</div>
	);
}
