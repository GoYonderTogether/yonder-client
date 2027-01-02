import type { MeetingRecord } from "@yonder/protocol";
import { ListGroup, ListRow } from "@yonder/ui-components";
import { useMeeting, useMeetingAudience } from "@yonder/ui-data";
import { useSidePanel } from "@yonder/ui-shell";
import { UserRound } from "lucide-react";
import { lazy, type ReactNode, Suspense, useId } from "react";
import { useTranslation } from "react-i18next";
import { EntityLink, PersonLinkNavigationContext } from "./memory/memory-entity-link.tsx";
import { MemoryLoading } from "./memory/memory-status.tsx";
import { PersonLinkedText } from "./person-linked-text.tsx";
import { EarlierEvidence } from "./reference-history.tsx";

const MeetingEntry = lazy(() => import("./meeting-entry.tsx"));

type People = NonNullable<MeetingRecord["relatedPeople"]>;

export function MeetingPersonScope({ onClose, children }: { onClose: () => void; children: ReactNode }) {
	return (
		<PersonLinkNavigationContext.Provider value={{ onBeforeNavigate: onClose }}>
			{children}
		</PersonLinkNavigationContext.Provider>
	);
}

export function MeetingTranscriptText({ text }: { text: string }) {
	return <PersonLinkedText text={text} />;
}

/** Compact clickable strip of confirmed speakers and mentioned people from the meeting audience. */
export function MeetingAudiencePeople({ id }: { id: string }) {
	const { t } = useTranslation();
	const audience = useMeetingAudience(id).data;
	if (!audience) return null;
	const people = [...audience.selected, ...audience.pending];
	const seenSpeakers = new Set<string>();
	const seenMentioned = new Set<string>();
	const speakers = people.filter((p): p is typeof p & { entityId: string } => {
		if (!p.entityId || !p.roles.some((r) => r === "speaker" || r === "attended") || seenSpeakers.has(p.entityId))
			return false;
		seenSpeakers.add(p.entityId);
		return true;
	});
	const mentioned = people.filter((p): p is typeof p & { entityId: string } => {
		if (!p.entityId || !p.roles.includes("mentioned") || seenSpeakers.has(p.entityId) || seenMentioned.has(p.entityId))
			return false;
		seenMentioned.add(p.entityId);
		return true;
	});
	if (!speakers.length && !mentioned.length) return null;
	return (
		<div className="flex flex-wrap items-center gap-x-[var(--spacing-3)] gap-y-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]">
			{speakers.length > 0 ? (
				<span className="inline-flex flex-wrap items-center gap-[var(--spacing-2)]">
					<span>{t("meetingRecorder.audienceSpeakers")}:</span>
					{speakers.map((person) => (
						<EntityLink
							key={person.entityId}
							id={person.entityId}
							text={person.name}
							state={audience.selected.includes(person) ? "confirmed" : "suggested"}
						/>
					))}
				</span>
			) : null}
			{mentioned.length > 0 ? (
				<span className="inline-flex flex-wrap items-center gap-[var(--spacing-2)]">
					<span>{t("meetingRecorder.audienceMentioned")}:</span>
					{mentioned.map((person) => (
						<EntityLink
							key={person.entityId}
							id={person.entityId}
							text={person.name}
							state={audience.selected.includes(person) ? "confirmed" : "suggested"}
						/>
					))}
				</span>
			) : null}
		</div>
	);
}

/** These are links from the recording's timeline entries, never identities inferred from speaker numbers. */
export function MeetingPeople({ id, people }: { id: string; people: People }) {
	const { t } = useTranslation();
	const side = useSidePanel();
	const linked = people.filter((person) => person.entries.length > 0);
	if (!linked.length) return null;
	return (
		<section className="mt-[var(--spacing-6)] flex flex-col gap-[var(--spacing-2)] rounded-[var(--radius-card)] bg-[var(--color-bg-card)] p-[var(--spacing-4)]">
			<h3 className="text-caption font-medium text-[var(--color-text-tertiary)]">
				{t("meetingRecorder.relatedPeople")}
			</h3>
			{linked.map((person) => (
				<button
					type="button"
					key={person.id}
					className="flex w-full min-w-0 items-center gap-[var(--spacing-2)] rounded-[var(--radius-control-sm)] py-[var(--spacing-2)] text-start text-body text-[var(--color-accent-text)] hover:bg-[var(--color-bg-hover)]"
					onClick={() =>
						side.push({
							key: `meeting:${id}:person:${person.id}`,
							title: t("meetingRecorder.relatedPeople"),
							content: <RelatedEntries id={id} personId={person.id} />,
						})
					}
				>
					<UserRound aria-hidden size={16} className="shrink-0 text-[var(--color-text-tertiary)]" />
					<span className="min-w-0 wrap-anywhere">{person.name}</span>
				</button>
			))}
		</section>
	);
}

// Resolve each step against fresh owner-scoped data. The navigation stack only holds the ids.
function RelatedEntries({ id, personId }: { id: string; personId: string }) {
	const { t } = useTranslation();
	const side = useSidePanel();
	const visit = useId();
	const query = useMeeting(id);
	const person = query.data?.relatedPeople?.find((item) => item.id === personId);
	if (query.isError || !query.isFetchedAfterMount || !person?.entries.length)
		return (
			<p role="status" className="p-[var(--spacing-4)]">
				{t(query.isFetching ? "app.loading" : "chat.quoteUnavailable")}
			</p>
		);
	const rows = (items: People[number]["entries"]) =>
		items.map((item) => (
			<ListRow
				key={item.id}
				title={item.title}
				subtitle={item.date}
				chevron
				wrapTitle
				onClick={() =>
					side.push({
						key: `meeting:${id}:person:${personId}:entry:${item.id}`,
						title: t("meetingRecorder.relatedEntries"),
						content: (
							<Suspense fallback={<MemoryLoading />}>
								<MeetingEntry id={item.id} source={{ meetingId: id, personId }} />
							</Suspense>
						),
					})
				}
			/>
		));
	return (
		<div className="p-[var(--spacing-4)]">
			<div className="flex flex-wrap items-baseline justify-between gap-[var(--spacing-2)] pb-[var(--spacing-4)]">
				<h1 className="text-h1 font-semibold wrap-anywhere">{person.name}</h1>
				<EntityLink id={personId} text={t("meetingRecorder.openPersonProfile")} state="confirmed" />
			</div>
			<ListGroup title={t("meetingRecorder.relatedEntries")} appearance="plain">
				{rows(person.entries.slice(0, 8))}
				{person.entries.length > 8 ? (
					<EarlierEvidence<People[number]["entries"][number]>
						scope={["person", id, personId, visit]}
						initial="8"
						fetch={async (api, offset) => {
							const { items } = await api.meetingPersonEntries(id, personId, Number(offset));
							return { items: items.slice(0, 8), next: items.length > 8 ? String(Number(offset) + 8) : null };
						}}
						render={rows}
					/>
				) : null}
			</ListGroup>
		</div>
	);
}
