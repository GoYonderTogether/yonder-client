import { useConnectorCatalog, useConnectors, useDevices } from "@yonder/ui-data";
import { ConnectorsSection } from "./connectors-section.tsx";
import { canConfigureConnector, type LocalFilesAdapter } from "./local-files-adapter.ts";

export interface ConnectorSetupProps {
	localFiles?: LocalFilesAdapter | undefined;
}

/**
 * What this device can connect and what it has connected: the catalog filtered to the current
 * device's platform. First-run setup uses it to offer only what is really connectable here; on a
 * device that can connect nothing `definitions` is empty and the caller drops the step.
 */
export function useSetupConnectors(localFiles?: LocalFilesAdapter) {
	const devices = useDevices();
	const device = devices.data?.items.find((item) => item.current);
	const android = device?.platform === "android" && localFiles?.supports?.("android-clock") === true;
	const appleFiles = device?.platform === "ios" && localFiles?.supports?.("apple-files") === true;
	const catalog = useConnectorCatalog(true, android, appleFiles);
	const connections = useConnectors({
		apple: true,
		...(appleFiles ? { appleFiles } : {}),
		...(android ? { android } : {}),
	});
	const instances = device ? (connections.data?.items.filter((item) => item.deviceId === device.id) ?? []) : [];
	const definitions = device
		? (catalog.data?.items.filter(
				(item) =>
					item.platforms.includes(device.platform) &&
					(canConfigureConnector(device, item, localFiles) ||
						instances.some((instance) => instance.connectorId === item.id)),
			) ?? [])
		: [];
	return {
		device,
		definitions,
		instances,
		loading: catalog.isLoading || connections.isLoading || devices.isLoading,
	};
}

export function ConnectorSetup({ localFiles }: ConnectorSetupProps) {
	return <ConnectorsSection recommendedOnly localFiles={localFiles} />;
}
