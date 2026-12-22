// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import type { ConnectorDefinition, Member } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";

const world = vi.hoisted(() => ({
	definitions: [] as ConnectorDefinition[],
	macPermissions: false,
	botLoaded: true,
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
	usePerson: () => person,
	useApi: () => ({ completeOnboarding: world.completeOnboarding }),
	useDataQueryClient: () => ({ invalidateQueries: world.invalidateQueries }),
	useBot: () => (world.botLoaded ? bot : undefined),
	useUpdateBot: () => ({ mutateAsync: world.updateBot }),
	useUploadBotAvatar: () => ({ mutateAsync: vi.fn() }),
	useContactActions: () => ({ createBot: { mutateAsync: vi.fn() } }),
}));
vi.mock("../../features/me/index.ts", () => ({
	ConnectorSetup: () => <p>connector cards</p>,
	useSetupConnectors: () => ({ device: { id: "d" }, definitions: world.definitions, instances: [], loading: false }),
}));
vi.mock("../../lib/local-files.ts", () => ({ useLocalFilesAdapter: () => undefined }));
vi.mock("../../lib/mac-permissions.ts", () => ({ supportsMacPermissions: () => world.macPermissions }));
vi.mock("../../features/auth/index.ts", async (original) => ({
	...(await original<typeof import("../../features/auth/index.ts")>()),
	AuthLayout: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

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

beforeEach(() => {
	world.macPermissions = false;
	world.botLoaded = true;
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
	expect(screen.getByRole("heading", { name: "Meet your Bot" })).toBeInTheDocument();
	expect(screen.getByLabelText("Bot name")).toHaveValue("Yonder");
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

test("skipping Bot step leaves it unchanged and proceeds to connect", async () => {
	const user = userEvent.setup();
	open("/setup/bot");
	await user.click(screen.getByRole("button", { name: "Skip" }));
	await waitFor(() => expect(location()).toBe("/setup/connect"));
	expect(world.updateBot).not.toHaveBeenCalled();
});

test("device connect step shows connectors and opens the app", async () => {
	const user = userEvent.setup();
	open("/setup/connect");
	expect(screen.getByText("connector cards")).toBeInTheDocument();
	await user.click(screen.getByRole("button", { name: "Skip" }));
	await waitFor(() => expect(location()).toBe("/messages/owner-chat"));
	expect(world.completeOnboarding).toHaveBeenCalledWith(["connect"]);
});

test("where nothing can be connected the flow ends directly after the Bot step", async () => {
	world.definitions = [];
	const user = userEvent.setup();
	const view = open("/setup/bot");
	expect(screen.getByRole("button", { name: "Start chatting" })).toBeInTheDocument();
	await user.click(screen.getByRole("button", { name: "Skip" }));
	await waitFor(() => expect(location()).toBe("/messages/owner-chat"));
	view.unmount();
	open("/setup/connect");
	await waitFor(() => expect(location()).toBe("/setup/bot"));
});

test("Mac onboarding skips device connectors and finishes directly", async () => {
	world.macPermissions = true;
	const user = userEvent.setup();
	open("/setup/connect");
	await waitFor(() => expect(location()).toBe("/setup/bot"));
	await user.click(screen.getByRole("button", { name: "Skip" }));
	await waitFor(() => expect(location()).toBe("/messages/owner-chat"));
	expect(world.completeOnboarding).toHaveBeenCalledWith(["bot"]);
});

test("keeps setup open after a failed completion and retries cleanly", async () => {
	world.completeOnboarding.mockRejectedValueOnce(new Error("offline"));
	const user = userEvent.setup();
	open("/setup/connect");
	await user.click(screen.getByRole("button", { name: "Skip" }));
	expect(await screen.findByRole("alert")).toHaveTextContent("Could not finish setup");
	await user.click(screen.getByRole("button", { name: "Try again" }));
	await waitFor(() => expect(location()).toBe("/messages/owner-chat"));
	expect(world.completeOnboarding).toHaveBeenCalledTimes(2);
});
