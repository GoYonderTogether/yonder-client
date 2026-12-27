// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import type { ConnectorDefinition, Member } from "@yonder/protocol";
import { useSessionStore } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const world = vi.hoisted(() => ({
	definitions: [] as ConnectorDefinition[],
	apple: false,
	skipWelcome: false,
	loading: false,
	unavailable: false,
	personId: "me",
	installation: "phone",
	storage: new Map<string, string>(),

	botLoaded: true,
	botName: "Yonder",
	uploadAvatar: vi.fn(),
	updateBot: vi.fn(),
	completeOnboarding: vi.fn(),
	invalidateQueries: vi.fn(),
}));

const person: Member = {
	id: "me",
	kind: "person",
	handle: "p_one",
	displayName: "p_one",
	avatarUrl: null,
	bio: null,
	ownerId: null,
	isDefault: false,
	createdAt: "2026-11-17T00:00:00Z",
	version: 1,
};
const bot: Member = {
	...person,
	id: "bot",
	kind: "bot",
	handle: "b_one",
	displayName: "Yonder",
	ownerId: "me",
	isDefault: true,
};

vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useLocalePreference: () => ({ locale: "en", setLocale: vi.fn() }),
	usePerson: () => ({ ...person, id: world.personId }),
	useMe: () => ({ data: { member: { ...person, id: world.personId } } }),
	useData: () => ({
		storage: {
			get: (key: string) => (key === "installation-id" ? world.installation : world.storage.get(key)),
			set: (key: string, value: string) => world.storage.set(key, value),
		},
	}),
	useApi: () => ({ completeOnboarding: world.completeOnboarding }),
	useDataQueryClient: () => ({ invalidateQueries: world.invalidateQueries }),
	useBot: () => (world.botLoaded ? { ...bot, displayName: world.botName } : undefined),
	useUpdateBot: () => ({ mutateAsync: world.updateBot }),
	useUploadBotAvatar: () => ({ mutateAsync: world.uploadAvatar }),
	useContactActions: () => ({ createBot: { mutateAsync: vi.fn() } }),
}));
vi.mock("../../features/me/index.ts", () => ({
	ConnectorSetup: () => <p>connector cards</p>,
	useSetupConnectors: () => ({
		device: { id: "d" },
		definitions: world.definitions,
		instances: [],
		loading: world.loading,
		unavailable: world.unavailable,
		skipWelcome: world.skipWelcome,
	}),
}));
vi.mock("../../lib/local-files.ts", () => ({
	appleResourcesSupported: () => world.apple,
	useLocalFilesSetup: () => ({ localFiles: world.apple && world.definitions.length ? {} : undefined, loading: false }),
}));

vi.mock("../../lib/keychain.ts", () => ({ isTauri: () => world.apple }));
vi.mock("../../app/local-confirm-overlay.tsx", () => ({ LocalConfirmOverlay: () => null }));
vi.mock("../../app/tray/main-actions.tsx", () => ({ TrayMainActions: () => null }));
vi.mock("../../dev/dev-auto-login.tsx", () => ({ DevAutoLogin: () => null }));
vi.mock("../../dev/panel/index.tsx", () => ({ default: () => null }));
vi.mock("../../app/lazy-tabs.ts", () => ({ preloadFrameView: vi.fn() }));
vi.mock("../../app/app-frame.tsx", () => ({ AppFrame: () => <p>main frame</p> }));

import { AppRoutes } from "../../app/router.tsx";
import { DeviceWelcomeGate } from "./device-welcome.tsx";
import { SetupPage } from "./setup-page.tsx";

function Where() {
	return <output data-testid="where">{useLocation().pathname}</output>;
}

function open(path: string) {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<MemoryRouter initialEntries={[path]}>
				<Routes>
					<Route path="/setup/:step" element={<SetupPage />} />
					<Route path="*" element={<Where />} />
				</Routes>
				<Where />
			</MemoryRouter>
		</I18nextProvider>,
	);
}

const location = () => screen.getAllByTestId("where").at(-1)?.textContent;

afterEach(() => vi.unstubAllGlobals());

beforeEach(() => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	world.apple = false;
	world.skipWelcome = false;
	world.loading = false;
	world.unavailable = false;
	world.personId = "me";
	world.installation = "phone";
	world.storage.clear();
	world.botLoaded = true;
	world.botName = bot.displayName;
	world.uploadAvatar.mockReset().mockResolvedValue(bot);
	world.definitions = [{ id: "local-files", kind: "device", name: "x", description: "x", platforms: ["macos"] }];
	world.updateBot.mockReset().mockResolvedValue(bot);
	world.completeOnboarding.mockReset().mockResolvedValue({ conversationId: "owner-chat" });
});

test("unknown or legacy /setup/you steps start directly at /setup/bot", async () => {
	open("/setup/you");
	await waitFor(() => expect(location()).toBe("/setup/bot"));
});

test("renders immediately even while /v1/me bot data is still loading", async () => {
	world.botLoaded = false;
	open("/setup/bot");
	expect(screen.getByRole("heading", { name: "Hi, I’m Yonder." })).toBeInTheDocument();
	expect(screen.queryByLabelText("Bot name")).not.toBeInTheDocument();
});

test("avatar sheet stays closed until the user clicks the avatar and supports preset selection", async () => {
	const user = userEvent.setup();
	open("/setup/bot");
	const avatarButton = screen.getByRole("button", { name: "Change Bot avatar" });
	expect(avatarButton).toHaveAttribute("aria-expanded", "false");
	expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	await user.click(avatarButton);
	expect(screen.getByRole("dialog", { name: "Change Bot avatar" })).toBeInTheDocument();
	const colorButtons = screen.getAllByRole("button", { pressed: false });
	expect(colorButtons.length).toBeGreaterThanOrEqual(6);
	await user.keyboard("{Escape}");
	expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("accepting the default Bot leaves it unchanged and proceeds to connect", async () => {
	const user = userEvent.setup();
	open("/setup/bot");
	await user.click(screen.getByRole("button", { name: "Continue" }));
	await waitFor(() => expect(location()).toBe("/setup/connect"));
	expect(world.updateBot).not.toHaveBeenCalled();
});

test("discarding name and avatar edits restores the moving portrait without saving", async () => {
	const user = userEvent.setup();
	open("/setup/bot");
	const avatar = screen.getByRole("button", { name: "Change Bot avatar" });
	const idle = () => avatar.querySelector('[data-bot-action="idle"]');
	expect(idle()).toBeInTheDocument();
	await user.click(avatar);
	await user.click(screen.getByRole("button", { name: "Blue" }));
	await user.click(screen.getByRole("button", { name: "Done" }));
	expect(idle()).toBeNull();
	await user.click(screen.getByRole("button", { name: "Hi, I’m Yonder." }));
	expect(screen.getByLabelText("Bot name")).toHaveFocus();
	await user.click(screen.getByRole("button", { name: "Discard unsaved changes" }));
	expect(idle()).toBeInTheDocument();
	expect(screen.queryByLabelText("Bot name")).not.toBeInTheDocument();
	expect(world.updateBot).not.toHaveBeenCalled();
});

test("waits for a single save before advancing to connections", async () => {
	const user = userEvent.setup();
	let finish!: (value: Member) => void;
	world.updateBot.mockReturnValueOnce(
		new Promise<Member>((resolve) => {
			finish = resolve;
		}),
	);
	open("/setup/bot");
	await user.click(screen.getByRole("button", { name: "Change Bot avatar" }));
	await user.click(screen.getByRole("button", { name: "Blue" }));
	await user.click(screen.getByRole("button", { name: "Done" }));
	const next = screen.getByRole("button", { name: "Continue" });
	await user.dblClick(next);
	expect(next).toBeDisabled();
	expect(location()).toBe("/setup/bot");
	expect(world.updateBot).toHaveBeenCalledExactlyOnceWith({ id: "bot", avatarColor: "1" });
	await act(async () => finish(bot));
	await waitFor(() => expect(location()).toBe("/setup/connect"));
});

test("failed edits stay visible and retrying completion does not replay the profile save", async () => {
	world.definitions = [];
	world.updateBot.mockRejectedValueOnce(new Error("offline"));
	world.completeOnboarding.mockRejectedValueOnce(new Error("offline"));
	const user = userEvent.setup();
	open("/setup/bot");
	await user.click(screen.getByRole("button", { name: "Hi, I’m Yonder." }));
	const input = screen.getByLabelText("Bot name");
	await user.clear(input);
	await user.type(input, " Echo ");
	await user.click(screen.getByRole("button", { name: "Start chatting" }));
	expect(await screen.findByRole("alert")).toHaveTextContent("Could not save");
	expect(input).toHaveValue(" Echo ");
	expect(world.updateBot).toHaveBeenCalledExactlyOnceWith({ id: "bot", displayName: "Echo" });
	expect(world.completeOnboarding).not.toHaveBeenCalled();
	await user.click(screen.getByRole("button", { name: "Start chatting" }));
	expect(await screen.findByRole("alert")).toHaveTextContent("Could not finish setup");
	await user.click(screen.getByRole("button", { name: "Try again" }));
	await waitFor(() => expect(location()).toBe("/messages/owner-chat"));
	expect(world.updateBot).toHaveBeenCalledTimes(2);
	expect(world.completeOnboarding).toHaveBeenCalledTimes(2);
});

test("a saved name survives an upload failure and only the file needs retrying", async () => {
	vi.stubGlobal(
		"URL",
		class extends URL {
			static createObjectURL() {
				return "blob:preview";
			}
			static revokeObjectURL() {}
		},
	);
	world.updateBot.mockImplementationOnce(async ({ displayName }) => {
		world.botName = displayName;
		return { ...bot, displayName };
	});
	world.uploadAvatar.mockRejectedValueOnce(new Error("offline"));
	const user = userEvent.setup();
	open("/setup/bot");
	await user.click(screen.getByRole("button", { name: "Hi, I’m Yonder." }));
	await user.keyboard("Echo");
	await user.click(screen.getByRole("button", { name: "Change Bot avatar" }));
	const file = new File(["test"], "portrait.png", { type: "image/png" });
	await user.upload(screen.getByLabelText("Bot picture"), file);
	await user.click(screen.getByRole("button", { name: "Done" }));
	await user.click(screen.getByRole("button", { name: "Continue" }));
	expect(await screen.findByRole("alert")).toHaveTextContent("Name saved. Could not upload the picture.");
	expect(location()).toBe("/setup/bot");
	await user.click(screen.getByRole("button", { name: "Continue" }));
	await waitFor(() => expect(location()).toBe("/setup/connect"));
	expect(world.updateBot).toHaveBeenCalledExactlyOnceWith({ id: "bot", displayName: "Echo" });
	expect(world.uploadAvatar).toHaveBeenCalledTimes(2);
	expect(world.uploadAvatar).toHaveBeenLastCalledWith({ id: "bot", file });
});

test("device setup keeps the language switch and omits the back button", () => {
	open("/setup/connect");
	expect(screen.getByRole("button", { name: "中文" })).toBeVisible();
	expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
	expect(world.completeOnboarding).not.toHaveBeenCalled();
});

test("device connect step shows connectors and opens the app", async () => {
	const user = userEvent.setup();
	open("/setup/connect");
	expect(screen.getByText("connector cards")).toBeInTheDocument();
	await user.click(screen.getByRole("button", { name: "Start chatting" }));
	await waitFor(() => expect(location()).toBe("/messages/owner-chat"));
	expect(world.completeOnboarding).toHaveBeenCalledWith(["connect"]);
});

test("where nothing can be connected the flow ends directly after the Bot step", async () => {
	world.definitions = [];
	const user = userEvent.setup();
	const view = open("/setup/bot");
	expect(screen.queryByRole("button", { name: "Discard unsaved changes" })).not.toBeInTheDocument();
	await user.click(screen.getByRole("button", { name: "Start chatting" }));
	expect(world.completeOnboarding).toHaveBeenCalledExactlyOnceWith([]);
	expect(world.updateBot).not.toHaveBeenCalled();
	await waitFor(() => expect(location()).toBe("/messages/owner-chat"));
	view.unmount();
	open("/setup/connect");
	await waitFor(() => expect(location()).toBe("/setup/bot"));
});

test("Mac onboarding can use defaults without granting access", async () => {
	const user = userEvent.setup();
	open("/setup/bot");
	await user.click(screen.getByRole("button", { name: "Continue" }));
	expect(await screen.findByRole("heading", { name: "Let Yonder get to know you better" })).toBeVisible();
	await user.click(screen.getByRole("button", { name: "Start chatting" }));
	await waitFor(() => expect(location()).toBe("/messages/owner-chat"));
	expect(world.completeOnboarding).toHaveBeenCalledExactlyOnceWith(["connect"]);
});

test("keeps setup open after a failed completion and retries cleanly", async () => {
	world.completeOnboarding.mockRejectedValueOnce(new Error("offline"));
	const user = userEvent.setup();
	open("/setup/connect");
	await user.click(screen.getByRole("button", { name: "Start chatting" }));
	expect(await screen.findByRole("alert")).toHaveTextContent("Could not finish setup");
	await user.click(screen.getByRole("button", { name: "Try again" }));
	await waitFor(() => expect(location()).toBe("/messages/owner-chat"));
	expect(world.completeOnboarding).toHaveBeenCalledTimes(2);
});

function home(path = "/ai", locale: "en" | "zh-CN" = "en") {
	return (
		<I18nextProvider i18n={createI18n(locale)}>
			<MemoryRouter initialEntries={[path]}>
				<DeviceWelcomeGate>
					<p>conversation</p>
				</DeviceWelcomeGate>
			</MemoryRouter>
		</I18nextProvider>
	);
}

test.each([
	["iPhone", "让 Yonder 也能在 iPhone 上帮你"],
	["Macintosh", "让 Yonder 在这台 Mac 上也能帮你"],
])("returning user sees the %s welcome", async (agent, title) => {
	world.apple = true;
	const ua = vi.spyOn(navigator, "userAgent", "get").mockReturnValue(agent);
	try {
		render(home("/ai", "zh-CN"));
		expect(await screen.findByRole("heading", { name: title })).toBeVisible();
		expect(screen.getByText("只访问你允许的内容，随时可在「连接应用」中断开。")).toBeVisible();
		await userEvent.setup().click(screen.getByRole("button", { name: "继续" }));
		expect(screen.getByText("conversation")).toBeVisible();
	} finally {
		ua.mockRestore();
	}
});

test("native home offers setup once per person and installation without reopening account onboarding", async () => {
	world.apple = true;
	const user = userEvent.setup();
	const first = render(home());
	await user.click(await screen.findByRole("button", { name: "Continue" }));
	expect(screen.getByText("conversation")).toBeVisible();
	first.unmount();
	const restore = render(home());
	expect(screen.getByText("conversation")).toBeVisible();
	world.installation = "mac";
	restore.rerender(home());
	expect(await screen.findByText("connector cards")).toBeVisible();
	await user.click(screen.getByRole("button", { name: "Continue" }));
	world.personId = "other";
	restore.rerender(home());
	expect(await screen.findByText("connector cards")).toBeVisible();
	world.personId = "me";
	restore.rerender(home());
	expect(screen.getByText("conversation")).toBeVisible();
	expect(world.completeOnboarding).not.toHaveBeenCalled();
});

test("account setup includes Apple connectors even before device registration resolves", async () => {
	world.apple = true;
	world.definitions = [];
	const user = userEvent.setup();
	const view = open("/setup/bot");
	await user.click(screen.getByRole("button", { name: "Continue" }));
	expect(location()).toBe("/setup/connect");
	expect(screen.queryByText("connector cards")).not.toBeInTheDocument();
	await user.click(screen.getByRole("button", { name: "Start chatting" }));
	await waitFor(() => expect(location()).toBe("/messages/owner-chat"));
	view.unmount();
	render(home());
	expect(screen.getByText("conversation")).toBeVisible();
});

test("switching account while the Apple adapter loads leaves the previous welcome pending", async () => {
	world.apple = true;
	const definitions = world.definitions;
	world.definitions = [];
	world.loading = true;
	const view = render(home());
	const previous = await screen.findByRole("status");
	world.personId = "other";
	view.rerender(home());
	expect(previous).not.toBeInTheDocument();
	world.definitions = definitions;
	world.loading = false;
	view.rerender(home());
	expect(await screen.findByText("connector cards")).toBeVisible();
	expect(world.storage.size).toBe(0);
	await userEvent.setup().click(screen.getByRole("button", { name: "Continue" }));
	world.personId = "me";
	view.rerender(home());
	expect(await screen.findByText("connector cards")).toBeVisible();
	expect(world.storage.size).toBe(1);
});

test.each(["/ai?open=deep-link", "/messages/c", "/me/connectors"])("native entry preserves %s", (path) => {
	world.apple = true;
	render(home(path));
	expect(screen.getByText("conversation")).toBeVisible();
	expect(world.storage.size).toBe(0);
});

test("browser home never asks for native setup", () => {
	render(home());
	expect(screen.getByText("conversation")).toBeVisible();
});

test.each(["/", "/sign-in?next=/", "/ai"])(
	"restored native session at %s reaches device setup then home",
	async (path) => {
		world.apple = true;
		useSessionStore.setState({ booting: false, status: "signed-in" });
		try {
			const user = userEvent.setup();
			render(
				<I18nextProvider i18n={createI18n("en")}>
					<MemoryRouter initialEntries={[path]}>
						<AppRoutes />
					</MemoryRouter>
				</I18nextProvider>,
			);
			await user.click(await screen.findByRole("button", { name: "Continue" }, { timeout: 3500 }));
			expect(await screen.findByText("main frame")).toBeVisible();
			expect(world.completeOnboarding).not.toHaveBeenCalled();
		} finally {
			useSessionStore.setState({ booting: true, status: "unknown" });
		}
	},
);

test("returning home waits for grants and bypasses setup without marking another installation done", async () => {
	world.apple = true;
	world.loading = true;
	const view = render(home());
	expect(await screen.findByRole("status")).toBeVisible();
	expect(screen.queryByText("connector cards")).toBeNull();
	world.loading = false;
	world.skipWelcome = true;
	view.rerender(home());
	expect(await screen.findByText("conversation")).toBeVisible();
	expect(world.storage.size).toBe(0);
	expect(world.completeOnboarding).not.toHaveBeenCalled();
	world.installation = "other";
	world.skipWelcome = false;
	view.rerender(home());
	expect(await screen.findByText("connector cards")).toBeVisible();
	world.skipWelcome = true;
	view.rerender(home());
	expect(screen.getByText("connector cards")).toBeVisible();
});

test("Bot setup can finish directly after the connector check, while explicit connect still works", async () => {
	world.apple = true;
	world.loading = true;
	const view = open("/setup/bot");
	expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
	expect(screen.getByRole("button", { name: "Hi, I’m Yonder." })).toBeEnabled();
	world.loading = false;
	world.skipWelcome = true;
	view.unmount();
	const checked = open("/setup/bot");
	await userEvent.setup().click(screen.getByRole("button", { name: "Start chatting" }));
	await waitFor(() => expect(location()).toBe("/messages/owner-chat"));
	expect(world.completeOnboarding).toHaveBeenCalledExactlyOnceWith([]);
	checked.unmount();
	open("/setup/connect");
	expect(screen.getByText("connector cards")).toBeVisible();
});

test("an unavailable device snapshot bypasses welcome for this visit only", async () => {
	world.apple = true;
	world.unavailable = true;
	const view = render(home());
	expect(await screen.findByText("conversation")).toBeVisible();
	expect(world.storage.size).toBe(0);
	view.unmount();
	world.unavailable = false;
	render(home());
	expect(await screen.findByText("connector cards")).toBeVisible();
});

test.each([true, false])("account setup bypasses a stalled device check (Apple: %s)", async (apple) => {
	world.apple = apple;
	world.loading = true;
	vi.useFakeTimers();
	try {
		open("/setup/bot");
		expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
		await act(() => vi.advanceTimersByTimeAsync(3000));
		await act(async () => screen.getByRole("button", { name: "Start chatting" }).click());
		expect(location()).toBe("/messages/owner-chat");
		expect(world.completeOnboarding).toHaveBeenCalledExactlyOnceWith([]);
	} finally {
		vi.useRealTimers();
	}
});

test("a stalled device check releases the home screen without recording completion", async () => {
	world.apple = true;
	world.loading = true;
	vi.useFakeTimers();
	try {
		await act(async () => {
			render(home());
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(3000);
		});
		expect(screen.getByText("conversation")).toBeVisible();
		expect(world.storage.size).toBe(0);
	} finally {
		vi.useRealTimers();
	}
});

test("a missing native session does not leave returning users on an endless connector spinner", async () => {
	world.apple = true;
	world.definitions = [];
	render(home());
	expect(await screen.findByText("conversation")).toBeVisible();
	expect(world.storage.size).toBe(0);
});
