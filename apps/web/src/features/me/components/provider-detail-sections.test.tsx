// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import type { Provider } from "@yonder/protocol";
import { ApiError } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
	probe: vi.fn(),
	save: vi.fn(),
	references: vi.fn(),
}));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useProviderActions: () => ({ save: state.save }),
	useProviderTest: () => ({ mutateAsync: state.probe }),
	useProviderReferences: state.references,
}));

import { conflictLines, deleteErrorMessage, ProviderDeleteConflict } from "./provider-detail-sections.tsx";
import { ProviderEditor } from "./provider-editor.tsx";

beforeEach(() => {
	vi.clearAllMocks();
});

const provider: Provider = {
	id: "prv_1",
	scope: "user",
	name: "Mine",
	baseUrl: "https://x.example",
	protocol: "openai-chat",
	models: ["m"],
	defaultModel: "m",
	keyConfigured: true,
	enabled: true,
	isDefault: false,
	origin: "cloud",
};

function show(node: React.ReactNode) {
	return render(<I18nextProvider i18n={createI18n("en")}>{node}</I18nextProvider>);
}

async function expandModel() {
	show(<ProviderEditor provider={provider} onDone={vi.fn()} />);
	await userEvent.click(screen.getByRole("button", { name: "Advanced" }));
	return screen.getByRole("button", { name: "Test" });
}

test("the editor uses only the selected model's probe and never loads references", async () => {
	state.probe.mockResolvedValueOnce({ ok: true, model: "m", firstTokenMs: 420 });
	const button = await expandModel();
	expect(screen.queryByRole("button", { name: "Try it" })).toBeNull();
	expect(state.references).not.toHaveBeenCalled();
	await userEvent.click(button);
	expect(state.probe).toHaveBeenCalledExactlyOnceWith({ id: "prv_1", model: "m" });
	expect(await screen.findByRole("status")).toHaveTextContent("Worked · m · first token 420 ms");
});

test("a rejected model shows the upstream status and body, without inventing missing statuses", async () => {
	state.probe
		.mockResolvedValueOnce({ ok: false, error: { status: 401, body: "invalid api key" } })
		.mockResolvedValueOnce({ ok: false, error: { status: null, body: "provider_unavailable" } });
	const button = await expandModel();
	await userEvent.click(button);
	expect(await screen.findByRole("alert")).toHaveTextContent("The provider returned 401 · invalid api key");
	await userEvent.click(button);
	const alert = await screen.findByRole("alert");
	expect(alert).not.toHaveTextContent("The provider returned");
	expect(alert).toHaveTextContent("provider_unavailable");
});

test("an offline device and a failed request without details both end the probe", async () => {
	state.probe
		.mockRejectedValueOnce(
			new ApiError({
				code: "upstream_unavailable",
				status: 503,
				message: "offline",
				details: { reason: "device_offline" },
			}),
		)
		.mockRejectedValueOnce(new ApiError({ code: "upstream_unavailable", status: 502, message: "failed" }));
	const button = await expandModel();
	await userEvent.click(button);
	expect(await screen.findByRole("alert")).toHaveTextContent("Device or endpoint unavailable.");
	await userEvent.click(button);
	expect(await screen.findByRole("alert")).toHaveTextContent("Connection failed");
});

test("editing a model clears its previous result and keeps unsaved changes out of probes", async () => {
	state.probe.mockResolvedValueOnce({ ok: true, model: "m", firstTokenMs: null });
	const button = await expandModel();
	await userEvent.click(button);
	expect(await screen.findByRole("status")).toHaveTextContent("Connection succeeded");
	fireEvent.change(screen.getByRole("textbox", { name: "Request model" }), { target: { value: "new" } });
	expect(screen.queryByRole("status")).toBeNull();
	expect(button).toHaveAttribute("title", "Save your changes before testing.");
	await userEvent.click(button);
	expect(await screen.findByRole("alert")).toHaveTextContent("Save your changes before testing.");
	expect(state.probe).toHaveBeenCalledTimes(1);
});

test("saving a renamed provider preserves the owner's multi-line note verbatim", async () => {
	const note = "  daily work\nbackup for travel\n";
	show(<ProviderEditor provider={{ ...provider, note }} onDone={vi.fn()} />);
	expect(screen.getByDisplayValue(/backup for travel/)).toHaveValue(note);
	fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "New name" } });
	await userEvent.click(screen.getByRole("button", { name: "Save" }));
	expect(state.save).toHaveBeenCalledExactlyOnceWith(provider.id, expect.objectContaining({ name: "New name", note }));
});

test("a 409 lists the references the server returned, and any other failure is the plain sentence", () => {
	const t = ((key: string) => key) as unknown as Parameters<typeof conflictLines>[1];
	const conflict = new ApiError({
		code: "conflict_version",
		status: 409,
		message: "in use",
		// The server sends the lists as the reason string, not as an object.
		details: {
			reason: JSON.stringify({ scenes: ["chat"], bots: [{ id: "bot_1", name: "Alpha" }], taskSessions: [] }),
		},
	});
	expect(conflictLines(conflict, t)).toEqual(["models.referenceScene", "models.referenceBot"]);
	// A task session with no title is named by its id, so the line still says which one it is.
	expect(
		conflictLines(
			new ApiError({
				code: "conflict_version",
				status: 409,
				message: "in use",
				details: {
					reason: JSON.stringify({ scenes: [], bots: [], taskSessions: [{ id: "cnv_1", title: null }] }),
				},
			}),
			t,
		),
	).toEqual(["models.referenceTask"]);
	expect(conflictLines(new ApiError({ code: "internal", status: 500, message: "x" }), t)).toEqual([]);
	expect(conflictLines(null, t)).toEqual([]);
	expect(deleteErrorMessage(conflict, t)).toBe("models.deleteBlocked");
	// A 409 with no references is the fallback model itself, the existing rule that it cannot be deleted.
	expect(deleteErrorMessage(new ApiError({ code: "conflict_version", status: 409, message: "x" }), t)).toBe(
		"models.cannotDeleteDefault",
	);
	expect(deleteErrorMessage(new Error("x"), t)).toBe("models.saveFailed");
});

test("an incomplete delete conflict loads the scene, Bot and task names only on demand", () => {
	state.references.mockReturnValue({
		data: {
			references: {
				scenes: ["memory"],
				bots: [{ id: "bot_1", name: "Alpha" }],
				taskSessions: [{ id: "cnv_1", title: "Weekly report" }],
			},
		},
	});
	show(<ProviderDeleteConflict provider={provider} lines={[]} onClose={vi.fn()} />);
	expect(state.references).toHaveBeenCalledWith(provider.id);
	expect(screen.getByRole("alert")).toHaveTextContent("Cannot delete: these still use it.");
	expect(screen.getByText("Scene · Memory")).toBeVisible();
	expect(screen.getByText("Assistant · Alpha")).toBeVisible();
	expect(screen.getByText("Task session · Weekly report")).toBeVisible();
});

test("the conflict shows the server's own lines without a second request", () => {
	show(<ProviderDeleteConflict provider={provider} lines={["Bot · Alpha"]} onClose={vi.fn()} />);
	expect(screen.getByText("Bot · Alpha")).toBeVisible();
	expect(state.references).not.toHaveBeenCalled();
});
