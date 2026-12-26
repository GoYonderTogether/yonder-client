import type { MeetingLiveSource } from "@yonder/protocol";
import { MenuSurface } from "@yonder/ui-components";
import { useDevices } from "@yonder/ui-data";
import { MonitorSmartphone } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DeviceReference } from "../shared/device-reference.tsx";

/** Account device IDs and recording source IDs are independent. Even identical
 * device names cannot tell us whether a connected device joined this note. */
function AccountDevices({ offline }: { offline: boolean }) {
	const { t } = useTranslation();
	const query = useDevices({ live: true, enabled: !offline });
	const unknown =
		offline || !query.isFetchedAfterMount || query.isError || query.isPaused || query.data?.snapshotUnavailable;
	return (
		<>
			<div className="meeting-device-heading">{t("meetingRecorder.accountDevices")}</div>
			<ul className="meeting-recording-device-list">
				{query.data?.items.map((device) => (
					<li key={device.id}>
						<DeviceReference
							device={device}
							name={device.remark?.trim() || device.name}
							status={unknown ? undefined : device.status}
						/>
						<span>{t(unknown ? "me.devices.unknown" : `me.devices.${device.status}`)}</span>
					</li>
				))}
				{!query.data?.items.length && (
					<li role="status">{t(query.isLoading ? "app.loading" : "me.devices.unknown")}</li>
				)}
			</ul>
		</>
	);
}

/** The devices share the recording. Their media controls stay on their respective devices. */
export function MeetingDevices({
	sources,
	localAudioRole,
	offline = false,
}: {
	offline?: boolean | undefined;
	sources: readonly MeetingLiveSource[];
	localAudioRole?: "primary_audio" | "backup_audio" | "separate_audio" | undefined;
}) {
	const { t } = useTranslation();
	const root = useRef<HTMLDivElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const id = useId();
	const [open, setOpen] = useState(false);
	useEffect(() => {
		if (!open) return;
		const outside = (event: Event) => {
			if (!root.current?.contains(event.target as Node)) setOpen(false);
		};
		document.addEventListener("pointerdown", outside);
		document.addEventListener("focusin", outside);
		return () => {
			document.removeEventListener("pointerdown", outside);
			document.removeEventListener("focusin", outside);
		};
	}, [open]);
	const count = Math.max(sources.filter((source) => source.leftAt == null).length, Number(Boolean(localAudioRole)));
	const label = t("meetingRecorder.devices");
	const buttonLabel = count ? t("meetingRecorder.devicesCount", { count }) : label;
	return (
		<div ref={root} className="meeting-recording-device-menu">
			<button
				ref={trigger}
				type="button"
				className="meeting-recording-button meeting-recording-device-trigger"
				aria-label={buttonLabel}
				title={label}
				aria-controls={open ? id : undefined}
				aria-expanded={open}
				onKeyDown={(event) => {
					if (!open || event.key !== "Escape") return;
					event.stopPropagation();
					setOpen(false);
					trigger.current?.focus();
				}}
				onClick={() => setOpen((value) => !value)}
			>
				<MonitorSmartphone size={16} aria-hidden="true" />
				{count > 0 && <span aria-hidden="true">{count}</span>}
			</button>
			{open ? (
				<MenuSurface
					id={id}
					side="bottom"
					align="end"
					fitContent={false}
					className="meeting-recording-devices"
					role="group"
					aria-label={label}
					onKeyDown={(event) => {
						if (event.key !== "Escape") return;
						event.stopPropagation();
						setOpen(false);
						trigger.current?.focus();
					}}
				>
					{(sources.length > 0 || localAudioRole) && (
						<div className="meeting-device-heading">{t("meetingRecorder.recordingSources")}</div>
					)}
					<ul className="meeting-recording-device-list">
						{sources.map((source) => (
							<li key={source.id}>
								<DeviceReference name={source.deviceName} />
								<span>{t(`meetingRecorder.deviceRole.${source.leftAt != null ? "left" : source.role}`)}</span>
							</li>
						))}
						{!sources.length && localAudioRole ? (
							<li>
								<span>{t("meetingRecorder.thisDevice")}</span>
								<span>{t(`meetingRecorder.deviceRole.${localAudioRole}`)}</span>
							</li>
						) : null}
					</ul>
					<AccountDevices offline={offline} />
				</MenuSurface>
			) : null}
		</div>
	);
}
