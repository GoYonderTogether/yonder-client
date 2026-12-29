import { Button } from "@yonder/ui-components";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Mic, Square } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { subscribeForeground } from "../lib/foreground.ts";
import { macPermissionStatus, openMacPermissionSettings, supportsMacPermissions } from "../lib/mac-permissions.ts";

export function VoiceControl({
	disabled,
	listening,
	onStart,
	onPause,
}: {
	disabled: boolean;
	listening: boolean;
	onStart: () => void;
	onPause: () => void;
}) {
	const { t } = useTranslation();
	return (
		<button
			type="button"
			className="composer-tool"
			aria-label={t(listening ? "chat.stopRecording" : "chat.voiceInput")}
			onMouseDown={(event) => event.preventDefault()}
			onClick={listening ? onPause : onStart}
			disabled={disabled}
		>
			{listening ? (
				<Square className="icon-scaled" size={ICON_SIZE.sm} fill="currentColor" aria-hidden="true" />
			) : (
				<Mic className="icon-scaled" size={ICON_SIZE.md} strokeWidth={ICON_STROKE.normal} aria-hidden="true" />
			)}
		</button>
	);
}

// Observe only a refusal. Restoring permission must never reopen the microphone.
export function MicrophoneRecovery({ onGrant }: { onGrant: () => void }) {
	const { t } = useTranslation();
	const mac = supportsMacPermissions();
	const [failed, setFailed] = useState(false);
	const granted = useEffectEvent(onGrant);
	useEffect(() => {
		let active = true;
		let status: PermissionStatus | undefined;
		const check = () => {
			if (status?.state === "granted") granted();
		};
		const refresh = () => {
			if (mac && document.visibilityState === "visible") {
				void macPermissionStatus()
					.then((value) => {
						if (active && value.microphone === "granted") granted();
					})
					.catch(() => {});
			}
		};
		const unsubscribe = mac ? subscribeForeground(refresh) : undefined;
		if (!mac) {
			void navigator.permissions
				?.query({ name: "microphone" as PermissionName })
				.then((value) => {
					if (!active) return;
					status = value;
					status.addEventListener("change", check);
				})
				.catch(() => {});
		}
		return () => {
			active = false;
			unsubscribe?.();
			status?.removeEventListener("change", check);
		};
	}, [mac]);
	if (!mac) return null;
	return (
		<Button
			variant="link"
			size="sm"
			className="shrink-0"
			onClick={() => {
				void openMacPermissionSettings("microphone").catch(() => setFailed(true));
			}}
		>
			{t(failed ? "me.macPermissions.failed" : "me.macPermissions.openSettings")}
		</Button>
	);
}
