import type { ConnectorDefinition, ConnectorId, ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { BROWSER_MEMBER, type MemberDefinition } from "./local-files-adapter.ts";

/**
 * The catalog's own connectors. `ConnectorId` also admits a Bot-written `custom:<slug>`, which has no
 * catalog entry and no icon in this registry (04 gives those their own brand registry); a map keyed
 * by the catalog's ids is deliberately narrower than the whole union.
 */
export type CatalogConnectorId = Exclude<ConnectorId, `custom:${string}`>;

/** One card on the page: a connector, or catalog entries the owner sees as one connector. */
export interface ConnectorGroup {
	id: "computer" | ConnectorId;
	/** Grants covered by the card, including the terminal where it applies. */
	members: readonly MemberDefinition[];
}

const PAIRED_APPLE_CONNECTORS = new Set<string>([
	"apple-contacts",
	"apple-reminders",
	"apple-notes",
	"apple-music",
	"apple-mail",
]);

export function applePairKey(id: string): CatalogConnectorId | undefined {
	const readId = id.endsWith("-write") ? id.slice(0, -"-write".length) : id;
	return PAIRED_APPLE_CONNECTORS.has(readId) ? (readId as CatalogConnectorId) : undefined;
}

/**
 * Entries drawn as one computer card; the catalog and the grants stay one row per entry.
 *
 * `terminal` and `desktop` are not catalog entries: they are capabilities of `computer-control`, so
 * they are shown as removable members of the computer card. Each appears only on a macOS or Windows
 * desktop, because the native runner/backend that executes them ships in those builds and nowhere
 * else.
 */
const COMPUTER: readonly CatalogConnectorId[] = ["local-files", "computer-control"];

/** The terminal member's id inside the computer card. It names no catalog connector or grant. */
export const TERMINAL_MEMBER = "computer-control:terminal";
/** The desktop-control member's id inside the computer card. It names no catalog connector or grant. */
export const DESKTOP_MEMBER = "computer-control:desktop";
/**
 * A member definition as the switches handle it: `ConnectorDefinition` plus the capability members,
 * whose ids are not one of the catalog's `ConnectorId`s.
 */
export type { MemberDefinition } from "./local-files-adapter.ts";

/**
 * The terminal as a member definition, built for one device's platform. `null` where it does not
 * apply (Linux is wired but not released; a phone has no terminal). The catalog never lists it:
 * adding it to the definitions is this function's job, so no server change is needed.
 */
export function terminalMember(platform: DeviceSummary["platform"]): MemberDefinition | null {
	if (platform !== "macos" && platform !== "windows") return null;
	return {
		id: TERMINAL_MEMBER,
		kind: "device",
		name: "terminal",
		description: "terminal",
		platforms: ["macos", "windows"],
	};
}

/**
 * The desktop-control member, built for one device's platform. `null` where it does not apply — only
 * macOS and Windows have a desktop backend. Like the terminal, the catalog never lists it.
 */
export function desktopMember(platform: DeviceSummary["platform"]): MemberDefinition | null {
	if (platform !== "macos" && platform !== "windows") return null;
	return {
		id: DESKTOP_MEMBER,
		kind: "device",
		name: "desktop",
		description: "desktop",
		platforms: ["macos", "windows"],
	};
}

/**
 * Browser control as a member definition. Like the terminal it is a capability of
 * `computer-control`, not a catalog entry. It appears only on a macOS or Windows desktop, because
 * that is where `bsk` ships (specs/connectors/browser.md §2).
 */
export function browserMember(platform: DeviceSummary["platform"]): MemberDefinition | null {
	if (platform !== "macos" && platform !== "windows") return null;
	return {
		id: BROWSER_MEMBER,
		kind: "device",
		name: "browser",
		description: "browser",
		platforms: ["macos", "windows"],
	};
}

export function groupConnectors(
	definitions: readonly ConnectorDefinition[],
	platform?: DeviceSummary["platform"],
): ConnectorGroup[] {
	const computer: MemberDefinition[] = COMPUTER.flatMap((id) => definitions.filter((item) => item.id === id));
	if (computer.length && platform) {
		const browser = browserMember(platform);
		if (browser) computer.push(browser);
	}
	const terminal = platform ? terminalMember(platform) : null;
	if (terminal && computer.length) computer.push(terminal);
	const desktop = platform ? desktopMember(platform) : null;
	if (desktop && computer.length) computer.push(desktop);
	const groups = new Map<ConnectorGroup["id"], ConnectorGroup>();
	for (const definition of definitions) {
		const apple = applePairKey(definition.id);
		const id = COMPUTER.includes(definition.id as CatalogConnectorId) ? "computer" : (apple ?? definition.id);
		if (groups.has(id)) continue;
		const members =
			id === "computer"
				? computer
				: apple
					? [apple, `${apple}-write`].flatMap((memberId) => definitions.filter((item) => item.id === memberId))
					: [definition];
		groups.set(id, { id, members });
	}
	return [...groups.values()];
}

/** The key a group's copy lives under in `connectors.<key>`; the computer card has its own copy. */
const COPY_KEYS: Record<CatalogConnectorId, string> = {
	"local-files": "localFiles",
	"computer-control": "computerControl",
	"apple-calendar": "appleCalendar",
	"apple-contacts": "appleContacts",
	"apple-contacts-write": "appleContactsWrite",
	"apple-alarms": "appleAlarms",
	"apple-alarms-write": "appleAlarmsWrite",
	"apple-reminders": "appleReminders",
	"apple-reminders-write": "appleRemindersWrite",
	"apple-photos": "applePhotos",
	"apple-notes": "appleNotes",
	"apple-notes-write": "appleNotesWrite",
	"apple-mail": "appleMail",
	"apple-mail-write": "appleMailWrite",
	"apple-music": "appleMusic",
	"apple-music-write": "appleMusicWrite",
	"apple-voice-memos": "appleVoiceMemos",
	"android-clock": "androidClock",
	"android-usage": "androidUsage",
	"android-calendar": "androidCalendar",
	"android-contacts": "androidContacts",
	"android-files": "androidFiles",
	"android-location": "androidLocation",
	"android-notifications": "androidNotifications",
	"android-photos": "androidPhotos",
	"android-sms": "androidSms",
};

export function connectorKey(id: string) {
	return Object.hasOwn(COPY_KEYS, id) ? COPY_KEYS[id as CatalogConnectorId] : undefined;
}

export function memberKey(member: MemberDefinition) {
	const capability = computerCapability(member);
	return capability && capability !== "fileTools" ? capability : (connectorKey(member.id) ?? "custom");
}

export function groupKey(group: ConnectorGroup): string {
	if (group.id === "computer") return "computerAccess";
	// A custom connector's copy is its own manifest's name, not this table; the card falls back to it.
	return connectorKey(group.id) ?? "custom";
}

export type SwitchState = "on" | "off" | "mixed";

export function computerCapability(member: MemberDefinition) {
	switch (member.id) {
		case "computer-control":
			return "fileTools";
		case TERMINAL_MEMBER:
			return "terminal";
		case DESKTOP_MEMBER:
			return "desktop";
		case BROWSER_MEMBER:
			return "browser";
		default:
			return undefined;
	}
}

export function memberGrant(member: MemberDefinition, instances: readonly ConnectorInstance[]) {
	const capability = computerCapability(member);
	const connectorId = capability ? "computer-control" : member.id;
	return instances.find(
		(item) =>
			item.connectorId === connectorId && item.scope === "device" && (!capability || item.capabilities[capability]),
	);
}

export function masterMember(member: MemberDefinition) {
	const capability = computerCapability(member);
	return !capability || capability === "fileTools";
}

/**
 * The master switch of one device: every member granted, none, or some of them.
 *
 * The terminal, desktop control and browser control are left out on purpose. Each is the kind of
 * capability whose card says what it allows — "run any command", "see the screen and operate the
 * mouse and keyboard", "open pages, click and type in your browser" — so it can only be granted by
 * its own switch: a master switch that swept it in would grant it without the row that explains it
 * being read.
 */
export function masterState(
	members: readonly MemberDefinition[],
	instances: readonly ConnectorInstance[],
): SwitchState {
	const covered = members.filter(masterMember);
	const granted = covered.filter((member) => memberGrant(member, instances));
	if (!granted.length) return "off";
	return granted.length === covered.length ? "on" : "mixed";
}
