import type { ConnectorId, ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { Button, ListSwitch } from "@yonder/ui-components";
import { useConnectorActions } from "@yonder/ui-data";
import { useEffect, useEffectEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { deviceDisplayName } from "../components/devices-section.tsx";
import { ConnectorArtwork } from "./connector-artwork.tsx";
import { deviceGrantActions } from "./connector-device-grants.ts";
import { DeviceMasterRow } from "./connector-device-master-row.tsx";
import {
	applePairKey,
	type MemberDefinition,
	masterMember,
	masterState,
	memberGrant,
	memberKey,
} from "./connector-groups.ts";
import type { BrowserStatus } from "./local-files-adapter.ts";
import { BROWSER_MEMBER, canConfigureConnector, type LocalFilesAdapter } from "./local-files-adapter.ts";

export interface DeviceSwitchesProps {
	/** The catalog entries drawn as one connector; one entry means no expansion. */
	members: readonly MemberDefinition[];
	device: DeviceSummary;
	/** What this device has granted, folder grants included. */
	instances: readonly ConnectorInstance[];
	localFiles?: LocalFilesAdapter | undefined;
	/** Refetch devices and grants; the retry mark on a dropped device calls it. */
	onRetry?: (() => void) | undefined;
	/** Draw the "连接" button when this device has nothing granted yet (the device the panel was opened from). */
	connectButton?: boolean | undefined;
}

/** How long a grant may sit unready on an online device before the row says it is taking long. */
export const WAITING_TIMEOUT_MS = 60_000;

function hasPermissionSettings(id?: ConnectorId) {
	return id?.startsWith("apple-") || (id?.startsWith("android-") && id !== "android-files" && id !== "android-clock");
}

type SwitchError = {
	id: string;
	key: string;
	permissionTarget?: ConnectorId | undefined;
	retry?: readonly MemberDefinition[] | undefined;
};

/**
 * One device inside a connector: a master switch that grants or revokes every member at once, and
 * under it, opened by tapping the row anywhere but the switch, one switch per member. A connector
 * with a single member is just that switch.
 */
export function DeviceSwitches({
	members,
	device,
	instances,
	localFiles,
	onRetry,
	connectButton,
}: DeviceSwitchesProps) {
	const { t } = useTranslation();
	const actions = useConnectorActions();
	const panel = useId();
	const screenRecording = device.current && device.platform === "macos" && localFiles?.screenRecording;
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState<SwitchError | null>(null);
	/** The device's own `bsk` state, read once the browser row is opened. `null` until it answers. */
	const [browser, setBrowser] = useState<BrowserStatus | null>(null);
	const [installing, setInstalling] = useState(false);
	const state = masterState(members, instances);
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

	const granted = instances.filter((item) => members.some((member) => member.id === item.connectorId));
	const waiting = device.status === "online" && granted.some((item) => item.status === "offline");
	const needsSettings =
		waiting && device.current && localFiles?.openPermissionSettings
			? granted.find(
					({ connectorId, status }) =>
						status === "offline" &&
						hasPermissionSettings(connectorId) &&
						((connectorId.startsWith("android-") && localFiles.permissionStatus?.(connectorId) === "undetermined") ||
							localFiles.permissionStatus?.(connectorId) === "denied" ||
							localFiles.permissionStatus?.(connectorId) === "restricted"),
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
				key: permissionError(failure),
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
		if (busy) return;
		setBusy("cancel");
		setError(null);
		try {
			const results = await Promise.allSettled(
				granted.map(async (grant) => {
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
		if (busy) return;
		setBusy(id);
		setError(null);
		let permissionTarget: ConnectorId | undefined;
		try {
			if (!on) {
				const results = await Promise.allSettled(targets.map(disable));
				if (results.some((result) => result.status === "rejected")) throw new Error("disconnect_failed");
				return;
			}
			const prepared: MemberDefinition[] = [];
			let limitedContacts = false;
			for (const member of targets) {
				if (limitedContacts && member.id === "apple-contacts-write") continue;
				if (localFiles?.prepare && (member.id.startsWith("apple-") || member.id.startsWith("android-"))) {
					permissionTarget = member.id as ConnectorId;
					const status = await localFiles.prepare(permissionTarget);
					limitedContacts = member.id === "apple-contacts" && status === "limited";
					permissionTarget = undefined;
				}
				prepared.push(member);
			}
			for (const member of prepared) await enable(member);
		} catch (failure) {
			if (permissionTarget === "android-files" && failure instanceof Error && failure.message === "cancelled") return;
			const key = !on
				? "connectors.disconnectFailed"
				: targets.some((member) => member.id.startsWith("apple-") || member.id.startsWith("android-"))
					? permissionError(failure)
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

	const deviceLine = `${t(`me.devices.platforms.${device.platform}`)}${device.current ? ` · ${t("me.account.sessionCurrent")}` : ""}${device.status === "offline" ? ` · ${t("me.devices.offline")}` : ""}`;

	function permissionError(failure: unknown) {
		switch (failure instanceof Error ? failure.message : "") {
			case "permission_denied":
				return "connectors.systemPermissionDenied";
			case "notes_unavailable":
				return "connectors.appleNotes.unavailable";
			case "voice_memos_unavailable":
				return "connectors.appleVoiceMemos.unavailable";
			case "voice_memos_unsupported":
				return "connectors.appleVoiceMemos.unsupported";
			default:
				return "connectors.connectFailed";
		}
	}

	async function openSettings(id: ConnectorId) {
		try {
			await localFiles?.openPermissionSettings?.(id);
		} catch {
			setError({ id, key: "connectors.connectFailed" });
		}
	}

	function errorOf(id: string) {
		if (error?.id !== id) return undefined;
		const permissionTarget =
			error.permissionTarget ??
			(members.find((member) => member.id.startsWith("apple-"))?.id as ConnectorId | undefined);
		const settings =
			error.key === "connectors.systemPermissionDenied" &&
			hasPermissionSettings(permissionTarget) &&
			device.current &&
			localFiles?.openPermissionSettings;
		if (error.retry && (recoveredPermission === "granted" || recoveredPermission === "limited")) return undefined;
		return (
			<>
				{t(error.key)}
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
		const granted = paired ? state !== "off" : Boolean(grantOf(member));
		const connectable = paired ? addable.length > 0 : canGrant(member);
		const onDevice =
			!granted && !connectable && device.status === "online"
				? t("connectors.onDevice", { device: deviceDisplayName(device) })
				: undefined;
		const hint =
			member.id === BROWSER_MEMBER
				? browserHint()
				: paired && state === "mixed"
					? `${deviceLine} · ${t("connectors.connectedPartially")}`
					: undefined;
		return (
			<ListSwitch
				key={id}
				leading={alone ? null : <ConnectorArtwork id={member.id} size={28} />}
				title={alone ? deviceDisplayName(device) : t(`connectors.${key}.name`)}
				// The terminal's, desktop control's and browser rows carry the full consequence all the time, not
				// only while off: each is a capability that lets the Bot act on the device without asking again
				// (TOOLS-V3 §4, desktop control design §5, browser.md §2).
				subtitle={hint ?? onDevice ?? (alone ? deviceLine : t(`connectors.${key}.description`))}
				checked={granted}
				busy={busy === id}
				disabled={busy !== null || (!granted && !connectable)}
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
		const installable = !browser.installed && Boolean(browser.install) && device.current;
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
			{device.status === "offline" ? (
				<li className={noteClass}>
					<span className="min-w-0 flex-1">{t("connectors.sheet.deviceOffline")}</span>
					{onRetry ? (
						<Button size="sm" onClick={onRetry}>
							{t("connectors.sheet.retry")}
						</Button>
					) : null}
				</li>
			) : null}
			{!device.current &&
			device.status === "online" &&
			(!granted.length || waiting) &&
			members.length > 1 &&
			!applePair ? (
				<li className={noteClass}>{t("connectors.onDevice", { device: deviceDisplayName(device) })}</li>
			) : null}
			{waiting ? (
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
			{error?.id === "cancel" ? (
				<li
					role="alert"
					className="px-[var(--spacing-4)] pb-[var(--spacing-2)] text-caption text-[var(--color-danger)]"
				>
					{t(error.key)}
				</li>
			) : null}
			{!applePair && device.platform !== "android" && connectButton && !granted.length && addable.some(masterMember) ? (
				<li className="px-[var(--spacing-4)] py-[var(--spacing-3)]">
					<Button
						variant="primary"
						loading={busy === "master"}
						disabled={busy !== null}
						onClick={() => void run("master", addable.filter(masterMember), true)}
					>
						{t("connectors.sheet.connectNow")}
					</Button>
				</li>
			) : null}
		</>
	);
	const only = applePair || members.length === 1 ? members[0] : undefined;
	if (only)
		return (
			<>
				{memberSwitch(only, true)}
				{extras}
			</>
		);

	const on = state !== "on" && addable.some(masterMember);
	const targets = on
		? addable.filter(masterMember)
		: members.filter((member) => grantOf(member) && masterMember(member));
	return (
		<DeviceMasterRow
			device={device}
			panel={panel}
			open={open}
			onToggle={() => setOpen((value) => !value)}
			state={state}
			busy={busy}
			masterDisabled={state === "off" && !addable.some(masterMember)}
			onMaster={() => void run("master", targets, on)}
			error={
				error?.id === "master" ? (
					<p
						role="alert"
						className="px-[var(--spacing-4)] pb-[var(--spacing-2)] text-caption text-[var(--color-danger)]"
					>
						{errorOf("master")}
					</p>
				) : null
			}
			members={members}
			memberSwitch={(id) => {
				const member = members.find((item) => item.id === id);
				return member ? memberSwitch(member) : null;
			}}
			screenRecording={screenRecording}
			extras={extras}
		/>
	);
}
