// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Conversation, Member, Schedule } from "@yonder/protocol";
import { ApiError } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { SidePanelProvider } from "@yonder/ui-shell";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BotSettingsOverview } from "./bot-detail.tsx";
import { BotForm } from "./bot-form.tsx";
import { BotList } from "./bot-list.tsx";

const api = vi.hoisted(() => ({
	createBot: vi.fn(),
	created: undefined as { bot: Member; conversation: Conversation } | undefined,
	updateBot: vi.fn(),
	uploadBot: vi.fn(),
	deleteBot: vi.fn(),
	contacts: [] as Member[],
	conversations: [] as Conversation[],
	schedules: [] as Schedule[],
	schedulesError: null as unknown,
}));

vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useContactActions: () => ({ createBot: { mutateAsync: api.createBot, data: api.created } }),
	useUpdateBot: () => ({ mutateAsync: api.updateBot }),
	useUploadBotAvatar: () => ({ mutateAsync: api.uploadBot }),
	useDeleteBot: () => ({ mutate: api.deleteBot, isPending: false }),
	usePerson: () => ({ id: "me", displayName: "Me" }),
	useContacts: () => ({ data: { items: api.contacts }, isLoading: false, isError: false }),
	useConversations: () => ({ data: { items: api.conversations } }),
	useSchedules: () => ({ data: { items: api.schedules }, error: api.schedulesError }),
	/** The real filter, so the list test exercises the ordering 「我 › Bot」 shows. */
	ownedBots: (contacts: readonly Member[] | undefined, ownerId: string | undefined) =>
		!ownerId || !contacts
			? []
			: contacts
					.filter((member) => member.kind === "bot" && member.ownerId === ownerId)
					.sort(
						(left, right) =>
							Number(right.isDefault) - Number(left.isDefault) || left.createdAt.localeCompare(right.createdAt),
					),
}));

const me: Member = {
	id: "me",
	kind: "person",
	handle: "meperson",
	displayName: "Me",
	avatarUrl: null,
	bio: null,
	ownerId: null,
	isDefault: false,
	createdAt: "2026-11-01T00:00:00Z",
	version: 1,
};

const bot = (overrides: Partial<Member> = {}): Member => ({
	id: "bot_a",
	kind: "bot",
	handle: "bota",
	displayName: "Alpha",
	avatarUrl: null,
	avatarColor: "1",
	bio: null,
	ownerId: "me",
	isDefault: false,
	createdAt: "2026-11-02T00:00:00Z",
	version: 1,
	...overrides,
});

const direct: Conversation = {
	id: "cnv_a",
	kind: "direct",
	title: null,
	members: [{ memberId: "bot_a", kind: "bot", handle: "bota", displayName: "Alpha", avatarUrl: null }],
	lastMessageAt: null,
	unreadCount: 0,
	pinned: false,
	version: 1,
};

const side = { open: vi.fn(), push: vi.fn(), back: vi.fn(), close: vi.fn() };
const localised = (child: React.ReactNode) => (
	<I18nextProvider i18n={createI18n("en")}>
		<SidePanelProvider value={side}>{child}</SidePanelProvider>
	</I18nextProvider>
);
afterEach(() => vi.unstubAllGlobals());
beforeEach(() => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	vi.clearAllMocks();
	api.created = undefined;
	api.contacts = [];
	api.conversations = [];
	api.schedules = [];
	api.schedulesError = null;
});

function chooseAvatar(name: string) {
	fireEvent.click(screen.getByRole("button", { name: "Change assistant avatar" }));
	fireEvent.click(screen.getByRole("button", { name }));
	fireEvent.click(screen.getByRole("button", { name: "Done" }));
}

test("creating reads the name from the field, counts characters and sends the chosen colour", async () => {
	api.createBot.mockResolvedValue({ bot: bot(), conversation: direct });
	const onCreated = vi.fn();
	render(localised(<BotForm mode="create" onCreated={onCreated} />));
	const name = screen.getByRole("textbox", { name: "Name" });
	fireEvent.change(name, { target: { value: "研究员" } });
	expect(screen.getByRole("button", { name: "Another name" })).toBeInTheDocument();
	chooseAvatar("Rose");
	fireEvent.click(screen.getByRole("button", { name: "Create" }));
	await waitFor(() => expect(onCreated).toHaveBeenCalledWith("cnv_a"));
	expect(api.createBot).toHaveBeenCalledWith({ displayName: "研究员", avatarColor: "5" });
});

test("a new Bot can be created with its duty note, and the note over the limit blocks creation", async () => {
	api.createBot.mockResolvedValue({ bot: bot(), conversation: direct });
	const onCreated = vi.fn();
	render(localised(<BotForm mode="create" onCreated={onCreated} />));
	fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "研究员" } });
	const role = screen.getByRole("textbox", { name: "Responsibility note" });
	expect(role).toHaveAccessibleDescription("Only visible to you");
	fireEvent.change(role, { target: { value: "  负责选题  " } });
	fireEvent.click(screen.getByRole("button", { name: "Create" }));
	await waitFor(() => expect(onCreated).toHaveBeenCalledWith("cnv_a"));
	expect(api.createBot).toHaveBeenCalledWith({ displayName: "研究员", botRoleLabel: "负责选题" });
});

test("a duty note over twenty-four characters stops a new Bot from being created", () => {
	render(localised(<BotForm mode="create" />));
	fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "研究员" } });
	fireEvent.change(screen.getByRole("textbox", { name: "Responsibility note" }), {
		target: { value: "🧪".repeat(25) },
	});
	expect(screen.getByText("Use no more than 24 characters.")).toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
});

test("a name over forty characters cannot be submitted and says why", () => {
	render(localised(<BotForm mode="create" />));
	fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "字".repeat(41) } });
	expect(screen.getByText("A name can be up to 40 characters.")).toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
	expect(api.createBot).not.toHaveBeenCalled();
});

test("editing changes the name in place and offers no shuffle", async () => {
	api.updateBot.mockResolvedValue(bot({ displayName: "Beta", version: 2 }));
	const onSaved = vi.fn();
	render(localised(<BotForm mode="edit" bot={bot()} onSaved={onSaved} />));
	expect(screen.queryByRole("button", { name: "Another name" })).toBeNull();
	fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Beta" } });
	fireEvent.click(screen.getByRole("button", { name: "Save" }));
	await waitFor(() => expect(onSaved).toHaveBeenCalled());
	expect(api.updateBot).toHaveBeenCalledWith({ id: "bot_a", displayName: "Beta" });
});

test("the private responsibility note counts Unicode characters, trims and clears via the same PATCH", async () => {
	const onSaved = vi.fn();
	const current = bot({ botRoleLabel: "Old responsibility" });
	api.updateBot.mockResolvedValue(current);
	const form = render(localised(<BotForm mode="edit" settings bot={current} onSaved={onSaved} />));
	const input = screen.getByRole("textbox", { name: "Responsibility note" });
	const save = screen.getByRole("button", { name: "Save profile" });
	const role = "🧪".repeat(24);
	fireEvent.change(input, { target: { value: `${role}试` } });
	expect(save).toBeDisabled();
	fireEvent.change(input, { target: { value: ` ${role} ` } });
	fireEvent.click(save);
	await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
	expect(api.updateBot).toHaveBeenLastCalledWith({ id: "bot_a", botRoleLabel: role });
	form.rerender(localised(<BotForm mode="edit" settings bot={bot({ botRoleLabel: role })} onSaved={onSaved} />));
	fireEvent.change(input, { target: { value: " " } });
	fireEvent.click(save);
	await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2));
	expect(api.updateBot).toHaveBeenLastCalledWith({ id: "bot_a", botRoleLabel: null });
});

test("editing a Bot with old aliases exposes only its name and responsibility and leaves aliases untouched", async () => {
	const current = bot({ nicknames: ["栗子", "小栗"], selectedNickname: "小栗" });
	api.updateBot.mockResolvedValue(current);
	render(localised(<BotForm mode="edit" settings bot={current} />));
	expect(screen.getAllByRole("textbox")).toHaveLength(2);
	expect(screen.queryByText("小栗")).toBeNull();
	fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Beta" } });
	fireEvent.change(screen.getByRole("textbox", { name: "Responsibility note" }), { target: { value: "Research" } });
	fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
	await waitFor(() =>
		expect(api.updateBot).toHaveBeenCalledWith({ id: "bot_a", displayName: "Beta", botRoleLabel: "Research" }),
	);
});

test("an upload rejects the wrong type and an oversized image before any request", () => {
	render(localised(<BotForm mode="edit" bot={bot()} />));
	fireEvent.click(screen.getByRole("button", { name: "Change assistant avatar" }));
	const input = screen.getByLabelText("Assistant picture");
	fireEvent.change(input, { target: { files: [new File(["x"], "a.gif", { type: "image/gif" })] } });
	expect(screen.getByRole("alert")).toHaveTextContent("Choose a PNG, JPEG or WebP image.");
	const large = new File([new Uint8Array(2 * 1024 * 1024 + 1)], "a.png", { type: "image/png" });
	fireEvent.change(input, { target: { files: [large] } });
	expect(screen.getByRole("alert")).toHaveTextContent("The image must be 2 MB or smaller.");
	expect(api.uploadBot).not.toHaveBeenCalled();
});

test("closing discards a preview and returns focus, and Done keeps a fresh URL until the form is closed", async () => {
	const createObjectURL = vi
		.fn()
		.mockReturnValueOnce("blob:discard")
		.mockReturnValueOnce("blob:apply")
		.mockReturnValueOnce("blob:form");
	const revokeObjectURL = vi.fn();
	vi.stubGlobal(
		"URL",
		class extends URL {
			static createObjectURL = createObjectURL;
			static revokeObjectURL = revokeObjectURL;
		},
	);
	const form = render(localised(<BotForm mode="edit" settings bot={bot()} />));
	const change = screen.getByRole("button", { name: "Change assistant avatar" });
	const save = screen.getByRole("button", { name: "Save profile" });
	const file = new File(["ok"], "ok.png", { type: "image/png" });
	function pick() {
		change.focus();
		fireEvent.click(change);
		fireEvent.change(screen.getByLabelText("Assistant picture"), { target: { files: [file] } });
	}
	pick();
	fireEvent.keyDown(window, { key: "Escape" });
	await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	expect(change).toHaveFocus();
	expect(save).toBeDisabled();
	expect(revokeObjectURL).toHaveBeenCalledWith("blob:discard");
	pick();
	fireEvent.click(screen.getByRole("button", { name: "Done" }));
	await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	expect(revokeObjectURL).toHaveBeenCalledWith("blob:apply");
	expect(change.querySelector("img")).toHaveAttribute("src", "blob:form");
	expect(revokeObjectURL).not.toHaveBeenCalledWith("blob:form");
	expect(api.uploadBot).not.toHaveBeenCalled();
	fireEvent.click(save);
	await waitFor(() => expect(api.uploadBot).toHaveBeenCalledWith({ id: "bot_a", file }));
	form.unmount();
	expect(revokeObjectURL).toHaveBeenCalledWith("blob:form");
});

test("retired portraits remain ordinary photos when editing a Bot", async () => {
	const avatarUrl = "/files/avatars/bot_a/8e3d23ec70c004de.png";
	render(localised(<BotForm mode="edit" settings bot={bot({ avatarUrl })} />));
	const upload = screen.getByRole("button", { name: "Change assistant avatar" });
	expect(upload.querySelector("img")).toHaveAttribute("src", avatarUrl);
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(screen.getByRole("button", { name: "Save profile" })).toBeDisabled();
	fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Beta" } });
	fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
	await waitFor(() => expect(api.updateBot).toHaveBeenCalledWith({ id: "bot_a", displayName: "Beta" }));
	expect(api.uploadBot).not.toHaveBeenCalled();
});

test("choosing Classic over a photo on a tinted Bot replaces it without exposing its previous color", async ({
	onTestFinished,
}) => {
	const asset = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("portrait"));
	onTestFinished(() => asset.mockRestore());
	const onSaved = vi.fn();
	render(
		localised(<BotForm mode="edit" settings bot={bot({ avatarUrl: "https://cdn.example/a.png" })} onSaved={onSaved} />),
	);
	chooseAvatar("Classic");
	expect(api.uploadBot).not.toHaveBeenCalled();
	expect(asset).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
	await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
	expect(api.updateBot).not.toHaveBeenCalled();
	expect(api.uploadBot).toHaveBeenCalledWith({
		id: "bot_a",
		file: expect.objectContaining({ name: "classic.png", type: "image/png" }),
	});
});

test("retrying a failed portrait upload reuses the Bot already created", async () => {
	vi.stubGlobal(
		"URL",
		class extends URL {
			static createObjectURL = vi.fn(() => "blob:file");
			static revokeObjectURL = vi.fn();
		},
	);
	api.createBot.mockImplementationOnce(({ displayName }) => {
		api.created = { bot: bot({ displayName }), conversation: direct };
		return api.created;
	});
	api.uploadBot.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(bot());
	const onCreated = vi.fn();
	render(localised(<BotForm mode="create" onCreated={onCreated} />));
	fireEvent.click(screen.getByRole("button", { name: "Change assistant avatar" }));
	fireEvent.change(screen.getByLabelText("Assistant picture"), {
		target: { files: [new File(["ok"], "ok.png", { type: "image/png" })] },
	});
	fireEvent.click(screen.getByRole("button", { name: "Done" }));
	const save = screen.getByRole("button", { name: "Create" });
	fireEvent.click(save);
	expect(await screen.findByRole("alert")).toHaveTextContent("Could not upload the picture");
	expect(onCreated).not.toHaveBeenCalled();
	fireEvent.click(save);
	await waitFor(() => expect(onCreated).toHaveBeenCalledWith("cnv_a"));
	expect(api.createBot).toHaveBeenCalledOnce();
	expect(api.uploadBot).toHaveBeenCalledTimes(2);
	expect(api.updateBot).not.toHaveBeenCalled();
});

test("after a successful rename the form distinguishes a failed avatar upload", async ({ onTestFinished }) => {
	const asset = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("portrait"));
	onTestFinished(() => asset.mockRestore());
	api.uploadBot.mockRejectedValueOnce(new ApiError({ code: "internal", status: 500, message: "internal" }));
	render(localised(<BotForm mode="edit" settings bot={bot()} />));
	fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Beta" } });
	chooseAvatar("Classic");
	fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
	expect(await screen.findByRole("alert")).toHaveTextContent(
		"Name saved. Could not upload the picture. Something went wrong on our side.",
	);
	expect(api.updateBot).toHaveBeenCalledWith({ id: "bot_a", displayName: "Beta" });
});

test("a stored picture is cleared before the colour is set, because one call changes one appearance", async () => {
	api.updateBot.mockResolvedValue(bot({ avatarColor: "3", version: 3 }));
	render(localised(<BotForm mode="edit" bot={bot({ avatarUrl: "https://cdn.example/a.png", avatarColor: "1" })} />));
	chooseAvatar("Sand");
	fireEvent.click(screen.getByRole("button", { name: "Save" }));
	await waitFor(() => expect(api.updateBot).toHaveBeenCalledTimes(2));
	expect(api.updateBot.mock.calls[0]?.[0]).toEqual({ id: "bot_a", clearAvatar: true });
	expect(api.updateBot.mock.calls[1]?.[0]).toEqual({ id: "bot_a", avatarColor: "3" });
});

function overview(member: Member, onDeleted = vi.fn()) {
	return localised(
		<BotSettingsOverview
			bot={member}
			onEdit={vi.fn()}
			onSoul={vi.fn()}
			onModel={vi.fn()}
			onChannels={vi.fn()}
			onDeleted={onDeleted}
		/>,
	);
}

test("the default Bot has no delete button at all", () => {
	render(overview(bot({ isDefault: true })));
	expect(screen.getByRole("button", { name: "Basic profile" })).toHaveAccessibleDescription("Edit avatar and name");
	expect(screen.getByRole("button", { name: "Role instructions" })).toBeVisible();
	expect(screen.queryByRole("button", { name: "What it knows about you" })).toBeNull();
	expect(screen.getByRole("button", { name: "Channels" })).toBeVisible();
	expect(screen.queryByRole("button", { name: "Delete assistant" })).toBeNull();
});

test("deleting asks first and names the number of plans in the Bot's own chat", async () => {
	api.conversations = [direct];
	api.schedules = [
		{ id: "s1", conversationId: "cnv_a" },
		{ id: "s2", conversationId: "cnv_a" },
		{ id: "s3", conversationId: "cnv_other" },
	] as Schedule[];
	api.deleteBot.mockImplementation((_id: string, options?: { onSuccess?: () => void }) => options?.onSuccess?.());
	const onDeleted = vi.fn();
	render(overview(bot(), onDeleted));
	fireEvent.click(screen.getByRole("button", { name: "Delete assistant" }));
	// The confirmation is the shared dialog, not an inline card, and it names both consequences.
	const dialog = screen.getByRole("dialog", { name: /^Delete assistant “/ });
	expect(dialog).toHaveTextContent("Its 2 scheduled plans are deleted too.");
	expect(dialog).toHaveTextContent("Its chat history will no longer be shown.");
	fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
	expect(api.deleteBot).toHaveBeenCalledWith("bot_a", expect.anything());
	// The chat that went with it is named, so the frame can leave that page.
	await waitFor(() => expect(onDeleted).toHaveBeenCalledWith("cnv_a"));
});

test("a refused deletion shows the server's reason and keeps the Bot", () => {
	api.deleteBot.mockImplementation((_id: string, options?: { onError?: (error: unknown) => void }) =>
		options?.onError?.(new ApiError({ code: "default_bot_protected", status: 409, message: "protected" })),
	);
	render(overview(bot()));
	fireEvent.click(screen.getByRole("button", { name: "Delete assistant" }));
	fireEvent.click(screen.getByRole("button", { name: "Delete" }));
	expect(screen.getByRole("alert")).toHaveTextContent("The default assistant cannot be deleted.");
});

test("the list shows only Bots this account owns, the default one first", () => {
	api.contacts = [
		bot({ id: "bot_b", displayName: "Later", createdAt: "2026-11-03T00:00:00Z" }),
		bot({ id: "bot_default", displayName: "Main", isDefault: true, createdAt: "2026-11-04T00:00:00Z" }),
		bot({ id: "bot_other", displayName: "Not mine", ownerId: "someone" }),
		me,
	];
	const open = vi.fn();
	render(localised(<BotList onOpen={open} />));
	expect(screen.getByRole("heading", { name: "Other assistants" })).toBeVisible();
	const [main, later] = screen.getAllByRole("button");
	expect(main?.closest("ul")).not.toBe(later?.closest("ul"));
	expect(main).toHaveAccessibleName(/^Main\s*Main assistant$/);
	expect(later).toHaveAccessibleName(/^Later\s*AI$/);
	fireEvent.click(screen.getByRole("button", { name: /Main/ }));
	expect(open).toHaveBeenCalledWith("bot_default");
});
