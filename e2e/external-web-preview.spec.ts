import { expect, type Page, test } from "@playwright/test";
import type { TaskBrowserSession } from "../apps/web/src/lib/task-browser.ts";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

const source = "https://example.org/report";
const redirected = "https://www.example.org/report";
type Bounds = { x: number; y: number; width: number; height: number };
type Call = {
	command: string;
	requestId?: number | string;
	bounds?: Bounds | null;
	url?: string;
	sessionId?: string;
	origin?: string;
	approved?: boolean;
	userControlled?: boolean;
	direction?: number;
	action?: "approve" | "decline" | "return";
	note?: string;
	engine?: "builtin" | "chrome" | "edge";
	browserId?: string;
	privateMode?: boolean;
	openStore?: boolean;
};
type PreviewTestBridge = {
	calls: Call[];
	emit: (event: string, payload: unknown) => void;
	updateTaskSessions: (sessions: TaskBrowserSession[]) => void;
};

async function desktopBrowserBridge(page: Page) {
	await page.addInitScript((redirected) => {
		const calls: Call[] = [];
		const callbacks = new Map<number, (event: unknown) => void>();
		const events = new Map<number, string>();
		let callbackId = 0;
		let opens = 0;
		let maximized = false;
		let sessions: TaskBrowserSession[] = [];
		const emit = (type: string, payload: unknown) => {
			for (const [id, event] of events) if (type === event) callbacks.get(id)?.({ id, event, payload });
		};
		const updateTaskSessions = (next: TaskBrowserSession[]) => {
			sessions = next;
			emit("desktop:task-browser-state", { sessions });
		};
		Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" });
		Object.assign(window, {
			externalPreviewTest: { calls, emit, updateTaskSessions },
			__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: (_event: string, id: number) => events.delete(id) },
			__TAURI_INTERNALS__: {
				metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
				transformCallback: (handler: (event: unknown) => void) => {
					callbacks.set(++callbackId, handler);
					return callbackId;
				},
				unregisterCallback: (id: number) => callbacks.delete(id),
				invoke: async (command: string, args: Omit<Call, "command"> & { handler: number; event: string }) => {
					if (command === "get_desktop_refresh_token") return "isolated-chat-ui";
					if (command === "plugin:event|listen") {
						events.set(args.handler, args.event);
						return args.handler;
					}
					if (command.startsWith("plugin:window|")) {
						calls.push({ command, ...args });
						if (command === "plugin:window|is_maximized") return maximized;
						if (command === "plugin:window|toggle_maximize") {
							maximized = !maximized;
							emit("tauri://resize", { width: innerWidth, height: innerHeight });
						}
						return null;
					}
					if (command.startsWith("task_browser_")) {
						calls.push({ command, ...args });
						if (command === "task_browser_state") return { sessions };
						if (command === "task_browser_engines") {
							return {
								selected: "builtin",
								cliStatus: "ready",
								daemonRunning: true,
								profiles: [
									{ engine: "chrome", id: "profile-1", label: "Work Chrome", version: "1", extensionVersion: "0.4.2" },
									{
										engine: "chrome",
										id: "profile-2",
										label: "Personal Chrome",
										version: "1",
										extensionVersion: "0.4.2",
									},
								],
							};
						}
						if (command === "task_browser_stop") {
							updateTaskSessions(sessions.filter((session) => session.id !== args.sessionId));
							return null;
						}
						updateTaskSessions(
							sessions.map((session) => {
								if (session.id !== args.sessionId) return session;
								if (command === "task_browser_approve_origin" && session.pendingOrigin === args.origin) {
									return { ...session, pendingOrigin: null, status: "failed" };
								}
								if (command === "task_browser_set_control") {
									return { ...session, userControlled: Boolean(args.userControlled) };
								}
								if (command === "task_browser_handoff" && session.handoff?.requestId === args.requestId) {
									return args.action === "approve"
										? { ...session, userControlled: true, handoff: { ...session.handoff, status: "user" } }
										: { ...session, userControlled: false, handoff: null };
								}
								if (command === "task_browser_navigate") return { ...session, url: args.url ?? session.url };
								return session;
							}),
						);
					}
					if (command.includes("external_preview")) {
						calls.push({ command, ...args });
						if (command === "open_external_preview" && ++opens > 1) {
							emit("desktop:external-preview-status", {
								requestId: args.requestId,
								url: opens === 2 ? redirected : args.url,
								status: "ready",
							});
						}
					}
					return null;
				},
			},
		});
	}, redirected);
	const calls = () =>
		page.evaluate(() => (window as unknown as { externalPreviewTest: PreviewTestBridge }).externalPreviewTest.calls);
	const commands = async (name: string) => (await calls()).filter((call) => call.command === name);
	return { commands };
}

test("desktop links preview in the detail pane and an unmatched file or URL drop leaves the chat intact", async ({
	page,
}, testInfo) => {
	await page.setViewportSize({ width: 1280, height: 820 });
	await isolateChat(page, { locale: "en", items: [message("message-01", `[Read report](${source})`)] });
	const { commands } = await desktopBrowserBridge(page);
	const currentBounds = async () => (await commands("set_external_preview_bounds")).at(-1)?.bounds;

	await page.goto(`/messages/${conversation.id}`);
	const link = page.getByRole("link", { name: "Read report" });
	const pane = page.getByRole("complementary", { name: "Details" });
	// A status popover leaves the reader closed until the user opens a link.
	const openStatus = async () => {
		await page.locator("[data-chat-agent-identity]").click();
	};
	const closeStatus = async () => {
		await page.keyboard.press("Escape");
		await expect(page.getByRole("dialog", { name: "Bot status" })).toHaveCount(0);
	};
	await openStatus();
	const status = page.getByRole("dialog", { name: "Bot status" });
	await expect(status.getByRole("heading", { name: "Recent activity" })).toBeVisible();
	await expect(pane).toHaveCount(0);
	await status.screenshot({ path: testInfo.outputPath("yonder-bot-status-panel.png"), animations: "disabled" });
	await closeStatus();

	await expect(page.getByRole("button", { name: "Expand details", exact: true })).toHaveCount(0);
	await link.click();
	const header = pane.locator("[data-shell-topbar]");
	await expect(header.getByRole("button")).toHaveCount(3);
	await expect(header.getByRole("button", { name: "Open webpage in a separate window" })).toBeVisible();
	await expect(header.getByRole("button", { name: "Collapse details", exact: true })).toBeVisible();
	await expect(header.getByRole("button", { name: "Close all details", exact: true })).toBeVisible();
	// The main Bot's chat is the AI tab root, so its legacy direct path lands on `/ai`.
	await expect(page).toHaveURL(/\/ai$/);
	await expect(pane.getByRole("tab", { name: "Bot status" })).toHaveCount(0);
	await expect(pane.getByRole("tab", { name: "example.org" })).toBeVisible();
	await expect.poll(() => commands("open_external_preview")).toHaveLength(1);
	await expect(pane.getByRole("status", { name: "Loading webpage…" })).toBeVisible();
	expect(await currentBounds()).toBeUndefined();
	await page.screenshot({ path: testInfo.outputPath("external-preview-loading.png"), animations: "disabled" });
	await page.evaluate(
		([open]) => {
			(window as unknown as { externalPreviewTest: PreviewTestBridge }).externalPreviewTest.emit(
				"desktop:external-preview-status",
				{ requestId: open?.requestId, url: open?.url, status: "failed" },
			);
		},
		await commands("open_external_preview"),
	);
	await expect(pane.getByText("This webpage couldn’t be loaded.")).toBeVisible();
	await expect(link).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath("external-preview-sidebar.png"), animations: "disabled" });

	await pane.getByRole("button", { name: "Try again" }).click();
	await expect.poll(currentBounds).toMatchObject({ width: expect.any(Number), height: expect.any(Number) });
	await pane.getByRole("button", { name: "Open webpage in a separate window" }).click();
	await expect
		.poll(() => commands("open_external_preview_window"))
		.toEqual([{ command: "open_external_preview_window", url: redirected }]);
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await expect(pane).toBeVisible();
	await pane.getByRole("button", { name: "More", exact: true }).click();
	const menu = pane.getByRole("menu");
	await expect(menu.getByRole("menuitem")).toHaveCount(2);
	await expect(menu.getByRole("menuitem", { name: "Use signed-in Chrome (unavailable)" })).toBeDisabled();
	await menu.getByRole("menuitem", { name: "Open in default browser" }).click();
	await expect
		.poll(() => commands("open_external_preview_in_browser"))
		.toEqual([{ command: "open_external_preview_in_browser", url: redirected }]);
	await expect(pane.getByRole("textbox", { name: "Web address" })).toHaveValue(redirected);
	await page.getByRole("button", { name: "Collapse details" }).click();
	await expect.poll(currentBounds).toBeNull();
	await page.getByRole("button", { name: "Expand details" }).click();
	await expect.poll(currentBounds).toMatchObject({ width: expect.any(Number), height: expect.any(Number) });
	// Clicking the open link again activates its tab rather than adding a second one, and the native
	// view it already holds keeps its bounds.
	await link.click();
	await expect(pane.getByRole("tab", { name: "example.org" })).toHaveCount(1);
	await expect(pane.getByRole("tab", { name: "example.org" })).toHaveAttribute("aria-selected", "true");
	const currentView = (await commands("open_external_preview")).at(-1)?.requestId;
	await expect
		.poll(async () => (await commands("set_external_preview_bounds")).at(-1))
		.toMatchObject({
			requestId: currentView,
			bounds: { width: expect.any(Number), height: expect.any(Number) },
		});

	// A modal takes precedence over the native child, which would otherwise paint above the DOM.
	await page.evaluate(() => {
		const modal = document.createElement("dialog");
		modal.dataset.externalPreviewTestModal = "";
		document.body.append(modal);
		modal.showModal();
	});
	await expect.poll(currentBounds).toBeNull();
	await page.locator("[data-external-preview-test-modal]").evaluate((modal) => modal.remove());
	await expect.poll(currentBounds).toMatchObject({ width: expect.any(Number), height: expect.any(Number) });

	const previousCloses = (await commands("close_external_preview")).length;
	await pane.getByRole("button", { name: "Close all details", exact: true }).click();
	await expect.poll(() => commands("close_external_preview")).toHaveLength(previousCloses + 1);
	await expect(pane.getByRole("tab", { name: "example.org" })).toHaveCount(0);
	await expect(pane.getByRole("region", { name: "Bot status" })).toHaveCount(0);
	const dropsCancelled = await page.evaluate(() =>
		["Files", "text/uri-list"].map((type) => {
			const transfer = new DataTransfer();
			if (type === "Files") transfer.items.add(new File(["image"], "photo.png", { type: "image/png" }));
			else transfer.setData(type, "https://example.org/photo.png");
			return !document.body.dispatchEvent(
				new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }),
			);
		}),
	);
	expect(dropsCancelled).toEqual([true, true]);
	await expect(link).toBeVisible();

	const narrow = { width: 680, height: 640 };
	await page.setViewportSize(narrow);
	const imageUrl = "https://example.net/photo.png";
	await page.evaluate((url) => {
		(window as unknown as { externalPreviewTest: PreviewTestBridge }).externalPreviewTest.emit(
			"desktop:external-url",
			url,
		);
	}, imageUrl);
	// Compact widths navigate into a single page, with a Back button instead of dock tabs.
	await expect(pane.getByRole("region", { name: "example.net" })).toBeVisible();
	await expect(pane.getByRole("textbox", { name: "Web address" })).toHaveValue(imageUrl);
	await expect.poll(async () => (await commands("open_external_preview")).at(-1)?.url).toBe(imageUrl);
	await expect
		.poll(async () => {
			const bounds = await currentBounds();
			return Boolean(bounds && bounds.x + bounds.width <= narrow.width && bounds.y + bounds.height <= narrow.height);
		})
		.toBe(true);
	await pane.getByRole("button", { name: "Back", exact: true }).click();
	await expect(link).toBeVisible();
	// The main Bot's chat is the AI tab root, so its legacy direct path lands on `/ai`.
	await expect(page).toHaveURL(/\/ai$/);
	expect(page.context().pages()).toHaveLength(1);
});

for (const dark of [false, true]) {
	test(`browser tabs connect the active page to the toolbar (${dark ? "dark" : "light"})`, async ({ page }, info) => {
		await page.setViewportSize({ width: 1440, height: 850 });
		await isolateChat(page, {
			dark,
			locale: "zh-CN",
			items: [message("message-01", `[查看报告](${source})`)],
		});
		await desktopBrowserBridge(page);
		await page.goto(`/ai/${conversation.id}`);
		// The link opens its own dock tab; no group identity is involved since a91a09a5c retired groups.
		const pane = page.locator("[data-detail-pane]");
		await expect(pane).toHaveCount(0);
		await page.getByRole("link", { name: "查看报告" }).click();
		const tabs = pane.getByRole("tablist");
		const active = tabs.getByRole("tab", { name: "example.org" });
		await expect(active).toHaveAttribute("aria-selected", "true");
		const background = (tab: typeof active) =>
			tab.evaluate((node) => getComputedStyle(node.parentElement as HTMLElement).backgroundColor);
		const header = pane.locator("[data-shell-topbar]");
		const toolbar = pane.locator("[data-side-actions]:visible");
		expect(await background(active)).toBe(await pane.evaluate((node) => getComputedStyle(node).backgroundColor));
		const headerBox = await header.boundingBox();
		const toolbarBox = await toolbar.boundingBox();
		if (!headerBox || !toolbarBox) throw new Error("Expected the browser tabs and toolbar");
		await page.screenshot({
			path: info.outputPath(`yonder-browser-tabs-${dark ? "dark" : "light"}.png`),
			clip: {
				x: headerBox.x,
				y: headerBox.y,
				width: headerBox.width,
				height: toolbarBox.y + toolbarBox.height - headerBox.y,
			},
			animations: "disabled",
		});
	});
}

test("task browser asks only in its own conversation and keeps the same local session through handoff", async ({
	page,
}, testInfo) => {
	await page.setViewportSize({ width: 1280, height: 820 });
	await isolateChat(page, { locale: "en" });
	const { commands } = await desktopBrowserBridge(page);
	await page.goto(`/ai/${conversation.id}`);
	await expect.poll(async () => (await commands("task_browser_state")).length).toBeGreaterThan(0);
	const session: TaskBrowserSession = {
		id: "native-browser-session",
		conversationId: conversation.id,
		botId: "chat-bot",
		url: null,
		title: null,
		userControlled: false,
		status: "loading",
		canGoBack: true,
		canGoForward: false,
		pendingOrigin: "https://example.org",
	};
	const setSessions = (sessions: TaskBrowserSession[]) =>
		page.evaluate((sessions) => {
			(window as unknown as { externalPreviewTest: PreviewTestBridge }).externalPreviewTest.updateTaskSessions(
				sessions,
			);
		}, sessions);
	const pane = page.getByRole("complementary", { name: "Details" });
	await setSessions([{ ...session, conversationId: "another-conversation" }]);
	await expect(pane.getByRole("tab", { name: "Task browser" })).toHaveCount(0);
	await setSessions([session]);
	await expect(pane.getByText("https://example.org", { exact: true })).toBeVisible();
	expect(await commands("task_browser_approve_origin")).toHaveLength(0);
	await page.screenshot({ path: testInfo.outputPath("task-browser-authorization.png"), animations: "disabled" });
	await page.getByRole("button", { name: "Collapse details" }).click();
	await setSessions([{ ...session }]);
	await expect(page.getByRole("button", { name: "Expand details" })).toBeVisible();
	await page.getByRole("button", { name: "Expand details" }).click();
	await pane.getByRole("button", { name: "Allow for this task" }).click();
	await expect
		.poll(() => commands("task_browser_approve_origin"))
		.toEqual([
			{ command: "task_browser_approve_origin", sessionId: session.id, origin: session.pendingOrigin, approved: true },
		]);
	await expect(pane.getByText("Site allowed for this task. Return to the conversation to continue.")).toBeVisible();
	await setSessions([{ ...session, pendingOrigin: null, status: "ready", url: "https://example.org/guide" }]);
	const address = pane.getByRole("textbox", { name: "Web address" });
	await expect(address).toHaveValue("https://example.org/guide");
	await expect(address).toHaveAttribute("readonly");
	const currentPlacement = async () => (await commands("task_browser_present")).at(-1);
	await expect.poll(currentPlacement).toMatchObject({ sessionId: session.id, bounds: { width: expect.any(Number) } });
	const cooperation = pane.getByRole("toolbar", { name: "Shared browser control" });
	await expect(cooperation).toHaveAttribute("data-mode", "ready");
	await expect(cooperation.getByText(session.id)).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath("browser-skill-cooperation.png"), animations: "disabled" });
	await cooperation.getByRole("button", { name: "Pause Bot", exact: true }).click();
	await expect(address).toBeEditable();
	await pane.getByRole("button", { name: "Go back" }).click();
	await expect
		.poll(() => commands("task_browser_history"))
		.toEqual([{ command: "task_browser_history", sessionId: session.id, direction: -1 }]);
	await address.fill("example.org/help");
	await address.press("Enter");
	await expect(address).toHaveValue("https://example.org/help");

	await page.getByRole("button", { name: "Collapse details" }).click();
	await expect.poll(currentPlacement).toMatchObject({ sessionId: session.id, bounds: null });
	expect(await commands("task_browser_set_control")).toEqual([
		{ command: "task_browser_set_control", sessionId: session.id, userControlled: true },
	]);
	await page.getByRole("button", { name: "Expand details" }).click();
	await expect.poll(currentPlacement).toMatchObject({ sessionId: session.id, bounds: { width: expect.any(Number) } });
	await expect(address).toHaveValue("https://example.org/help");
	await cooperation.getByRole("button", { name: "Resume Bot" }).click();
	await expect(address).toHaveAttribute("readonly");
	await expect
		.poll(async () => (await commands("task_browser_set_control")).at(-1))
		.toMatchObject({
			sessionId: session.id,
			userControlled: false,
		});
	await pane.getByRole("button", { name: "More", exact: true }).click();
	await page.screenshot({ path: testInfo.outputPath("task-browser-menu.png"), animations: "disabled" });
	await pane.getByRole("menuitem", { name: "Open in default browser" }).click();
	await expect
		.poll(async () => (await commands("task_browser_open_in_browser")).at(-1))
		.toEqual({
			command: "task_browser_open_in_browser",
			sessionId: session.id,
		});
	await pane.getByRole("button", { name: "Close all details", exact: true }).click();
	await page.evaluate(
		(id) => window.dispatchEvent(new CustomEvent("yonder:open-task-browser", { detail: id })),
		session.id,
	);
	await expect(address).toHaveValue("https://example.org/help");
	await expect(address).toHaveAttribute("readonly");

	const request = {
		requestId: "confirmation-step",
		reason: "Confirm the account is ready on this page.",
		status: "requested" as const,
	};
	await setSessions([
		{ ...session, pendingOrigin: null, status: "ready", url: "https://example.org/help", handoff: request },
	]);
	const help = pane.getByRole("region", { name: "Bot needs your help" });
	await expect(help.getByText(request.reason)).toBeVisible();
	await expect(cooperation).toHaveCount(0);
	await page.screenshot({ path: testInfo.outputPath("browser-skill-help.png"), animations: "disabled" });
	const drag = await help.getByRole("img", { name: "Drag to move" }).boundingBox();
	if (!drag) throw new Error("Missing help request drag handle");
	await page.mouse.move(drag.x + drag.width / 2, drag.y + drag.height / 2);
	await page.mouse.down();
	await page.mouse.move(drag.x + drag.width / 2 + 10, drag.y + drag.height / 2 - 128, { steps: 8 });
	await page.mouse.up();
	await expect(help).toHaveAttribute("data-dragged", "true");
	await expect
		.poll(async () => {
			const bounds = (await currentPlacement())?.bounds;
			const panel = await help.boundingBox();
			return bounds && panel ? bounds.y + bounds.height <= panel.y || bounds.y >= panel.y + panel.height : false;
		})
		.toBe(true);
	await page.screenshot({ path: testInfo.outputPath("browser-skill-help-dragged.png"), animations: "disabled" });
	await help.getByRole("button", { name: "Collapse request" }).click();
	await expect(help.getByText(request.reason)).toHaveCount(0);
	await help.getByRole("button", { name: "Expand request" }).click();
	await help.getByRole("button", { name: "Take over", exact: true }).click();
	await expect(address).toBeEditable();
	await help.getByRole("textbox", { name: "Optional note back to Bot" }).fill("The account is ready.");
	await page.screenshot({ path: testInfo.outputPath("browser-skill-help-held.png"), animations: "disabled" });
	await help.getByRole("button", { name: "Done, return control" }).click();
	await expect
		.poll(() => commands("task_browser_handoff"))
		.toEqual([
			{ command: "task_browser_handoff", sessionId: session.id, requestId: request.requestId, action: "approve" },
			{
				command: "task_browser_handoff",
				sessionId: session.id,
				requestId: request.requestId,
				action: "return",
				note: "The account is ready.",
			},
		]);
	await expect(cooperation).toBeVisible();

	await pane.getByRole("button", { name: "More", exact: true }).click();
	await pane.getByRole("menuitem", { name: "Use Chrome for task browsing" }).click();
	const chooser = page.getByRole("dialog", { name: "Use Chrome for task browsing" });
	await expect(chooser.getByRole("radio", { name: "Private window" })).toBeChecked();
	expect(await commands("task_browser_connect")).toHaveLength(0);
	expect(await commands("task_browser_select_engine")).toHaveLength(0);
	await chooser.getByRole("combobox", { name: "Chrome profile" }).selectOption("profile-2");
	await chooser.getByRole("radio", { name: "Regular window with this profile’s existing sign-in" }).check();
	await page.screenshot({ path: testInfo.outputPath("browser-skill-chrome-choice.png"), animations: "disabled" });
	await chooser.getByRole("button", { name: "Use Chrome for task browsing" }).click();
	await expect
		.poll(() => commands("task_browser_select_engine"))
		.toEqual([{ command: "task_browser_select_engine", engine: "chrome", browserId: "profile-2", privateMode: false }]);

	await pane.getByRole("button", { name: "More", exact: true }).click();
	await pane.getByRole("menuitem", { name: "Use Edge for task browsing" }).click();
	const edge = page.getByRole("dialog", { name: "Use Edge for task browsing" });
	await expect(edge.getByText("Open the official BrowserSkill extension in Edge.")).toBeVisible();
	expect(await commands("task_browser_connect")).toHaveLength(0);
	await edge.getByRole("button", { name: "Open the official extension store" }).click();
	await expect
		.poll(() => commands("task_browser_connect"))
		.toEqual([{ command: "task_browser_connect", engine: "edge", openStore: true }]);
	await edge.getByRole("button", { name: "Close", exact: true }).click();
	await setSessions([
		{ ...session, engine: "edge", pendingOrigin: null, status: "ready", url: "https://example.org/help" },
	]);
	await expect(pane.getByText("This session is open in Edge.")).toBeVisible();
	await expect(cooperation.getByRole("button", { name: "Pause Bot" })).toHaveCount(0);
	await expect.poll(currentPlacement).toMatchObject({ sessionId: session.id, bounds: null });

	await cooperation.getByRole("button", { name: "Stop browsing" }).click();
	await expect
		.poll(() => commands("task_browser_stop"))
		.toEqual([{ command: "task_browser_stop", sessionId: session.id }]);
	await expect(pane.getByText("This browser session is no longer available.")).toBeVisible();
});

for (const desktop of [true, false]) {
	test(`opening and closing a source shared by the Bot preserves the reading position (${desktop ? "desktop shell" : "phone web"})`, async ({
		page,
	}, info) => {
		await page.setViewportSize(desktop ? { width: 1370, height: 820 } : { width: 390, height: 844 });
		const items = Array.from({ length: 24 }, (_, index) =>
			message(`story-${index}`, `[Story ${index}](https://github.com/example/releases)\n\nRead a short update.`),
		);
		const api = await isolateChat(page, { locale: "en", items });
		const bridge = desktop ? await desktopBrowserBridge(page) : null;
		await page
			.context()
			.route("https://github.com/**", (r) => r.fulfill({ body: "Isolated page", contentType: "text/plain" }));
		await page.goto("/ai");
		const anchor = page.getByRole("link", { name: "Story 8", exact: true });
		await anchor.evaluate((el) => el.scrollIntoView({ block: "center" }));
		const position = () => anchor.evaluate((el) => el.getBoundingClientRect().top);
		const y = await position();
		if (bridge) {
			await anchor.click();
			await expect(page.getByRole("dialog")).toHaveCount(0);
			const pane = page.getByRole("complementary", { name: "Details" });
			await expect.poll(() => bridge.commands("open_external_preview")).toHaveLength(1);
			await page.screenshot({ path: info.outputPath("reader.png"), animations: "disabled" });
			await pane.getByRole("button", { name: "Close all details", exact: true }).click();
			await expect.poll(() => bridge.commands("close_external_preview")).toHaveLength(1);
		} else {
			const popup = page.waitForEvent("popup");
			await anchor.click();
			const tab = await popup;
			await expect(tab.getByText("Isolated page")).toBeVisible();
			await tab.close();
		}
		await expect(page).toHaveURL(/\/ai$/);
		await expect.poll(position).toBeCloseTo(y, 0);
		expect(api.sent).toHaveLength(0);
	});
}

test("Windows caption leaves search and the photo viewer usable at the minimum desktop width and in wide windows", async ({
	page,
}) => {
	const { commands } = await desktopBrowserBridge(page);
	const photo = { kind: "image" as const, id: "diagram", mimeType: "image/svg+xml", name: "diagram.svg", size: 120 };
	await isolateChat(page, { locale: "en", items: [{ ...message("message-05", null, true), attachments: [photo] }] });
	await page.route("**/v1/attachments/diagram/content", (route) =>
		route.fulfill({
			contentType: photo.mimeType,
			body: '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect width="240" height="160" fill="teal"/></svg>',
		}),
	);
	await page.goto("/ai");
	const caption = page.locator("[data-window-controls]");
	await expect(caption.getByRole("button")).toHaveCount(3);
	await expect.poll(() => commands("plugin:window|set_decorations")).toMatchObject([{ value: false, label: "main" }]);
	const close = caption.getByRole("button", { name: "Close", exact: true });
	for (const width of [1180, 640, 480, 360]) {
		await page.setViewportSize({ width, height: 760 });
		const search = page.getByRole("button", { name: "Find in conversation" });
		await expect(search).toBeVisible();
		const clear = async (target: typeof close) => {
			const button = await target.boundingBox();
			if (!button) throw new Error("No button");
			expect(button.y >= 32 || button.x + button.width <= width - 138).toBe(true);
		};
		await clear(search);
		await search.click({ trial: true });
		await page.getByRole("button", { name: "Open diagram.svg", exact: true }).click();
		const exit = page.locator(".photo-viewer .attachment-reader-header button").last();
		await expect(exit).toBeVisible();
		await clear(exit);
		await close.hover();
		await expect(close).toHaveCSS("background-color", "rgb(232, 17, 35)");
		await exit.click();
		await expect(page.locator(".photo-viewer")).toHaveCount(0);
	}
	await caption.getByRole("button", { name: "Minimize" }).click();
	await caption.getByRole("button", { name: "Maximize" }).click();
	await caption.getByRole("button", { name: "Restore" }).click();
	await expect(caption.getByRole("button", { name: "Maximize" })).toBeVisible();
	await close.click();
	expect(await commands("plugin:window|minimize")).toHaveLength(1);
	expect(await commands("plugin:window|toggle_maximize")).toHaveLength(2);
	expect(await commands("plugin:window|close")).toHaveLength(1);
});
