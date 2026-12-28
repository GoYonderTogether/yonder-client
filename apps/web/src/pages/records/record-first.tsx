import { Avatar } from "@yonder/ui-components";
import { usePerson } from "@yonder/ui-data";
import { AudioLines, ChevronRight, ImagePlus, Paperclip, PencilLine, Pin, Plus } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { useStartRecording } from "../../features/meetings/meeting-recording-host.tsx";
import { useAppNotice } from "../../features/shared/notice.tsx";
import { MemoryThumb } from "../memory/memory-media.tsx";
import { durationLabel, recordDate } from "./record-time.ts";
import { type PersonalRecord, useRecordActions, useRecords } from "./records-api.ts";
import "./record-first.css";

export function FirstRecord({
	onAdd,
	onFiles,
	onOpen,
	onSelect,
	onPick,
}: {
	onAdd: () => void;
	onFiles: (files: File[]) => void;
	onOpen: (r: PersonalRecord) => void;
	onSelect: () => void;
	onPick: () => void;
}) {
	const { t, i18n } = useTranslation();
	const person = usePerson();
	const start = useStartRecording();
	const photos = useRef<HTMLInputElement>(null);
	const files = useRef<HTMLInputElement>(null);
	const audio = useRef<HTMLInputElement>(null);
	const media = useRecords({ view: "all", mode: "media", limit: 12 });
	const audioNotes = useRecords({ view: "all", kind: "recording", limit: 2 });
	const images = media.records
		.flatMap((record) => {
			const image = record.attachments.find((a) => a.kind === "image" && a.mimeType !== "image/svg+xml");
			return image ? [{ record, image }] : [];
		})
		.slice(0, 5);
	const { change } = useRecordActions();
	const notice = useAppNotice();
	return (
		<div className="record-start">
			<section className="record-first">
				{person && <Avatar size={64} src={person.avatarUrl} name={person.displayName} />}
				<h2>{t("records.intro")}</h2>
				<div>
					<button type="button" onClick={onAdd}>
						<PencilLine />
						{t("records.write")}
					</button>
					<button type="button" onClick={() => photos.current?.click()}>
						<ImagePlus />
						{t("records.photo")}
					</button>
					<button type="button" onClick={start ?? (() => audio.current?.click())}>
						<AudioLines />
						{t(start ? "records.recording" : "recall.audio")}
					</button>
					<button type="button" onClick={() => files.current?.click()}>
						<Paperclip />
						{t("records.file")}
					</button>
				</div>
				{[
					{ ref: photos, accept: "image/*,video/*" },
					{ ref: files, accept: undefined },
					{ ref: audio, accept: "audio/*" },
				].map(({ ref, accept }) => (
					<input
						key={accept ?? "file"}
						type="file"
						hidden
						multiple
						ref={ref}
						accept={accept}
						onChange={(e) => {
							if (e.target.files?.length) onFiles(Array.from(e.target.files));
							e.target.value = "";
						}}
					/>
				))}
			</section>
			<section className="record-choices">
				<button className="record-select" type="button" onClick={onSelect}>
					{t("records.select")}
					<ChevronRight size={17} aria-hidden />
				</button>
				{images.length > 0 && (
					<div className="record-source-images">
						{images.map(({ record: r, image }) => (
							<button type="button" key={r.id} aria-label={r.title || t("recall.kind.photo")} onClick={() => onOpen(r)}>
								<MemoryThumb media={{ attachment: image, durationMs: null }} persistent={false} />
							</button>
						))}
					</div>
				)}
				{audioNotes.records.map((r) => (
					<div className="record-source" key={r.id}>
						<button type="button" onClick={() => onOpen(r)}>
							<AudioLines size={19} aria-hidden />
							<span>
								{r.title}
								<small>
									{[
										recordDate(r.at).toLocaleDateString(i18n.language, { month: "short", day: "numeric" }),
										durationLabel(r.durationMs),
									]
										.filter(Boolean)
										.join(" · ")}
								</small>
							</span>
						</button>
						<button
							type="button"
							className="record-source-save"
							disabled={change.isPending}
							aria-label={`${t("records.save")} ${r.title}`}
							onClick={() =>
								change.mutate(
									{ id: r.id, saved: true },
									{ onError: () => notice({ key: r.id, text: t("records.failed"), tone: "error" }) },
								)
							}
						>
							<Plus size={18} aria-hidden />
						</button>
					</div>
				))}
			</section>
			<button type="button" onClick={onPick} className="record-manage">
				<Pin size={16} aria-hidden />
				{t("records.manage")}
				<ChevronRight size={17} aria-hidden />
			</button>
		</div>
	);
}
