// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import type { ConnectorInstance } from "@yonder/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { useNativeFileOpen } from "./use-native-file-open.ts";

const fixture = vi.hoisted(() => ({
	context: { ownerId: "owner", deviceId: "mac", sessionId: "session" },
	invoke: vi.fn(),
	connectors: vi.fn(),
}));
vi.mock("@yonder/ui-data", () => ({
	useData: () => ({ api: { connectors: fixture.connectors } }),
	usePerson: () => ({ id: "owner" }),
}));
vi.mock("./local-files.ts", () => ({
	localFilesSupported: () => true,
	invokeLocalFiles: fixture.invoke,
	useLocalFilesContext: () => fixture.context,
}));
vi.mock("./native-remote-file.ts", () => ({ isNativeIosViewerSupported: () => false }));
const source = { id: "files", connectorId: "local-files", deviceId: "mac", revision: 2 } as ConnectorInstance;
afterEach(() => {
	vi.restoreAllMocks();
	vi.resetAllMocks();
});

test("only same-device eligible files with a matching local grant reach Quick Look", async () => {
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Macintosh");
	const { result } = renderHook(useNativeFileOpen);
	expect(result.current({ ...source, deviceId: "other" }, "book.xls")).toBeUndefined();
	expect(result.current(source, "readme.md")).toBeUndefined();
	expect(result.current(source, "script.command")).toBeUndefined();
	expect(fixture.connectors).not.toHaveBeenCalled();
	fixture.connectors.mockResolvedValueOnce({ items: [{ ...source, revision: 3 }] });
	await expect(result.current(source, "book.xls")).rejects.toThrow("permission_denied");
	expect(fixture.invoke).not.toHaveBeenCalled();
	fixture.connectors.mockResolvedValueOnce({ items: [source] });
	fixture.invoke.mockResolvedValueOnce(undefined).mockResolvedValueOnce([source]).mockResolvedValueOnce(true);
	await expect(result.current(source, "book.xls")).resolves.toEqual({ handled: true });
	expect(fixture.invoke).toHaveBeenLastCalledWith("local_files_quicklook", {
		context: fixture.context,
		connectionId: "files",
		revision: 2,
		path: "book.xls",
	});
});

test("inline media never repeats remote authorization, large media must refresh it", async () => {
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Macintosh");
	const { result } = renderHook(useNativeFileOpen);
	fixture.invoke.mockResolvedValueOnce(false);
	await expect(result.current(source, "small.mp4")).resolves.toEqual({ handled: false });
	expect(fixture.connectors).not.toHaveBeenCalled();
	fixture.invoke.mockResolvedValueOnce(true);
	fixture.connectors.mockResolvedValueOnce({ items: [] });
	await expect(result.current(source, "large.mp4")).rejects.toThrow("permission_denied");
	expect(fixture.invoke.mock.calls.map((call) => call[0])).toEqual([
		"local_files_preview_large",
		"local_files_preview_large",
	]);
});

test("small workbooks, ZIP and JAR archives reach the inline reader", async () => {
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Macintosh");
	const { result } = renderHook(useNativeFileOpen);
	fixture.invoke.mockResolvedValueOnce(false);
	await expect(result.current(source, "book.xlsx")).resolves.toEqual({ handled: false });
	expect(result.current(source, "book.zip")).toBeUndefined();
	expect(result.current(source, "app.jar")).toBeUndefined();
	expect(fixture.invoke.mock.calls.map(([name]) => name)).toEqual(["local_files_preview_large"]);
});
