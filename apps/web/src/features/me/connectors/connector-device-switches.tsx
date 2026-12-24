import type { ConnectorId, ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { Button, ListSwitch } from "@yonder/ui-components";
import { useConnectorActions } from "@yonder/ui-data";
import { WifiOff } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { deviceDisplayName } from "../components/devices-section.tsx";
import { ConnectorArtwork } from "./connector-artwork.tsx";
import {
	hasPermissionSettings,
	isGrantBlocked,
	limitedReadSkippedWrite,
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
import { type FileAccess, FileAccessSelect } from "./file-access-select.tsx";
import type { BrowserStatus } from "./local-files-adapter.ts";
import { BROWSER_MEMBER, canConfigureConnector, type LocalFilesAdapter } from "./local-files-adapter.ts";
import { ScreenRecordingPermission } from "./screen-recording-permission.tsx";

export interface DeviceSwitchesProps {
	/** The catalog entries drawn as one connector; one entry means no expansion. */
	members: readonly MemberDefinition[];
	device: DeviceSummary;
	/** What this device has granted, folder grants included. */
	instances: readonly ConnectorInstance[];
	localFiles?: LocalFilesAdapter | undefined;
	snapshotUnavailable?: boolean | undefined;
	/** Refetch devices and grants; the retry mark on a dropped device calls it. */
	onRetry?: (() => void) | undefined;
	/** Draw the "连接" button when this device has nothing granted yet (the device the panel was opened from). */
	connectButton?: boolean | undefined;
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

export function DeviceSwitches({
	members: allMembers,
	capabilityFilter,
	device,
	instances,
	localFiles: adapter,
	snapshotUnavailable = false,
	onRetry,
	connectButton,
	direct,
	onTry,
}: DeviceSwitchesProps) {
	const { t } = useTranslation();
	const actions = useConnectorActions();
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
	/** The device's own `bsk` state, read once the browser row is opened. `null` until it answers. */
	const [browser, setBrowser] = useState<BrowserStatus | null>(null);
	const [installing, setInstalling] = useState(false);
	const applePair = applePairKey(members[0]?.id ?? "");
	const grantOf = (member: MemberDefinition) => memberGrant(member, instances);
	const canGrant = (member: MemberDefinition) =>
		device.status === "online" && canConfigureConnector(device, member, localFiles);
	const addable = members.filter((member) => !grantOf(member) && canGrant(member));
	const { enable, disable } = deviceGrantActions(device, instances, localFiles, actions);
	/** Read the device's bsk state again, after an install, so the row flips to its new step. */
	async function readBrowser() {
		if (!localFiles?.browserStatus) return;
		try {
			setBrowser(await localFiles.browserStatus());
		} catch {
			setBrowser(null);
		}
	}
	const browserStatus = localFiles?.browserStatus;
	// The browser row's hint and install button come from the device; read them as soon as the panel
	// that holds the row exists, so the row is never a switch with no explanation under it. `browserStatus`
	// is the adapter's stable function, so the read runs once per adapter rather than per render.
	const hasBrowser = members.some((member) => member.id === BROWSER_MEMBER);
	useEffect(() => {
		if (!device.current || !hasBrowser || !browserStatus) return;
		let active = true;
		void browserStatus()
			.then((next) => {
				if (active) setBrowser(next);
			})
			.catch(() => {
				if (active) setBrowser(null);
			});
		return () => {
			active = false;
		};
	}, [device.current, hasBrowser, browserStatus]);

	const granted = instances.filter((item) =>
		members.some(
			(member) => memberGrant(member, [item]) || (item.scope === "folder" && member.id === item.connectorId),
		),
	);
	const waiting =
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
			const prepared: MemberDefinition[] = [];
			const skippedWrites = new Set<string>();
			for (const member of targets) {
				if (skippedWrites.has(member.id)) continue;
				if (localFiles?.prepare && requiresOsPrepare(member.id)) {
					permissionTarget = member.id;
					const status = await localFiles.prepare(permissionTarget);
					const skipped = limitedReadSkippedWrite(member.id, status);
					if (skipped) skippedWrites.add(skipped);
					permissionTarget = undefined;
				}
				prepared.push(member);
			}
			if (needsOsPrepare) setOptimistic((prev) => ({ ...prev, [id]: true }));
			for (const member of prepared) await enable(member);
		} catch (failure) {
			if (shouldSwallowCancel(permissionTarget, failure)) return;
			const key = !on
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
		const granted = optimistic[id] ?? (paired ? members.some(grantOf) : Boolean(instance));
		const subtitle =
			instance && selectedPhotosOnly(instance)
				? `${deviceLine} · ${t("connectors.selectedPhotosOnly")}`
				: paired && granted && members.some((item) => !grantOf(item)) && busy !== id
					? `${deviceLine} · ${t("connectors.connectedPartially")}`
					: deviceLine;
		const connectable = paired ? addable.length > 0 : canGrant(member);
		const memberWaiting = direct && waiting && instance && !memberGrant(member, online);
		const awaitingOsPrompt =
			busy === id &&
			Boolean(localFiles?.prepare) &&
			(paired ? members : [member]).some((item) => requiresOsPrepare(item.id)) &&
			!granted;
		const onDevice =
			!snapshotUnavailable && !direct && !granted && !connectable && device.status === "online"
				? t("connectors.onDevice", { device: deviceDisplayName(device) })
				: undefined;
		const hint =
			member.id === BROWSER_MEMBER
				? browserHint()
				: member.id === "local-files"
					? t("connectors.readScope")
					: member.id === "computer-control"
						? t("connectors.fileToolsScope")
						: undefined;
		return (
			<ListSwitch
				key={id}
				leading={alone ? null : <ConnectorArtwork id={member.id} size={28} />}
				title={alone ? deviceDisplayName(device) : t(`connectors.${key}.name`)}
				// The terminal's, desktop control's and browser rows carry the full consequence all the time, not
				// only while off: each is a capability that lets the Bot act on the device without asking again
				// (TOOLS-V3 §4, desktop control design §5, browser.md §2).
				subtitle={
					<>
						{hint ?? onDevice ?? (alone ? subtitle : t(`connectors.${key}.description`))}
						{(memberWaiting || awaitingOsPrompt) && (
							<span className="block text-[var(--color-text-secondary)]">
								{t(memberWaiting && slow ? "connectors.sheet.waitingTimeout" : "connectors.sheet.waitingAuth")}
							</span>
						)}
					</>
				}
				checked={granted}
				busy={busy === id}
				disabled={snapshotUnavailable || busy !== null || (!granted && !connectable)}
				error={errorOf(id)}
				onChange={(on) => void run(id, paired ? (on ? addable : members) : [member], on)}
			/>
		);
	}

	/**
	 * What the browser row says near its switch: the consequence all the time, then — when bsk is not
	 * yet usable — the device's own next step, and, when bsk is missing, a single install button. No
	 * other UI.
	 */
	function browserHint() {
		const description = t("connectors.browser.description");
		if (!browser) return description;
		const installable = !snapshotUnavailable && !browser.installed && Boolean(browser.install) && device.current;
		return (
			<>
				{description} {browser.hint}
				{installable ? (
					<button
						type="button"
						className="ms-[var(--spacing-2)] text-[var(--color-accent-text)] underline"
						disabled={installing}
						// It sits inside the row's `<label>`: without this, clicking install would also flip the switch.
						onClick={(event) => {
							event.preventDefault();
							event.stopPropagation();
							void installBrowser();
						}}
					>
						{installing ? t("connectors.browser.installing") : t("connectors.browser.install")}
					</button>
				) : null}
			</>
		);
	}

	async function installBrowser() {
		if (!localFiles?.installBrowser || installing) return;
		setInstalling(true);
		setError(null);
		try {
			await localFiles.installBrowser();
			await readBrowser();
		} catch {
			setError({ id: BROWSER_MEMBER, key: "connectors.browser.installFailed" });
		} finally {
			setInstalling(false);
		}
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
				<li className={noteClass}>{t("connectors.onDevice", { device: deviceDisplayName(device) })}</li>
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
			{error?.id === "master" ? (
				<li
					role="alert"
					className="px-[var(--spacing-4)] pb-[var(--spacing-2)] text-caption text-[var(--color-danger)]"
				>
					{errorOf("master")}
				</li>
			) : null}
			{!direct &&
			!applePair &&
			device.platform !== "android" &&
			connectButton &&
			!granted.length &&
			addable.length > 0 ? (
				<li className="px-[var(--spacing-4)] py-[var(--spacing-3)]">
					{(() => {
						const connectTargetId = members.length === 1 && members[0] ? members[0].id : "master";
						return (
							<Button
								variant="primary"
								loading={busy === connectTargetId}
								disabled={busy !== null}
								onClick={() => void run(connectTargetId, addable, true)}
							>
								{t("connectors.sheet.connectNow")}
							</Button>
						);
					})()}
				</li>
			) : null}
		</>
	);
	const read = members.find((member) => member.id === "local-files");
	const write = members.find((member) => member.id === "computer-control");
	const hasRead = !!read && !!grantOf(read);
	const hasWrite = !!write && !!grantOf(write);
	const legacy = hasWrite && !hasRead;
	const canRead = hasRead || (!!read && canGrant(read));
	const canWrite = canRead && ((hasWrite && !legacy) || (!!write && canGrant(write)));
	async function changeFiles(level: FileAccess) {
		if (snapshotUnavailable || busy || (level !== "off" && !canRead) || (level === "write" && !canWrite)) return;
		setBusy("files");
		setError(null);
		let granting = false;
		try {
			if ((legacy || level !== "write") && hasWrite && write) await disable(write);
			if (level === "off") {
				if (read && hasRead) await disable(read);
				return;
			}
			granting = true;
			if (!hasRead && read) await enable(read);
			if (level === "write" && (!hasWrite || legacy) && write) await enable(write);
		} catch {
			setError({ id: "files", key: granting ? "connectors.connectFailed" : "connectors.disconnectFailed" });
		} finally {
			setBusy(null);
		}
	}
	const files = (
		<li key="files" className="flex flex-col gap-1 px-[var(--spacing-4)] py-[var(--spacing-3)]">
			<div className="flex flex-wrap items-center gap-[var(--spacing-3)]">
				<ConnectorArtwork id="local-files" size={28} />
				<span className="flex-1 whitespace-nowrap text-body font-medium">{t("connectors.fileAccess.name")}</span>
				{!hasRead && !hasWrite ? (
					<Button
						size="sm"
						variant="primary"
						pill
						loading={busy === "files"}
						disabled={snapshotUnavailable || busy !== null || !canRead}
						onClick={() => void changeFiles(canWrite ? "write" : "read")}
					>
						{t("connectors.sheet.authorize")}
					</Button>
				) : (
					<FileAccessSelect
						value={legacy ? "legacy" : hasWrite ? "write" : hasRead ? "read" : "off"}
						disabled={snapshotUnavailable || busy !== null || (!hasWrite && !canRead)}
						canRead={canRead}
						canWrite={canWrite}
						onChange={(value) => void changeFiles(value)}
					/>
				)}
			</div>
			<div className="text-caption text-[var(--color-text-secondary)]">
				{t(
					legacy
						? "connectors.fileAccess.repair"
						: hasWrite
							? "connectors.fileAccess.writeHint"
							: hasRead
								? "connectors.fileAccess.readHint"
								: "connectors.fileAccess.offHint",
				)}
				{waiting &&
					((read && hasRead && !memberGrant(read, online)) || (write && hasWrite && !memberGrant(write, online))) && (
						<span className="block">
							{t(slow ? "connectors.sheet.waitingTimeout" : "connectors.sheet.waitingAuth")}
						</span>
					)}
			</div>
			{error?.id === "files" && (
				<span role="alert" className="text-caption text-[var(--color-danger)]">
					{errorOf("files")}
				</span>
			)}
		</li>
	);
	if (direct)
		return (
			<>
				{members.flatMap((member) => {
					if (member === write) return read ? [] : [files];
					if (member === read)
						return [
							files,
							<DeviceFolders
								snapshotUnavailable={snapshotUnavailable}
								key="folders"
								device={device}
								instances={instances}
								localFiles={localFiles}
							/>,
						];
					const row = memberSwitch(member);
					if (member.id === DESKTOP_MEMBER && screenRecording)
						return [row, <ScreenRecordingPermission key="screenRecording" access={screenRecording} />];
					return [row];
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
