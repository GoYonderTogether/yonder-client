// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
	createMemoryStorage,
	DataProvider,
	keys,
	useData,
	useDataQueryClient,
	useQuestionCardAction,
} from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { WrittenReply } from "./conversation-message-entry.tsx";
import { MessageOptions } from "./message-options.tsx";

vi.mock("../preview/use-attachment-blob.ts", () => {
	const blob = new Blob(["image"], { type: "image/png" });
	return { useAttachmentBlob: () => ({ blob, load: vi.fn() }) };
});
vi.mock("../lib/image-display.ts", () => ({ ensureDisplayBlob: async (blob: Blob) => blob }));
vi.mock("../lib/use-object-url.ts", () => ({ useObjectUrl: (blob?: Blob) => (blob ? "blob:synthetic" : "") }));
afterEach(() => vi.unstubAllGlobals());

const me = { member: { id: "owner" } };
const file = { id: "image", name: "friday.png", kind: "image" as const, mimeType: "image/png", size: 5 };
const options = [
	{ id: "fri", label: "周五", imageId: file.id },
	{ id: "sat", label: "周六" },
];

// Test only: reuse the one-tap UI without changing the existing form submission contract.
function Single() {
	const { client } = useData();
	const cache = useDataQueryClient();
	if (!client.accessToken) {
		client.setSession({ accessToken: "synthetic" });
		cache.setQueryData(keys.me(), me);
	}
	const action = useQuestionCardAction("q1", "conv", "owner");
	function submit(answer: { optionIds: string[] } | { text: string }) {
		action.mutate({
			action: "answer",
			version: 1,
			clientNonce: crypto.randomUUID(),
			answers: [{ questionId: "day", ...answer }],
		});
	}
	return (
		<>
			<MessageOptions
				question="哪天见面？"
				options={options}
				images={options.map((option) => (option.imageId === file.id ? file : undefined))}
				onChoose={action.isPending ? undefined : (id) => submit({ optionIds: [id] })}
			>
				<WrittenReply send={action.isPending ? undefined : (text) => submit({ text })} />
			</MessageOptions>
			<output>{action.status}</output>
		</>
	);
}

test.each(["custom", "tap", "expired"])("private question uses one original submission (%s)", async (mode) => {
	const custom = mode === "custom";
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	const writes: unknown[] = [];
	const reads: string[] = [];
	vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
		if (path === "/v1/me") return Response.json(me);
		if (init.method === "GET") {
			reads.push(path);
			return Response.json({
				id: "q1",
				conversationId: "conv",
				version: 1,
				questionCard: { state: "open", version: 1 },
			});
		}
		const input = JSON.parse(String(init.body));
		writes.push({ path, method: init.method, input });
		if (mode === "expired") return Response.json({ error: { code: "unauthenticated" } }, { status: 401 });
		return Response.json({
			card: {
				id: "q1",
				conversationId: "conv",
				version: 2,
				questionCard: { state: "answered", version: 2, answers: input.answers },
			},
		});
	});
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<DataProvider
				storage={{ ...createMemoryStorage(), get: () => null }}
				restoreUnmarkedWebSession={false}
				baseUrl=""
				appVersion="test"
				clientKind="web"
			>
				<Single />
			</DataProvider>
		</I18nextProvider>,
	);
	await screen.findByRole("img", { name: file.name });
	if (custom) {
		fireEvent.click(screen.getByText("自己填写"));
		fireEvent.change(screen.getByRole("textbox"), { target: { value: "  下周  " } });
		expect(writes).toHaveLength(0);
		fireEvent.click(screen.getByRole("button", { name: "回复" }));
	} else fireEvent.click(screen.getByRole("button", { name: "周五" }));
	await waitFor(() => expect(screen.getByRole("status").textContent).toBe(mode === "expired" ? "error" : "success"));
	expect(reads).toEqual(mode === "expired" ? ["/v1/messages/q1/question"] : []);
	expect(writes).toEqual([
		{
			path: "/v1/messages/q1/question",
			method: "POST",
			input: {
				action: "answer",
				version: 1,
				clientNonce: expect.any(String),
				answers: [{ questionId: "day", ...(custom ? { text: "下周" } : { optionIds: ["fri"] }) }],
			},
		},
	]);
});
