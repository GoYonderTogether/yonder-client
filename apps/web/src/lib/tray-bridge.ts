import { isDesktopShell } from "./platform.ts";

function currentWebviewLabel(): string | null {
	const internals = (globalThis as { __TAURI_INTERNALS__?: { metadata?: { currentWebview?: { label?: string } } } })
		.__TAURI_INTERNALS__;
	return internals?.metadata?.currentWebview?.label ?? null;
}

export type TrayAction =
	| "open-main"
	| "settings"
	| "check-updates"
	| "recording-start"
	| "recording-pause"
	| "recording-resume"
	| "recording-stop"
	| "quit"
	| "dismiss";
/** Actions the panel forwards to the main window instead of handling in the shell (FLOATING-LAYER 7.3). */
export type TrayMainAction = Extract<
	TrayAction,
	"settings" | "check-updates" | "recording-start" | "recording-pause" | "recording-resume" | "recording-stop"
>;
export type TrayActivity = {
	botId: string;
	botName: string;
	botAvatarUrl?: string | null;
	entries: { id: string; conversationTitle: string; activity: string }[];
}[];

/**
 * What the panel's recording card shows. `active:false` is published too, so the card can offer
 * 「开始录音」; `null` means the window has no signed-in owner and the card is not drawn.
 */
export type TrayRecording = {
	active: boolean;
	paused: boolean;
	elapsedMs: number;
	/** The recorder can start now: ready, supported, no active or interrupted recording, a main Bot chat. */
	canStart?: boolean;
	/** The recorder supports pausing. */
	canPause?: boolean;
};
export type TraySnapshot = { groups: TrayActivity; unattributed: boolean; recording?: TrayRecording | null };

export function isTrayPanel() {
	return (
		isDesktopShell() &&
		new URLSearchParams(location.search).get("tray-panel") === "1" &&
		currentWebviewLabel() === "tray-panel"
	);
}

async function publishTrayActivity(activity: TraySnapshot) {
	const { invoke } = await import("@tauri-apps/api/core");
	await invoke("tray_publish_activity", { activity });
}

// The most recent recording state, merged into every publish so a connector-work update does not
// drop the menu-bar title. `null` means no recording.
let recordingState: TrayRecording | null = null;

/**
 * Report the recording so the menu-bar title and the panel's recording card agree. Merges into the
 * same serial queue as connector work, so one `tray_publish_activity` call carries both. Pass an
 * inactive state to keep the card (it then offers 「开始录音」); pass `null` when there is no owner
 * to record for, or the frame goes away.
 */
export function publishTrayRecording(state: TrayRecording | null) {
	if (!isDesktopShell()) return;
	recordingState = state;
	reportConnectorWork();
}

type LocalActivity = {
	botId: string;
	botName: string;
	botAvatarUrl?: string | null;
	conversationId: string;
	conversationTitle: string;
	activity: string;
};
const activeConnectorWork = new Map<symbol, LocalActivity | null>();
let pendingReport = Promise.resolve();

export function beginTrayConnectorWork(row: LocalActivity | null) {
	if (!isDesktopShell())
		return { attribute: (_row: LocalActivity) => undefined, update: () => undefined, finish: () => undefined };
	const key = Symbol();
	let latestActivity = row?.activity;
	activeConnectorWork.set(key, row);
	reportConnectorWork();
	return {
		attribute(next: LocalActivity) {
			if (!activeConnectorWork.has(key)) return;
			activeConnectorWork.set(key, { ...next, activity: latestActivity ?? next.activity });
			reportConnectorWork();
		},
		update(activity: string) {
			latestActivity = activity;
			const current = activeConnectorWork.get(key);
			if (!current) return;
			activeConnectorWork.set(key, { ...current, activity });
			reportConnectorWork();
		},
		finish() {
			if (activeConnectorWork.delete(key)) reportConnectorWork();
		},
	};
}

function reportConnectorWork() {
	const groups = new Map<string, TrayActivity[number]>();
	let unattributed = false;
	for (const row of activeConnectorWork.values()) {
		if (!row) {
			unattributed = true;
			continue;
		}
		let group = groups.get(row.botId);
		if (!group) {
			group = {
				botId: row.botId,
				botName: row.botName,
				botAvatarUrl: row.botAvatarUrl ?? null,
				entries: [],
			};
			groups.set(row.botId, group);
		}
		if (!group.entries.some((entry) => entry.id === row.conversationId)) {
			group.entries.push({ id: row.conversationId, conversationTitle: row.conversationTitle, activity: row.activity });
		}
	}
	const snapshot = {
		groups: [...groups.values()]
			.sort((a, b) => a.botId.localeCompare(b.botId))
			.map((group) => ({
				...group,
				entries: group.entries.sort((a, b) => a.id.localeCompare(b.id)),
			})),
		unattributed,
		recording: recordingState,
	};
	pendingReport = pendingReport.then(() => publishTrayActivity(snapshot)).catch(() => {});
}

export async function observeTrayActivity(onActivity: (activity: TraySnapshot) => void, onUnavailable: () => void) {
	const { invoke } = await import("@tauri-apps/api/core");
	const event = "yonder-tray-activity";
	let readId = 0;
	let disposed = false;
	const refresh = () => {
		const id = ++readId;
		void invoke<TraySnapshot | null>("tray_get_activity")
			.then((snapshot) => {
				if (disposed || id !== readId) return;
				if (snapshot && Array.isArray(snapshot.groups) && typeof snapshot.unattributed === "boolean") {
					onActivity(snapshot);
				} else if (snapshot === null) {
					onActivity({ groups: [], unattributed: false });
				} else {
					onUnavailable();
				}
			})
			.catch(() => {
				if (!disposed && id === readId) onUnavailable();
			});
	};
	window.addEventListener(event, refresh);
	refresh();
	return () => {
		disposed = true;
		window.removeEventListener(event, refresh);
	};
}

export async function sendTrayAction(action: TrayAction) {
	const { invoke } = await import("@tauri-apps/api/core");
	await invoke("tray_panel_action", { action });
}

export async function listenForTrayMainAction(onAction: (action: TrayMainAction) => void) {
	if (!isDesktopShell() || currentWebviewLabel() !== "main") return () => undefined;
	const { listen } = await import("@tauri-apps/api/event");
	return listen<TrayMainAction>("tray-main-action", ({ payload }) => onAction(payload));
}
