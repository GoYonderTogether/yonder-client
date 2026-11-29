// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import type { Provider, ProviderTestResult } from "@yonder/protocol";
import { ApiError } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
	mutate: vi.fn(),
	pending: false,
	references: {
		data: {
			references: {
				scenes: [] as string[],
				bots: [] as { id: string; name: string }[],
				taskSessions: [] as { id: string; title: string | null }[],
			},
		},
		isLoading: false,
		isError: false,
		refetch: vi.fn(),
	},
}));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useProviderTest: () => ({ mutate: state.mutate, isPending: state.pending }),
	useProviderReferences: () => state.references,
}));

import {
	conflictLines,
	deleteErrorMessage,
	ProviderDeleteConflict,
	ProviderReferences,
	ProviderTryOut,
} from "./provider-detail-sections.tsx";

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

test("a successful try-out shows the model and how long the first token took", async () => {
	const result: ProviderTestResult = { ok: true, model: "m", firstTokenMs: 420 };
	state.mutate.mockImplementation(
		(_body: unknown, { onSuccess }: { onSuccess: (answer: ProviderTestResult) => void }) => onSuccess(result),
	);
	show(<ProviderTryOut provider={provider} />);
	await userEvent.click(screen.getByRole("button", { name: "Try it" }));
	expect(state.mutate).toHaveBeenCalledWith({ id: "prv_1", model: "m" }, expect.anything());
	expect(await screen.findByRole("status")).toHaveTextContent("Worked · m · first token 420 ms");
});

test("a failed try-out shows the upstream's own status and body, in the danger colour", async () => {
	state.mutate.mockImplementation(
		(_body: unknown, { onSuccess }: { onSuccess: (answer: ProviderTestResult) => void }) =>
			onSuccess({ ok: false, model: "m", firstTokenMs: null, error: { status: 401, body: "invalid api key" } }),
	);
	show(<ProviderTryOut provider={provider} />);
	await userEvent.click(screen.getByRole("button", { name: "Try it" }));
	const alert = await screen.findByRole("alert");
	expect(alert).toHaveTextContent("The provider returned 401");
	expect(alert).toHaveTextContent("invalid api key");
});

test("an upstream that answered nothing shows its body alone, with no invented status", async () => {
	state.mutate.mockImplementation(
		(_body: unknown, { onSuccess }: { onSuccess: (answer: ProviderTestResult) => void }) =>
			onSuccess({ ok: false, model: "m", firstTokenMs: null, error: { status: null, body: "provider_unavailable" } }),
	);
	show(<ProviderTryOut provider={provider} />);
	await userEvent.click(screen.getByRole("button", { name: "Try it" }));
	const alert = await screen.findByRole("alert");
	expect(alert).not.toHaveTextContent("The provider returned");
	expect(alert).toHaveTextContent("provider_unavailable");
});

test("a rejected request still ends the try-out with a real failure line", async () => {
	state.mutate.mockImplementation((_body: unknown, { onError }: { onError: (cause: unknown) => void }) =>
		onError(new ApiError({ code: "upstream_unavailable", status: 502, message: "failed" })),
	);
	show(<ProviderTryOut provider={provider} />);
	await userEvent.click(screen.getByRole("button", { name: "Try it" }));
	expect(await screen.findByRole("alert")).toHaveTextContent("Connection failed");
});

test("the reference list names the scenes, Bots and task sessions that use the provider", () => {
	state.references = {
		data: {
			references: {
				scenes: ["memory"],
				bots: [{ id: "bot_1", name: "Alpha" }],
				taskSessions: [{ id: "cnv_1", title: "Weekly report" }],
			},
		},
		isLoading: false,
		isError: false,
		refetch: vi.fn(),
	};
	show(<ProviderReferences provider={provider} />);
	expect(screen.getByText("Used by")).toBeVisible();
	expect(screen.getByText("Scene · Memory")).toBeVisible();
	expect(screen.getByText("Bot · Alpha")).toBeVisible();
	expect(screen.getByText("Task session · Weekly report")).toBeVisible();
});

test("a provider nothing uses says so rather than hiding the section", () => {
	state.references = {
		data: { references: { scenes: [], bots: [], taskSessions: [] } },
		isLoading: false,
		isError: false,
		refetch: vi.fn(),
	};
	show(<ProviderReferences provider={provider} />);
	expect(screen.getByText("No scene, Bot or task session uses it.")).toBeVisible();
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

test("a refused delete with no lines in its body reads the reference list instead", () => {
	state.references = {
		data: { references: { scenes: ["memory"], bots: [], taskSessions: [] } },
		isLoading: false,
		isError: false,
		refetch: vi.fn(),
	};
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<ProviderDeleteConflict provider={provider} lines={[]} onClose={vi.fn()} />
		</I18nextProvider>,
	);
	expect(screen.getByRole("alert")).toHaveTextContent("Cannot delete: these still use it.");
	expect(screen.getByText("Scene · Memory")).toBeVisible();
});

test("the conflict shows the server's own lines when the body carried them", () => {
	state.references = {
		data: { references: { scenes: [], bots: [], taskSessions: [] } },
		isLoading: false,
		isError: false,
		refetch: vi.fn(),
	};
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<ProviderDeleteConflict provider={provider} lines={["Bot · Alpha"]} onClose={vi.fn()} />
		</I18nextProvider>,
	);
	expect(screen.getByText("Bot · Alpha")).toBeVisible();
});
