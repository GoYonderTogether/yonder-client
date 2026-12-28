import { InteractionCardActions } from "@yonder/chat-presentation";
import {
	type ConnectorId,
	type DesktopPermission,
	isSettingId,
	SETTINGS_CATALOG,
	type SettingId,
} from "@yonder/protocol";
import { Button, InlineError, ListGroup, ListOption, LoadingRow } from "@yonder/ui-components";
import {
	useConnectorActions,
	useConnectorCatalog,
	useConnectors,
	useData,
	useDevices,
	useLocalePreference,
	useNotificationPreferences,
	useTheme,
	useUpdateNotificationPreferences,
} from "@yonder/ui-data";
import { THEME_CHOICES } from "@yonder/ui-tokens";
import { SlidersHorizontal } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { DesktopCloseBehavior } from "../app/desktop-close-behavior.tsx";
import { SoundSwitch } from "../app/notification-settings.tsx";
import { panelPath } from "../app/settings-navigation.ts";
import {
	nativePermissionErrorKey,
	permissionDeniedDisplayKey,
	shouldSwallowCancel,
} from "../features/me/connectors/connector-descriptors.ts";
import { deviceGrantActions } from "../features/me/connectors/connector-device-grants.ts";
import {
	applePairKey,
	DESKTOP_MEMBER,
	groupConnectors,
	memberGrant,
	TERMINAL_MEMBER,
} from "../features/me/connectors/connector-groups.ts";
import { snapshotUnavailable } from "../features/me/connectors/connector-status.ts";
import {
	BROWSER_MEMBER,
	canConfigureConnector,
	type MemberDefinition,
	type ScreenRecordingAccess,
} from "../features/me/connectors/local-files-adapter.ts";
import { desktopPermissions, useDesktopPermissions } from "../features/me/connectors/screen-recording-permission.tsx";
import { useLocalFilesAdapter } from "../lib/local-files.ts";
import type { MacDesktopPermission } from "../lib/mac-permissions.ts";
import { messageSoundAvailable, messageSoundEnabled, setMessageSoundEnabled } from "../lib/message-sound.ts";

type Actions = { disabled: boolean; skip: ReactNode; onApplied: () => void };
type Props = Actions & {
	resumeKey?: string | undefined;
	panelQuestion?: { conversationId: string; personId: string; version: number } | undefined;
	settingCardId?: string | undefined;
	setting: SettingId;
	settingPermission?: DesktopPermission | undefined;
	botId?: string | undefined;
	deviceId?: string | undefined;
};

export function settingPath(setting: SettingId, botId?: string) {
	if (!isSettingId(setting)) return null;
	const target = SETTINGS_CATALOG[setting];
	if (target.mode !== "panel") return null;
	if (target.path.includes(":bot") && (!botId || botId === "." || botId === "..")) {
		return target.path.startsWith("channels/") ? "/me/channels" : "/me/bots";
	}
	return panelPath(setting, target.path, botId);
}

function connectorMemberForSetting(setting: SettingId, connectorId: ConnectorId): MemberDefinition {
	const id =
		setting === "connector-browser"
			? BROWSER_MEMBER
			: setting === "connector-terminal"
				? TERMINAL_MEMBER
				: setting === "connector-desktop" || setting === "system-permissions"
					? DESKTOP_MEMBER
					: connectorId;
	return {
		id,
		kind: "device",
		name: setting,
		description: setting,
		platforms:
			id === BROWSER_MEMBER || id === TERMINAL_MEMBER || id === DESKTOP_MEMBER
				? ["macos", "windows"]
				: ["macos", "windows", "linux", "ios", "android"],
	};
}

// Only a foreground user action can open a native pane. A successful URL launch
// is not consent: the same permission has to be verified again on return.
function DesktopPermissionAction({
	access,
	permission,
	resumeKey,
	grantVersion,
	disabled,
	skip,
	onApplied,
}: Actions & {
	access: ScreenRecordingAccess;
	resumeKey?: string | undefined;
	grantVersion: string;
	permission?: MacDesktopPermission | undefined;
}) {
	const { t } = useTranslation();
	const status = useDesktopPermissions(access);
	const { storage } = useData();
	const [pending, setPending] = useState<MacDesktopPermission | undefined>(() => {
		if (!resumeKey) return;
		const saved = storage.get(resumeKey);
		return desktopPermissions.find((key) => (!permission || key === permission) && saved === grantVersion + key);
	});
	const [failed, setFailed] = useState(false);
	const choices = permission ? [permission] : desktopPermissions.filter((key) => status[key] !== "granted");
	useEffect(() => {
		if (!disabled && pending && status[pending] === "granted") {
			if (resumeKey && storage.get(resumeKey) !== grantVersion + pending) return;
			if (resumeKey) storage.remove(resumeKey);
			setPending(undefined);
			onApplied();
		}
	}, [disabled, pending, status, onApplied, resumeKey, grantVersion, storage]);
	async function open(key: MacDesktopPermission) {
		setFailed(false);
		if (status[key] === "granted") return onApplied();
		try {
			// macOS can relaunch the app before the native call returns.
			if (resumeKey) storage.set(resumeKey, grantVersion + key);
			await access.openSettings(key);
			setPending(key);
		} catch {
			if (resumeKey) storage.remove(resumeKey);
			setFailed(true);
		}
	}
	return (
		<>
			{failed && <InlineError>{t("connectors.openSystemSettingsFailed")}</InlineError>}
			<InteractionCardActions as="div">
				{skip}
				{choices.map((key) => (
					<Button key={key} variant="primary" disabled={disabled} onClick={() => void open(key)}>
						{status[key] === "granted"
							? t("questionCards.confirmAccess")
							: t("questionCards.openPermission", { permission: t(`me.macPermissions.${key}.title`) })}
					</Button>
				))}
				{choices.length === 0 && (
					<Button variant="primary" disabled={disabled} onClick={onApplied}>
						{t("questionCards.confirmAccess")}
					</Button>
				)}
			</InteractionCardActions>
		</>
	);
}

function ConnectorSettingAction({
	setting,
	settingPermission,
	resumeKey,
	panelQuestion,
	connectorId,
	settingCardId,
	deviceId,
	openPanel,
	...actions
}: Actions & {
	setting: SettingId;
	settingPermission?: DesktopPermission | undefined;
	resumeKey?: string | undefined;
	panelQuestion?: Props["panelQuestion"];
	settingCardId?: string | undefined;
	connectorId: Exclude<ConnectorId, `custom:${string}`>;
	deviceId?: string | undefined;
	openPanel: () => void;
}) {
	const { t } = useTranslation();
	const devices = useDevices();
	const connections = useConnectors({ apple: true, android: true });
	const connectorActions = useConnectorActions({ deferRefresh: true });
	const catalog = useConnectorCatalog(true, true);
	const localFiles = useLocalFilesAdapter();
	const [busy, setBusy] = useState(false);
	const [failureKey, setFailureKey] = useState<string>();
	const [denied, setDenied] = useState<ConnectorId>();

	const device = devices.data?.items.find((item) => (deviceId === undefined ? item.current : item.id === deviceId));
	const instances = (connections.data?.items ?? []).filter((item) => item.deviceId === device?.id);
	const member = connectorMemberForSetting(setting, connectorId);

	const available =
		device &&
		localFiles &&
		device.status === "online" &&
		!devices.isError &&
		!devices.isPaused &&
		!snapshotUnavailable(devices.data) &&
		connections.data &&
		!connections.isError &&
		!connections.isPaused &&
		!snapshotUnavailable(connections.data);
	const grant = memberGrant(member, instances);
	const macCard = (setting === "connector-desktop" || setting === "system-permissions") && deviceId !== undefined;
	if (macCard && (devices.isPending || connections.isPending)) return <LoadingRow label={t("app.loading")} />;
	if (
		macCard &&
		available &&
		device.current &&
		device.platform === "macos" &&
		localFiles.screenRecording &&
		grant?.capabilities.desktop
	) {
		const grantVersion = JSON.stringify([panelQuestion?.version, grant.id, grant.revision, setting, settingPermission]);
		return (
			<DesktopPermissionAction
				key={resumeKey + grantVersion}
				resumeKey={resumeKey}
				grantVersion={grantVersion}
				{...actions}
				disabled={actions.disabled || grant.status !== "online"}
				access={localFiles.screenRecording}
				permission={
					setting === "connector-desktop"
						? "accessibility"
						: settingPermission === "screen_recording"
							? "screenRecording"
							: undefined
				}
			/>
		);
	}
	if (
		macCard &&
		(settingPermission ||
			!available ||
			!device.current ||
			setting === "system-permissions" ||
			(device.platform === "macos" && grant))
	) {
		return (
			<>
				<InlineError
					retryLabel={t("app.retry")}
					onRetry={() => {
						void devices.refetch();
						void connections.refetch();
					}}
				>
					{t("connectors.unavailable")}
				</InlineError>
				{actions.skip}
			</>
		);
	}
	const pair = applePairKey(connectorId);
	const files = setting === "connector-local-files" || setting === "connector-computer-control";
	const members =
		device && (pair || files)
			? (groupConnectors(catalog.data?.items ?? [], device.platform)
					.find((group) => group.id === (files ? "computer" : pair))
					?.members.filter(
						(m) =>
							(!files || m.id === "local-files" || m.id === "computer-control") &&
							canConfigureConnector(device, m, localFiles),
					) ?? [])
			: [];
	const targets = (members.length ? members : [member]).filter((m) => !memberGrant(m, instances));
	const canAuthorize =
		setting !== "system-permissions" &&
		available &&
		canConfigureConnector(device, member, localFiles) &&
		!grant &&
		(!(pair || files) || (!catalog.isPending && !catalog.isError));

	async function authorizeInline() {
		if (actions.disabled || busy) return;
		if (!canAuthorize || !device || !localFiles) return;
		setBusy(true);
		setFailureKey(undefined);
		try {
			const card = deviceId === device.id && settingCardId ? { id: settingCardId, connectorId } : undefined;
			const { enableAll } = deviceGrantActions(device, instances, localFiles, connectorActions, card);
			try {
				await enableAll(targets, setDenied);
			} finally {
				await connectorActions.refresh();
			}
			actions.onApplied();
		} catch (failure) {
			if (!shouldSwallowCancel(connectorId, failure)) setFailureKey(nativePermissionErrorKey(failure));
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="flex flex-col gap-[var(--spacing-2)]">
			{failureKey &&
				(failureKey === "connectors.systemPermissionDenied" && device && localFiles?.openPermissionSettings ? (
					<InlineError
						retryLabel={t("connectors.openSystemSettings")}
						onRetry={() => {
							void localFiles
								.openPermissionSettings?.(denied ?? connectorId)
								.catch(() => setFailureKey("connectors.openSystemSettingsFailed"));
						}}
					>
						{t(permissionDeniedDisplayKey(device.platform, denied ?? connectorId))}
					</InlineError>
				) : (
					<InlineError>{t(failureKey)}</InlineError>
				))}
			<InteractionCardActions as="div">
				{!macCard || !canAuthorize ? (
					<button
						type="button"
						className="me-auto inline-flex items-center gap-[var(--spacing-1)] text-caption text-[var(--color-text-tertiary)] transition-colors hover:text-[var(--color-text-primary)] disabled:opacity-50"
						disabled={actions.disabled || busy}
						onClick={openPanel}
					>
						<SlidersHorizontal size={13} aria-hidden="true" />
						{t("questionCards.openSettings")}
					</button>
				) : null}
				{actions.skip}
				{canAuthorize ? (
					<Button
						variant="primary"
						loading={busy}
						disabled={actions.disabled || busy}
						onClick={() => void authorizeInline()}
					>
						{t(
							members.length > 1 || connectorId.endsWith("-write")
								? "questionCards.allowChanges"
								: "questionCards.allowPermission",
						)}
					</Button>
				) : null}
			</InteractionCardActions>
		</div>
	);
}

export function SettingAction({ setting, botId, deviceId, panelQuestion, ...actions }: Props) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const location = useLocation();
	const path = settingPath(setting, botId);
	if (path) {
		const target = SETTINGS_CATALOG[setting];
		const state = {
			tabLocation: location.pathname,
			...("connectorId" in target &&
			["apple-mail", "apple-music", "apple-reminders"].includes(target.connectorId) &&
			deviceId &&
			actions.settingCardId &&
			panelQuestion
				? { connectorQuestion: { ...panelQuestion, cardId: actions.settingCardId } }
				: {}),
			...("connectorId" in target ? { connectorId: target.connectorId, connectorDeviceId: deviceId } : {}),
		};
		const openPanel = () => {
			navigate(path, { state });
			if (!("connectorId" in target)) actions.onApplied();
		};
		if ("connectorId" in target || (setting === "system-permissions" && deviceId)) {
			return (
				<ConnectorSettingAction
					panelQuestion={panelQuestion}
					setting={setting}
					connectorId={"connectorId" in target ? target.connectorId : "computer-control"}
					deviceId={deviceId}
					openPanel={openPanel}
					{...actions}
				/>
			);
		}
		return (
			<div className="flex flex-wrap items-center gap-[var(--spacing-2)]" data-setting-inline-link>
				<button
					type="button"
					className="inline-flex items-center gap-[var(--spacing-1)] rounded-[var(--radius-full)] border border-[var(--color-border-subtle)] bg-[var(--color-surface-subtle)] px-[var(--spacing-3)] py-[var(--spacing-1)] text-caption font-medium text-[var(--color-accent-text)] transition-colors hover:bg-[var(--color-surface-hover)] disabled:opacity-50"
					disabled={actions.disabled}
					onClick={openPanel}
				>
					<SlidersHorizontal size={14} aria-hidden="true" />
					{t("questionCards.openSettings")}
				</button>
				{actions.skip}
			</div>
		);
	}
	// Old cards stay dismissible without restoring the retired Bot mute control.
	if (setting === "notification-mute") return <InteractionCardActions as="div">{actions.skip}</InteractionCardActions>;
	if (setting === "desktop-close" || setting === "notification-sound")
		return <SwitchSetting setting={setting} {...actions} />;
	if (setting === "notification-preview") return <Preview {...actions} />;
	if (setting === "style")
		return (
			<>
				<p className="interaction-card-status">{t("questionCards.styleRetired")}</p>
				<InteractionCardActions as="div">{actions.skip}</InteractionCardActions>
			</>
		);
	if (setting === "theme" || setting === "language") return <Appearance key={setting} setting={setting} {...actions} />;
	return null;
}

function Appearance({ setting, ...actions }: Actions & { setting: "theme" | "language" }) {
	const theme = useTheme();
	const language = useLocalePreference();
	const { t } = useTranslation();
	if (setting === "theme")
		return (
			<Choices
				{...actions}
				options={THEME_CHOICES}
				current={theme.choice}
				label={(value) => t(`common.theme.${value}`)}
				save={theme.setChoice}
			/>
		);
	return (
		<Choices
			{...actions}
			options={["zh-CN", "en"] as const}
			current={language.locale}
			label={(value) => t(value === "en" ? "common.locale.en" : "common.locale.zhCN")}
			save={language.setLocale}
		/>
	);
}

function Preview(actions: Actions) {
	const { t } = useTranslation();
	const prefs = useNotificationPreferences();
	const update = useUpdateNotificationPreferences();
	if (!prefs.data)
		return (
			<>
				{prefs.isError ? (
					<InlineError>{t("notifications.contentFailed")}</InlineError>
				) : (
					<LoadingRow label={t("app.loading")} />
				)}
				<InteractionCardActions as="div">
					{actions.skip}
					{prefs.isError ? (
						<Button onClick={() => void prefs.refetch()} disabled={actions.disabled || prefs.isFetching}>
							{t("app.retry")}
						</Button>
					) : null}
				</InteractionCardActions>
			</>
		);
	const { content, version } = prefs.data;
	return (
		<Choices
			{...actions}
			options={["full", "hidden"] as const}
			current={content === "hidden" ? "hidden" : "full"}
			label={(value) => t(`notifications.preview.${value}`)}
			save={async (mode) => {
				try {
					await update.mutateAsync({
						version,
						content: mode,
					});
				} catch (error) {
					void prefs.refetch();
					throw error;
				}
			}}
		/>
	);
}

function Choices<T extends string>({
	options,
	current,
	label,
	save,
	disabled,
	skip,
	onApplied,
}: Actions & {
	options: readonly T[];
	current: T;
	label: (value: T) => string;
	save: (value: T) => void | Promise<void>;
}) {
	const { t } = useTranslation();
	const id = useId();
	const [draft, setDraft] = useState<T>();
	const [saving, setSaving] = useState(false);
	const [failed, setFailed] = useState(false);
	async function apply() {
		if (disabled || saving || !draft || draft === current) return;
		setSaving(true);
		setFailed(false);
		try {
			await save(draft);
		} catch {
			setFailed(true);
			return;
		} finally {
			setSaving(false);
		}
		onApplied();
	}
	return (
		<>
			<ListGroup>
				{options.map((option) => (
					<ListOption
						key={option}
						name={id}
						value={option}
						checked={(draft ?? current) === option}
						title={label(option)}
						disabled={disabled || saving}
						onSelect={() => setDraft(option)}
					/>
				))}
			</ListGroup>
			{failed ? <InlineError>{t("questionCards.saveFailed")}</InlineError> : null}
			<InteractionCardActions as="div">
				{!saving && skip}
				<Button
					variant="primary"
					loading={saving}
					disabled={disabled || saving || !draft || draft === current}
					onClick={() => void apply()}
				>
					{t("questionCards.applySettings")}
				</Button>
			</InteractionCardActions>
		</>
	);
}

function SwitchSetting({ setting, disabled, onApplied, skip }: Props) {
	const { t } = useTranslation();
	const [busy, onBusy] = useState(false);
	const controls = { disabled, onApplied, onBusy };
	return (
		<>
			{setting === "desktop-close" ? (
				<DesktopCloseBehavior {...controls} unavailable={<p role="status">{t("questionCards.needsDesktop")}</p>} />
			) : (
				<SoundSetting disabled={disabled} onApplied={onApplied} />
			)}
			{!busy && <InteractionCardActions as="div">{skip}</InteractionCardActions>}
		</>
	);
}

function SoundSetting({ disabled, onApplied }: Pick<Actions, "disabled" | "onApplied">) {
	const { t } = useTranslation();
	const { storage } = useData();
	const [failed, setFailed] = useState(false);
	if (!messageSoundAvailable()) return <p role="status">{t("questionCards.systemSound")}</p>;
	return (
		<>
			<SoundSwitch
				disabled={disabled}
				soundOn={messageSoundEnabled(storage)}
				onChange={(value) => {
					try {
						setMessageSoundEnabled(storage, value);
						if (messageSoundEnabled(storage) !== value) return setFailed(true);
					} catch {
						return setFailed(true);
					}
					setFailed(false);
					onApplied();
				}}
			/>
			{failed && <InlineError>{t("questionCards.saveFailed")}</InlineError>}
		</>
	);
}
