import type { MeetingLiveSource, MeetingSourceRole } from "@yonder/protocol";
import { MenuSurface } from "@yonder/ui-components";
import { Camera, MessageSquare, Mic } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

/** The icon says what a device contributes (DESIGN 3.2): audio, photos or chat only. */
export function meetingSourceIcon(role: MeetingSourceRole) {
	if (role === "camera") return Camera;
	if (role === "viewer") return MessageSquare;
	return Mic;
}

export function meetingSourceRoleKey(role: MeetingSourceRole) {
	switch (role) {
		case "primary_audio":
			return "meetingRecorder.sourcePrimary";
		case "backup_audio":
			return "meetingRecorder.sourceBackup";
		case "separate_audio":
			return "meetingRecorder.sourceSeparate";
		case "camera":
			return "meetingRecorder.sourceCamera";
		case "viewer":
			return "meetingRecorder.sourceViewer";
	}
}

/**
 * One dot per joined device, in the panel header. The dot carries the role's icon; the device this
 * window is using is ringed. Tapping a dot names that device and its role, so the shape never has
 * to be guessed. Nothing here opens a microphone or camera: only the device's own taps do that.
 */
export function MeetingSourceDots({
	sources,
	currentSourceId,
	className,
}: {
	sources: readonly MeetingLiveSource[];
	currentSourceId?: string | null | undefined;
	className?: string | undefined;
}) {
	const { t } = useTranslation();
	const root = useRef<HTMLUListElement>(null);
	const [openId, setOpenId] = useState<string>();
	const open = sources.find((source) => source.id === openId && !source.leftAt);
	useEffect(() => {
		if (!openId) return;
		const close = (event: PointerEvent) => {
			if (!root.current?.contains(event.target as Node)) setOpenId(undefined);
		};
		const onEscape = (event: KeyboardEvent) => {
			if (event.key === "Escape") setOpenId(undefined);
		};
		document.addEventListener("pointerdown", close);
		document.addEventListener("keydown", onEscape);
		return () => {
			document.removeEventListener("pointerdown", close);
			document.removeEventListener("keydown", onEscape);
		};
	}, [openId]);
	const present = sources.filter((source) => !source.leftAt);
	if (!present.length) return null;
	return (
		<ul ref={root as RefObject<HTMLUListElement>} className={`meeting-sources ${className ?? ""}`.trim()}>
			{present.map((source) => {
				const Icon = meetingSourceIcon(source.role);
				const name = t(meetingSourceRoleKey(source.role), { device: source.deviceName });
				const expanded = open?.id === source.id;
				return (
					<li key={source.id} className="relative">
						<button
							type="button"
							className="meeting-source-dot"
							data-current={source.id === currentSourceId || undefined}
							aria-label={name}
							aria-expanded={expanded}
							aria-haspopup="true"
							onClick={() => setOpenId((previous) => (previous === source.id ? undefined : source.id))}
						>
							<Icon size={12} aria-hidden="true" />
						</button>
						{expanded ? (
							<MenuSurface align="start" className="meeting-source-popover">
								<span className="meeting-source-name">{source.deviceName}</span>
								<span className="meeting-source-role">
									{t(meetingSourceRoleKey(source.role), { device: source.deviceName })}
								</span>
							</MenuSurface>
						) : null}
					</li>
				);
			})}
		</ul>
	);
}
