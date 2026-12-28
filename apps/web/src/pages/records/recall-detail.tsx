import { Button } from "@yonder/ui-components";
import { ArrowUpRight, Bookmark, BookmarkCheck, MapPin } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { useAppNotice } from "../../features/shared/notice.tsx";
import { memoryFormat } from "../memory/memory-format.ts";
import { MessageContent } from "../message-content.tsx";
import { messagePreview } from "../message-preview.ts";
import { MapAction } from "./recall-map.tsx";
import { RecordMedia } from "./recall-media.tsx";
import { dayOf, type OpenRecord, periodLabel } from "./recall-model.ts";
import { originalAction, useOpenOriginal } from "./recall-original.tsx";
import { mapLink } from "./recall-projection.ts";
import { RecallRecording } from "./recall-recording.tsx";
import { sourceTime } from "./record-time.ts";
import { type PersonalRecord, useRecordActions } from "./records-api.ts";
import "./recall.css";

function SaveRecord({ record: r }: { record: PersonalRecord }) {
	const { t } = useTranslation();
	const { change } = useRecordActions();
	const notice = useAppNotice();
	const saved = r.saved || r.pinned;
	const label = t(saved ? "recall.unsave" : "recall.add");
	return (
		<Button
			size="sm"
			pill
			variant={saved ? "secondary" : "primary"}
			title={label}
			aria-label={label}
			aria-pressed={saved}
			loading={change.isPending}
			onClick={() =>
				change.mutate(
					{ id: r.id, ...(saved ? { saved: false, pinned: false } : { saved: true }) },
					{
						onSuccess: () => notice({ key: r.id, text: t(saved ? "recall.removed" : "records.saved") }),
						onError: () => notice({ key: r.id, text: t("records.failed"), tone: "error" }),
					},
				)
			}
		>
			{saved ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}
			{t(saved ? "recall.saved" : "recall.save")}
		</Button>
	);
}

export function RecallDetail({
	record: r,
	onOpen,
	search,
}: {
	record: PersonalRecord;
	onOpen: OpenRecord;
	search?: string | undefined;
}) {
	const { t, i18n } = useTranslation();
	const openOriginal = useOpenOriginal();
	if (r.meetingId)
		return (
			<article className="recall-detail">
				<RecallRecording id={r.meetingId} search={search} onOpen={onOpen} action={<SaveRecord record={r} />} />
			</article>
		);
	const action = originalAction(r);
	const update = r.kind === "item" && r.text ? r.updatedAt : undefined;
	const at = update || r.at;
	const date = periodLabel(dayOf(at), "day", i18n.language);
	const time = memoryFormat.time(at, i18n.language);
	const title = messagePreview(r.title.trim()) || r.title.trim();
	const text = r.text?.trim();
	const place = mapLink(r);
	const note = r.kind === "note";
	const photo = r.kind === "photo";
	const image = r.attachments.some((a) => a.kind === "image");
	const showHeading =
		title &&
		title !== r.url &&
		!(photo || ((note || r.kind === "message") && text) || (image && title === r.attachments[0]?.name));
	const media = <RecordMedia record={r} />;
	const body = text && (!showHeading || text !== title) ? text : undefined;
	const heading = showHeading && body ? /^#\s+([^\n]+)(?:\n|$)/u.exec(body) : null;
	const content = heading && heading[1]?.trim() === title ? body?.slice(heading[0].length).trimStart() : body;
	return (
		<article className="recall-detail" data-photo={photo || undefined}>
			<header>
				<time dateTime={at}>
					{update
						? t("records.updated", { time: sourceTime(at, i18n.language, t) })
						: [date, time].filter(Boolean).join(" ")}
				</time>
				{!photo && <span>{t(`recall.kind.${r.kind}`)}</span>}
				{!photo && !note && <SaveRecord record={r} />}
			</header>
			{showHeading && <h1>{title}</h1>}
			{photo && media}
			{photo && !r.attachments.length && <small>{t("recall.missing")}</small>}

			{content && (
				<div className="recall-body">
					<MessageContent body={content} enableReferences fromPerson={note || r.kind === "message"} />
				</div>
			)}
			{!photo && media}
			{place && (
				<div className="recall-place-links">
					<Link className="recall-action" to="/memory?view=recall&mode=map" state={{ recallLocationId: r.id }}>
						<MapPin size={15} />
						{r.place || t("recall.openMap")}
					</Link>
					<MapAction record={r} />
				</div>
			)}
			{r.tags.length > 0 && (
				<div className="recall-tags">
					{r.tags.map((tag) => (
						<Link key={tag} to="/memory?view=recall&mode=topics" state={{ recallTag: tag }}>
							#{tag}
						</Link>
					))}
				</div>
			)}
			{(photo || action) && (
				<footer>
					{photo && <SaveRecord record={r} />}
					{action && (
						<button type="button" className="recall-action" onClick={() => openOriginal(r)}>
							{t(action)}
							<ArrowUpRight size={15} />
						</button>
					)}
				</footer>
			)}
		</article>
	);
}
