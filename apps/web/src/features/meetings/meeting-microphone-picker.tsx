import { Menu } from "@yonder/ui-components";
import { Check, ChevronDown, Mic } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { haptic } from "../../lib/haptics.ts";
import { useScopedNotice } from "../shared/notice.tsx";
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
	const [open, setOpen] = useState(false);
	const [devices, setDevices] = useState<MeetingRecorderInputs | null>();
	const notice = useScopedNotice(`microphone:${recordingId}`);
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
	const inputs = (devices?.inputs ?? []).map((input, index) => ({
		...input,
		label: input.label || t("meetingRecorder.microphoneUnnamed", { number: index + 1 }),
	}));
	const currentName = inputs.find((input) => input.id === devices?.currentId)?.label;
	const triggerText = currentName ?? t("meetingRecorder.microphoneChoose");
	const status =
		devices === undefined ? "microphoneLoading" : devices === null ? "microphoneListFailed" : "microphoneEmpty";
	const label = currentName ? t("meetingRecorder.microphoneSelected", { name: currentName }) : triggerText;
	const single = compact && currentName && inputs.length === 1 && !open;
	return (
		<div className="meeting-microphone-picker">
			{single ? (
				<span className="meeting-microphone-button" title={label}>
					<Mic size={16} aria-hidden="true" />
					<span>{currentName}</span>
				</span>
			) : (
				<Menu
					label={t("meetingRecorder.microphoneChoose")}
					side="top"
					align="start"
					className="static! min-w-0 max-w-full"
					surfaceClassName="meeting-recording-devices"
					onOpenChange={setOpen}
					items={
						inputs.length
							? inputs.map(({ id, label }) => ({
									id,
									label,
									checked: id === devices?.currentId,
									labelContent: <span className="block whitespace-normal [overflow-wrap:anywhere]">{label}</span>,
									trailing: id === devices?.currentId && (
										<Check size={16} className="text-[var(--color-accent)]" aria-hidden="true" />
									),
								}))
							: [{ id: "unavailable", label: t(`meetingRecorder.${status}`), disabled: true }]
					}
					onSelect={async (id) => {
						notice.dismiss("switch");
						if (busy || id === devices?.currentId) return;
						if (!(await setInput(recordingId, id).catch(() => false))) {
							notice.show({ key: "switch", tone: "error", text: t("meetingRecorder.microphoneSwitchFailed") });
							return;
						}
						haptic("selection");
						setDevices((previous) => previous && { ...previous, currentId: id });
					}}
					trigger={(props) => (
						<button
							{...props}
							type="button"
							className="meeting-recording-button meeting-microphone-button"
							aria-label={label}
							title={label}
							disabled={busy}
						>
							<Mic size={16} aria-hidden="true" />
							<span>{triggerText}</span>
							<ChevronDown size={14} aria-hidden="true" />
						</button>
					)}
				/>
			)}
		</div>
	);
}
