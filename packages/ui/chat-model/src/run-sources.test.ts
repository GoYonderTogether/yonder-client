import type { Run } from "@yonder/protocol";
import { expect, test, vi } from "vitest";
import { runSources, sourceFaviconUrl } from "./run-sources.ts";

const run: Run = { id: "r", conversationId: "c", messageId: "m", userMessageId: "u", status: "completed" };

test("extracts real source metadata without modifying run records", () => {
	const source = { title: "A", url: "https://example.com/a", site: "Example" };
	const value = {
		...run,
		activity: [
			{ label: "Read", sources: [source] },
			{ label: "Read again", sources: [source, { ...source, title: "B" }] },
		],
	};
	const before = JSON.stringify(value);
	expect(runSources(value)).toEqual([source, { ...source, title: "B" }]);
	expect(JSON.stringify(value)).toBe(before);
	expect(runSources(null)).toEqual([]);
});

test("invalid or executable source URLs do not produce actionable entries", () => {
	const value = {
		...run,
		activity: [
			{
				label: "Search",
				sources: [
					"javascript:alert(1)",
					"invalid",
					"https://",
					"https:// /path",
					"https://example.com/\\path",
					"data:text/plain,test",
					"https://example.com",
				].map((url) => ({
					title: "Page",
					url,
				})),
			},
		],
	};
	expect(runSources(value).map((source) => source.url)).toEqual(["https://example.com"]);
});

test("keeps HTTPS sources when the mini-program runtime has no URL constructor", () => {
	vi.stubGlobal("URL", undefined);
	try {
		const source = { title: "Page", url: "https://example.com/path?q=1#section" };
		expect(runSources({ ...run, activity: [{ label: "Search", sources: [source] }] })).toEqual([source]);
		expect(sourceFaviconUrl(source.url)).toBe("https://example.com/favicon.ico");
	} finally {
		vi.unstubAllGlobals();
	}
});

test("favicon requests use the HTTPS site root and skip private-looking or nonstandard authorities", () => {
	expect(sourceFaviconUrl("HTTP://Docs.Example.com:80/page?secret#heading")).toBe(
		"https://docs.example.com/favicon.ico",
	);
	expect(sourceFaviconUrl("https://example.com:443")).toBe("https://example.com/favicon.ico");
	for (const url of [
		"https://user:secret@example.com/page",
		"https://example.com:8443/page",
		"https://127.0.0.1/page",
		"https://[::1]/page",
		"http://localhost/page",
		"https://service.internal/page",
		"https://service.local/page",
		"https://service.test/page",
		"https://example.com\\another-host/page",
		"data:image/png;base64,Zg==",
	]) {
		expect(sourceFaviconUrl(url)).toBeNull();
	}
});
