import { useConnectorCatalog, useConnectors, useDevices } from "@yonder/ui-data";
import { useState } from "react";
import { ConnectorCard } from "./connector-card.tsx";
import { type ConnectorGroup, groupConnectors } from "./connector-groups.ts";
import { ConnectorPanel } from "./connector-panel.tsx";
import { canConfigureConnector, type LocalFilesAdapter } from "./local-files-adapter.ts";

export interface ConnectorSetupProps {
	localFiles?: LocalFilesAdapter | undefined;
}

/**
 * Highest-value device connectors surface first during device-level onboarding so users who are
 * happy to grant access immediately get the biggest utility (schedule -> tasks/notes -> mail ->
 * computer files), while still being free to skip everything.
 */
const CONNECTOR_VALUE_PRIORITY: readonly string[] = [
	"apple-calendar",
	"android-calendar",
	"apple-reminders",
	"apple-notes",
	"apple-mail",
	"computer",
	"android-notifications",
	"apple-contacts",
	"android-contacts",
	"android-files",
];

function connectorPriority(group: ConnectorGroup): number {
	const index = CONNECTOR_VALUE_PRIORITY.indexOf(group.id);
	return index === -1 ? CONNECTOR_VALUE_PRIORITY.length : index;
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
	const catalog = useConnectorCatalog(true, android);
	const connections = useConnectors({ apple: true, ...(android ? { android } : {}) });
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

/** The same cards the connectors page draws, sorted by highest user value first. */
export function ConnectorSetup({ localFiles }: ConnectorSetupProps) {
	const { device, definitions, instances } = useSetupConnectors(localFiles);
	const [selected, setSelected] = useState<string | null>(null);
	if (!device || definitions.length === 0) return null;
	const groups = [...groupConnectors(definitions, device.platform)].sort(
		(a, b) => connectorPriority(a) - connectorPriority(b),
	);
	const group = groups.find((item) => item.id === selected);
	return (
		<>
			<div className="flex w-full flex-col gap-[var(--spacing-3)]">
				{groups.map((item) => (
					<ConnectorCard
						key={item.id}
						group={item}
						device={device}
						instances={instances}
						onOpen={() => setSelected(item.id)}
					/>
				))}
			</div>
			{group ? (
				<ConnectorPanel
					key={group.id}
					group={group}
					devices={[device]}
					instances={instances}
					localFiles={localFiles}
					onClose={() => setSelected(null)}
				/>
			) : null}
		</>
	);
}
