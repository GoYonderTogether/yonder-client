import { describe, expect, test, vi } from "vitest";
import { apiBaseUrl } from "./config.ts";

describe("apiBaseUrl", () => {
	test("the web uses its own origin, so a relative path", () => {
		expect(apiBaseUrl()).toBe("");
	});

	test("a shell needs an absolute origin, because its page is not served over http", () => {
		expect(apiBaseUrl({ shell: true })).toBe("https://yonderbot.net");
	});

	test("`tauri dev` loads the page from the dev server, so the shell uses its proxy", () => {
		expect(apiBaseUrl({ shell: true, dev: true })).toBe("");
	});

	test("a self-hosted build uses the configured API origin", () => {
		expect(apiBaseUrl({ shell: true, configuredBase: "https://bot.example.com/" })).toBe("https://bot.example.com");
		expect(apiBaseUrl({ configuredBase: "https://bot.example.com" })).toBe("https://bot.example.com");
		expect(apiBaseUrl({ shell: true, dev: true, configuredBase: "http://127.0.0.1:8090" })).toBe(
			"http://127.0.0.1:8090",
		);
	});

	test("a self-hosted API must be HTTPS outside localhost and cannot contain credentials", () => {
		expect(() => apiBaseUrl({ configuredBase: "http://bot.example.com" })).toThrow(/HTTPS/);
		expect(() => apiBaseUrl({ configuredBase: "https://user:secret@bot.example.com" })).toThrow(/credentials/);
	});

	test("a bundled preview can reach a LAN server with Vite dev mode off", ({ onTestFinished }) => {
		onTestFinished(() => {
			vi.unstubAllEnvs();
		});
		const shell = { shell: true, dev: false };
		vi.stubEnv("VITE_API_BASE", "http://preview.local:8090");
		vi.stubEnv("VITE_YONDER_DEV_AUTOLOGIN", undefined);
		expect(() => apiBaseUrl(shell)).toThrow(/HTTPS/);
		vi.stubEnv("VITE_YONDER_DEV_AUTOLOGIN", "1");
		expect(apiBaseUrl(shell)).toBe("http://preview.local:8090");
		expect(apiBaseUrl({ ...shell, configuredBase: "http://192.168.1.2:8090" })).toBe("http://192.168.1.2:8090");
		expect(() => apiBaseUrl({ ...shell, configuredBase: "http://bot.example.com" })).toThrow(/HTTPS/);
	});
});
