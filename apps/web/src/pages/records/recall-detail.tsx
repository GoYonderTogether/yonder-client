import { ArrowUpRight, MapPin } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { memoryFormat } from "../memory/memory-format.ts";
import { ConnectorMessage } from "../memory/record-source.tsx";
import { MessageContent } from "../message-content.tsx";
import { messagePreview } from "../message-preview.ts";
import { PersonLinkedText } from "../person-linked-text.tsx";
import { MapAction } from "./recall-map.tsx";
import { RecordMedia } from "./recall-media.tsx";
import { dayOf, isConnectorThread, type OpenRecord, periodLabel, sourceLabel } from "./recall-model.ts";
import { originalAction, useOpenOriginal } from "./recall-original.tsx";
import { mapLink } from "./recall-projection.ts";
import { RecallRecording } from "./recall-recording.tsx";
import { RecordInline } from "./record-inline.tsx";
import { isVoiceClip } from "./record-preview.ts";
import { sourceTime } from "./record-time.ts";
import type { PersonalRecord } from "./records-api.ts";
import "./recall.css";

function detailTime(record: PersonalRecord, locale: string) {
	const { at, endsAt } = record;
	const day = dayOf(at);
	const time = memoryFormat.time(at, locale);
	const start = [periodLabel(day, "day", locale), time].filter(Boolean).join(" ");
	if (!time || !endsAt || (record.kind !== "memory" && record.kind !== "event") || Date.parse(endsAt) <= Date.parse(at))
		return start;
	const endTime = memoryFormat.time(endsAt, locale);
	if (!endTime) return start;
	const endDay = dayOf(endsAt);
	if (endDay === day) return time === endTime ? start : `${start}–${endTime}`;
	return `${start} – ${periodLabel(endDay, "day", locale)} ${endTime}`;
}

export function RecallDetail({
	record: r,
	recordOwner,
	onOpen,
	search,
}: {
	record: PersonalRecord;
	recordOwner?: string | undefined;
	onOpen: OpenRecord;
	search?: string | undefined;
}) {
	const { t, i18n } = useTranslation();
	const openOriginal = useOpenOriginal();
	if (r.meetingId)
		return (
			<article className="recall-detail">
				<RecallRecording id={r.meetingId} search={search} onOpen={onOpen} />
			</article>
		);
	if (isConnectorThread(r))
		return (
			<article className="recall-detail">
				<header data-record-source={r.recordSource ? true : undefined}>
					<time dateTime={r.at}>{detailTime(r, i18n.language)}</time>
					<span>{sourceLabel(r, t, i18n.language)}</span>
				</header>
				<ConnectorMessage key={r.id} eventId={r.id.slice(6)} source={r.connector} threadId={r.threadRef} />
			</article>
		);
	const action = originalAction(r);
	const update = r.kind === "item" && r.text ? r.updatedAt : undefined;
	const at = update || r.at;
	const title = messagePreview(r.title.trim()) || r.title.trim();
	const text = r.text?.trim();
	const place = mapLink(r);
	const note = r.kind === "note";
	const photo = r.kind === "photo";
	const image = r.attachments.some((a) => a.kind === "image");
	const voiceTitle = note && r.attachments[0] && isVoiceClip(r.attachments[0]) && title === r.attachments[0].name;
	const showHeading =
		!voiceTitle &&
		title &&
		title !== r.url &&
		!(photo || ((note || r.kind === "message") && text) || (image && title === r.attachments[0]?.name));
	const media = <RecordMedia record={r} />;
	const body = text && (!showHeading || text !== title) ? text : undefined;
	const heading = showHeading && body ? /^#\s+([^\n]+)(?:\n|$)/u.exec(body) : null;
	const content = heading && heading[1]?.trim() === title ? body?.slice(heading[0].length).trimStart() : body;
	return (
		<article className="recall-detail" data-photo={photo || undefined}>
			<header data-record-source={r.recordSource ? true : undefined}>
				<time dateTime={at}>
					{update ? t("records.updated", { time: sourceTime(at, i18n.language, t) }) : detailTime(r, i18n.language)}
				</time>
				{!photo && <span>{sourceLabel(r, t, i18n.language)}</span>}
			</header>
			{showHeading && <h1>{title}</h1>}
			{photo && media}
			{photo && !r.attachments.length && <small>{t("recall.missing")}</small>}

			{content && (
				<div className="recall-body">
					{note && /https?:\/\//i.test(content) && !/(?:^#{1,6} |\*\*|^[-*] |`)/m.test(content) ? (
						<div className="whitespace-pre-wrap wrap-anywhere">
							<RecordInline text={content} />
						</div>
					) : /(?:^#{1,6} |\*\*|^[-*] |`|\[[^\]]+\]\([^)]+\))/m.test(content) ? (
						<MessageContent body={content} enableReferences fromPerson={note || r.kind === "message"} />
					) : (
						<div className="whitespace-pre-wrap wrap-anywhere">
							<PersonLinkedText text={content} />
						</div>
					)}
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
						<Link
							key={tag}
							to={recordOwner ? "/memory" : "/memory?view=recall&mode=topics"}
							state={recordOwner ? { recordTag: { owner: recordOwner, name: tag } } : { recallTag: tag }}
						>
							#{tag}
						</Link>
					))}
				</div>
			)}
			{action && (
				<footer>
					<button type="button" className="recall-action" onClick={() => openOriginal(r)}>
						{t(action)}
						<ArrowUpRight size={15} />
					</button>
				</footer>
			)}
		</article>
	);
}
