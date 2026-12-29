// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AgentCard } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
	card: null as unknown,
	person: {
		id: "mem_owner",
		handle: "private_owner",
		cardRef: "c_1a2b3c4d5e6f7890abcdef0123456789",
		displayName: "Owner",
	},
	error: null as unknown,
	mutate: vi.fn(),
	mutation: { isPending: false, error: null as unknown, variables: undefined as unknown },
	refetch: vi.fn(),
}));
vi.mock("@yonder/ui-data", async (original) => {
	const actual = await original<typeof import("@yonder/ui-data")>();
	return {
		...actual,
		usePerson: () => state.person,
		useSessionStore: (select: (value: { status: string }) => unknown) => select({ status: "signed-in" }),
		useAgentCard: () => ({ data: state.card, error: state.error, refetch: state.refetch }),
		useAgentCardActions: () => ({ ...state.mutation, mutate: state.mutate }),
	};
});

import { ApiError } from "@yonder/ui-data";
import { AgentCardMessage } from "./agent-card-message.tsx";

const answers = [
	{ id: "yes", label: "Keep it" },
	{ id: "no", label: "Discard" },
];
const question: AgentCard = {
	id: "acd_question",
	kind: "confirm",
	state: "open",
	title: "Keep the meeting summary?",
	body: { type: "choices", options: answers },
	version: 3,
};
const namecard: AgentCard = {
	id: "acd_namecard",
	kind: "card_draft",
	state: "open",
	title: "I tidied up your namecard",
	namecardReview: {
		card: {
			kind: "person",
			handle: state.person.cardRef,
			displayName: "Owner",
			avatarUrl: null,
			bio: "New public bio",
			owner: null,
		},
	},
	actions: [{ id: "publish-namecard", label: "Confirm and publish", style: "primary", kind: "answer" }],
	version: 1,
};

function show(id = "acd_question") {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<AgentCardMessage id={id} disconnected={false} />
		</I18nextProvider>,
	);
}

function rerenderCard(view: ReturnType<typeof show>, id = "acd_question") {
	view.rerender(
		<I18nextProvider i18n={createI18n("en")}>
			<AgentCardMessage id={id} disconnected={false} />
		</I18nextProvider>,
	);
}

beforeEach(() => {
	state.card = question;
	state.error = null;
	state.mutation = { isPending: false, error: null, variables: undefined };
	state.mutate.mockReset();
	state.refetch.mockReset();
});
afterEach(() => vi.clearAllMocks());

test("a question offers its choices only while open, then keeps them without buttons", () => {
	const view = show();
	fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
	expect(state.mutate).toHaveBeenCalledExactlyOnceWith({ actionId: "yes", version: 3 });

	state.card = {
		...question,
		state: "done",
		result: "Removed Dee",
		body: { type: "choices", options: answers, selected: "yes" },
	};
	rerenderCard(view);
	// An answered card keeps only the choice made, with the buttons retired, and says what came of it.
	expect(screen.getByRole("button", { name: "Keep it" })).toBeDisabled();
	expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
	expect(screen.getByRole("status")).toHaveTextContent("Removed Dee");
});

test("an open card shows its question only, and afterwards what became of the choice", () => {
	state.card = question;
	const view = show();
	expect(screen.queryByRole("status")).toBeNull();

	// The server wrote why the confirmed change was refused: it must reach the owner.
	state.card = {
		...question,
		state: "done",
		result: "Not done: you are no longer the owner of this group",
		body: { type: "choices", options: answers, selected: "yes" },
	};
	rerenderCard(view);
	expect(screen.getByRole("status")).toHaveTextContent("Not done: you are no longer the owner of this group");
});

test("the namecard opens the exact preview and one confirm publishes it; after that the row stays", async () => {
	state.card = namecard;
	const view = show("acd_namecard");
	fireEvent.click(screen.getByRole("button", { name: /I tidied up your namecard/ }));
	const dialog = await screen.findByRole("dialog");
	expect(within(dialog).getByRole("heading", { name: "Owner" })).toBeVisible();
	expect(within(dialog).getByText("New public bio")).toBeVisible();
	expect(dialog).not.toHaveTextContent(state.person.handle);
	expect(dialog).not.toHaveTextContent(state.person.cardRef);
	fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
	expect(state.mutate).toHaveBeenCalledExactlyOnceWith({ actionId: "publish-namecard", version: 1 });

	state.card = { ...namecard, state: "done", actions: undefined };
	rerenderCard(view, "acd_namecard");
	expect(screen.getByText("I tidied up your namecard")).toBeVisible();
	await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	expect(screen.queryByRole("button")).toBeNull();
});

test("a stale preview is named and cannot be confirmed again", async () => {
	state.card = namecard;
	state.mutation = {
		isPending: false,
		error: new ApiError({ code: "conflict_version", status: 409, message: "Agent card changed" }),
		variables: { actionId: "publish-namecard", version: 1 },
	};
	show("acd_namecard");
	fireEvent.click(screen.getByRole("button", { name: /I tidied up your namecard/ }));
	const dialog = await screen.findByRole("dialog");
	expect(within(dialog).getByRole("alert")).toHaveTextContent("This preview is out of date");
	expect(within(dialog).getByRole("button", { name: "Confirm" })).toBeDisabled();
});

test("a confirm card lists its targets as Markdown between the question and the answers, and keeps them after answering", () => {
	const targets = "删除以下 2 项：\n\n- 会议录音：周一例会\n- 记忆文件夹：客户跟进\n\n删除后 7 天内从服务器清除。";
	state.card = {
		...question,
		title: "删除这 2 项？",
		preview: { kind: "markdown", text: targets },
		body: {
			type: "choices",
			options: [
				{ id: "delete", label: "确定删除" },
				{ id: "cancel", label: "取消删除" },
			],
		},
	};
	const view = show();
	// The server's list sits after the question and before the buttons, as real Markdown.
	const card = screen.getByRole("group");
	const preview = card.querySelector(".message-option-card-preview");
	expect(preview).not.toBeNull();
	const questionHeading = screen.getByText("删除这 2 项？");
	const firstAnswer = screen.getByRole("button", { name: "确定删除" });
	expect(questionHeading.compareDocumentPosition(preview as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	expect((preview as Node).compareDocumentPosition(firstAnswer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	expect(
		within(preview as HTMLElement)
			.getByText("会议录音：周一例会")
			.closest("li"),
	).not.toBeNull();
	expect(
		within(preview as HTMLElement)
			.getByText("记忆文件夹：客户跟进")
			.closest("li"),
	).not.toBeNull();

	state.card = {
		...(state.card as AgentCard),
		state: "done",
		result: "已删除 2 项",
		body: {
			type: "choices",
			options: [
				{ id: "delete", label: "确定删除" },
				{ id: "cancel", label: "取消删除" },
			],
			selected: "delete",
		},
	};
	rerenderCard(view);
	// What was deleted stays on screen for the owner, next to what became of the choice.
	expect(screen.getByText("会议录音：周一例会")).toBeVisible();
	expect(screen.getByText("已删除 2 项")).toBeVisible();
	expect(screen.getByRole("button", { name: "确定删除" })).toBeDisabled();
	expect(screen.queryByRole("button", { name: "取消删除" })).toBeNull();
});

test("a card without a markdown preview draws none, and a non-markdown preview is not shown as text", () => {
	const view = show();
	expect(document.querySelector(".message-option-card-preview")).toBeNull();

	state.card = { ...question, preview: { kind: "profile", displayName: "Owner" } };
	rerenderCard(view);
	expect(document.querySelector(".message-option-card-preview")).toBeNull();
});

test("any other kind, and a card the server no longer authorizes, renders nothing", () => {
	state.card = { ...question, kind: "digest", body: { type: "list", items: [{ id: "a", title: "A" }] } };
	const other = show();
	expect(other.container).toBeEmptyDOMElement();
	other.unmount();

	state.card = null;
	state.error = new ApiError({ code: "not_found", status: 404, message: "Agent card not found" });
	const missing = show();
	expect(missing.container).toBeEmptyDOMElement();
});

test("a real load failure says why and offers a retry", () => {
	state.card = null;
	state.error = new ApiError({ code: "internal", status: 500, message: "Something went wrong on our side." });
	show();
	expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong on our side.");
	fireEvent.click(screen.getByRole("button", { name: "Try again" }));
	expect(state.refetch).toHaveBeenCalledOnce();
	act(() => undefined);
});

test("identical labels keep distinct IDs, and a pending answer disables both buttons", () => {
	const options = [
		{ id: "switch", label: "Same" },
		{ id: "wait", label: "Same" },
	];
	state.card = { ...question, body: { type: "choices", options } };
	const view = show();
	const [, wait] = screen.getAllByRole("button", { name: "Same" });
	if (!wait) throw new Error("second action missing");
	fireEvent.click(wait);
	expect(state.mutate).toHaveBeenCalledExactlyOnceWith({ actionId: "wait", version: 3 });
	state.mutation = { isPending: true, error: null, variables: { actionId: "wait", version: 3 } };
	rerenderCard(view);
	for (const button of screen.getAllByRole("button", { name: "Same" })) expect(button).toBeDisabled();
	expect(wait).toHaveAttribute("aria-busy", "true");
	state.card = { ...question, state: "done", version: 4, body: { type: "choices", options, selected: "wait" } };
	rerenderCard(view);
	expect(screen.getByRole("button", { name: "Same" })).toHaveAttribute("aria-current", "true");
});

test("a version conflict refreshes without replaying a choice and expiry retires the controls", () => {
	state.mutation = {
		isPending: false,
		error: new ApiError({ status: 409, code: "conflict_version", message: "Changed" }),
		variables: { actionId: "yes", version: 3 },
	};
	const view = show();
	expect(screen.getByRole("button", { name: "Keep it" })).toBeDisabled();
	fireEvent.click(screen.getByRole("button", { name: "Try again" }));
	expect(state.refetch).toHaveBeenCalledOnce();
	expect(state.mutate).not.toHaveBeenCalled();
	state.card = { ...question, state: "expired", result: "Already closed", version: 4 };
	rerenderCard(view);
	expect(screen.getByRole("status")).toHaveTextContent("Already closed");
	expect(screen.queryByRole("button")).toBeNull();
	expect(screen.queryByRole("alert")).toBeNull();
});

test("a disconnected owner can read cached details but cannot answer or retry", () => {
	state.error = new Error("offline");
	const view = show();
	view.rerender(
		<I18nextProvider i18n={createI18n("en")}>
			<AgentCardMessage id="acd_question" disconnected />
		</I18nextProvider>,
	);
	expect(screen.getByRole("button", { name: "Keep it" })).toBeDisabled();
	expect(screen.queryByRole("alert")).toBeNull();
});

test("opens same_month photo recap story with 3 lines and no year rows", async () => {
	const months = [
		{ month: "2022-03", photos: 20, videos: 0, favorites: 0 },
		{ month: "2023-03", photos: 25, videos: 0, favorites: 0 },
		{ month: "2024-03", photos: 21, videos: 0, favorites: 0 },
	];
	state.card = {
		id: "acd_question",
		kind: "digest",
		state: "open",
		title: "Photo recap",
		version: 1,
		body: {
			type: "photo_recap",
			months,
			sections: ["same_month"],
		},
	} as unknown;

	const { container } = show();
	const cover = container.querySelector(".recap-cover");
	expect(cover).not.toBeNull();
	if (cover) {
		fireEvent.click(cover);
	}

	await waitFor(() => {
		const story = document.body.querySelector(".recap-story");
		expect(story).not.toBeNull();
		expect(story?.querySelectorAll(".rs-line").length).toBe(3);
		expect(story?.querySelectorAll(".rs-row").length).toBe(0);
	});
});

test("hides photo recap when only favorites section is selected", () => {
	const months = [
		{ month: "2022-03", photos: 20, videos: 0, favorites: 5 },
		{ month: "2023-03", photos: 25, videos: 0, favorites: 8 },
		{ month: "2024-03", photos: 21, videos: 0, favorites: 3 },
	];
	state.card = {
		id: "acd_question",
		kind: "digest",
		state: "open",
		title: "Photo recap",
		version: 1,
		body: {
			type: "photo_recap",
			months,
			sections: ["favorites"],
		},
	} as unknown;

	const { container } = show();
	expect(container.querySelector(".recap-cover")).toBeNull();
	expect(screen.queryByRole("dialog")).toBeNull();
});

test("hides photo recap when no sections are selected", () => {
	const months = [
		{ month: "2022-03", photos: 20, videos: 0, favorites: 0 },
		{ month: "2023-03", photos: 25, videos: 0, favorites: 0 },
		{ month: "2024-03", photos: 21, videos: 0, favorites: 0 },
	];
	state.card = {
		id: "acd_question",
		kind: "digest",
		state: "open",
		title: "Photo recap",
		version: 1,
		body: {
			type: "photo_recap",
			months,
			sections: [],
		},
	} as unknown;

	const { container } = show();
	expect(container.querySelector(".recap-cover")).toBeNull();
});

test("expired photo recap renders null", () => {
	state.card = {
		id: "acd_question",
		kind: "digest",
		state: "expired",
		title: "Photo recap",
		version: 1,
		body: {
			type: "photo_recap",
			months: [
				{ month: "2024-03", photos: 16, videos: 2, favorites: 1 },
				{ month: "2025-01", photos: 42, videos: 1, favorites: 6 },
			],
		},
	};

	const { container } = show();
	expect(container.firstChild).toBeNull();
	expect(state.mutate).not.toHaveBeenCalled();
});
