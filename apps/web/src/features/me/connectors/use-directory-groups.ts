import type { ConnectorDefinition, ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { currentPlatform } from "../../../lib/platform.ts";
import { useBrowserReady } from "./browser-engine-setting.tsx";
import { type ConnectorGroup, groupConnectors, groupKey } from "./connector-groups.ts";
import { type ControlReadiness, combineStatuses, deviceStatus } from "./connector-status.ts";
import { connectedFirst, useDirectoryMail } from "./directory-tile.tsx";
import { useExternalDirectory } from "./external-directory.tsx";
import { canConfigureConnector, type LocalFilesAdapter } from "./local-files-adapter.ts";
import { useDesktopPermissions } from "./screen-recording-permission.tsx";

interface Row {
	device: DeviceSummary;
	name: string;
	cards: ConnectorGroup[];
}
export interface DirectorySource {
	rows: Row[];
	catalog: ConnectorDefinition[];
	instances: ConnectorInstance[];
	missing: boolean;
	loadingDevices: boolean;
	failedDevices: boolean;
	recommendedOnly?: boolean | undefined;
	localFiles?: LocalFilesAdapter | undefined;
}
const capabilities = ["files", "terminal", "browser", "desktop"] as const;
type Capability = (typeof capabilities)[number];
interface Entry {
	id: string;
	group: ConnectorGroup;
	capability?: Capability;
	title: string;
	description: string;
	platforms: DeviceSummary["platform"][];
}
function supports(group: ConnectorGroup, capability: Capability) {
	return group.members.some((m) =>
		capability === "files"
			? m.id === "local-files" || m.id === "computer-control"
			: m.id === `computer-control:${capability}`,
	);
}
function canConfigureHere(
	device: DeviceSummary,
	group: ConnectorGroup,
	capability?: Capability,
	localFiles?: LocalFilesAdapter,
) {
	return group.members.some(
		(m) =>
			(!capability || supports({ ...group, members: [m] }, capability)) && canConfigureConnector(device, m, localFiles),
	);
}

function deviceChoices(
	entry: Entry,
	rows: Row[],
	instances: ConnectorInstance[],
	missing: boolean,
	controls: ControlReadiness,
	localFiles?: LocalFilesAdapter,
) {
	return rows.flatMap((row) => {
		const group =
			row.cards.find((card) => card.id === entry.group.id) ?? (entry.id.startsWith("custom:") ? entry.group : null);
		if (!group || (entry.capability && !supports(group, entry.capability))) return [];
		const bound = instances.filter(
			(i) => i.deviceId === row.device.id && group.members.some((m) => m.id === i.connectorId),
		);
		if (entry.id.startsWith("custom:") && !bound.length) return [];
		const status = deviceStatus({
			device: row.device,
			controls,
			permissionStatus: localFiles?.permissionStatus,
			bound,
			capability: entry.capability,
			snapshotUnavailable: missing,
			members: group.members,
		});
		return [{ ...row, group, bound, status, offline: !missing && row.device.status === "offline" }];
	});
}

const categories = ["recommended", "external", "mail", "system", "custom"] as const;
type Platform = DeviceSummary["platform"];
export const systems: { id: "apple" | "windows" | "linux" | "android"; platforms: Platform[] }[] = [
	{ id: "apple", platforms: ["ios", "macos"] },
	{ id: "windows", platforms: ["windows"] },
	{ id: "linux", platforms: ["linux"] },
	{ id: "android", platforms: ["android"] },
];
const welcomeIds: Record<DeviceSummary["platform"], string[]> = {
	macos: [
		"local-files",
		"apple-notes",
		"apple-calendar",
		"apple-photos",
		"qq-mail",
		"gmail",
		"apple-mail",
		"computer-control:browser",
	],
	ios: ["apple-photos", "apple-calendar", "apple-reminders", "apple-contacts", "qq-mail", "gmail", "apple-music"],
	android: [
		"android-photos",
		"android-calendar",
		"android-files",
		"android-contacts",
		"qq-mail",
		"gmail",
		"android-notifications",
		"android-location",
	],
	windows: [
		"local-files",
		"computer-control:browser",
		"computer-control:desktop",
		"computer-control:terminal",
		"qq-mail",
		"gmail",
	],
	linux: ["local-files", "computer-control:terminal", "qq-mail", "gmail"],
	miniprogram: ["qq-mail", "gmail"],
	web: ["qq-mail", "gmail", "local-files", "apple-calendar", "android-calendar", "apple-photos", "android-photos"],
};
const macSetupOrder = [
	"local-files",
	"apple-notes",
	"apple-calendar",
	"apple-photos",
	"apple-reminders",
	"apple-contacts",
	"apple-mail",
	"apple-voice-memos",
	"apple-music",
	"computer-control:browser",
];
function welcomeCards<T extends { id: string }>(platform: Platform, deviceItems: T[]) {
	const order = platform === "macos" ? macSetupOrder : welcomeIds[platform];
	const last = ["computer-control:terminal", "computer-control:desktop"];
	const ids = [...new Set([...order, ...deviceItems.map(({ id }) => id).filter((id) => !last.includes(id)), ...last])];
	const localApps = ids.flatMap((id) => deviceItems.filter((item) => item.id === id));
	return localApps.slice(0, platform === "macos" ? 12 : 10);
}

/** Use the same cards as setup, without rendering a directory or requesting mail data. */
export function hasEnoughWelcomeConnections(
	device: DeviceSummary,
	definitions: ConnectorDefinition[],
	grants: ConnectorInstance[],
	localFiles?: LocalFilesAdapter,
) {
	const items = [];
	for (const group of groupConnectors(definitions, device.platform, grants)) {
		if (group.id.startsWith("custom:")) continue;
		for (const capability of group.id === "computer" ? capabilities : [undefined]) {
			if (!canConfigureHere(device, group, capability, localFiles)) continue;
			const id = !capability ? group.id : capability === "files" ? "local-files" : `computer-control:${capability}`;
			const status = deviceStatus({
				device,
				bound: grants,
				members: group.members,
				capability,
				permissionStatus: localFiles?.permissionStatus,
			});
			items.push({ id, status });
		}
	}
	const cards = welcomeCards(device.platform, items.sort(connectedFirst));
	const connected = cards.filter((card) => card.status.connected).length;
	return connected >= 3 || (cards.length > 0 && connected * 2 >= cards.length);
}

function hostPlatform(): DeviceSummary["platform"] {
	const platform = currentPlatform();
	if (platform !== "desktop") return platform;
	if (typeof navigator !== "undefined") {
		if (/Macintosh|Mac OS X/i.test(navigator.userAgent)) return "macos";
		if (/Windows/i.test(navigator.userAgent)) return "windows";
	}
	return "web";
}
export type DirectoryChoice = ReturnType<typeof deviceChoices>[number];
export function useDirectoryGroups({
	rows,
	catalog,
	instances,
	missing,
	recommendedOnly,
	loadingDevices,
	failedDevices,
	localFiles,
}: DirectorySource) {
	const { t } = useTranslation();
	const [query, setQuery] = useState("");
	const [selectedCategory, setCategory] = useState<(typeof categories)[number]>("recommended");
	const mail = useDirectoryMail(!recommendedOnly);
	const local = rows.find((r) => r.device.current);
	const forThisDevice = Boolean(local && local.device.platform !== "miniprogram");
	const platform = local?.device.platform ?? hostPlatform();
	const external = useExternalDirectory(!recommendedOnly, platform === "macos");
	const tabs = categories.filter(
		(id) => (id !== "external" || external.enabled) && (id !== "mail" || mail.items.length > 0),
	);
	const category = tabs.includes(selectedCategory) ? selectedCategory : "recommended";

	const localControl = (capability: "browser" | "desktop") =>
		!missing &&
		local?.device.status === "online" &&
		instances.find(
			(i) =>
				i.deviceId === local.device.id &&
				i.connectorId === "computer-control" &&
				i.scope === "device" &&
				i.capabilities[capability],
		);
	const access = localControl("desktop") && platform === "macos" && localFiles?.screenRecording;
	const desktop = useDesktopPermissions(access);
	const browserGrant = localControl("browser");
	const browser = !!browserGrant && (platform === "macos" || platform === "windows") && !!localFiles?.supported;
	const browserReady = useBrowserReady(browser, browserGrant || undefined);
	const controls: ControlReadiness = {
		desktop: access ? desktop.accessibility === "granted" && desktop.screenRecording === "granted" : undefined,
		browser: browser ? browserReady === true : undefined,
	};
	const [selection, setSelection] = useState<{
		id: string;
		system?: string | undefined;
		device?: string | undefined;
	} | null>(null);
	const close = () => setSelection(null);
	const text = query.trim().toLowerCase();
	const matches = (...words: string[]) => words.join(" ").toLowerCase().includes(text);
	const entries: Entry[] = [];
	for (const group of groupConnectors(catalog)) {
		const platforms = [...new Set(group.members.flatMap((m) => m.platforms))];
		if (group.id === "computer") {
			for (const capability of capabilities) {
				const valid =
					capability === "files"
						? platforms
						: (group.members
								.find((m) => m.id === "computer-control")
								?.platforms.filter(
									(platform) =>
										platform === "macos" ||
										platform === "windows" ||
										(platform === "linux" && capability === "terminal"),
								) ?? []);
				if (!valid.length) continue;
				entries.push({
					id: capability === "files" ? "local-files" : `computer-control:${capability}`,
					group,
					capability,
					platforms: valid,
					title: t(`connectors.directory.${capability}`),
					description:
						capability === "files"
							? t("connectors.directory.filesDescription")
							: t(`connectors.${capability}.description`),
				});
			}
		} else {
			const custom = group.id.startsWith("custom:");
			const definition = group.members[0];
			entries.push({
				id: group.id,
				group,
				platforms,
				title: custom ? definition?.name || group.id : t(`connectors.${groupKey(group)}.name`),
				description: custom
					? definition?.description || t("connectors.sheet.custom")
					: t(`connectors.${groupKey(group)}.description`),
			});
		}
	}
	for (const source of instances) {
		if (!source.connectorId.startsWith("custom:") || entries.some((item) => item.id === source.connectorId)) continue;
		const id = source.connectorId;
		entries.push({
			id,
			title: source.name,
			description: t("connectors.sheet.custom"),
			platforms: [],
			group: { id, members: [{ id, name: source.name, description: "", platforms: [], kind: "device" }] },
		});
	}
	const items = (failedDevices || loadingDevices ? [] : entries).map((entry) => {
		const choices = deviceChoices(
			entry,
			recommendedOnly ? rows.filter((r) => r.device.current) : rows,
			instances,
			missing,
			controls,
			localFiles,
		).filter((row) => !recommendedOnly || canConfigureHere(row.device, row.group, entry.capability, localFiles));
		const localChoice = choices.find((choice) => choice.device.current);
		// A limited or partial local grant should not look like full access on the welcome card,
		// and device-scoped entries in the directory must reflect the current device's own state.
		const status = recommendedOnly
			? (choices[0]?.status ?? combineStatuses(choices.map((choice) => choice.status)))
			: forThisDevice
				? (localChoice?.status ?? { kind: "available" as const, connected: false, ready: false })
				: combineStatuses(choices.map((choice) => choice.status));
		return { ...entry, choices, localChoice, status };
	});
	type Item = (typeof items)[number];
	function scoped(item: Item, system?: (typeof systems)[number]) {
		if (!system) return item;
		const choices = item.choices.filter((row) => system.platforms.includes(row.device.platform));
		return {
			...item,
			platforms: item.platforms.filter((p) => system.platforms.includes(p)),
			choices,
			status: combineStatuses(choices.map((row) => row.status)),
		};
	}
	const selected = items.find((item) => item.id === selection?.id);
	const current =
		selected &&
		scoped(
			selected,
			systems.find((system) => system.id === selection?.system),
		);
	const target = current?.choices.find((row) => row.device.id === selection?.device);
	function deviceTile(item: Item, system?: (typeof systems)[number]) {
		const scope = system?.id === "apple" && item.platforms.length === 1 ? item.platforms[0] : undefined;
		const defaultDevice = system
			? item.choices.length === 1
				? item.choices[0]?.device.id
				: undefined
			: forThisDevice && item.localChoice
				? item.localChoice.device.id
				: item.choices.length === 1
					? item.choices[0]?.device.id
					: undefined;
		// A combined tile has no single receipt until the user selects a computer.
		const bound = item.choices.find((choice) => choice.device.id === defaultDevice)?.bound;
		const custom =
			item.id.startsWith("custom:") &&
			item.status.connected &&
			!missing &&
			bound?.length === 1 &&
			bound[0]?.connectorId === item.id
				? bound[0]
				: undefined;
		return {
			id: item.id,
			name: item.title,
			custom,
			description: recommendedOnly
				? t(`connectors.welcomeBenefits.${item.capability ?? groupKey(item.group)}`, { defaultValue: item.description })
				: scope
					? t("connectors.directory.only", {
							platform: t(`me.devices.platforms.${scope}`),
							description: item.description,
						})
					: item.description,
			status: item.status,
			device: true,
			brand:
				item.choices.find((choice) => choice.bound[0]?.brand)?.bound[0]?.brand ??
				catalog.find((c) => c.id === item.id)?.brand,
			keywords: [...item.platforms.map((p) => t(`me.devices.platforms.${p}`)), ...item.choices.map((row) => row.name)],
			onOpen: () =>
				setSelection({
					id: item.id,
					system: system?.id,
					device: defaultDevice,
				}),
		};
	}
	const deviceItems = items
		.filter((item) => !recommendedOnly || (!item.id.startsWith("custom:") && item.choices.length > 0))
		.map((item) => deviceTile(item));
	// Installed Mac packages keep their existing controls and the status of the Mac they run on.
	const apps = external.items.map((app) => {
		const installed = deviceItems.find((device) => device.id === app.id);
		if (!installed) return app;
		const choices = items.find((item) => item.id === app.id)?.choices ?? [];
		return {
			...app,
			...installed,
			description: app.description,
			keywords: [...installed.keywords, installed.description, app.name, ...app.keywords],
			status: combineStatuses(choices.map((choice) => choice.status)),
		};
	});
	const otherDevices = deviceItems.filter((item) => !apps.some((app) => app.id === item.id));
	const accounts = recommendedOnly ? [] : mail.items;
	const all = [...otherDevices, ...accounts, ...apps, ...external.custom];
	const appGroups: [string, typeof apps][] = (["dining", "news", "macPage", "developer"] as const).map((section) => [
		t(`connectors.external.${section}`),
		apps.filter((app) => app.section === section).sort(connectedFirst),
	]);
	function groupResults(): [string, typeof all, (typeof systems)[number]?][] {
		if (text)
			return [
				[
					t("connectors.directory.results"),
					all.filter((item) => matches(item.name, item.description, item.id, ...item.keywords)),
				],
			];
		if (category === "system")
			return systems.map((system) => {
				const title = system.id === "apple" ? t("connectors.directory.apple") : t(`me.devices.platforms.${system.id}`);
				const supported = items.filter(
					(item) =>
						!item.id.startsWith("custom:") && item.platforms.some((platform) => system.platforms.includes(platform)),
				);
				return [title, supported.map((item) => deviceTile(scoped(item, system), system)), system];
			});
		if (category === "external") return appGroups;
		if (category === "mail")
			return [
				[
					t(external.enabled ? "connectors.external.email" : "connectors.directory.mail"),
					mail.items.sort(connectedFirst),
				],
			];
		if (category === "custom")
			return [
				[
					t("connectors.directory.custom"),
					[...external.custom, ...deviceItems.filter((item) => item.id.startsWith("custom:"))],
				],
			];
		if (recommendedOnly) return [["welcome", welcomeCards(platform, deviceItems)]];

		// Only suggest permissions that can be granted here and have no grant on any device.
		const localPicks = items.filter(
			({ localChoice, choices, capability }) =>
				!missing &&
				localChoice?.device.status === "online" &&
				!choices.some(({ status }) => status.connected) &&
				canConfigureHere(localChoice.device, localChoice.group, capability, localFiles),
		);
		const system = [
			"apple-photos",
			"android-photos",
			"computer-control:browser",
			"computer-control:desktop",
			"local-files",
			"android-files",
			"computer-control:terminal",
			"apple-calendar",
			"android-calendar",
			"apple-notes",
			"apple-reminders",
			"android-notifications",
		].flatMap((id) => localPicks.filter((item) => item.id === id).map((item) => deviceTile(item)));
		const [featured, second] = appGroups
			.flatMap(([, entries]) => entries)
			.filter((app) => app.section !== "developer" && !app.device && app.status.kind === "available");
		const mailPick = accounts.find((account) => account.status.kind === "available");
		const picks = [system[0], featured, ...system.slice(1, 3), second, mailPick, ...system.slice(3, 5)].filter(
			(item) => item !== undefined,
		);
		return [[t("connectors.directory.recommended"), picks]];
	}
	const groups = groupResults().filter(([, entries]) => entries.length);
	const chooseDevice = (device?: string) => {
		if (selection) setSelection({ ...selection, device });
	};
	return {
		query,
		setQuery,
		text,
		platform,
		category,
		setCategory,
		tabs,
		all,
		groups,
		current,
		target,
		mail,
		external,
		close,
		chooseDevice,
	};
}
