import { createDefaultStorage } from "@yonder/ui-data";
import { createRoot } from "react-dom/client";
import { apiBaseUrl } from "../lib/config.ts";
import { isTauri } from "../lib/keychain.ts";
import { NativeAvatar } from "./avatar.tsx";
import { installTransport, NativeAccessError } from "./native.ts";
import { Locked, Panel } from "./panel.tsx";
import {
	type Action,
	activeSession,
	generationKey,
	prepareSession,
	request,
	type State,
	supported,
} from "./session.ts";
import "../index.css";

// Separate React roots let a failed check tear down the entire product (including portals).
export function mountController(root: HTMLElement) {
	const host = document.createElement("div");
	document.body.append(host);
	const view = createRoot(host);
	const preferences = createDefaultStorage();
	const zh = preferences.get("locale") !== "en";
	document.documentElement.lang = zh ? "zh-CN" : "en";
	if (!supported()) {
		view.render(<Locked error={zh ? "请在独立内测站点打开此页面。" : "Open the isolated test site to continue."} />);
		return;
	}

	if (!preferences.get("locale")) preferences.set("locale", "zh-CN");
	const transport = isTauri() ? installTransport(apiBaseUrl(), refresh) : undefined;
	let reconnect = false;
	let generation: string | undefined;
	let unmount: (() => void) | undefined;
	let timer: number | undefined;
	let revision = 0;
	let pending: Promise<State | null> | undefined;

	function stopApp() {
		unmount?.();
		transport?.stop();
		unmount = undefined;
		delete activeSession.refresh;
	}

	function run(action: Action, password?: string) {
		clearTimeout(timer);
		const current = ++revision;
		const result = check(action, current, password);
		pending = result;
		void result.finally(() => {
			if (current !== revision) return;
			pending = undefined;
			if (unmount) timer = window.setTimeout(refresh, 5000);
		});
		return result;
	}

	function refresh() {
		return pending ?? run("state");
	}

	async function check(action: Action, current: number, password?: string) {
		try {
			if (action === "logout" || action === "reset") {
				stopApp();
				view.render(null);
			}
			const state = await request(action, password, generation);
			if (current !== revision) return null;
			if (!state) {
				stopApp();
				await prepareSession(null);
				if (generation) {
					location.replace("/sign-in");
					return null;
				}
				view.render(
					<Locked
						key={current}
						login={(value) => void run("login", value)}
						{...(action === "login" ? { error: zh ? "管理员密码错误。" : "Incorrect administrator password." } : {})}
					/>,
				);
				return null;
			}
			if ((generation && state.generation !== generation) || action === "reset") {
				stopApp();
				await prepareSession(state);
				location.replace("/sign-in");
				return null;
			}
			transport?.update(state);
			if (!unmount) {
				await prepareSession(state);
				generation = state.generation;
				if (location.pathname === "/") history.replaceState(null, "", "/ai");
				const { mountApp } = await import("../app/mount-app.tsx");
				if (current !== revision) return null;
				activeSession.refresh = refresh;
				unmount = mountApp(root, transport ? NativeAvatar : undefined);
			}
			view.render(
				<Panel
					key={state.task?.id}
					task={state.task}
					reset={() => void run("reset")}
					logout={() => void run("logout")}
				/>,
			);
			return state;
		} catch (error) {
			if (current !== revision) return null;
			stopApp();
			reconnect = !!transport && action === "state";
			view.render(
				<Locked
					error={
						error instanceof NativeAccessError
							? error.label(zh)
							: zh
								? "无法确认内测状态，请重试。"
								: "Unable to verify test access."
					}
					retry={() => (action === "logout" ? void run("logout") : location.reload())}
				/>,
			);
			return null;
		}
	}

	function resume() {
		if (reconnect && !document.hidden && navigator.onLine) location.reload();
		else if (unmount && !document.hidden) void refresh();
	}
	window.addEventListener("focus", resume);
	if (transport) window.addEventListener("online", resume);
	document.addEventListener("visibilitychange", resume);
	window.addEventListener("storage", (event) => {
		if (unmount && event.key === generationKey && event.newValue !== generation) void run("state");
	});
	void refresh();
}
