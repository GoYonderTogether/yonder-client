import { expect, type Locator, type Page, test } from "@playwright/test";
import type { ItemDetail } from "@yonder/protocol";
import type { TaskBrowserSession } from "../apps/web/src/lib/task-browser.ts";
import { bot, conversation, isolateChat, message } from "./chat-fixture.ts";
import { skipDeviceWelcome } from "./fixtures/device-welcome.ts";
import { watchedSessions } from "./fixtures/task-links.ts";

type Box = { x: number; y: number; width: number; height: number };
type Placement = { sessionId: string; bounds: Box | null };
type ControlTransfer = { sessionId: string; userControlled: boolean };
type BrowserFixture = {
	placements: Placement[];
	transfers: ControlTransfer[];
	completeTransfer: () => void;
	recordAction: (sessionId: string) => void;
};

const userRequest = "帮我梳理产品网站的文档入口和近期发布记录。";
const localTitles = ["站点导航调研", "整理发布记录", "核对产品资料", "整理附件目录", "检查公开文档"];
const task: ItemDetail = {
	id: "cnv-work-views-check",
	source: "conversation",
	title: "整理产品资料",
	state: "running",
	botMemberId: bot.id,
	conversationId: "cnv-work-views-check",
	startedAt: "2026-11-29T00:00:00Z",
	endedAt: null,
	failureReason: null,
	result: null,
	instruction: null,
	steps: [],
	cancellable: false,
	pausable: false,
};

async function taskFixture(page: Page) {
	const session = { ...conversation, id: task.conversationId, isPrimary: false, title: task.title };
	await page.route("**/v1/items?**", (route) => route.fulfill({ json: { items: [task], nextCursor: null } }));
	await page.route("**/v1/items", (route) => route.fulfill({ json: { items: [task], nextCursor: null } }));
	await page.route(`**/v1/items/${task.id}`, (route) => route.fulfill({ json: task }));
	await page.route(`**/v1/items/${task.id}/session`, (route) => route.fulfill({ json: { conversation: session } }));
	await page.route(`**/v1/conversations/${task.conversationId}/messages**`, (route) =>
		route.fulfill({ json: { items: [], nextCursor: null, hasMore: false } }),
	);
}

async function nativeBrowserFixture(page: Page, sessions: TaskBrowserSession[], deferTransfer = false) {
	await page.addInitScript(
		({ sessions, deferTransfer }) => {
			const callbacks = new Map<number, (event: unknown) => void>();
			const eventNames = new Map<number, string>();
			const placements: Placement[] = [];
			const transfers: ControlTransfer[] = [];
			let snapshot = sessions;
			let completeTransfer: (() => void) | undefined;
			let callbackId = 0;
			let actionSequence = 0;
			let nativePreview: HTMLIFrameElement | null = null;
			const syncPreview = (bounds: Box | null) => {
				if (!bounds) {
					nativePreview?.remove();
					nativePreview = null;
					return;
				}
				if (!nativePreview) {
					// Stand-in pixels for the native child, which a Chromium test cannot display.
					nativePreview = document.createElement("iframe");
					nativePreview.title = "本机工作视图样例网页";
					nativePreview.setAttribute("sandbox", "");
					nativePreview.srcdoc = `<!doctype html><meta charset="utf-8"><style>
					body{margin:0;background:#f9fbff;color:#1d2a49;font:14px system-ui}
					main{padding:28px}h1{font-size:25px;margin:12px 0}li{padding:8px 0}
					span{background:#e8effb;color:#234479;border-radius:6px;padding:4px 8px}
					</style><main><span>资料库</span><h1>产品文档索引</h1>
					<p>整理当前站点的产品介绍、发布说明和文档目录。</p>
					<ul><li>产品简介</li><li>近期发布说明</li><li>参考文档</li></ul></main>`;
					document.body.append(nativePreview);
				}
				Object.assign(nativePreview.style, {
					position: "fixed",
					pointerEvents: "none",
					border: "0",
					zIndex: "1000",
					left: `${bounds.x}px`,
					top: `${bounds.y}px`,
					width: `${bounds.width}px`,
					height: `${bounds.height}px`,
				});
			};
			const emit = (event: string, payload: unknown) => {
				for (const [id, name] of eventNames) if (name === event) callbacks.get(id)?.({ id, event, payload });
			};
			Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" });
			Object.assign(window, {
				workViewsTest: {
					placements,
					transfers,
					completeTransfer: () => completeTransfer?.(),
					recordAction: (sessionId: string) => {
						const sequence = ++actionSequence;
						snapshot = snapshot.map((session) =>
							session.id === sessionId
								? { ...session, lastAction: { action: "click", sequence, occurredAtMs: Date.now() } }
								: session,
						);
						emit("desktop:task-browser-state", { sessions: snapshot });
					},
				},
				__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: (_event: string, id: number) => eventNames.delete(id) },
				__TAURI_INTERNALS__: {
					metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
					transformCallback: (handler: (event: unknown) => void) => {
						callbacks.set(++callbackId, handler);
						return callbackId;
					},
					unregisterCallback: (id: number) => callbacks.delete(id),
					invoke: async (command: string, args: Placement & ControlTransfer & { handler: number; event: string }) => {
						if (command === "get_desktop_refresh_token") return "isolated-chat-ui";
						if (command === "plugin:yonder-device-info|system_name") return "MacBook Pro";
						if (command === "plugin:event|listen") {
							eventNames.set(args.handler, args.event);
							return args.handler;
						}
						if (command === "task_browser_state") return { sessions: snapshot };
						if (command === "task_browser_set_control") {
							const { sessionId, userControlled } = args;
							transfers.push({ sessionId, userControlled });
							const finish = () => {
								completeTransfer = undefined;
								snapshot = snapshot.map((session) =>
									session.id === sessionId ? { ...session, userControlled, takeover: null, lastAction: null } : session,
								);
								emit("desktop:task-browser-state", { sessions: snapshot });
							};
							if (deferTransfer && userControlled) {
								completeTransfer = finish;
								snapshot = snapshot.map((session) =>
									session.id === sessionId ? { ...session, takeover: "pending" as const } : session,
								);
								emit("desktop:task-browser-state", { sessions: snapshot });
								return null;
							}
							if (deferTransfer)
								await new Promise<void>((resolve) => {
									completeTransfer = resolve;
								});
							finish();
						}
						if (command === "task_browser_present") {
							placements.push(args);
							syncPreview(args.bounds);
						}
						return null;
					},
				},
			});
		},
		{ sessions, deferTransfer },
	);
	return {
		placements: () =>
			page.evaluate(() => (window as unknown as { workViewsTest: BrowserFixture }).workViewsTest.placements),
		transfers: () =>
			page.evaluate(() => (window as unknown as { workViewsTest: BrowserFixture }).workViewsTest.transfers),
		completeTransfer: () =>
			page.evaluate(() => (window as unknown as { workViewsTest: BrowserFixture }).workViewsTest.completeTransfer()),
		recordAction: (sessionId: string) =>
			page.evaluate(
				(id) => (window as unknown as { workViewsTest: BrowserFixture }).workViewsTest.recordAction(id),
				sessionId,
			),
	};
}

function overlaps(a: Box, b: Box) {
	return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

async function expectClear(trigger: Locator, controls: Locator) {
	await expect
		.poll(async () => {
			const box = await trigger.boundingBox();
			if (!box) return false;
			const blocked = await Promise.all((await controls.all()).map(async (control) => control.boundingBox()));
			return blocked.every((control) => !control || !overlaps(box, control));
		})
		.toBe(true);
}

test("desktop work views stay in the real app shell and open the existing native session", async ({ page }, info) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await isolateChat(page, {
		items: [
			message("work-views-01", userRequest, true),
			message("work-views-02", "我先检查站点导航，再整理产品文档和发布记录。"),
		],
	});
	await taskFixture(page);
	await watchedSessions(page, task);
	const sessions = localTitles.map(
		(title, index): TaskBrowserSession => ({
			id: `qa-browser-${index}`,
			conversationId: index === 4 ? task.conversationId : conversation.id,
			botId: bot.id,
			title,
			url: `https://docs.example.test/view-${index}`,
			userControlled: index === 1,
			status: index === 2 ? "loading" : "ready",
			canGoBack: false,
			canGoForward: false,
		}),
	);
	const { placements } = await nativeBrowserFixture(page, sessions);
	await page.goto("/ai");
	await skipDeviceWelcome(page);

	const trigger = page.getByRole("button", { name: "查看运行中的工作视图" });
	const composer = page.getByRole("textbox", { name: /^(?:对|和) 界面验收/u });
	const panel = page.getByRole("region", { name: "运行中的工作视图" });
	const row = page.locator("[data-work-view-row]");
	await expect(trigger).toBeVisible();
	await expect(trigger.locator("[data-work-view-layer]")).toHaveCount(3);
	await expect(trigger).not.toHaveText(/\d/u);
	const avatar = page.locator("[data-chat-agent-avatar]");
	const beforeControls = composer.or(avatar).or(page.getByRole("button", { name: "聊天设置", exact: true }));
	await expectClear(trigger, beforeControls);
	await page.screenshot({ path: info.outputPath("work-views-desktop-stack.png"), animations: "disabled" });
	await trigger.click();
	await expect(panel).toBeVisible();
	await expect(row).toHaveCount(5);
	await page.screenshot({ path: info.outputPath("work-views-desktop-expanded.png"), animations: "disabled" });

	await panel.getByRole("button", { name: /预览站点导航调研/ }).click();
	const pane = page.getByRole("complementary", { name: "详情" });
	await expect(pane.getByRole("tab", { name: localTitles[0] })).toBeVisible();
	await expect
		.poll(async () => (await placements()).at(-1))
		.toMatchObject({
			sessionId: sessions[0].id,
			bounds: { width: expect.any(Number), height: expect.any(Number) },
		});
	await expect(
		page.frameLocator("iframe[title='本机工作视图样例网页']").getByRole("heading", { name: "产品文档索引" }),
	).toBeVisible();
	await expectClear(trigger, pane.or(page.getByText(userRequest, { exact: true })));
	await expect(page).toHaveURL(/\/ai$/);
	await expect(composer).toBeEditable();
	await page.screenshot({ path: info.outputPath("work-views-desktop-local-sidebar.png"), animations: "disabled" });

	await expect(pane.getByRole("tab")).toHaveCount(1);
	await pane.getByRole("button", { name: "关闭全部", exact: true }).click();
	await expect(pane).toBeHidden();
	await page.getByRole("button", { name: "持续关注", exact: true }).click();
	await expect(page).toHaveURL(/\/tasks$/);
	await page.getByText(task.title, { exact: true }).click();
	await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
	await expect(composer).toBeVisible();
	await expect(trigger).toBeVisible();
	await expectClear(trigger, composer.or(page.getByRole("heading", { name: task.title }).first()));
	await page.setViewportSize({ width: 620, height: 760 });
	await expect(trigger).toBeVisible();
	await expectClear(trigger, composer.or(page.getByRole("button", { name: "返回", exact: true })));
	await trigger.click();
	await expect(panel).toBeVisible();
	await expect(row).toHaveCount(5);
	const narrow = await panel.boundingBox();
	expect(narrow).not.toBeNull();
	expect(narrow?.x).toBeGreaterThanOrEqual(0);
	expect((narrow?.x ?? 0) + (narrow?.width ?? 0)).toBeLessThanOrEqual(620);
	await page.screenshot({ path: info.outputPath("work-views-desktop-task-narrow.png"), animations: "disabled" });
});

test("task browser reserves the in-page control and stops the Bot effect as soon as takeover begins", async ({
	page,
}, info) => {
	await page.setViewportSize({ width: 1320, height: 840 });
	await page.clock.install();
	await isolateChat(page, {
		items: [
			message("browser-control-01", userRequest, true),
			message("browser-control-02", "我先打开文档索引，你可以随时接管网页。"),
		],
	});
	const session: TaskBrowserSession = {
		id: "qa-browser-control",
		conversationId: conversation.id,
		botId: bot.id,
		title: "产品文档索引",
		url: "https://docs.example.test/index",
		userControlled: false,
		status: "ready",
		canGoBack: false,
		canGoForward: false,
	};
	const bridge = await nativeBrowserFixture(page, [session], true);
	await page.goto("/ai");
	await skipDeviceWelcome(page);
	await page.getByRole("button", { name: "查看运行中的工作视图" }).click();
	await page.getByRole("button", { name: "预览产品文档索引", exact: true }).click();

	const pane = page.getByRole("complementary", { name: "详情" });
	const view = pane.locator("[data-task-browser-view]");
	const control = view.locator("[data-task-browser-control]");
	const viewport = view.locator("[data-task-browser-viewport]");
	const frame = page.locator("iframe[title='本机工作视图样例网页']");
	const address = pane.getByRole("textbox");
	const animation = () => view.evaluate((node) => getComputedStyle(node, "::after").animationName);
	const expectNativeClear = async () => {
		await expect(frame).toBeVisible();
		await expectClear(control, frame);
		await expect
			.poll(async () => {
				const slot = await viewport.boundingBox();
				const current = (await bridge.placements()).at(-1);
				if (!slot || !current?.bounds || current.sessionId !== session.id) return false;
				const { x, y, width, height } = current.bounds;
				return x >= slot.x && y >= slot.y && x + width <= slot.x + slot.width && y + height <= slot.y + slot.height;
			})
			.toBe(true);
	};

	const takeOver = control.getByRole("button", { name: "暂停 Bot", exact: true });
	await expect(takeOver).toBeVisible();
	await expect(view).toHaveAttribute("data-control", "bot");
	await expect.poll(animation).toBe("none");
	await expect(address).toHaveAttribute("readonly");
	await expectNativeClear();
	const holdPageTime = async () => page.clock.pauseAt(await page.evaluate(() => Date.now() + 5_000));
	await holdPageTime();
	await bridge.recordAction(session.id);
	await expect(control.getByText("Bot 点击了页面", { exact: true })).toBeVisible();
	await expect.poll(animation).toBe("task-browser-breathe");
	await view.evaluate((node) => {
		for (const effect of node.getAnimations({ subtree: true })) {
			if (effect instanceof CSSAnimation && effect.animationName === "task-browser-breathe") {
				effect.pause();
				effect.currentTime = 1500;
			}
		}
	});
	await page.screenshot({ path: info.outputPath("browser-control-bot.png") });
	await page.clock.resume();

	await takeOver.click();
	await expect.poll(bridge.transfers).toEqual([{ sessionId: session.id, userControlled: true }]);
	await expect(view).toHaveAttribute("data-control", "taking-over");
	await expect(control.getByRole("button", { name: /^(暂停|交给) Bot$/ })).toBeDisabled();
	await expect.poll(animation).toBe("none");
	await expect(address).toHaveAttribute("readonly");
	await expectNativeClear();
	await page.screenshot({ path: info.outputPath("browser-control-taking-over.png"), animations: "disabled" });

	await bridge.completeTransfer();
	const handBack = control.getByRole("button", { name: "交给 Bot", exact: true });
	await expect(handBack).toBeVisible();
	await expect(view).toHaveAttribute("data-control", "user");
	await expect.poll(animation).toBe("none");
	await expect(address).toBeEditable();
	await expectNativeClear();
	await page.screenshot({ path: info.outputPath("browser-control-user.png"), animations: "disabled" });

	await handBack.click();
	await expect.poll(bridge.transfers).toEqual([
		{ sessionId: session.id, userControlled: true },
		{ sessionId: session.id, userControlled: false },
	]);
	await expect(view).toHaveAttribute("data-control", "returning");
	await expect(control.getByRole("button", { name: /^(暂停|交给) Bot$/ })).toBeDisabled();
	await expect.poll(animation).toBe("none");
	await page.screenshot({ path: info.outputPath("browser-control-returning.png"), animations: "disabled" });

	await bridge.completeTransfer();
	await expect(takeOver).toBeVisible();
	await expect(view).toHaveAttribute("data-control", "bot");
	await expect(address).toHaveAttribute("readonly");
	await expect.poll(animation).toBe("none");
	await expectNativeClear();
	await holdPageTime();
	await bridge.recordAction(session.id);
	await expect.poll(animation).toBe("task-browser-breathe");
	await page.clock.resume();
	await expect(page).toHaveURL(/\/ai$/);
});
