import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { Check, Mic } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { haptic } from "../../lib/haptics.ts";
import type { MeetingRecorderController, MeetingRecorderInputs } from "./index.ts";

export function MeetingMicrophonePicker({
	recorder: { state, busy, listInputs, setInput },
	recordingId,
	compact = false,
}: {
	recorder: MeetingRecorderController;
	recordingId: string;
	compact?: boolean;
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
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
			if (open || compact) timer = setTimeout(refresh, open ? 1000 : 5000);
		}
		void refresh();
		return () => {
			disposed = true;
			clearTimeout(timer);
		};
	}, [busy, compact, listInputs, open, recordingId, supported]);

	if (!supported || !listInputs || !setInput) return null;
	if (compact && !open && !switchFailed && (devices?.inputs.length ?? 0) < 2) return null;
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
			<button
				type="button"
				className={
					compact
						? "meeting-recording-button meeting-recording-tool"
						: "meeting-recording-button meeting-microphone-button"
				}
				aria-label={currentName ? t("meetingRecorder.microphoneSelected", { name: currentName }) : triggerText}
				aria-haspopup="dialog"
				aria-expanded={open}
				disabled={busy}
				title={t("meetingRecorder.microphoneChoose")}
				onClick={() => {
					setSwitchFailed(false);
					setOpen(true);
				}}
			>
				{compact ? <Mic size={18} aria-hidden="true" /> : <span>{triggerText}</span>}
			</button>
			<Overlay
				open={open}
				mode={mode}
				size="alert"
				title={t("meetingRecorder.microphoneChoose")}
				closeLabel={t("app.close")}
				onClose={() => setOpen(false)}
			>
				<div className="flex flex-col p-[var(--spacing-4)]">
					<h3 className="mb-[var(--spacing-2)] font-semibold">{t("meetingRecorder.microphoneChoose")}</h3>
					{inputs.map((input) => (
						<button
							key={input.id}
							type="button"
							className="flex min-h-[var(--hit-target)] items-center justify-between gap-[var(--spacing-2)] rounded-[var(--radius-control)] px-[var(--spacing-2)] text-start hover:bg-[var(--color-bg-subtle)]"
							aria-pressed={input.id === devices?.currentId}
							disabled={busy}
							onClick={async () => {
								if (input.id !== devices?.currentId) {
									const switched = await setInput(recordingId, input.id).catch(() => false);
									setSwitchFailed(!switched);
									if (!switched) return;
									haptic("selection");
									setDevices((previous) => previous && { ...previous, currentId: input.id });
								}
								setOpen(false);
							}}
						>
							<span className="[overflow-wrap:anywhere]">{input.label}</span>
							{input.id === devices?.currentId && <Check className="shrink-0" size={16} aria-hidden="true" />}
						</button>
					))}
					{!inputs.length && <p role="status">{t(`meetingRecorder.${status}`)}</p>}
					{switchFailed && (
						<p role="alert" className="text-[var(--color-danger)]">
							{t("meetingRecorder.microphoneSwitchFailed")}
						</p>
					)}
					<button
						type="button"
						className="meeting-recording-button mt-[var(--spacing-2)]"
						onClick={() => setOpen(false)}
					>
						{t("app.cancel")}
					</button>
				</div>
			</Overlay>
		</div>
	);
}
