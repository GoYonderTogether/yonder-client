import type { ConnectorId, ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { Button, ConnectorArtwork, ListSwitch } from "@yonder/ui-components";
import { useConnectorActions, useQuestionCardAction } from "@yonder/ui-data";
import { WifiOff } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { DeviceReference, DeviceText } from "../../shared/device-reference.tsx";
import { deviceDisplayName } from "../components/devices-section.tsx";
import { BrowserEngineSetting } from "./browser-engine-setting.tsx";
import {
	hasPermissionSettings,
	isGrantBlocked,
	nativePermissionErrorKey,
	needsSettingsWhenOffline,
	permissionDeniedDisplayKey,
	requiresOsPrepare,
	shouldSwallowCancel,
} from "./connector-descriptors.ts";
import { deviceGrantActions } from "./connector-device-grants.ts";
import {
	applePairKey,
	computerCapability,
	DESKTOP_MEMBER,
	type MemberDefinition,
	memberGrant,
	memberKey,
	selectedPhotosOnly,
} from "./connector-groups.ts";
import { mobileGrant } from "./connector-status.ts";
import { DeviceFolders } from "./device-folders.tsx";
import { DeviceTrial } from "./device-trial.tsx";
import { BROWSER_MEMBER, canConfigureConnector, type LocalFilesAdapter } from "./local-files-adapter.ts";
import { DesktopPermissions } from "./screen-recording-permission.tsx";
import { useComputerSwitches } from "./use-computer-switches.ts";

export interface ConnectorQuestion {
	cardId: string;
	conversationId: string;
	personId: string;
	version: number;
}
export interface DeviceSwitchesProps {
	connectorQuestion?: ConnectorQuestion | undefined;
	/** The catalog entries drawn as one connector; one entry means no expansion. */
	members: readonly MemberDefinition[];
	device: DeviceSummary;
	/** What this device has granted, folder grants included. */
	instances: readonly ConnectorInstance[];
	localFiles?: LocalFilesAdapter | undefined;
	snapshotUnavailable?: boolean | undefined;
	/** Refetch devices and grants; the retry mark on a dropped device calls it. */
	onRetry?: (() => void) | undefined;
	direct?: boolean;
	capabilityFilter?: "files" | "terminal" | "browser" | "desktop";
	onTry?: ((draft: string) => void) | undefined;
}

/** How long a grant may sit unready on an online device before the row says it is taking long. */
export const WAITING_TIMEOUT_MS = 60_000;

type SwitchError = {
	id: string;
	key: string;
	permissionTarget?: ConnectorId | undefined;
	retry?: readonly MemberDefinition[] | undefined;
};

export function DeviceSwitches(props: DeviceSwitchesProps) {
	return props.connectorQuestion ? (
		<QuestionSwitches {...props} key={props.connectorQuestion.cardId} question={props.connectorQuestion} />
	) : (
		<Switches {...props} />
	);
}
function QuestionSwitches({ question, ...props }: DeviceSwitchesProps & { question: ConnectorQuestion }) {
	const response = useQuestionCardAction(question.cardId, question.conversationId, question.personId);
	const [clientNonce] = useState(() => crypto.randomUUID());
	return (
		<Switches
			{...props}
			onApplied={() =>
				response.mutateAsync({
					action: "answer",
					version: question.version,
					clientNonce,
					answers: [{ questionId: "setting", optionIds: ["confirm"] }],
				})
			}
		/>
	);
}
function Switches({
	connectorQuestion,
	onApplied,
	members: allMembers,
	capabilityFilter,
	device,
	instances,
	localFiles: adapter,
	snapshotUnavailable = false,
	onRetry,
	direct,
	onTry,
}: DeviceSwitchesProps & { onApplied?: () => Promise<unknown> }) {
	const { t } = useTranslation();
	const actions = useConnectorActions({ deferRefresh: true });
	const localFiles = snapshotUnavailable ? undefined : adapter;
	const members = !capabilityFilter
		? allMembers
		: allMembers.filter((member) =>
				capabilityFilter === "files"
					? member.id === "local-files" || member.id === "computer-control"
					: computerCapability(member) === capabilityFilter,
			);
	const screenRecording = device.current && device.platform === "macos" && localFiles?.screenRecording;
	const [busy, setBusy] = useState<string | null>(null);
	const [optimistic, setOptimistic] = useState<Record<string, boolean>>({});
	const [settingsFailure, setSettingsFailure] = useState<ConnectorId | null>(null);
	const [error, setError] = useState<SwitchError | null>(null);
	const applePair = applePairKey(members[0]?.id ?? "");
	const grantOf = (member: MemberDefinition) => memberGrant(member, instances);
	const canGrant = (member: MemberDefinition) =>
		device.status === "online" && canConfigureConnector(device, member, localFiles);
	const addable = members.filter((member) => !grantOf(member) && canGrant(member));
	const writer = deviceGrantActions(
		device,
		instances,
		localFiles,
		actions,
		connectorQuestion && members[0] ? { id: connectorQuestion.cardId, connectorId: members[0].id } : undefined,
	);

	const { enableAll, disable } = writer;
	const computer = useComputerSwitches(writer, device.current ? localFiles : undefined, actions.refresh);
	const granted = instances.filter((item) =>
		members.some(
			(member) => memberGrant(member, [item]) || (item.scope === "folder" && member.id === item.connectorId),
		),
	);
	const folderStatus =
		device.current && granted.some((item) => item.connectorId === "apple-files")
			? localFiles?.permissionStatus?.("apple-files")
			: undefined;
	const folderHint =
		folderStatus === "unavailable"
			? t("connectors.appleFiles.unavailable")
			: isGrantBlocked("apple-files", folderStatus)
				? t("connectors.appleFiles.expired")
				: undefined;
	const waiting =
		!folderHint &&
		!snapshotUnavailable &&
		device.status === "online" &&
		granted.some(
			(item) =>
				item.status === "offline" &&
				(!direct || item.scope === "device") &&
				(!mobileGrant(device, item) ||
					(device.current && isGrantBlocked(item.connectorId, localFiles?.permissionStatus?.(item.connectorId)))),
		);
	const online = instances.filter((item) => item.status === "online");
	const needsSettings =
		waiting && device.current && localFiles?.openPermissionSettings
			? granted.find(
					({ connectorId, status }) =>
						status === "offline" && needsSettingsWhenOffline(connectorId, localFiles.permissionStatus?.(connectorId)),
				)
			: undefined;
	const voiceMemos = granted.find((item) => item.connectorId === "apple-voice-memos" && item.status === "offline");
	const voiceMemosStatus = localFiles?.permissionStatus?.("apple-voice-memos");
	const canRestoreVoiceMemos =
		waiting &&
		device.current &&
		voiceMemos &&
		localFiles?.prepare &&
		voiceMemosStatus !== undefined &&
		voiceMemosStatus !== "granted" &&
		voiceMemosStatus !== "limited" &&
		voiceMemosStatus !== "unsupported";
	async function restoreVoiceMemos() {
		if (busy || !localFiles?.prepare || !voiceMemos) return;
		setBusy(voiceMemos.connectorId);
		setError(null);
		try {
			await localFiles.prepare(voiceMemos.connectorId);
		} catch (failure) {
			setError({
				id: voiceMemos.connectorId,
				key: nativePermissionErrorKey(failure),
				permissionTarget: voiceMemos.connectorId,
			});
		} finally {
			setBusy(null);
		}
	}

	const [slow, setSlow] = useState(false);
	useEffect(() => {
		setSlow(false);
		if (!waiting) return;
		const timer = setTimeout(() => setSlow(true), WAITING_TIMEOUT_MS);
		return () => clearTimeout(timer);
	}, [waiting]);

	/** Remove this device's grants of the connector outright, the one close that is not a single switch. */
	async function cancelAll() {
		if (snapshotUnavailable || busy || direct) return;
		setBusy("cancel");
		setError(null);
		try {
			const results = await Promise.allSettled(
				granted
					.filter((item) => item.status === "offline")
					.map(async (grant) => {
						const local =
							device.current && localFiles
								? localFiles.revoke(grant.id, grant.connectorId).catch(() => {})
								: Promise.resolve();
						await Promise.all([local, actions.remove.mutateAsync(grant.id)]);
					}),
			);
			if (results.some((result) => result.status === "rejected")) throw new Error("disconnect_failed");
		} catch {
			setError({ id: "cancel", key: "connectors.disconnectFailed" });
		} finally {
			await actions.refresh();
			setBusy(null);
		}
	}

	async function run(id: string, targets: readonly MemberDefinition[], on: boolean, mayResume = true) {
		if (snapshotUnavailable || busy) return;
		const needsOsPrepare = on && Boolean(localFiles?.prepare) && targets.some((member) => requiresOsPrepare(member.id));
		setBusy(id);
		setError(null);
		if (!needsOsPrepare) setOptimistic((prev) => ({ ...prev, [id]: on }));
		let permissionTarget: ConnectorId | undefined;
		try {
			if (!on) {
				const results = await Promise.allSettled(targets.map(disable));
				if (results.some((result) => result.status === "rejected")) throw new Error("disconnect_failed");
				return;
			}
			await enableAll(
				targets,
				(target) => {
					permissionTarget = target;
				},
				() => {
					if (needsOsPrepare) setOptimistic((prev) => ({ ...prev, [id]: true }));
				},
			);
			await onApplied?.();
		} catch (failure) {
			if (shouldSwallowCancel(permissionTarget, failure)) return;
			const key =
				connectorQuestion && failure instanceof Error && "code" in failure && failure.code === "request_changed"
					? "connectors.settingCardChanged"
					: !on
						? "connectors.disconnectFailed"
						: targets.some((member) => requiresOsPrepare(member.id))
							? nativePermissionErrorKey(failure)
							: "connectors.connectFailed";
			setError({
				id,
				key,
				permissionTarget,
				retry:
					mayResume && key === "connectors.systemPermissionDenied" && hasPermissionSettings(permissionTarget)
						? targets
						: undefined,
			});
		} finally {
			await actions.refresh();
			setOptimistic((prev) => {
				if (!(id in prev)) return prev;
				const next = { ...prev };
				delete next[id];
				return next;
			});
			setBusy(null);
		}
	}
	const recoveredPermission = error?.permissionTarget && localFiles?.permissionStatus?.(error.permissionTarget);
	const resume = useEffectEvent(() => {
		if (!error?.retry) return;
		const targets = error.retry.filter((member) => !grantOf(member) && canGrant(member));
		if (targets.length) void run(error.id, targets, true, false);
		else setError(null);
	});
	useEffect(() => {
		if (!busy && (recoveredPermission === "granted" || recoveredPermission === "limited")) resume();
	}, [busy, recoveredPermission]);

	const deviceLine = `${t(`me.devices.platforms.${device.platform}`)}${device.current ? ` · ${t("me.account.sessionCurrent")}` : ""}${!snapshotUnavailable && device.status === "offline" ? ` · ${t("me.devices.offline")}` : ""}`;

	async function openSettings(id: ConnectorId) {
		setSettingsFailure(null);
		try {
			await localFiles?.openPermissionSettings?.(id);
		} catch {
			setSettingsFailure(id);
		}
	}

	function errorOf(id: string) {
		if (error?.id !== id) return undefined;
		const permissionTarget =
			error.permissionTarget ??
			(members.find((member) => member.id.startsWith("apple-"))?.id as ConnectorId | undefined);
		const isPermissionDenied = error.key === "connectors.systemPermissionDenied";
		const settings =
			isPermissionDenied &&
			hasPermissionSettings(permissionTarget) &&
			device.current &&
			localFiles?.openPermissionSettings;
		if (error.retry && (recoveredPermission === "granted" || recoveredPermission === "limited")) return undefined;
		return (
			<>
				{t(isPermissionDenied ? permissionDeniedDisplayKey(device.platform, permissionTarget) : error.key)}
				{settings && permissionTarget ? (
					<button
						type="button"
						className="ms-[var(--spacing-2)] text-[var(--color-accent-text)] underline"
						onClick={() => void openSettings(permissionTarget)}
					>
						{t("connectors.openSystemSettings")}
					</button>
				) : null}
			</>
		);
	}

	/** One capability's switch. Alone in its connector, the row stands for the device and carries its name. */
	function memberSwitch(member: MemberDefinition, alone = false) {
		const paired = alone && applePair;
		const id = paired || member.id;
		const key = memberKey(member);
		// A paired switch revokes any existing access, even when only one scope is present.
		const instance = grantOf(member);
		const control = direct && computerCapability(member);
		const granted = computer.pending[id]?.on ?? optimistic[id] ?? (paired ? members.some(grantOf) : Boolean(instance));
		const subtitle =
			instance && selectedPhotosOnly(instance)
				? `${deviceLine} · ${t("connectors.selectedPhotosOnly")}`
				: paired && granted && members.some((item) => !grantOf(item)) && busy !== id
					? `${deviceLine} · ${t("connectors.connectedPartially")}`
					: deviceLine;
		const connectable = paired ? addable.length > 0 : canGrant(member);
		const memberWaiting = direct && waiting && instance && !memberGrant(member, online) && slow;
		const awaitingOsPrompt =
			busy === id &&
			Boolean(localFiles?.prepare) &&
			(paired ? members : [member]).some((item) => requiresOsPrepare(item.id)) &&
			!granted;
		const onDevice =
			!snapshotUnavailable && !direct && !granted && !connectable && device.status === "online" ? (
				<DeviceText
					embedded
					name={deviceDisplayName(device)}
					status={device.status}
					text={t("connectors.onDevice", { device: deviceDisplayName(device) })}
				/>
			) : undefined;
		const hint =
			member.id === "local-files"
				? t("connectors.readScope")
				: member.id === "computer-control"
					? t("connectors.fileToolsScope")
					: undefined;
		return (
			<ListSwitch
				key={id}
				leading={alone ? null : <ConnectorArtwork id={member.id} size={28} />}
				title={
					alone ? (
						<DeviceReference
							embedded
							name={deviceDisplayName(device)}
							status={snapshotUnavailable ? undefined : device.status}
						/>
					) : (
						t(`connectors.${key}.name`)
					)
				}
				// The terminal's, desktop control's and browser rows carry the full consequence all the time, not
				// only while off: each is a capability that lets the Bot act on the device without asking again
				// (TOOLS-V3 §4, desktop control design §5, browser.md §2).
				subtitle={
					<>
						{folderHint ?? hint ?? onDevice ?? (alone ? subtitle : t(`connectors.${key}.description`))}
						{(memberWaiting || awaitingOsPrompt) && (
							<span className="block text-[var(--color-text-secondary)]">
								{t(memberWaiting ? "connectors.sheet.waitingTimeout" : "connectors.sheet.waitingAuth")}
							</span>
						)}
					</>
				}
				checked={granted}
				busy={busy === id}
				disabled={snapshotUnavailable || busy !== null || (!granted && !connectable)}
				error={errorOf(id)}
				onChange={(on) => {
					if (control) computer.change(id, [member], on);
					else void run(id, paired ? (on ? addable : members) : [member], on);
				}}
			/>
		);
	}

	const noteClass =
		"flex items-center gap-[var(--spacing-3)] px-[var(--spacing-4)] py-[var(--spacing-2)] text-caption text-[var(--color-text-tertiary)]";
	const extras = (
		<>
			{!snapshotUnavailable && device.status === "offline" ? (
				<li className={noteClass}>
					{direct && <WifiOff size={16} aria-hidden />}
					<span className="min-w-0 flex-1">{t("connectors.sheet.deviceOffline")}</span>
					{onRetry ? (
						<Button size="sm" onClick={onRetry}>
							{t("connectors.sheet.retry")}
						</Button>
					) : null}
				</li>
			) : null}
			{!snapshotUnavailable &&
			!device.current &&
			device.status === "online" &&
			(!granted.length || waiting) &&
			members.length > 1 &&
			!applePair ? (
				<li className={noteClass}>
					<DeviceText
						device={device}
						name={deviceDisplayName(device)}
						status={device.status}
						text={t("connectors.onDevice", { device: deviceDisplayName(device) })}
					/>
				</li>
			) : null}
			{waiting && !direct ? (
				<li className={noteClass}>
					<span className="min-w-0 flex-1">
						{needsSettings
							? t("connectors.sheet.permissionNeeded")
							: canRestoreVoiceMemos
								? t("connectors.appleVoiceMemos.restoreHint")
								: slow
									? t("connectors.sheet.waitingTimeout")
									: t("connectors.sheet.waitingAuth")}
					</span>
					{needsSettings ? (
						<Button size="sm" disabled={busy !== null} onClick={() => void openSettings(needsSettings.connectorId)}>
							{t("connectors.openSystemSettings")}
						</Button>
					) : canRestoreVoiceMemos ? (
						<Button
							size="sm"
							loading={busy === "apple-voice-memos"}
							disabled={busy !== null}
							onClick={() => void restoreVoiceMemos()}
						>
							{t("connectors.appleVoiceMemos.restore")}
						</Button>
					) : null}
					<Button size="sm" disabled={busy !== null} onClick={() => void cancelAll()}>
						{t("connectors.sheet.cancelWaiting")}
					</Button>
				</li>
			) : null}
			{settingsFailure &&
			(needsSettings?.connectorId === settingsFailure ||
				(error && recoveredPermission !== "granted" && recoveredPermission !== "limited")) ? (
				<li
					role="alert"
					className="px-[var(--spacing-4)] pb-[var(--spacing-2)] text-caption text-[var(--color-danger)]"
				>
					{t("connectors.openSystemSettingsFailed")}
				</li>
			) : null}
			{error?.id === "cancel" ? (
				<li
					role="alert"
					className="px-[var(--spacing-4)] pb-[var(--spacing-2)] text-caption text-[var(--color-danger)]"
				>
					{t(error.key)}
				</li>
			) : null}
		</>
	);
	const read = members.find((member) => member.id === "local-files");
	const write = members.find((member) => member.id === "computer-control");
	const hasRead = !!read && !!grantOf(read);
	const hasWrite = !!write && !!grantOf(write);
	const legacy = hasWrite && !hasRead;
	const filesOn = computer.pending.files?.on ?? (hasRead || hasWrite);
	// Closing must revoke write before read. A partial legacy grant is never expanded just by displaying it.
	const fileMembers = [read, write].filter((m): m is MemberDefinition => !!m);
	const files = (
		<ListSwitch
			key="files"
			leading={<ConnectorArtwork id="local-files" size={28} />}
			title={t("connectors.fileAccess.name")}
			subtitle={t(
				legacy
					? "connectors.fileAccess.repair"
					: !write
						? "connectors.readScope"
						: hasRead && !hasWrite
							? "connectors.fileAccess.readHint"
							: "connectors.fileAccess.writeHint",
			)}
			checked={filesOn}
			disabled={snapshotUnavailable || (!filesOn && (!read || !fileMembers.every(canGrant)))}
			onChange={(on) => {
				// Undoing a pending close must not turn a legacy read-only grant into read/write.
				const previous = computer.pending.files?.targets;
				const targets = previous ?? (on ? fileMembers : fileMembers.filter(grantOf));
				computer.change("files", targets, on);
			}}
		/>
	);
	if (direct)
		return (
			<>
				{members.map((member) => {
					if (member === write) return read ? null : files;
					return member === read ? files : memberSwitch(member);
				})}
				{Object.entries(computer.errors).map(([id, message]) => {
					const member = members.find((item) => item.id === id);
					if (!message || (!member && id !== "files")) return null;
					const name = member ? t(`connectors.${memberKey(member)}.name`) : t("connectors.fileAccess.name");
					return (
						<li
							key={id}
							role="alert"
							className="px-[var(--spacing-4)] py-[var(--spacing-2)] text-caption text-[var(--color-danger)]"
						>
							{name} · {t(message)}
						</li>
					);
				})}
				{read && (
					<DeviceFolders
						snapshotUnavailable={snapshotUnavailable}
						device={device}
						instances={instances}
						localFiles={localFiles}
					/>
				)}
				{members.map((member) => {
					const browserGrant = member.id === BROWSER_MEMBER && grantOf(member);
					if (
						browserGrant &&
						device.current &&
						(device.platform === "macos" || device.platform === "windows") &&
						device.status === "online" &&
						!snapshotUnavailable
					)
						return <BrowserEngineSetting key={browserGrant.id} grant={browserGrant} />;
					if (member.id === DESKTOP_MEMBER && screenRecording)
						return <DesktopPermissions key="screenRecording" access={screenRecording} />;
					return null;
				})}
				{extras}
				{!snapshotUnavailable && onTry && (
					<DeviceTrial
						device={device}
						members={legacy ? members.filter((member) => member !== write) : members}
						grants={granted}
						onTry={onTry}
					/>
				)}
			</>
		);
	const only = members[0];
	return (
		<>
			{only && memberSwitch(only, true)}
			{extras}
		</>
	);
}
