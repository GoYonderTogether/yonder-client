import type { ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { useConnectorActions, useData, useDevices } from "@yonder/ui-data";
import { useEffect, useMemo, useRef } from "react";
import { envEnsure, envSupported } from "./env.ts";
import { createLocalFilesAdapter, localFilesSupported, useLocalFilesContext } from "./local-files.ts";

/** The device-local mark that this account already had `computer-control` set up on this device. */
export const autoConnectKey = (ownerId: string, deviceId: string) => `auto-connect:${ownerId}:${deviceId}`;

const isComputerControl = (item: ConnectorInstance, deviceId: string) =>
	item.deviceId === deviceId && item.connectorId === "computer-control" && item.scope === "device";

/**
 * What the desktop app sets up by itself once the account is signed in on this device: the
 * core runtime starts preparing (`env_ensure`), and the device gets its `computer-control`
 * connection with file tools and the terminal, authorized locally. Installing the desktop app is
 * the owner's decision to have them; the "系统授权与环境" form tells them what the terminal allows.
 *
 * The connection is created once per account and device. The mark is written after the connection
 * exists (or was already there), so a later switch-off or delete on the connector page stays as the
 * owner left it. A connection that already exists is never touched, capabilities included.
 */
export function DeviceSetupRuntime() {
	const context = useLocalFilesContext();
	const { api, storage } = useData();
	const actions = useConnectorActions();
	const devices = useDevices({ enabled: context !== null });
	const latest = useRef({ actions, api });
	latest.current = { actions, api };
	const adapter = useMemo(() => (context ? createLocalFilesAdapter(context) : undefined), [context]);
	const attempted = useRef<string | null>(null);
	const device: DeviceSummary | undefined = devices.data?.items.find((item) => item.id === context?.deviceId);

	useEffect(() => {
		if (!context || !envSupported()) return;
		// A browser or a build without the commands has nothing to prepare; that is not an error.
		void envEnsure({ deferLargeComponents: true }).catch(() => {});
	}, [context]);

	useEffect(() => {
		if (!context || !adapter || !device || !localFilesSupported()) return;
		const key = autoConnectKey(context.ownerId, context.deviceId);
		if (storage.get(key) || attempted.current === key) return;
		// One try per launch: a failure leaves no mark, so the next launch tries again, and the
		// owner is never shown a retry loop.
		attempted.current = key;
		void (async () => {
			const { api: endpoint, actions: mutations } = latest.current;
			// The list in the cache may be a snapshot from before; the server's answer decides.
			const { items } = await endpoint.connectors();
			if (items.some((item) => isComputerControl(item, context.deviceId))) {
				storage.set(key, "1");
				return;
			}
			const terminalSwitchable = device.platform === "macos" || device.platform === "windows";
			const saved = await mutations.create.mutateAsync({
				connectorId: "computer-control",
				deviceId: context.deviceId,
				name: device.name,
				scope: "device",
				// The connector page offers the terminal switch only on macOS and Windows (`terminalMember`);
				// a grant the owner could not switch off again is never created by itself.
				capabilities: { fileTools: true, terminal: terminalSwitchable, desktop: false, browser: false },
			});
			try {
				await adapter.authorize(saved);
			} catch (failure) {
				// The device refused: take the connection back, as the connector page does.
				await Promise.allSettled([
					mutations.remove.mutateAsync(saved.id),
					adapter.revoke(saved.id, "computer-control"),
				]);
				throw failure;
			}
			storage.set(key, "1");
		})().catch(() => {});
	}, [context, adapter, device, storage]);

	return null;
}
