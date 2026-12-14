import type { DeviceSummary } from "@yonder/protocol";
import { Button, Card } from "@yonder/ui-components";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { Check } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isContactWindow } from "../lib/contact-window.ts";
import { subscribeForeground } from "../lib/foreground.ts";
import {
	type MacDesktopPermission,
	type MacPermission,
	type MacPermissionStatus,
	macPermissionStatus,
	openMacDiskAccessSettings,
	openMacPermissionSettings,
	requestMacDesktopPermission,
	requestMacMicrophone,
	supportsMacPermissions,
} from "../lib/mac-permissions.ts";
import {
	nativeNotificationPermission,
	openNativeNotificationSettings,
	requestNativeNotificationPermission,
} from "../lib/native-notifications.ts";
import { NATIVE_NOTIFICATION_PERMISSION_CHANGED } from "../lib/notification-permission.ts";
import { isDesktopShell } from "../lib/platform.ts";

type PermissionStatus = MacPermissionStatus | "off";

const DESKTOP_PLATFORMS: readonly DeviceSummary["platform"][] = ["macos", "windows", "linux"];
const MAC_PERMISSIONS = ["microphone", "screenRecording", "accessibility", "diskAccess"] as const;

/** The form is on every desktop platform; macOS has its own device permissions. */
export function renderSystemAuthorization(device: DeviceSummary) {
	return device.current && DESKTOP_PLATFORMS.includes(device.platform) && isDesktopShell() && !isContactWindow() ? (
		<SystemAuthorization />
	) : null;
}

function SystemAuthorization() {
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
						<AuthorizationCards />
					</div>
				)}
			</Overlay>
		</>
	);
}

function AuthorizationCards() {
	const { t } = useTranslation();
	const mac = supportsMacPermissions();
	const management: readonly MacPermission[] = mac ? MAC_PERMISSIONS : ["notifications"];
	const [statuses, setStatuses] = useState<Partial<Record<MacPermission, PermissionStatus>> | null>(null);
	const [requested, setRequested] = useState<Partial<Record<MacDesktopPermission, true>>>({});
	const [busy, setBusy] = useState<MacPermission | null>(null);
	const [error, setError] = useState<string | null>(null);
	const revision = useRef(0);
	const refresh = useCallback(async () => {
		const current = ++revision.current;
		const states = await (mac
			? macPermissionStatus({ includeDiskAccess: true })
			: nativeNotificationPermission().then((notifications) => ({
					notifications: notifications === "unsupported" ? ("unknown" as const) : notifications,
				}))
		).catch(() => ({}));
		if (current === revision.current) setStatuses(states ?? {});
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

	async function authorize(permission: MacPermission, status: PermissionStatus | null) {
		if (busy || status === null) return;
		setBusy(permission);
		setError(null);
		try {
			if (permission === "diskAccess") {
				await openMacDiskAccessSettings();
			} else if (permission === "microphone" && status === "default") {
				await requestMacMicrophone();
			} else if (permission === "notifications" && status === "default") {
				await requestNativeNotificationPermission();
				window.dispatchEvent(new Event(NATIVE_NOTIFICATION_PERMISSION_CHANGED));
			} else if (permission === "notifications") {
				if (!(await openNativeNotificationSettings())) setError("me.macPermissions.failed");
			} else if (
				status === "off" &&
				(permission === "screenRecording" || permission === "accessibility") &&
				!requested[permission]
			) {
				await requestMacDesktopPermission(permission);
				setRequested((previous) => ({ ...previous, [permission]: true }));
			} else {
				await openMacPermissionSettings(permission);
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
				const status = statuses === null ? null : (statuses[permission] ?? "unknown");
				return (
					<AuthorizationCard
						key={permission}
						description={t(`me.macPermissions.${permission}.description`)}
						status={status}
						disabled={busy !== null}
						loading={busy === permission}
						onClick={() => void authorize(permission, status)}
					/>
				);
			})}
			{error && (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{t(error)}
				</p>
			)}
		</div>
	);
}

function AuthorizationCard({
	description,
	status,
	disabled,
	loading,
	onClick,
}: {
	description: string;
	status: PermissionStatus | null;
	disabled: boolean;
	loading: boolean;
	onClick: () => void;
}) {
	const { t } = useTranslation();
	const id = useId();
	const enabled = status === "granted";
	const needsPermission = status === "default" || status === "denied" || status === "off";
	const stateLabel = enabled ? "granted" : needsPermission ? "off" : "unknown";
	return (
		<Card role="group" aria-labelledby={id} className="flex items-center justify-between gap-[var(--spacing-3)]">
			<div className="min-w-0 flex-1">
				<p id={id} className="text-body text-[var(--color-text-primary)]">
					{description}
				</p>
				<p
					className={
						enabled
							? "flex items-center gap-[var(--spacing-1)] text-caption font-medium text-[var(--color-success)]"
							: "text-caption text-[var(--color-text-tertiary)]"
					}
				>
					{enabled && <Check size={14} aria-hidden="true" />}
					{t(status === null ? "app.loading" : `me.macPermissions.status.${stateLabel}`)}
				</p>
			</div>
			<Button
				variant={needsPermission ? "primary" : "secondary"}
				size="sm"
				className="shrink-0"
				aria-describedby={id}
				disabled={disabled || status === null}
				loading={loading}
				onClick={onClick}
			>
				{t(needsPermission ? "me.macPermissions.enable" : "me.macPermissions.openSettings")}
			</Button>
		</Card>
	);
}
