import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { landingResources } from "@yonder/ui-i18n/landing";
import { parse } from "postcss";
import type { IndexHtmlTransformContext } from "vite";
import { defineConfig, loadEnv } from "vite";
import { internalOrigin } from "../../scripts/release/internal-origin.mjs";
import { createDownloadCatalog, publicIosDownload } from "./src/features/landing/downloads.ts";
import { detectEnvironment } from "./src/features/landing/environment.ts";

// The version shown in 「我 → 关于」 comes from this package's manifest, so the build, the desktop
// bundle and the release all agree without a second source of truth.
const manifest = (await import("./package.json", { with: { type: "json" } })).default as { version: string };
const environment = process.env.VITE_YONDER_ENVIRONMENT;
if (environment !== undefined && environment !== "internal" && environment !== "production")
	throw new Error("Unknown Yonder environment");
const isolated = environment === "internal" ? internalOrigin(process.env.VITE_API_BASE) : undefined;
const apiTarget = isolated ?? process.env.YONDER_API_PROXY ?? "http://127.0.0.1:8090";
// HTTPS virtual hosts need their own Host header. Keep the browser's Origin and cookies as sent.
const changeOrigin = apiTarget.startsWith("https://");

const views = "./src/features/landing/views/";

// `VITE_YONDER_SURFACE=site` builds the public marketing site on its own: a separate HTML entry that
// reaches only the landing and legal pages, so the application code is not in the output at all.
const site = process.env.VITE_YONDER_SURFACE === "site";
if (process.env.VITE_YONDER_SURFACE !== undefined && !site && process.env.VITE_YONDER_SURFACE !== "app")
	throw new Error("Unknown Yonder surface");
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
// Browsers that installed the earlier web app still hold its workers. These replace them at the same
// URLs: drop every cache and push subscription, unregister, and send open tabs to the public page.
const retiredWorker = `// The web app is no longer served here. This worker removes itself and what the old one stored.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
	event.waitUntil(
		(async () => {
			for (const name of await caches.keys()) await caches.delete(name);
			const push = await self.registration.pushManager?.getSubscription();
			if (push) await push.unsubscribe().catch(() => false);
			await self.registration.unregister();
			for (const client of await self.clients.matchAll({ type: "window" })) client.navigate("/").catch(() => {});
		})(),
	);
});
`;
const publicFiles = [
	"favicon.ico",
	"favicon.svg",
	"favicon-16.png",
	"favicon-32.png",
	"favicon-48.png",
	"apple-touch-icon.png",
	"icon-192.png",
	"icon-512.png",
	"licenses/ant-design-icons.txt",
];
function siteOutput() {
	let outDir = "dist";
	return {
		name: "yonder-site-output",
		apply: "build" as const,
		configResolved(config: { build: { outDir: string }; root: string }) {
			outDir = resolve(config.root, config.build.outDir);
		},
		// Runs after Vite has written the bundle: no public-directory copy can overwrite these.
		closeBundle() {
			// Both site and app bundles can serve the production domain. Scope universal links
			// to the SDK callback so ordinary invitations still open as web pages.
			mkdirSync(`${outDir}/.well-known`, { recursive: true });
			writeFileSync(
				`${outDir}/.well-known/apple-app-site-association`,
				JSON.stringify({
					applinks: { apps: [], details: [{ appID: "D4UZU32UN9.net.yonderbot.app", paths: ["/wechat/*"] }] },
				}),
			);
			if (!site) return;
			renameSync(`${outDir}/site.html`, `${outDir}/index.html`);
			mkdirSync(`${outDir}/licenses`, { recursive: true });
			for (const file of publicFiles) copyFileSync(here(`./public/${file}`), `${outDir}/${file}`);
			for (const file of ["yonder-sw.js", "push-sw.js"]) writeFileSync(`${outDir}/${file}`, retiredWorker);
			writeFileSync(
				`${outDir}/site.webmanifest`,
				`${JSON.stringify(
					{
						name: landingResources["zh-CN"].translation.app.name,
						short_name: landingResources["zh-CN"].translation.app.name,
						id: "/",
						start_url: "/",
						scope: "/",
						display: "browser",
						icons: [
							{ src: "icon-192.png", sizes: "192x192", type: "image/png" },
							{ src: "icon-512.png", sizes: "512x512", type: "image/png" },
						],
						theme_color: "#f5f5f3",
						background_color: "#ffffff",
					},
					null,
					"\t",
				)}\n`,
			);
		},
	};
}

// Keep the static hero in step with the interactive hero at every breakpoint.
// Only the rules for elements in the snapshot belong in the shared application HTML.
function criticalCss(coast: string, mobile: string) {
	const preview = readFileSync(new URL(`${views}coast-preview.webp`, import.meta.url), "base64");
	const selected =
		/\.(bar|tools|wordmark|lang|menu|pill|hero|intro|hero-actions|coast|sun|daylight|wave|scrub|lp-actions|lp-download-split|lp-download-main|lp-download-toggle|lp-download-note)\b/;
	const rules = ["landing-coast.css", "landing-daylight.css"]
		.map((file) => {
			const sheet = parse(readFileSync(new URL(views + file, import.meta.url), "utf8"));
			sheet.walkComments((comment) => {
				comment.remove();
			});
			sheet.walkRules((rule) => {
				if (!selected.test(rule.selector) && rule.selector !== ".landing") rule.remove();
			});
			sheet.walkAtRules((at) => {
				if (at.name !== "media" || !at.nodes?.length) at.remove();
			});
			return sheet
				.toString()
				.replaceAll("./coast.webp", coast)
				.replaceAll("./coast-mobile.webp", mobile)
				.replaceAll("./coast-preview.webp", `data:image/webp;base64,${preview}`)
				.replaceAll(/\s+/g, " ");
		})
		.join("");
	return `
 body{margin:0}
 [data-landing-intro]{min-height:100vh;font:400 15px/22px -apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC","HarmonyOS Sans SC","Microsoft YaHei","Segoe UI","Noto Sans SC","Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;font-variant-numeric:tabular-nums}
 [data-landing-intro] *{box-sizing:border-box;margin:0;padding:0;border:0 solid}
 [data-landing-intro] a{color:inherit;text-decoration:none}
 [data-landing-intro] img,[data-landing-intro] svg{display:block}
 [data-landing-intro] .daylight>span{display:grid;place-items:center;width:32px;padding-left:6px}
 ${rules}`;
}

// Lucide 1.72.0 (ISC). Keep the static shell independent of the React renderer
// and its runtime mode, including when a development process builds production HTML.
const ChevronDown = '<path d="m6 9 6 6 6-6"/>';
const Download = '<path d="M12 15V3M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5"/>';
const Globe = '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20"/>';
const Menu = '<path d="M4 5h16M4 12h16M4 19h16"/>';
const Play =
	'<path fill="currentColor" d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>';
const icon = (shape: string, size: number) =>
	`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shape}</svg>`;
const text = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const bars = [
	8, 13, 6, 10, 19, 12, 8, 16, 21, 12, 7, 4, 7, 13, 19, 10, 14, 6, 7, 15, 9, 12, 22, 14, 10, 8, 4, 9, 12, 18, 8, 11, 6,
	9, 15, 8, 4, 8, 14, 19, 7, 12, 10, 7,
]
	.map((height, index) => `M${index * 4 + 2} ${19 - Math.floor(height / 2)}v${height}`)
	.join("");

function intro(lang: keyof typeof landingResources) {
	const {
		app,
		landingPage: { nav, hero },
	} = landingResources[lang].translation;
	const copy = (zh: string, en: string) => (lang === "en" ? en : zh);
	const brand = `<img src="/favicon.svg" alt="">${text(app.name)}`;
	const title = text(hero.title).replace("follow through.", "<em>follow through.</em>");
	return `<div data-landing-intro class="landing" lang="${lang}">
 <header class="bar">
 <a class="wordmark" href="#top">${brand}</a>
 <nav><a href="#demo">${copy("时间线", "Timeline")}</a><a href="#story">${copy("聊完以后", "How it works")}</a><a href="#sources">${copy("消息来源", "Sources")}</a><a href="#trust">${copy("隐私", "Privacy")}</a></nav>
 <div class="tools"><span class="lang">${icon(Globe, 16)}</span>
 <a data-intro-download class="pill" href="/download">${icon(Download, 15)}${text(nav.download)}</a>
 <span class="menu">${icon(Menu, 19)}</span></div></header>
 <main id="top"><section class="hero">
 <div class="coast" aria-hidden="true"><div class="sun"></div></div>
 <div class="intro"><h1><span class="wordmark">${brand}</span> <span>${title}</span></h1>
 <p>${copy("从一段录音开始，找回当时的原话，", "Find the exact words in a recording.")}<br>${copy("对照过去的想法，写好下一步的草稿。", "Compare earlier ideas and draft your next step.")}</p>
 <div class="hero-actions"><div class="lp-download"><div class="lp-actions">
 <div class="lp-download-split"><a data-intro-download class="pill lp-download-main" href="/download">${icon(Download, 16)}${text(hero.download)}</a>
 <span class="lp-download-toggle">${icon(ChevronDown, 16)}</span></div></div>
 <span class="lp-download-note" role="status"></span></div></div>
 <div class="daylight" aria-hidden="true"><span>${icon(Play, 13)}</span><time>08:20</time><div class="scrub" style="--dial:0%"><svg width="100%" height="38" viewBox="0 0 176 38" preserveAspectRatio="none"><path d="${bars}" stroke="#aaa99e" stroke-width="1.6"/></svg></div></div>
 </div></section></main></div>`;
}

// The public /download page has its own card. Show it only for direct installers;
// account handoffs, platform-specific links and embedded browsers keep their normal flow.
function siteDownloadIntro() {
	const sheet = parse(readFileSync(new URL(views + "invite-onboarding.css", import.meta.url), "utf8"));
	sheet.walkRules((rule) => {
		if (!/^\.io-(page|header|brand|main|hero|mark|title|subtitle|download-card|primary-btn|meta)\b/.test(rule.selector))
			rule.remove();
	});
	const labels = Object.fromEntries(
		Object.entries(landingResources).map(([lang, messages]) => {
			const { landing, landingPage } = messages.translation;
			return [lang, { title: landingPage.hero.download, button: landing.downloadFor, names: landing.platforms }];
		}),
	);
	return `
		const query = new URLSearchParams(location.search);
		if (/^\\/download\\/?$/.test(location.pathname) && !query.has("platform") && !query.has("connect-device") && !new URLSearchParams(location.hash.slice(1)).has("handoff")) {
			const card = document.getElementById("download-intro").content.querySelector("[data-landing-intro]");
			card.lang = document.documentElement.lang;
			const {title,button,names} = ${JSON.stringify(labels).replaceAll("<", "\\u003c")}[card.lang];
			card.querySelector("h1").textContent = title;
			card.querySelector(".io-subtitle").textContent = card.lang === "zh-CN"
				? "把聊过的事，接着做下去。" : "Pick up where the conversation left off.";
			const action = card.querySelector("a[data-intro-download]");
			action.textContent = button.replace("{{platform}}", names[platform]);
			action.href = url;
			const style = document.createElement("style");
			style.textContent = ${JSON.stringify("body{margin:0}.io-page *{box-sizing:border-box}" + sheet.toString().replaceAll(/\s+/g, " "))};
			card.prepend(style);
			document.getElementById("root").append(card);
			template = card;
		}`;
}

// Both HTML entries move the selected language out of this template before external JS arrives.
// Attach the listeners to those nodes so React removes them together with the intro.
function introDownloads() {
	const catalog = createDownloadCatalog(manifest.version);
	const links = { windows: catalog.windows.url, macos: catalog.macos.url, android: catalog.android.url };
	const guides = {
		en: landingResources.en.translation.landing.install,
		"zh-CN": landingResources["zh-CN"].translation.landing.install,
	};
	return `<script>(() => {
		const {platform} = (${detectEnvironment.toString()})(navigator.userAgent, navigator.maxTouchPoints);
		const url = ${JSON.stringify(links)}[platform];
		if (!url) return;
		const guides = ${JSON.stringify(guides).replaceAll("<", "\\u003c")};
		let template = document.getElementById("landing-intro").content;
		${site ? siteDownloadIntro() : ""}
		for (const link of template.querySelectorAll("[data-intro-download]")) {
			link.addEventListener("click", () => {
				const intro = link.closest("[data-landing-intro]");
				link.href = url;
				link.target = "_blank";
				link.rel = "noopener";
				intro.dataset.downloading = url;
				intro.querySelector('[role="status"]').textContent = guides[intro.lang][platform];
			});
		}
	})();</script>`;
}

function landingIntroHtml(html: string, { bundle }: IndexHtmlTransformContext) {
	const marker = '<template id="landing-intro"></template>';
	if (!html.includes(marker)) return html;
	// Reuse the asset emitted by the landing CSS, including its content hash.
	function image(name: string) {
		if (!bundle) return `/src/features/landing/views/${name}.webp`;
		const path = Object.values(bundle).find(
			(asset) => asset.type === "asset" && asset.names.includes(`${name}.webp`),
		)?.fileName;
		if (!path) throw new Error(`Missing landing image: ${name}.webp`);
		return `/${path}`;
	}
	const coast = image("coast");
	const mobile = image("coast-mobile");
	return html.replace(
		marker,
		() =>
			`<template id="landing-intro"><link rel="preload" as="image" fetchpriority="high" media="(max-width:779px)" href="${mobile}"><link rel="preload" as="image" fetchpriority="high" media="(min-width:780px)" href="${coast}"><style>${criticalCss(coast, mobile)}</style>${intro("zh-CN")}${intro("en")}</template>${introDownloads()}`,
	);
}

export default defineConfig({
	...(isolated ? { envDir: false } : {}),
	...(site ? { publicDir: false as const } : {}),
	plugins: [
		siteOutput(),
		{
			name: "yonder-internal",
			configResolved(config) {
				if (config.env.VITE_YONDER_ENVIRONMENT === "internal" && !isolated)
					throw new Error("Internal builds require explicit process environment");
			},
			transformIndexHtml(html) {
				if (!isolated) return html;
				const socket = isolated.replace(/^http/, "ws");
				const policy = `connect-src 'self' ${isolated} ${socket} ipc: http://ipc.localhost https://ipc.localhost blob: data:; frame-src 'self' ${isolated}; form-action 'self' ${isolated}`;
				const meta = /<meta http-equiv="Content-Security-Policy" [^>]+>/;
				if (!meta.test(html)) throw new Error("Missing internal CSP");
				return html
					.replace(meta, `<meta http-equiv="Content-Security-Policy" content="${policy}" />`)
					.replace("https://yonderbot.net/icon-512.png", "/icon-512.png");
			},
		},
		react(),
		tailwindcss(),
		{
			name: "yonder-landing-intro",
			transformIndexHtml: landingIntroHtml,
			config(_, { mode }) {
				if (isolated) return { define: { __YONDER_IOS_DOWNLOAD__: JSON.stringify("") } };
				const { VITE_IOS_DOWNLOAD_URL } = loadEnv(mode, process.cwd(), "VITE_IOS_DOWNLOAD_URL");
				return { define: { __YONDER_IOS_DOWNLOAD__: JSON.stringify(publicIosDownload(VITE_IOS_DOWNLOAD_URL) ?? "") } };
			},
		},
	],
	resolve: {
		// The legacy Word worker uses the same OLE reader as the server, with browser streams.
		alias: [
			{ find: /^stream$/, replacement: createRequire(import.meta.url).resolve("readable-stream/lib/ours/browser.js") },
			{ find: /^buffer$/, replacement: "buffer/" },
			{ find: /^events$/, replacement: "events/" },
		],
	},
	define: {
		...(isolated
			? {
					"import.meta.env.VITE_API_BASE": JSON.stringify(isolated),
					"import.meta.env.VITE_YONDER_ENVIRONMENT": JSON.stringify("internal"),
					"import.meta.env.VITE_YONDER_DEV_AUTOLOGIN": JSON.stringify("0"),
					"import.meta.env.VITE_IOS_DOWNLOAD_URL": JSON.stringify(""),
				}
			: {}),
		__YONDER_VERSION__: JSON.stringify(manifest.version),
		__YONDER_PILOT_API_LOCAL__: JSON.stringify(
			/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?$/.test(apiTarget),
		),
	},
	server: {
		port: 5173,
		// Development only: the API, the realtime socket and dev-served avatars all live on the
		// cloud server. `ws: true` is what makes the realtime channel work through the proxy.
		proxy: {
			"/api": { target: apiTarget, changeOrigin },
			"/v1": { target: apiTarget, changeOrigin, ws: true },
			"/files": { target: apiTarget, changeOrigin },
		},
	},
	build: {
		...(site ? { rollupOptions: { input: here("./site.html") } } : {}),
		// Keep public pages and embedded WebViews compatible with Chromium/Edge 80+,
		// Firefox 78+ and Safari 14+ instead of Vite 8's Chrome 111 baseline.
		target: "es2020",
		cssTarget: ["chrome80", "edge80", "firefox78", "safari14"],
		// The landing and sign-in chunks are small; a single vendor chunk keeps the first paint simple.
		chunkSizeWarningLimit: 800,
	},
});
