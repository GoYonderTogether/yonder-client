import type { BrandId, ConnectorDefinition, ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { BrandIcon } from "@yonder/ui-components";
import {
	AudioLines,
	Bell,
	CalendarDays,
	ChartNoAxesColumn,
	Check,
	Clock,
	Compass,
	ContactRound,
	FolderSearch,
	Images,
	ListTodo,
	Loader,
	LocateFixed,
	Mail,
	MessageSquare,
	MonitorCog,
	Music,
	NotebookPen,
	Plus,
	SquareTerminal as TerminalIcon,
	WifiOff,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { applePairKey, type CatalogConnectorId, type ConnectorGroup, groupKey } from "./connector-groups.ts";

/** The connector's own copy lives under `connectors.<key>`; the id is kebab-case, the key is not. */
export const connectorPresentation = {
	"apple-alarms": { key: "appleAlarms", Icon: Clock },
	"apple-alarms-write": { key: "appleAlarmsWrite", Icon: Clock },
	"local-files": { key: "localFiles", Icon: FolderSearch },
	"computer-control": { key: "computerControl", Icon: MonitorCog },
	"apple-contacts": { key: "appleContacts", Icon: ContactRound },
	"apple-contacts-write": { key: "appleContactsWrite", Icon: ContactRound },
	"apple-reminders": { key: "appleReminders", Icon: ListTodo },
	"apple-reminders-write": { key: "appleRemindersWrite", Icon: ListTodo },
	"apple-calendar": { key: "appleCalendar", Icon: CalendarDays },
	"apple-photos": { key: "applePhotos", Icon: Images },
	"apple-notes": { key: "appleNotes", Icon: NotebookPen },
	"apple-notes-write": { key: "appleNotesWrite", Icon: NotebookPen },
	"apple-mail": { key: "appleMail", Icon: Mail },
	"apple-mail-write": { key: "appleMailWrite", Icon: Mail },
	"apple-music": { key: "appleMusic", Icon: Music },
	"apple-music-write": { key: "appleMusicWrite", Icon: Music },
	"apple-voice-memos": { key: "appleVoiceMemos", Icon: AudioLines },
	"android-clock": { key: "androidClock", Icon: Clock },
	"android-usage": { key: "androidUsage", Icon: ChartNoAxesColumn },
	"android-calendar": { key: "androidCalendar", Icon: CalendarDays },
	"android-contacts": { key: "androidContacts", Icon: ContactRound },
	"android-files": { key: "androidFiles", Icon: FolderSearch },
	"android-location": { key: "androidLocation", Icon: LocateFixed },
	"android-notifications": { key: "androidNotifications", Icon: Bell },
	"android-sms": { key: "androidSms", Icon: MessageSquare },
} as const satisfies Record<CatalogConnectorId, { key: string; Icon: typeof FolderSearch }>;

/** The terminal row's copy and icon: a capability of `computer-control`, not a catalog connector. */
export const terminalPresentation = { key: "terminal", Icon: TerminalIcon } as const;

/** Desktop control's copy and icon: another capability of `computer-control`, not a catalog connector. */
export const desktopPresentation = { key: "desktop", Icon: MonitorCog } as const;

/** The browser-control row's copy and icon: also a capability of `computer-control`. */
export const browserPresentation = { key: "browser", Icon: Compass } as const;

const folderGlyph = new URL("./assets/folder.svg", import.meta.url).href;
const desktopGlyph = new URL("./assets/desktop.svg", import.meta.url).href;
const laptopGlyph = new URL("./assets/laptop.svg", import.meta.url).href;
const phoneGlyph = new URL("./assets/phone.svg", import.meta.url).href;

function Glyph({ src }: { src: string }) {
	return (
		<span
			aria-hidden
			className="block size-full bg-current"
			style={{ maskImage: `url("${src}")`, maskSize: "contain" }}
		/>
	);
}

/**
 * A Bot-written connector has no entry in `connectorPresentation`: its manifest carries a `brand`,
 * which the registry draws. With no brand either it falls back to the generic folder glyph, never
 * to a made-up brand icon.
 */
export function ConnectorArtwork({ id, brand }: { id: ConnectorDefinition["id"]; brand?: BrandId | undefined }) {
	const { Icon } = connectorPresentation[id as CatalogConnectorId] ?? { Icon: FolderSearch };
	return (
		<span
			aria-hidden
			className="grid size-[var(--spacing-10)] shrink-0 place-items-center overflow-hidden rounded-[var(--radius-control)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-page)]"
		>
			<span className="block size-[var(--spacing-6)] text-[var(--color-text-secondary)]">
				{brand ? (
					// A connector that names a brand draws that brand's official icon, the same component the
					// channels page and a person's material index use (04 图标登记表 展示).
					<BrandIcon name={brand} size={24} />
				) : id === "local-files" ? (
					<Glyph src={folderGlyph} />
				) : id === "computer-control" ? (
					<Glyph src={desktopGlyph} />
				) : (
					<Icon aria-hidden className="size-full" />
				)}
			</span>
		</span>
	);
}

export function ConnectorDeviceIcon({ platform }: { platform: DeviceSummary["platform"] }) {
	return (
		<span className="block size-[var(--spacing-4)] shrink-0 text-[var(--color-text-secondary)]">
			<Glyph
				src={
					platform === "ios" || platform === "android" ? phoneGlyph : platform === "macos" ? laptopGlyph : desktopGlyph
				}
			/>
		</span>
	);
}

export type ConnectorStatus = "none" | "connected" | "waiting" | "partial";

/** Where a connector stands on one device: nothing granted, granted and ready, or granted and not ready yet. */
export function connectorStatus(
	device: DeviceSummary,
	group: ConnectorGroup,
	instances: readonly ConnectorInstance[],
): ConnectorStatus {
	const granted = instances.filter(
		(item) => item.deviceId === device.id && group.members.some((member) => member.id === item.connectorId),
	);
	if (!granted.length) return "none";
	if (device.status === "online" && granted.some((item) => item.status === "offline")) return "waiting";
	return applePairKey(group.id) &&
		group.members.some((member) => !granted.some((item) => item.connectorId === member.id))
		? "partial"
		: "connected";
}

const STATUS_LABEL = {
	none: "connectors.connect",
	connected: "connectors.connected",
	waiting: "connectors.connectedNotReady",
	partial: "connectors.connectedPartially",
} as const;

export interface ConnectorCardProps {
	group: ConnectorGroup;
	device: DeviceSummary;
	/** What the account has granted; only this device's grants count, folder grants included. */
	instances: readonly ConnectorInstance[];
	onOpen: () => void;
}

/**
 * One connector on one device: logo, name, one line of what it does, and one icon for where it
 * stands (plus, check, spinner, or a dropped-connection mark when the device is offline). The whole card opens the connector. An offline device greys its
 * cards; the device group's heading says so once, the card never repeats it in words.
 */
export function ConnectorCard({ group, device, instances, onOpen }: ConnectorCardProps) {
	const { t } = useTranslation();
	const key = groupKey(group);
	const status = connectorStatus(device, group, instances);
	const stateKey =
		device.status === "offline" && status !== "none" ? "connectors.connectedOffline" : STATUS_LABEL[status];
	return (
		<button
			type="button"
			aria-label={`${t(stateKey)} · ${t(`connectors.${key}.name`)}`}
			onClick={onOpen}
			className={`flex w-full items-center gap-[var(--spacing-3)] rounded-[var(--radius-card)] bg-[var(--color-bg-card)] p-[var(--spacing-3)] text-start focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] ${device.status === "offline" ? "opacity-60" : ""}`}
		>
			<ConnectorArtwork
				id={group.id === "computer" ? "computer-control" : group.id}
				brand={group.id === "computer" ? undefined : group.members[0]?.brand}
			/>
			<span className="min-w-0 flex-1">
				<span className="block text-body font-medium">{t(`connectors.${key}.name`)}</span>
				<span className="block text-caption text-[var(--color-text-tertiary)]">
					{t(`connectors.${key}.description`)}
				</span>
			</span>
			<span
				aria-hidden
				className={`grid size-8 shrink-0 place-items-center rounded-[var(--radius-full)] bg-[var(--color-bg-subtle)] ${status === "connected" && device.status === "online" ? "text-[var(--color-success)]" : "text-[var(--color-text-primary)]"}`}
			>
				{status === "none" ? (
					<Plus size={18} />
				) : device.status === "offline" ? (
					<WifiOff size={18} data-testid="connector-offline-icon" />
				) : status === "waiting" ? (
					<Loader size={18} />
				) : (
					<Check size={18} />
				)}
			</span>
		</button>
	);
}
