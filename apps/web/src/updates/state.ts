export type UpdatePlatform = "desktop" | "android";
export type UpdateStatus =
	| "idle"
	| "checking"
	| "upToDate"
	| "available"
	| "downloading"
	| "ready"
	| "installing"
	| "installerOpened"
	| "error";

type InstallStage = "offer" | "recording" | "restart";

export class UpdateInstallError extends Error {
	constructor(readonly stage: InstallStage) {
		super(`Update failed at ${stage}`);
	}
}

export interface UpdateCandidate {
	packageKey?: string;
	isInstalled?: () => boolean;
	version: string;
	required: boolean;
	download: (progress: (downloaded: number, total: number) => void) => Promise<void>;
	install?: (isCurrent?: () => boolean) => Promise<void>;
	close?: () => Promise<void>;
}

export interface UpdateDriver {
	platform: UpdatePlatform;
	check: () => Promise<UpdateCandidate | null>;
}

export interface UpdateState {
	status: UpdateStatus;
	version?: string;
	required?: boolean;
	progress?: number;
	notice?: true;
	error?: "check" | "download" | "install";
	installIssue?: InstallStage | "permission" | "settingsUnavailable";
}

export function createUpdater(driver: UpdateDriver) {
	let state: UpdateState = { status: "idle" };
	let candidate: UpdateCandidate | null = null;
	let notice = false;
	let checkFlight: Promise<void> | undefined;
	const listeners = new Set<() => void>();
	const set = (next: UpdateState) => {
		state = next;
		for (const listener of listeners) listener();
	};
	const info = () =>
		candidate
			? { version: candidate.version, required: candidate.required, ...(notice ? { notice: true as const } : {}) }
			: {};
	const busy = () => ["checking", "downloading", "installing"].includes(state.status);
	const staged = (value: UpdateState) =>
		value.status === "ready" || value.status === "installerOpened" || value.error === "install";
	const progress = (downloaded: number, total: number) => {
		set({
			status: "downloading",
			...info(),
			...(total > 0 ? { progress: Math.max(0, Math.min(100, Math.floor((downloaded / total) * 100))) } : {}),
		});
	};

	async function check(expectedVersion?: string) {
		if (checkFlight || busy() || candidate?.isInstalled?.()) return;
		checkFlight = checkAndDownload(expectedVersion);
		try {
			await checkFlight;
		} finally {
			checkFlight = undefined;
		}
	}

	async function checkAndDownload(expectedVersion?: string) {
		const old = candidate;
		const previous = state;
		set({ status: "checking", ...(expectedVersion ? { notice: true } : {}) });
		let next: UpdateCandidate | null;
		try {
			next = await driver.check();
		} catch {
			// A failed check must not discard an already downloaded update.
			set(expectedVersion || (old && staged(previous)) ? previous : { status: "error", error: "check" });
			return;
		}
		if (expectedVersion && next?.version !== expectedVersion) {
			await next?.close?.().catch(() => undefined);
			set(previous);
			return;
		}
		notice = Boolean(expectedVersion);
		if (old && staged(previous) && next?.version === old.version && next.packageKey === old.packageKey) {
			await next.close?.().catch(() => undefined);
			set({ status: "ready", ...info() });
			return;
		}
		await old?.close?.().catch(() => undefined);
		candidate = next;
		if (!candidate) {
			set({ status: "upToDate" });
			return;
		}
		if (driver.platform === "android" && !expectedVersion) {
			set({ status: "available", ...info() });
			return;
		}
		if (await download(candidate)) set({ status: "ready", ...info() });
	}

	async function download(update: UpdateCandidate) {
		set({ status: "downloading", ...info() });
		try {
			await update.download(progress);
			return true;
		} catch {
			set({ status: "error", error: "download", ...info() });
			return false;
		}
	}

	function readyFor(version: string) {
		return state.version === version && (state.status === "ready" || state.error === "install");
	}

	async function prepare(version: string) {
		if (checkFlight) await checkFlight;
		else if (!readyFor(version)) await check(version);
		return readyFor(version);
	}

	async function install(expectedVersion?: string, isCurrent?: () => boolean) {
		if (!candidate || busy() || (expectedVersion && candidate.version !== expectedVersion)) return false;
		if (!candidate.install) return false;
		if (!staged(state)) {
			if (driver.platform !== "android" || expectedVersion) return false;
			if (!(await download(candidate))) return false;
		}
		set({ status: "installing", ...info() });
		try {
			await candidate.install(isCurrent);
			if (driver.platform === "android") set({ status: "installerOpened", ...info() });
			return true;
		} catch (failure) {
			const code =
				driver.platform === "android" && failure && typeof failure === "object" && "code" in failure
					? failure.code
					: undefined;
			const installIssue =
				failure instanceof UpdateInstallError
					? failure.stage
					: code === "android_install_permission_required"
						? "permission"
						: code === "android_install_settings_unavailable"
							? "settingsUnavailable"
							: undefined;
			set({ status: "error", error: "install", ...info(), ...(installIssue ? { installIssue } : {}) });
			return false;
		}
	}

	return {
		platform: driver.platform,
		getSnapshot: () => state,
		subscribe: (listener: () => void) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		check,
		waitForCheck: () => checkFlight,
		prepare,
		install,
	};
}

export type Updater = ReturnType<typeof createUpdater>;
