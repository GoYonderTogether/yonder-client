import type { MemoryEntry as Entry, MemorySource } from "@yonder/protocol";
import { Avatar, Button, ChatGlyph, RecordingGlyph, TaskGlyph } from "@yonder/ui-components";
import { ChevronRight, CornerDownRight, type LucideIcon } from "lucide-react";
import { useContext, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ProductLinkContext } from "../../app/product-links.ts";
import { ProductReference } from "../product-reference.tsx";
import { RecordingInlineText } from "../recording-reference.tsx";
import { useMemoirContext } from "./memoir/memoir-context.tsx";
import type { EntryActions } from "./memory-actions.ts";
import { EntityText, EntryEntities } from "./memory-entity-link.tsx";
import { memoryFormat } from "./memory-format.ts";
import { Material } from "./memory-material.tsx";
import { MemoryThumb } from "./memory-media.tsx";
import { useErrorText } from "./memory-status.tsx";
import { QuoteBlock } from "./timeline/timeline-quote.tsx";
import { TimelineRecording } from "./timeline/timeline-recording.tsx";

const SOURCE_ICONS: Record<MemorySource["kind"], LucideIcon> = {
	chat: ChatGlyph,
	meeting: RecordingGlyph,
	task: TaskGlyph,
};

export const SOURCE_LABELS: Record<MemorySource["kind"], string> = {
	chat: "memory.sourceChat",
	meeting: "memory.sourceMeeting",
	task: "memory.sourceTask",
};

/** What an entry holds once it is opened: the organized account, media, materials, sources and delete. */
export function EntryDrawer({ entry, actions }: { entry: Entry; actions: EntryActions }) {
	const { t, i18n } = useTranslation();
	const links = useContext(ProductLinkContext);
	const metadata = useMemoirContext().events[entry.id];
	const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" });
	const start = new Date(entry.at);
	const end = entry.endsAt ? new Date(entry.endsAt) : null;
	const text = entry.body?.trim() || entry.text?.trim();
	const people = entry.people.filter((person) => person.name && !entry.entities?.some((e) => e.name === person.name));
	const meeting = entry.sources.find((source) => source.kind === "meeting" && source.meetingId);
	return (
		<div className="memory-drawer-body">
			<div className="memory-drawer-meta">
				<time dateTime={entry.at}>
					{date.format(start)} · {memoryFormat.time(start, i18n.language)}
					{end && end > start
						? ` – ${end.toDateString() === start.toDateString() ? "" : `${date.format(end)} `}${memoryFormat.time(end, i18n.language)}`
						: null}
				</time>
				{entry.place ? <span>{entry.place}</span> : null}
			</div>
			{people.length || entry.entities?.length ? (
				<div className="memory-drawer-people">
					<EntryEntities entities={entry.entities} />
					{people.map((person) => (
						<span key={person.name}>
							{person.avatarUrl ? <Avatar name={person.name} src={person.avatarUrl} size={16} /> : null}
							{person.name}
						</span>
					))}
				</div>
			) : null}
			{text && text !== entry.title.trim() && text !== entry.quote?.text.trim() ? (
				<p className="memory-drawer-text">
					<RecordingInlineText
						text={text}
						renderChat={(href, label) => (
							<span className="message-content">
								<ProductReference href={href} label={label} memoryEntry={entry.id} />
							</span>
						)}
						renderText={(part) => <EntityText text={part} />}
					/>
				</p>
			) : null}
			{meeting?.meetingId ? <TimelineRecording key={meeting.meetingId} id={meeting.meetingId} /> : null}
			{entry.media.length ? (
				<div className={entry.media.length === 1 ? "memory-gallery memory-gallery-one" : "memory-gallery"}>
					{entry.media.map((media) => (
						<MemoryThumb
							key={media.attachment.id}
							media={media}
							onOpen={actions.onPreview}
							persistent={entry.visibility !== "secret"}
						/>
					))}
				</div>
			) : null}
			{entry.materials.length ? (
				<ul className="memory-materials">
					{entry.materials.map((material) => (
						<Material
							key={material.id}
							material={material}
							onPreview={actions.onPreview}
							persistent={entry.visibility !== "secret"}
						/>
					))}
				</ul>
			) : null}
			{entry.quote ? <QuoteBlock quote={entry.quote} entryAt={entry.at} metadata={metadata?.quote} /> : null}
			{entry.sources.length ? (
				<section className="memory-evidence">
					<h3>{t("memory.sources")}</h3>
					<SourceList
						sources={entry.sources}
						onSource={({ kind, target, meetingId, title }) => {
							if (links && kind === "chat" && !meetingId && target?.type === "conversation" && target.messageId) {
								links.open({ conversation: target.conversationId, message: target.messageId }, entry.id);
							} else actions.onSource(target, meetingId, title);
						}}
					/>
				</section>
			) : null}
			{entry.links.length ? (
				<div className="memory-links">
					{entry.links.map((link) => (
						<button key={`${link.date}-${link.entryId}`} type="button" onClick={() => actions.onLink(link)}>
							<CornerDownRight aria-hidden />
							<span>{link.label}</span>
							<time aria-hidden dateTime={link.date}>
								{memoryFormat.date(link.date, i18n.language, !link.date.startsWith(String(start.getFullYear())))}
							</time>
							<ChevronRight aria-hidden />
						</button>
					))}
				</div>
			) : null}
			{entry.deletable ? <DeleteEntry id={entry.id} actions={actions} /> : null}
		</div>
	);
}

/**
 * One row per place the entry was organized from. An actionable row opens the meeting, conversation or scheduled-task list it came from.
 */
function SourceList({ sources, onSource }: { sources: MemorySource[]; onSource: (source: MemorySource) => void }) {
	const { t } = useTranslation();
	return (
		<ul className="memory-sources">
			{sources.map((source) => {
				const Icon = SOURCE_ICONS[source.kind];
				const content = (
					<>
						<i className={`memory-source-${source.kind}`}>
							<Icon aria-hidden />
						</i>
						<span>{source.title || t(SOURCE_LABELS[source.kind])}</span>
						{source.kind === "chat" ? <small>{t("memory.sourceMessages", { count: source.count })}</small> : null}
					</>
				);
				// A source has no id of its own: its kind, title and where it goes name it.
				const key = `${source.kind}|${source.title}|${source.meetingId ?? JSON.stringify(source.target)}`;
				const target = source.target;
				return (
					<li key={key}>
						{target || source.meetingId ? (
							<button type="button" className="memory-source" onClick={() => onSource(source)}>
								{content}
								<ChevronRight aria-hidden />
							</button>
						) : (
							<div className="memory-source">{content}</div>
						)}
					</li>
				);
			})}
		</ul>
	);
}

/** A quiet delete at the foot of the drawer; the second tap within four seconds does it. */
function DeleteEntry({ id, actions }: { id: string; actions: EntryActions }) {
	const { t } = useTranslation();
	const [armed, setArmed] = useState(false);
	const errorText = useErrorText();
	useEffect(() => {
		if (!armed) return;
		const timer = window.setTimeout(() => setArmed(false), 4000);
		return () => window.clearTimeout(timer);
	}, [armed]);
	const error = actions.deleteError?.id === id ? actions.deleteError.error : null;
	return (
		<div className="memory-delete">
			<Button
				size="sm"
				variant="link"
				loading={actions.deleting === id}
				className={armed ? "memory-delete-armed" : undefined}
				onClick={() => {
					if (!armed) {
						setArmed(true);
						return;
					}
					setArmed(false);
					actions.onDelete(id);
				}}
			>
				{armed ? t("memory.deleteConfirm") : t("memory.delete")}
			</Button>
			{error ? (
				<p role="alert" className="memory-error-line">
					{errorText(error)}
				</p>
			) : null}
		</div>
	);
}
