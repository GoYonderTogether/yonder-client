// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { hasPermissionSettings, shouldSwallowCancel } from "../features/me/connectors/connector-descriptors.ts";
import { createLocalFilesAdapter } from "./local-files.ts";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

afterEach(() => {
	Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
	vi.restoreAllMocks();
	invoke.mockReset();
});

const context = { ownerId: "me", deviceId: "phone", sessionId: "session" };
const source = "apple-files";
const bridge = "plugin:yonder-apple-resources|";
function adapter() {
	Object.defineProperty(window, "__TAURI_INTERNALS__", {
		value: { metadata: { currentWindow: { label: "main" } } },
		configurable: true,
	});
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");
	return createLocalFilesAdapter(context, { [source]: "undetermined" });
}

test("Files requires both iOS and an explicit native capability", () => {
	const files = adapter();
	expect(files.supports?.(source)).toBe(true);
	expect(createLocalFilesAdapter(context).supports?.(source)).toBe(false);
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Macintosh");
	expect(files.supports?.(source)).toBe(false);
	expect(hasPermissionSettings(source)).toBe(false);
});

test("picker cancellation never creates a grant or opens settings", async () => {
	const files = adapter();
	invoke.mockResolvedValueOnce(undefined).mockResolvedValueOnce("undetermined");
	const error = await files.prepare?.(source).catch((err: unknown) => err);
	expect(shouldSwallowCancel(source, error)).toBe(true);
	expect(invoke.mock.calls).toEqual([
		[`${bridge}activate`, { context }],
		[`${bridge}request_permission`, { connectorId: source }],
	]);
});

test("only authorize binds the chosen folder to this session and revision", async () => {
	const files = adapter();
	invoke.mockResolvedValueOnce(undefined).mockResolvedValueOnce("granted");
	expect(await files.prepare?.(source)).toBe("granted");
	const grant = { connectorId: source, id: "con", revision: 3 } as const;
	await files.authorize({
		...grant,
		scope: "device",
		capabilities: { fileTools: false, terminal: false, desktop: false, browser: false },
	});
	expect(invoke).toHaveBeenLastCalledWith(`${bridge}authorize`, { context, grant });
	await files.revoke("con", source);
	expect(invoke).toHaveBeenLastCalledWith(`${bridge}revoke`, { context, connectionId: "con" });
});

test("background suspension is explicit and leaves the authorized revision intact", async () => {
	const { readyAppleResourceGrants } = await import("./apple-resources.ts");
	const connections = [{ id: "con", revision: 3 }];
	await readyAppleResourceGrants(context, connections, true);
	expect(invoke).toHaveBeenLastCalledWith(`${bridge}ready`, { context, connections, suspended: true });
	await readyAppleResourceGrants(context, connections);
	expect(invoke).toHaveBeenLastCalledWith(`${bridge}ready`, { context, connections });
});

test("remembering a folder requires the explicit local disclosure and session change forgets it", async () => {
	const files = adapter();
	invoke.mockResolvedValueOnce(undefined).mockResolvedValueOnce("granted");
	await files.prepare?.(source, { rememberDirectory: true });
	expect(invoke).toHaveBeenLastCalledWith(`${bridge}request_permission`, {
		connectorId: source,
		rememberDirectory: true,
	});
	const { resetLocalFiles, resetAppleConnectors } = await import("./local-files.ts");
	await resetAppleConnectors(context);
	expect(invoke).toHaveBeenLastCalledWith(`${bridge}reset`, { context });
	await resetLocalFiles();
	expect(invoke).toHaveBeenLastCalledWith(`${bridge}reset`, { context, forgetDirectory: true });
});
