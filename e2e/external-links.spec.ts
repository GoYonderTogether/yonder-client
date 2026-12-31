import { expect, type Page, test } from "@playwright/test";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

const source = "https://example.org/report";
type Call = { command: string; url?: string };
type LinkBridge = { calls: Call[] };
async function desktopBrowserBridge(page: Page) {
	await page.addInitScript(() => {
		const calls: Call[] = [];
		const callbacks = new Map<number, (event: unknown) => void>();
		const events = new Map<number, string>();
		let callbackId = 0;
		let maximized = false;
		const emit = (type: string, payload: unknown) => {
			for (const [id, event] of events) if (type === event) callbacks.get(id)?.({ id, event, payload });
		};
		Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" });
		Object.assign(window, {
			linkBridge: { calls },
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
					if (command === "open_external_link") calls.push({ command, url: args.url });
					return null;
				},
			},
		});
	});
	const calls = () => page.evaluate(() => (window as unknown as { linkBridge: LinkBridge }).linkBridge.calls);
	const commands = async (name: string) => (await calls()).filter((call) => call.command === name);
	return { commands };
}

test("desktop links open in the system browser and an unmatched file or URL drop leaves the chat intact", async ({
	page,
}, testInfo) => {
	await page.setViewportSize({ width: 1280, height: 820 });
	await isolateChat(page, { locale: "en", items: [message("message-01", `[Read report](${source})`)] });
	const { commands } = await desktopBrowserBridge(page);

	await page.goto(`/messages/${conversation.id}`);
	const link = page.getByRole("link", { name: "Read report" });
	const pane = page.getByRole("complementary", { name: "Details" });
	// A status popover leaves the reader closed until the user opens a link.
	const openStatus = async () => {
		await page.locator("[data-chat-agent-identity]").click();
	};
	const closeStatus = async () => {
		await page.keyboard.press("Escape");
		await expect(page.getByRole("dialog", { name: "Assistant status" })).toHaveCount(0);
	};
	await openStatus();
	const status = page.getByRole("dialog", { name: "Assistant status" });
	await expect(status.getByRole("heading", { name: "Recent activity" })).toBeVisible();
	await expect(pane).toHaveCount(0);
	await status.screenshot({ path: testInfo.outputPath("yonder-bot-status-panel.png"), animations: "disabled" });
	await closeStatus();

	await expect(page.getByRole("button", { name: "Expand details", exact: true })).toHaveCount(0);
	await link.click();
	await expect.poll(() => commands("open_external_link")).toEqual([{ command: "open_external_link", url: source }]);
	await expect(pane).toHaveCount(0);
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
});

test("Windows reserves one full caption row above the rail, search and photo viewer at every width", async ({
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
		await expect(caption).toHaveCSS("width", `${width}px`);
		await expect(caption).toHaveCSS("height", "32px");
		const drag = caption.locator("[data-tauri-drag-region]");
		await expect(drag).toHaveText("Yonder");
		await expect(drag).toHaveCSS("width", `${width - 3 * 46}px`);
		await expect(page.locator("[data-window-layout] nav > header[data-tauri-drag-region]")).toHaveCount(0);
		const search = page.getByRole("button", { name: "Find in conversation" });
		await expect(search).toBeVisible();
		const clear = async (target: typeof close) => {
			const button = await target.boundingBox();
			if (!button) throw new Error("No button");
			expect(button.y).toBeGreaterThanOrEqual(32);
			expect(button.x + button.width).toBeGreaterThan(width - 138);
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
