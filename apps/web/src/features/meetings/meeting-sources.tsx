import type { MeetingLiveSource } from "@yonder/protocol";
import { MenuSurface } from "@yonder/ui-components";
import { MonitorSmartphone } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

/** The devices share the recording. Their media controls stay on their respective devices. */
export function MeetingDevices({
	sources,
	localAudioRole,
}: {
	sources: readonly MeetingLiveSource[];
	localAudioRole?: "primary_audio" | "backup_audio" | "separate_audio" | undefined;
}) {
	const { t } = useTranslation();
	const root = useRef<HTMLDivElement>(null);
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
	if (!sources.length && !localAudioRole) return null;
	const label = t("meetingRecorder.devices");
	return (
		<div ref={root} className="meeting-recording-device-menu">
			<button
				type="button"
				className="meeting-recording-button meeting-recording-tool"
				aria-label={label}
				aria-controls={open ? id : undefined}
				aria-expanded={open}
				onKeyDown={(event) => {
					if (!open || event.key !== "Escape") return;
					event.stopPropagation();
					setOpen(false);
				}}
				onClick={() => setOpen((value) => !value)}
			>
				<MonitorSmartphone size={18} aria-hidden="true" />
			</button>
			{open ? (
				<MenuSurface
					id={id}
					side="top"
					align="end"
					className="meeting-recording-devices"
					role="group"
					aria-label={label}
				>
					<ul className="meeting-recording-device-list">
						{sources.map((source) => (
							<li key={source.id}>
								<span>{source.deviceName}</span>
								<span>{t(`meetingRecorder.deviceRole.${source.leftAt ? "left" : source.role}`)}</span>
							</li>
						))}
						{!sources.length && localAudioRole ? (
							<li>
								<span>{t("meetingRecorder.thisDevice")}</span>
								<span>{t(`meetingRecorder.deviceRole.${localAudioRole}`)}</span>
							</li>
						) : null}
					</ul>
				</MenuSurface>
			) : null}
		</div>
	);
}
