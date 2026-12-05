import type { DeviceSummary } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isContactWindow } from "../lib/contact-window.ts";
import { subscribeForeground } from "../lib/foreground.ts";
import {
	type MacDesktopPermission,
	type MacPermission,
	type MacPermissionStatus,
	macPermissionStatus,
	openMacPermissionSettings,
	requestMacDesktopPermission,
	requestMacMicrophone,
	supportsMacPermissions,
} from "../lib/mac-permissions.ts";
import { nativeNotificationPermission, requestNativeNotificationPermission } from "../lib/native-notifications.ts";
import { NATIVE_NOTIFICATION_PERMISSION_CHANGED } from "../lib/notification-permission.ts";
import { isDesktopShell } from "../lib/platform.ts";
import { AuthorizationCard, DiskAccessCard, EnvironmentCard, TerminalCard } from "./system-authorization-cards.tsx";

const unknown = {
	microphone: "unknown",
	notifications: "unknown",
	screenRecording: "unknown",
	accessibility: "unknown",
} satisfies Record<MacPermission, MacPermissionStatus>;

const DESKTOP_PLATFORMS: readonly DeviceSummary["platform"][] = ["macos", "windows", "linux"];
const MAC_PERMISSIONS = ["microphone", "screenRecording", "accessibility"] as const;

/** The form is on every desktop platform; macOS has its own device permissions. */
export function renderSystemAuthorization(device: DeviceSummary) {
	return device.current && DESKTOP_PLATFORMS.includes(device.platform) && isDesktopShell() && !isContactWindow() ? (
		<SystemAuthorization device={device} />
	) : null;
}

function SystemAuthorization({ device }: { device: DeviceSummary }) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const [open, setOpen] = useState(false);
	return (
		<>
			<Button variant="ghost" size="sm" className="shrink-0" aria-haspopup="dialog" onClick={() => setOpen(true)}>
				{t("me.macPermissions.manage")}
			</Button>
			<Overlay
				open={open}
				mode={mode === "mobile" ? "wide" : mode}
				mobilePresentation="sheet"
				title={t("me.macPermissions.manage")}
				closeLabel={t("app.close")}
				onClose={() => setOpen(false)}
			>
				{open && (
					<div className="p-[var(--spacing-5)]">
						<AuthorizationCards device={device} />
					</div>
				)}
			</Overlay>
		</>
	);
}

function AuthorizationCards({ device }: { device: DeviceSummary }) {
	const { t } = useTranslation();
	const mac = supportsMacPermissions();
	const management: readonly MacPermission[] = mac ? MAC_PERMISSIONS : ["notifications"];
	const [statuses, setStatuses] = useState<Record<MacPermission, MacPermissionStatus | "off">>(unknown);
	const [requested, setRequested] = useState<Partial<Record<MacDesktopPermission, true>>>({});
	const [busy, setBusy] = useState<MacPermission | null>(null);
	const [error, setError] = useState<string | null>(null);
	const revision = useRef(0);
	const refresh = useCallback(async () => {
		const current = ++revision.current;
		const states = await (mac
			? macPermissionStatus()
			: nativeNotificationPermission().then((notifications) => ({ notifications }))
		).catch(() => unknown);
		if (current === revision.current) setStatuses({ ...unknown, ...states });
	}, [mac]);
	useEffect(() => {
		const update = () => {
			if (document.hasFocus() && document.visibilityState === "visible") void refresh();
		};
		const stop = subscribeForeground(update);
		let active = true;
		const nativeFocus = import("@tauri-apps/api/window")
			.then(({ getCurrentWindow }) =>
				getCurrentWindow().listen("tauri://focus", () => {
					if (active) void refresh();
				}),
			)
			.catch(() => undefined);
		void refresh();
		return () => {
			active = false;
			revision.current++;
			stop();
			void nativeFocus.then((unlisten) => unlisten?.()).catch(() => undefined);
		};
	}, [refresh]);

	async function authorize(permission: MacPermission, request: boolean) {
		if (busy) return;
		setBusy(permission);
		setError(null);
		try {
			if (!request) {
				await openMacPermissionSettings(permission);
			} else if (permission === "microphone") {
				await requestMacMicrophone();
			} else if (permission === "notifications") {
				await requestNativeNotificationPermission();
				window.dispatchEvent(new Event(NATIVE_NOTIFICATION_PERMISSION_CHANGED));
			} else {
				await requestMacDesktopPermission(permission);
				setRequested((previous) => ({ ...previous, [permission]: true }));
			}
			await refresh();
		} catch {
			setError("me.macPermissions.failed");
		} finally {
			setBusy(null);
		}
	}

	return (
		<div className="flex flex-col gap-[var(--spacing-3)]">
			{management.map((permission) => {
				const status = statuses[permission];
				const request =
					status === "default" ||
					(status === "off" &&
						(permission === "screenRecording" || permission === "accessibility") &&
						!requested[permission]);
				return (
					<AuthorizationCard
						key={permission}
						description={t(`me.macPermissions.${permission}.description`)}
						status={t(`me.macPermissions.status.${status}`)}
						action={(describedBy) => (
							<Button
								variant="secondary"
								size="sm"
								aria-describedby={describedBy}
								onClick={() => void authorize(permission, request)}
								disabled={busy !== null}
								loading={busy === permission}
							>
								{t(request ? `me.macPermissions.${permission}.authorize` : "me.macPermissions.openSettings")}
							</Button>
						)}
					/>
				);
			})}
			<TerminalCard device={device} />
			{mac && <DiskAccessCard onError={setError} />}
			<EnvironmentCard onError={setError} />
			{error && (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{t(error)}
				</p>
			)}
		</div>
	);
}
