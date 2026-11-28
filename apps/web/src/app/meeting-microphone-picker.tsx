import type { MeetingRecorderController, MeetingRecorderInputs } from "@yonder/feature-meetings";
import { Menu, MenuSurface } from "@yonder/ui-components";
import { Check, ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { haptic } from "../lib/haptics.ts";

export function MeetingMicrophonePicker({
	recorder: { state, busy, listInputs, setInput },
	recordingId,
}: {
	recorder: MeetingRecorderController;
	recordingId: string;
}) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const [devices, setDevices] = useState<MeetingRecorderInputs | null>();
	const [switchFailed, setSwitchFailed] = useState(false);
	const supported = state.inputSelectionSupported;
	useEffect(() => {
		if (!supported || !listInputs || busy) return;
		const load = listInputs;
		let disposed = false;
		let timer: ReturnType<typeof setTimeout>;
		async function refresh() {
			const next = await load(recordingId).catch(() => null);
			if (disposed) return;
			setDevices(next);
			if (open) timer = setTimeout(refresh, 1000);
		}
		void refresh();
		return () => {
			disposed = true;
			clearTimeout(timer);
		};
	}, [busy, listInputs, open, recordingId, supported]);

	if (!supported || !listInputs || !setInput) return null;
	const label = t("meetingRecorder.microphone");
	const inputs = (devices?.inputs ?? []).map((input, index) => ({
		...input,
		label: input.label || t("meetingRecorder.microphoneUnnamed", { number: index + 1 }),
	}));
	const currentName = inputs.find((input) => input.id === devices?.currentId)?.label;
	const triggerText = currentName ?? t("meetingRecorder.microphoneChoose");
	const status =
		devices === undefined ? "microphoneLoading" : devices === null ? "microphoneListFailed" : "microphoneEmpty";
	return (
		<div className="meeting-microphone-picker">
			<Menu
				label={label}
				className="meeting-microphone-menu"
				side="top"
				align="start"
				onOpenChange={setOpen}
				items={
					inputs.length
						? inputs.map((input) => ({
								id: input.id,
								label: input.label,
								checked: input.id === devices?.currentId,
								icon: (
									<Check
										size={16}
										aria-hidden="true"
										className={input.id === devices?.currentId ? undefined : "invisible"}
									/>
								),
							}))
						: [{ id: "status", label: t(`meetingRecorder.${status}`), disabled: true }]
				}
				onSelect={(id) => {
					if (busy || id === devices?.currentId) return;
					void setInput(recordingId, id).then((switched) => {
						if (switched) {
							haptic("selection");
							setDevices((previous) => previous && { ...previous, currentId: id });
						}
						setSwitchFailed(!switched);
					});
				}}
				trigger={(button) => (
					<button
						{...button}
						type="button"
						className="meeting-recording-button meeting-microphone-button"
						aria-label={currentName ? t("meetingRecorder.microphoneSelected", { name: currentName }) : triggerText}
						aria-disabled={busy || undefined}
						title={triggerText}
						onClick={() => {
							if (busy) return;
							setSwitchFailed(false);
							button.onClick();
						}}
						onKeyDown={(event) => {
							if (busy) return;
							if (event.key === "ArrowDown") setSwitchFailed(false);
							button.onKeyDown(event);
						}}
					>
						<span>{triggerText}</span>
						<ChevronDown size={14} aria-hidden="true" />
					</button>
				)}
			/>
			{switchFailed && !open ? (
				<MenuSurface side="top" className="meeting-microphone-error" role="alert">
					{t("meetingRecorder.microphoneSwitchFailed")}
				</MenuSurface>
			) : null}
		</div>
	);
}
