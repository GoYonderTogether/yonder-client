import { ListGroup, ListOption, ListRow, ListSwitch, ListValue } from "@yonder/ui-components";
import {
	useConversations,
	useData,
	useNotificationPreferences,
	usePerson,
	useUpdateNotificationPreferences,
} from "@yonder/ui-data";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { botAvatarLook, classicBotPortrait as botPortrait } from "../features/shared/bot-avatar-art.ts";
import { isTauri } from "../lib/keychain.ts";
import { openMacPermissionSettings } from "../lib/mac-permissions.ts";
import { messageSoundAvailable, messageSoundEnabled, setMessageSoundEnabled } from "../lib/message-sound.ts";
import {
	isNativeMobileNotifications,
	macNotificationAlertsEnabled,
	openNativeNotificationSettings,
	showDesktopNotification,
} from "../lib/native-notifications.ts";
import {
	disableNotifications,
	enableNotifications,
	NATIVE_NOTIFICATION_PERMISSION_CHANGED,
	type NotificationPermissionState,
	notificationPermissionState,
	observePushStatus,
	readPushStatus,
} from "../lib/notification-permission.ts";
import { currentPlatform, isIosHomeScreenWebApp, isMacDesktopShell } from "../lib/platform.ts";

export function NotificationSettings() {
	const { t } = useTranslation();
	const { client, storage } = useData();
	const [soundOn, setSoundOn] = useState(() => messageSoundEnabled(storage));
	const personId = usePerson()?.id;
	const preferencesQuery = useNotificationPreferences();
	const preferences = preferencesQuery.data;
	const conversations = useConversations();
	const primaryBot = conversations.data?.items
		.find((item) => item.isPrimary)
		?.members.find((member) => member.kind === "bot");
	const sampleAvatar = botAvatarLook(primaryBot?.avatarUrl) ? botPortrait : (primaryBot?.avatarUrl ?? botPortrait);
	const sampleName = primaryBot?.displayName?.trim() || t("notifications.sampleSender");
	const update = useUpdateNotificationPreferences();
	const [state, setState] = useState<NotificationPermissionState | null>(null);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	const [test, setTest] = useState<"idle" | "testing" | "sent" | "quiet" | "failed">("idle");
	const mobile = isNativeMobileNotifications();
	const push = useSyncExternalStore(observePushStatus, readPushStatus);
	const web = !isTauri();
	const desktop = !web && !mobile;
	const mac = desktop && isMacDesktopShell();
	const windows = desktop && /Windows/i.test(navigator.userAgent);
	const install = web && state === "unsupported" && currentPlatform() === "ios" && !isIosHomeScreenWebApp();
	const revision = useRef(0);
	const refresh = useCallback(() => {
		const current = ++revision.current;
		void notificationPermissionState().then(
			(result) => {
				if (current !== revision.current) return;
				setState(result);
				setFailed(false);
			},
			() => {
				if (current !== revision.current) return;
				setState("unknown");
				setFailed(true);
			},
		);
	}, []);
	useEffect(() => {
		refresh();
		window.addEventListener("focus", refresh);
		window.addEventListener(NATIVE_NOTIFICATION_PERMISSION_CHANGED, refresh);
		document.addEventListener("visibilitychange", refresh);
		let active = true;
		const nativeFocus = desktop
			? import("@tauri-apps/api/window")
					.then(({ getCurrentWindow }) =>
						getCurrentWindow().listen("tauri://focus", () => {
							if (active) refresh();
						}),
					)
					.catch(() => undefined)
			: undefined;
		return () => {
			active = false;
			revision.current++;
			window.removeEventListener("focus", refresh);
			window.removeEventListener(NATIVE_NOTIFICATION_PERMISSION_CHANGED, refresh);
			document.removeEventListener("visibilitychange", refresh);
			void nativeFocus?.then((unlisten) => unlisten?.()).catch(() => undefined);
		};
	}, [desktop, refresh]);

	const choice = update.isPending ? update.variables : preferences;
	const content = choice?.content === "full" ? "full" : "hidden";

	async function turnOn() {
		if (busy) return;
		setBusy(true);
		setFailed(false);
		try {
			const result = await enableNotifications();
			revision.current++;
			setState(result);
			window.dispatchEvent(new Event(NATIVE_NOTIFICATION_PERMISSION_CHANGED));
		} catch {
			setFailed(true);
		} finally {
			setBusy(false);
		}
	}

	async function turnOff() {
		if (busy) return;
		setBusy(true);
		setFailed(false);
		try {
			await disableNotifications();
			setTest("idle");
			window.dispatchEvent(new Event(NATIVE_NOTIFICATION_PERMISSION_CHANGED));
		} catch {
			setFailed(true);
		} finally {
			setBusy(false);
		}
	}

	async function openSystemSettings() {
		setBusy(true);
		setFailed(false);
		try {
			if (mac) await openMacPermissionSettings("notifications");
			else setFailed(!(await openNativeNotificationSettings()));
		} catch {
			setFailed(true);
		} finally {
			setBusy(false);
		}
	}

	async function testNotification() {
		if (!personId || test === "testing") return;
		setTest("testing");
		try {
			if (!desktop) {
				// Only this login's registration. Provider acceptance cannot prove system presentation.
				const response = await client.request<{ ok: boolean }>("/v1/devices/push-test", { method: "POST" });
				if (!response.ok) throw new Error("push_test_failed");
			} else {
				const sent = await showDesktopNotification({
					title: t("app.name"),
					body: t("notifications.testBody"),
					sound: soundOn,
					notificationId: "notification-test",
					conversationId: "",
					messageId: "",
					recipientMemberId: personId,
				});
				if (!sent) throw new Error("notification_unavailable");
				if (mac && (await macNotificationAlertsEnabled().catch(() => undefined)) === false) {
					setTest("quiet");
					return;
				}
			}
			setTest("sent");
		} catch {
			setTest("failed");
			window.dispatchEvent(new Event(NATIVE_NOTIFICATION_PERMISSION_CHANGED));
		}
	}

	if (!personId) return null;
	const allowed = state === "granted";
	const waiting = !desktop && allowed && push !== "ready";
	const on = allowed && !waiting;
	const canTest = on || (desktop && state === "unknown");
	const testSubtitle =
		test === "testing" && !desktop
			? "notifications.testBackground"
			: test === "failed"
				? "notifications.testFailed"
				: test === "quiet"
					? "notifications.testQuiet"
					: test === "sent"
						? desktop
							? "notifications.testDesktopSent"
							: "notifications.testSent"
						: desktop
							? "notifications.testLocal"
							: web
								? "notifications.testWeb"
								: "notifications.testMobile";
	const useSystemSettings =
		(mobile && allowed) || ((mobile || mac || windows) && state === "denied") || (windows && state === "unknown");
	const showAction = mac || useSystemSettings;
	const systemSettingsLabel = desktop ? "notifications.systemSettings" : "messages.openNotificationSettings";
	const systemStatus =
		state === "unknown"
			? "notifications.unknown"
			: desktop
				? "notifications.systemDisabled"
				: allowed
					? "notifications.allowed"
					: "notifications.denied";
	const actionDescription = useSystemSettings ? systemStatus : "notifications.enableDescription";
	const disabledReason = install
		? "notifications.iosInstall"
		: state === "unsupported"
			? mobile
				? "notifications.mobileUnsupported"
				: "notifications.unsupported"
			: state === "denied"
				? "notifications.denied"
				: undefined;
	return (
		<div className="flex flex-col gap-[var(--spacing-3)]">
			<ListGroup
				footer={(showAction || waiting) && failed ? <span role="alert">{t("notifications.failed")}</span> : undefined}
			>
				{desktop && on ? (
					<ListValue title={t("notifications.enable")} value={t("notifications.on")} tone="success" />
				) : showAction ? (
					<ListRow
						title={t(useSystemSettings ? systemSettingsLabel : "notifications.start")}
						subtitle={t(state === null ? "app.loading" : actionDescription)}
						tone={useSystemSettings ? "default" : "accent"}
						chevron={useSystemSettings}
						disabled={busy || state === null}
						aria-busy={busy}
						onClick={() => void (useSystemSettings ? openSystemSettings() : turnOn())}
					/>
				) : waiting ? null : (
					<ListSwitch
						title={t("notifications.enable")}
						subtitle={t(disabledReason ?? "notifications.enableDescription")}
						checked={on}
						busy={busy}
						disabled={state === null || !!disabledReason}
						onChange={(next) => void (next ? turnOn() : turnOff())}
						error={failed || (web && !allowed && push === "unavailable") ? t("notifications.failed") : undefined}
					/>
				)}
				{waiting && (
					<ListRow
						title={t("notifications.retry")}
						subtitle={
							<span role="status">
								{t(push === "unavailable" ? "notifications.registrationFailed" : "notifications.registering")}
							</span>
						}
						aria-busy={busy || push === "pending"}
						disabled={busy || push === "pending"}
						onClick={() => {
							setTest("idle");
							window.dispatchEvent(new Event(NATIVE_NOTIFICATION_PERMISSION_CHANGED));
						}}
					/>
				)}
				{web && waiting && <ListRow title={t("notifications.stop")} onClick={() => void turnOff()} disabled={busy} />}
				{canTest && (
					<ListRow
						title={t("notifications.test")}
						subtitle={
							<span className="block whitespace-normal" role="status">
								{t(testSubtitle)}
							</span>
						}
						disabled={busy || test === "testing"}
						aria-busy={test === "testing"}
						onClick={() => void testNotification()}
					/>
				)}
				{mac && canTest && (test === "sent" || test === "quiet") && (
					<ListRow title={t("notifications.systemSettings")} chevron onClick={() => void openSystemSettings()} />
				)}
			</ListGroup>
			{canTest && messageSoundAvailable() ? (
				<SoundSwitch
					soundOn={soundOn}
					onChange={(next) => {
						setMessageSoundEnabled(storage, next);
						setSoundOn(next);
					}}
				/>
			) : null}
			{!preferences && preferencesQuery.isError ? (
				<ListGroup title={t("notifications.contentTitle")}>
					<ListRow
						title={t("app.retry")}
						disabled={preferencesQuery.isFetching}
						aria-busy={preferencesQuery.isFetching}
						onClick={() => void preferencesQuery.refetch()}
					/>
				</ListGroup>
			) : null}
			{preferences ? (
				<ListGroup
					title={t("notifications.contentTitle")}
					footer={
						update.isError ? (
							<span role="alert">{t("notifications.contentFailed")}</span>
						) : (
							t("notifications.contentFooter")
						)
					}
				>
					<li
						className="flex items-center gap-3 border-b border-dashed border-[var(--color-border)] px-4 py-3"
						aria-live="polite"
					>
						<img className="size-9 rounded-[var(--radius-control)] object-cover" src={sampleAvatar} alt="" />
						<span className="min-w-0 flex-1">
							<strong className="block font-semibold">{sampleName}</strong>
							<span className="text-caption text-[var(--color-text-secondary)]">
								{t(content === "full" ? "notifications.sampleMessage" : "messages.newMessage")}
							</span>
						</span>
						<span className="text-caption text-[var(--color-text-tertiary)]">{t("notifications.sampleLabel")}</span>
					</li>
					{(["full", "hidden"] as const).map((mode) => (
						<ListOption
							key={mode}
							name="notification-preview"
							value={mode}
							title={t(`notifications.preview.${mode}`)}
							checked={content === mode}
							disabled={update.isPending}
							onSelect={() =>
								update.mutate({
									version: preferences.version,
									content: mode,
								})
							}
						/>
					))}
				</ListGroup>
			) : null}
		</div>
	);
}

export function SoundSwitch({
	soundOn,
	disabled = false,
	onChange,
}: {
	soundOn: boolean;
	disabled?: boolean;
	onChange: (value: boolean) => void;
}) {
	const { t } = useTranslation();
	return (
		<ListGroup title={t("notifications.soundTitle")} footer={t("notifications.soundFooter")}>
			<ListSwitch
				title={t("notifications.sound")}
				subtitle={t("notifications.soundDescription")}
				checked={soundOn}
				disabled={disabled}
				onChange={onChange}
			/>
		</ListGroup>
	);
}
