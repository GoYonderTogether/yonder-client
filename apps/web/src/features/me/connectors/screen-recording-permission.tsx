import { ListRow } from "@yonder/ui-components";
import { useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import type { DesktopStatuses, ScreenRecordingAccess } from "./local-files-adapter.ts";

export const desktopPermissions = ["accessibility", "screenRecording"] as const;
const empty: DesktopStatuses = {};
const noAccess = { read: () => empty, subscribe: () => () => {} };

// One native probe per focus, shared by the list, open detail and any pending chat cards.
function observe(access: ScreenRecordingAccess) {
	let current = empty;
	let revision = 0;
	let stop: (() => void) | undefined;
	const listeners = new Set<() => void>();
	async function refresh() {
		const id = ++revision;
		const next = (await access.status().catch(() => empty)) ?? empty;
		if (id !== revision || next === current) return;
		current = next;
		for (const listener of listeners) listener();
	}
	return {
		read: () => current,
		subscribe(listener: () => void) {
			listeners.add(listener);
			if (listeners.size === 1) {
				stop = access.subscribeFocus(refresh);
				void refresh();
			}
			return () => {
				listeners.delete(listener);
				if (!listeners.size) {
					stop?.();
					revision++;
					current = empty;
				}
			};
		},
	};
}
const observers = new WeakMap<ScreenRecordingAccess, ReturnType<typeof observe>>();

export function useDesktopPermissions(access?: ScreenRecordingAccess | false) {
	let observer = access && observers.get(access);
	if (!observer && access) {
		observer = observe(access);
		observers.set(access, observer);
	}
	const store = observer || noAccess;
	return useSyncExternalStore(store.subscribe, store.read, noAccess.read);
}

export function DesktopPermissions({ access }: { access: ScreenRecordingAccess }) {
	const { t } = useTranslation();
	const status = useDesktopPermissions(access);
	const [failed, setFailed] = useState(false);
	return (
		<>
			{desktopPermissions.map((permission) => (
				<ListRow
					key={permission}
					title={t(`me.macPermissions.${permission}.title`)}
					trailing={t(
						status[permission] === "granted" ? "me.macPermissions.status.granted" : "connectors.openSystemSettings",
					)}
					onClick={() => {
						setFailed(false);
						void access.openSettings(permission).catch(() => setFailed(true));
					}}
				/>
			))}
			{failed && (
				<li role="alert" className="text-caption text-[var(--color-danger)]">
					{t("connectors.openSystemSettingsFailed")}
				</li>
			)}
		</>
	);
}
