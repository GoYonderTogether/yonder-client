import type { MemoryEntry as Entry, MemorySource } from "@yonder/protocol";
import { Button, IconButton, Menu } from "@yonder/ui-components";
import { PEOPLE_ENABLED, SidePageActions } from "@yonder/ui-shell";
import { ChevronRight, CornerDownRight, Ellipsis } from "lucide-react";
import { useContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ProductLinkContext } from "../../app/product-links.ts";
import { ProductReference } from "../product-reference.tsx";
import { RecordingInlineText } from "../recording-reference.tsx";
import { useMemoirContext } from "./memoir/memoir-context.tsx";
import type { EntryActions } from "./memory-actions.ts";
import { EntityText } from "./memory-entity-link.tsx";
import { isDateOnly, memoryFormat, parseDay } from "./memory-format.ts";
import { Material, uniqueMaterials } from "./memory-material.tsx";
import { MemoryThumb } from "./memory-media.tsx";
import { importedMessageTag, MemoryPlace, useSourceIdentity } from "./memory-source.tsx";
import { useErrorText } from "./memory-status.tsx";
import { excerptBody, ShareExcerpt } from "./share-excerpt.tsx";
import { QuoteBlock } from "./timeline/timeline-quote.tsx";
import { TimelineRecording } from "./timeline/timeline-recording.tsx";

/** What an entry holds once it is opened: the organized account, media, materials, sources and delete. */
export function EntryDrawer({ entry, actions }: { entry: Entry; actions: EntryActions }) {
	const { t, i18n } = useTranslation();
	const links = useContext(ProductLinkContext);
	const metadata = useMemoirContext().events[entry.id];
	const body = useRef<HTMLParagraphElement>(null);
	const [excerpt, setExcerpt] = useState("");
	const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" });
	const dateOnly = isDateOnly(entry.at);
	const start = dateOnly ? parseDay(entry.at) : new Date(entry.at);
	const end = !dateOnly && entry.endsAt && !isDateOnly(entry.endsAt) ? new Date(entry.endsAt) : null;
	const text = entry.body?.trim() || entry.text?.trim();
	// Keep the authored citation in place. Only repeat a source if it leads somewhere different.
	const visibleText = text && text !== entry.title.trim() && text !== entry.quote?.text.trim() ? text : "";
	const inline = links
		? Array.from(visibleText.matchAll(/\[([^\]\n]+)\]\(\s*(https?:\/\/[^)\s]+)\s*\)/gu), ([, label, href]) =>
				href && label?.trim() && label.trim() !== href ? links.resolve(href) : null,
			)
		: [];
	const sources = entry.sources.filter((source) => {
		if (source.meetingId) return !inline.some((link) => link?.recordingId === source.meetingId);
		const target = source.target;
		return (
			target?.type !== "conversation" ||
			!target.messageId ||
			!inline.some((link) => link?.conversation === target.conversationId && link.message === target.messageId)
		);
	});
	const materials = uniqueMaterials(entry);
	const meeting = sources.find((source) => source.kind === "meeting" && source.meetingId);
	return (
		<div className="memory-drawer-body w-full">
			{entry.deletable ? <DeleteEntry key={entry.id} id={entry.id} actions={actions} /> : null}
			<article className="flex min-w-0 flex-col gap-[var(--spacing-4)] empty:hidden">
				{visibleText ? (
					<p ref={body} className="memory-drawer-text">
						<RecordingInlineText
							text={visibleText}
							renderChat={(href, label) => (
								<span className="message-content">
									<ProductReference href={href} label={label} memoryEntry={entry.id} />
								</span>
							)}
							renderText={(part) => <EntityText text={part} entities={entry.entities} />}
						/>
					</p>
				) : null}
				{entry.quote ? (
					<QuoteBlock entities={entry.entities} quote={entry.quote} entryAt={entry.at} metadata={metadata?.quote} />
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
				{materials.length ? (
					<ul className="memory-materials">
						{materials.map((material) => (
							<Material
								key={material.id}
								material={material}
								onPreview={actions.onPreview}
								persistent={entry.visibility !== "secret"}
							/>
						))}
					</ul>
				) : null}
				{PEOPLE_ENABLED && visibleText && entry.visibility !== "secret" && (
					<>
						<Button
							size="sm"
							variant="ghost"
							className="self-start"
							onClick={() => setExcerpt(excerptBody(body.current))}
						>
							{t("chat.shareExcerpt")}
						</Button>
						{excerpt && <ShareExcerpt key={entry.id} text={excerpt} onClose={() => setExcerpt("")} />}
					</>
				)}
			</article>
			<aside className="flex flex-col gap-[var(--spacing-3)] rounded-[var(--radius-card)] bg-[var(--color-bg-subtle)] p-[var(--spacing-4)]">
				<div className="memory-drawer-meta">
					<time dateTime={entry.at}>
						{date.format(start)}
						{dateOnly ? null : ` · ${memoryFormat.time(start, i18n.language)}`}
						{end && end > start
							? ` – ${end.toDateString() === start.toDateString() ? "" : `${date.format(end)} `}${memoryFormat.time(end, i18n.language)}`
							: null}
					</time>
					<MemoryPlace entry={entry} place={entry.place} />
				</div>
				{sources.length ? (
					<section className="memory-evidence">
						<h3>{t("memory.sources")}</h3>
						<SourceList
							sources={sources}
							onSource={({ kind, target, meetingId, title }) => {
								if (links && kind === "chat" && !meetingId && target?.type === "conversation") {
									links.open(
										{ conversation: target.conversationId, ...(target.messageId ? { message: target.messageId } : {}) },
										entry.id,
									);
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
			</aside>
		</div>
	);
}

/**
 * One row per place the entry was organized from. An actionable row opens the meeting, conversation or scheduled-task list it came from.
 */
function SourceList({ sources, onSource }: { sources: MemorySource[]; onSource: (source: MemorySource) => void }) {
	const { i18n } = useTranslation();
	const stamp = new Intl.DateTimeFormat(i18n.language, {
		month: "numeric",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	});
	return (
		<ul className="memory-sources">
			{sources.map((source) => {
				const tag = importedMessageTag(source, sources);
				if (tag) {
					const key =
						source.record?.eventId ??
						JSON.stringify([source.origin, source.reference?.threadId, source.reference?.messageId, source.messageAt]);
					return <li key={key}>{tag}</li>;
				}
				const content = <SourceContent source={source} stamp={stamp} />;
				// A source has no id of its own: its kind, title and where it goes name it.
				const key = `${source.origin ?? ""}|${source.kind}|${source.title}|${source.meetingId ?? JSON.stringify(source.target)}`;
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

function SourceContent({ source, stamp }: { source: MemorySource; stamp: Intl.DateTimeFormat }) {
	const { t } = useTranslation();
	const { icon, text } = useSourceIdentity(source);
	return (
		<>
			<i className={`memory-source-${source.kind}`}>{icon}</i>
			<span className="min-w-0">
				{text}
				{source.messageExcerpt ? (
					<span className="block truncate text-[var(--color-text-tertiary)]">{source.messageExcerpt}</span>
				) : null}
			</span>
			{source.messageAt ? (
				<small>
					{source.messageEdited ? `${t("tasks.sourceEdited")} · ` : ""}
					{stamp.format(new Date(source.messageAt))}
				</small>
			) : source.kind === "chat" ? (
				<small>{t("memory.sourceMessages", { count: source.count })}</small>
			) : null}
		</>
	);
}

/** Confirmation expires so revisiting a detail cannot delete it by accident. */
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
		<>
			<SidePageActions placement="title">
				{armed ? (
					<Button
						size="sm"
						variant="link"
						loading={actions.deleting === id}
						className="memory-delete-armed text-[var(--color-danger)]"
						onClick={() => {
							setArmed(false);
							actions.onDelete(id);
						}}
					>
						{t("memory.deleteConfirm")}
					</Button>
				) : (
					<Menu
						label={t("app.more")}
						align="end"
						items={[{ id: "delete", label: t("memory.delete"), tone: "danger" }]}
						onSelect={() => setArmed(true)}
						trigger={(props) => (
							<IconButton {...props} aria-label={t("app.more")} disabled={actions.deleting === id}>
								<Ellipsis aria-hidden size={18} />
							</IconButton>
						)}
					/>
				)}
			</SidePageActions>
			{error ? (
				<p role="alert" className="memory-error-line">
					{errorText(error)}
				</p>
			) : null}
		</>
	);
}
