import "./record-picker.css";
import { Button, Spinner } from "@yonder/ui-components";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { CalendarClock, Check, Pin } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAppNotice } from "../../features/shared/notice.tsx";
import { recordPinChange } from "./record-marks.ts";
import { scheduleLabel } from "./record-time.ts";
import { useRecordActions, useRecords } from "./records-api.ts";

export function RecordPicker({ onClose }: { onClose: () => void }) {
	const { mode } = useShellChrome();
	const { t } = useTranslation();
	const page = useRecords({ view: "all", mode: "schedules", limit: 40 });
	const { change } = useRecordActions();
	const notice = useAppNotice();
	const records = page.records.filter((r) => r.schedule && r.title.trim());
	return (
		<Overlay
			open
			mode={mode}
			mobilePresentation="sheet"
			title={t("records.pick")}
			onClose={onClose}
			closeLabel={t("app.close")}
			mobileBackLabel={t("app.back")}
		>
			<div className="record-pick">
				{change.isError && <p role="alert">{t("records.failed")}</p>}
				{page.isPending ? (
					<Spinner />
				) : page.isError ? (
					<Button onClick={() => void page.refetch()}>{t("app.retry")}</Button>
				) : !records.length ? (
					<p>{t("records.noPlans")}</p>
				) : null}
				{records.map((r) => {
					const state = r.kind === "item" && r.state ? t(`records.state.${r.state}`, { defaultValue: "" }) : "";
					const frequency = scheduleLabel(r.schedule, t);
					const desc = [frequency, state].filter(Boolean).join(" · ");
					return (
						<button
							className="record-option"
							key={r.id}
							type="button"
							aria-pressed={r.pinned}
							disabled={change.isPending}
							onClick={() =>
								change.mutate(recordPinChange(r, !r.pinned), {
									onSuccess: () => {
										notice({ key: r.id, text: t(r.pinned ? "records.unpinned" : "records.pinnedToHome") });
										onClose();
									},
								})
							}
						>
							<span className="record-cycle">
								<CalendarClock size={18} aria-hidden />
							</span>

							<span className="record-choice">
								<span>{r.title}</span>
								<small>{desc}</small>
							</span>
							{r.pinned ? <Check /> : <Pin />}
						</button>
					);
				})}
				{page.hasNextPage && (
					<Button disabled={page.isFetchingNextPage} onClick={() => void page.fetchNextPage()}>
						{t("records.moreNotes")}
					</Button>
				)}
			</div>
		</Overlay>
	);
}
