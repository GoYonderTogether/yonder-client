import "./record-picker.css";
import { Button, SearchInput, Spinner } from "@yonder/ui-components";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { CalendarClock, Check, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { RecordCover } from "./recall-rows.tsx";
import { recordTitle } from "./record-preview.ts";
import { durationLabel, scheduleLabel, sourceTime } from "./record-time.ts";
import { type PersonalRecordKind, useRecordActions, useRecords } from "./records-api.ts";

type Filter = "schedules" | PersonalRecordKind | "all";
export function RecordPicker({ pin, onClose }: { pin: boolean; onClose: () => void }) {
	const { mode } = useShellChrome();
	const { t, i18n } = useTranslation();
	const [query, setQuery] = useState("");
	const [term, setTerm] = useState("");
	useEffect(() => {
		const timer = setTimeout(() => setTerm(query.trim()), 200);
		return () => clearTimeout(timer);
	}, [query]);
	const [kind, setKind] = useState<Filter>(pin ? "schedules" : "all");
	const schedules = kind === "schedules";
	const page = useRecords({
		view: "all",
		...(schedules ? { mode: "schedules" as const } : kind !== "all" ? { kind } : {}),
		q: term,
		limit: 40,
	});
	const { change } = useRecordActions();
	const sources: Filter[] = pin ? ["schedules", "item", "all"] : ["all", "photo", "recording", "message", "attachment"];
	const records = page.records.filter((r) => kind !== "item" || !r.schedule);
	return (
		<Overlay
			open
			mode={mode}
			title={t(pin ? "records.pick" : "records.select")}
			onClose={onClose}
			closeLabel={t("app.close")}
			mobileBackLabel={t("app.back")}
		>
			<div className="record-pick">
				<div className="record-filter">
					<SearchInput
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder={t(pin ? "records.search" : "records.selectSearch")}
					/>
					<div className="record-options">
						{sources.map((k) => (
							<button type="button" key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>
								{t(
									k === "all"
										? "recall.any"
										: k === "item"
											? "records.once"
											: k === "schedules"
												? "records.schedule"
												: `recall.kind.${k}`,
								)}
							</button>
						))}
					</div>
				</div>
				{change.isError && <p role="alert">{t("records.failed")}</p>}
				{page.isPending ? (
					<Spinner />
				) : page.isError ? (
					<Button onClick={() => void page.refetch()}>{t("app.retry")}</Button>
				) : !records.length ? (
					<p>{t("recall.noMatches")}</p>
				) : null}
				{records.map((r) => {
					const selected = pin ? r.pinned : r.saved;
					const state = r.kind === "item" && r.state ? t(`records.state.${r.state}`, { defaultValue: "" }) : "";
					const frequency = scheduleLabel(r.schedule, t);
					const when = sourceTime(r.at, i18n.language, t);
					const desc = [frequency || when, state, durationLabel(r.durationMs)].filter(Boolean).join(" · ");
					return (
						<button
							className="record-option"
							key={r.id}
							type="button"
							aria-pressed={selected}
							disabled={change.isPending || (!pin && selected)}
							onClick={() =>
								change.mutate({ id: r.id, ...(pin ? { pinned: !r.pinned } : { saved: true }) }, { onSuccess: onClose })
							}
						>
							{r.schedule ? (
								<span className="record-cycle">
									<CalendarClock size={18} aria-hidden />
								</span>
							) : (
								<RecordCover record={r} />
							)}
							<span className="record-choice">
								<span>{recordTitle(r, t)}</span>
								<small>{desc}</small>
							</span>
							{selected ? <Check /> : <Plus />}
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
