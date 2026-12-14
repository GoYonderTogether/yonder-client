import { ListGroup, ListOption, ListRow, ListSwitch, ListValue } from "@yonder/ui-components";
import { useData, useNotificationPreferences, usePerson, useUpdateNotificationPreferences } from "@yonder/ui-data";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { isTauri } from "../lib/keychain.ts";
import { openMacPermissionSettings } from "../lib/mac-permissions.ts";
import { messageSoundAvailable, messageSoundEnabled, setMessageSoundEnabled } from "../lib/message-sound.ts";
import {
	isNativeMobileNotifications,
	openMobileNotificationSettings,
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
import { isMacDesktopShell } from "../lib/platform.ts";

/** 「我 › 消息通知」 manages device delivery and the account's message preview preference. */
export function NotificationSettings() {
	const { t } = useTranslation();
	const { api, client, storage } = useData();
	const [soundOn, setSoundOn] = useState(() => messageSoundEnabled(storage));
	const personId = usePerson()?.id;
	const { data: preferences } = useNotificationPreferences();
	const update = useUpdateNotificationPreferences();
	const [state, setState] = useState<NotificationPermissionState | null>(null);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	const [test, setTest] = useState<"idle" | "testing" | "sent" | "failed">("idle");
	const mobile = isNativeMobileNotifications();
	const push = useSyncExternalStore(observePushStatus, readPushStatus);
	const mac = !mobile && isMacDesktopShell();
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
				setState((previous) => previous ?? "default");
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
		const nativeFocus = mac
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
	}, [mac, refresh]);

	const choice = update.isPending ? update.variables : preferences;
	const content = choice?.configured === false ? "inside" : choice?.content;

	async function turnOn() {
		if (busy) return;
		setBusy(true);
		setFailed(false);
		try {
			const result = await enableNotifications(() => api.pushKey().then((key) => key.publicKey));
			if (result.registration) await api.registerPushToken(result.registration);
			revision.current++;
			setState(result.state);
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
			await api.unregisterPushToken();
			refresh();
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
			else setFailed(!(await openMobileNotificationSettings()));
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
			if (mobile) {
				// The server targets this installation only. Acceptance does not prove system presentation.
				const response = await client.request<{ ok: boolean }>("/v1/devices/push-test", { method: "POST" });
				if (!response.ok) throw new Error("push_test_failed");
			} else {
				const body = t("notifications.testBody");
				if (isTauri()) {
					const sent = await showDesktopNotification({
						title: "Yonder",
						body,
						sound: soundOn,
						notificationId: "notification-test",
						conversationId: "",
						messageId: "",
						recipientMemberId: personId,
					});
					if (!sent) throw new Error("notification_unavailable");
				} else {
					const options = { body, tag: "notification-test", silent: !soundOn };
					try {
						new Notification("Yonder", options);
					} catch {
						const registration = await navigator.serviceWorker?.getRegistration("/");
						if (!registration) throw new Error("notification_unavailable");
						await registration.showNotification("Yonder", options);
					}
				}
			}
			setTest("sent");
		} catch {
			setTest("failed");
			if (mobile) window.dispatchEvent(new Event(NATIVE_NOTIFICATION_PERMISSION_CHANGED));
		}
	}

	if (!personId) return null;
	const on = state === "granted";
	const testSubtitle =
		test === "testing" && mobile
			? "notifications.testBackground"
			: test === "failed"
				? "notifications.testFailed"
				: test === "sent"
					? "notifications.testSent"
					: mobile
						? push === "ready"
							? "notifications.testMobile"
							: push === "unavailable"
								? "notifications.registrationFailed"
								: "notifications.registering"
						: "notifications.testLocal";
	const useSystemSettings = (mobile && on) || ((mobile || mac) && state === "denied");
	const showAction = mac || useSystemSettings;
	const systemSettingsLabel = mac ? "notifications.systemSettings" : "messages.openNotificationSettings";
	const systemStatus = mac ? "notifications.systemDisabled" : on ? "notifications.allowed" : "notifications.denied";
	const actionDescription = useSystemSettings ? systemStatus : "notifications.enableDescription";
	return (
		<div className="flex flex-col gap-[var(--spacing-3)]">
			<ListGroup footer={showAction && failed ? <span role="alert">{t("notifications.failed")}</span> : undefined}>
				{isTauri() && !mobile && on ? (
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
				) : (
					<ListSwitch
						title={t("notifications.enable")}
						subtitle={
							state === "unsupported"
								? t("notifications.unsupported")
								: state === "denied"
									? t("notifications.denied")
									: t("notifications.enableDescription")
						}
						checked={on}
						busy={busy}
						disabled={state === null || state === "unsupported" || (state === "denied" && isTauri())}
						onChange={(next) => void (next ? turnOn() : turnOff())}
						error={failed ? t("notifications.failed") : undefined}
					/>
				)}
				{on && (
					<ListRow
						title={t("notifications.test")}
						subtitle={<span role="status">{t(testSubtitle)}</span>}
						disabled={busy || test === "testing"}
						aria-busy={test === "testing"}
						onClick={() => void testNotification()}
					/>
				)}
			</ListGroup>
			{on && messageSoundAvailable() ? (
				<ListGroup title={t("notifications.soundTitle")} footer={t("notifications.soundFooter")}>
					<ListSwitch
						title={t("notifications.sound")}
						subtitle={t("notifications.soundDescription")}
						checked={soundOn}
						onChange={(next) => {
							setMessageSoundEnabled(storage, next);
							setSoundOn(next);
						}}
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
					{(["inside", "full", "hidden"] as const).map((mode) => (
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
									content: mode === "full" ? "full" : "hidden",
									...(mode === "inside" ? { configured: false as const } : {}),
								})
							}
						/>
					))}
				</ListGroup>
			) : null}
		</div>
	);
}
