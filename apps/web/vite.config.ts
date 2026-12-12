import { createRequire } from "node:module";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { landingResources } from "@yonder/ui-i18n/landing";
import { defineConfig } from "vite";

// The version shown in 「我 → 关于」 comes from this package's manifest, so the build, the desktop
// bundle and the release all agree without a second source of truth.
const manifest = (await import("./package.json", { with: { type: "json" } })).default as { version: string };
const apiTarget = process.env.YONDER_API_PROXY ?? "http://127.0.0.1:8090";
// HTTPS virtual hosts need their own Host header. Keep the browser's Origin and cookies as sent.
const changeOrigin = apiTarget.startsWith("https://");

const escapeText = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function landingIntroHtml(html: string) {
	const marker = '<template id="landing-intro"></template>';
	if (!html.includes(marker)) return html;
	const intros = Object.entries(landingResources).map(([lang, { translation }]) => {
		const { app, landingPage } = translation;
		return `<main lang="${lang}" style="padding: 10vh 5vw; text-align: center; font-family: system-ui, sans-serif">
			<h1><img src="/favicon.svg" alt="" width="32" height="32" style="vertical-align: middle"> ${escapeText(app.name)} ${escapeText(landingPage.hero.title)}</h1>
			<p>${escapeText(landingPage.hero.lead)}</p>
			<a data-intro-download href="/download">${escapeText(landingPage.hero.download)}</a>
			<a href="/sign-in">${escapeText(landingPage.hero.signIn)}</a>
		</main>`;
	});
	return html.replace(marker, () => `<template id="landing-intro">${intros.join("\n")}</template>`);
}

export default defineConfig({
	plugins: [react(), tailwindcss(), { name: "yonder-landing-intro", transformIndexHtml: landingIntroHtml }],
	resolve: {
		// The legacy Word worker uses the same OLE reader as the server, with browser streams.
		alias: [
			{ find: /^stream$/, replacement: createRequire(import.meta.url).resolve("readable-stream/lib/ours/browser.js") },
			{ find: /^buffer$/, replacement: "buffer/" },
			{ find: /^events$/, replacement: "events/" },
		],
	},
	define: {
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
		// The landing and sign-in chunks are small; a single vendor chunk keeps the first paint simple.
		chunkSizeWarningLimit: 800,
	},
});
