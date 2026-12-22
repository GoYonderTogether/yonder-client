import { readFileSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "@tarojs/cli";
import { internalOrigin } from "../../../scripts/release/internal-origin.mjs";
import { resolveApiBase } from "./api-base.ts";

const appVersion = JSON.parse(readFileSync(path.resolve(__dirname, "../../../package.json"), "utf8")).version;

const preview = process.env.TARO_ENV === "h5";
const environment = process.env.VITE_YONDER_ENVIRONMENT;
if (environment !== undefined && environment !== "internal" && environment !== "production") {
	throw new Error("Invalid mini program environment");
}
const internal = environment === "internal";
const internalDir = process.env.YONDER_INTERNAL_DIR ?? "";
if (!internal && internalDir) throw new Error("Missing internal environment");
if (
	internal &&
	JSON.parse(readFileSync(path.resolve(__dirname, "../project.config.json"), "utf8")).appid !== "touristappid"
) {
	throw new Error("Internal preview requires the guest app ID");
}
if (internal && (preview || !/^internal-[a-zA-Z0-9]{6}$/.test(internalDir))) {
	throw new Error("Build internal mini programs through scripts/release/internal.mjs mini");
}
const apiBase = internal
	? internalOrigin(process.env.VITE_API_BASE)
	: resolveApiBase(process.env.YONDER_MINI_API_BASE || (preview ? "http://127.0.0.1:8098" : undefined));
const sharedSources = [
	path.resolve(__dirname, "../../../packages/ui/chat-model"),
	path.resolve(__dirname, "../../../packages/ui/chat-presentation"),
	path.resolve(__dirname, "../../../packages/ui/auth-presentation"),
	path.resolve(__dirname, "../../../packages/api-client"),
	path.resolve(__dirname, "../../../packages/protocol"),
	path.resolve(__dirname, "../../../packages/ui/features/legal"),
];

export default defineConfig({
	projectName: "yonder-miniprogram",
	date: "2026-11-15",
	designWidth: 375,
	deviceRatio: { 375: 2, 750: 1 },
	sourceRoot: "src",
	outputRoot: internal ? `.data/${internalDir}/dist` : preview ? "preview/dist" : "dist",
	framework: "react",
	compiler: "webpack5",
	cache: { enable: !internal },
	alias: {
		"@yonder/api-client": path.resolve(__dirname, "../../../packages/api-client/src/index.ts"),
		"@yonder/feature-legal": path.resolve(__dirname, "../../../packages/ui/features/legal/src/index.ts"),
		"@yonder/protocol": path.resolve(__dirname, "../../../packages/protocol/src/index.ts"),
		react: path.resolve(__dirname, "../node_modules/react"),
	},
	defineConstants: {
		YONDER_API_BASE: JSON.stringify(apiBase),
		YONDER_APP_VERSION: JSON.stringify(appVersion),
		YONDER_MINI_SUBSCRIBE_TEMPLATE_ID: JSON.stringify(
			preview || internal ? "" : process.env.YONDER_MINI_SUBSCRIBE_TEMPLATE_ID?.trim() || "",
		),
	},
	h5: {
		publicPath: "/",
		router: { mode: "hash" },
		compile: { include: sharedSources },
		postcss: { pxtransform: { enable: false } },
	},
	mini: {
		compile: { include: sharedSources },
		postcss: { pxtransform: { enable: false }, cssModules: { enable: false } },
	},
});
