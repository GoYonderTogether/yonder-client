import type { MeetingRecord } from "@yonder/protocol";
import { Button, ListGroup, ListRow } from "@yonder/ui-components";
import { useMeeting } from "@yonder/ui-data";
import { useSidePanel } from "@yonder/ui-shell";
import { lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";
import { MemoryLoading } from "./memory/memory-status.tsx";

const MeetingEntry = lazy(() => import("./meeting-entry.tsx"));

type People = NonNullable<MeetingRecord["relatedPeople"]>;

/** These are links from the recording's timeline entries, never identities inferred from speaker numbers. */
export function MeetingPeople({ id, people }: { id: string; people: People }) {
	const { t } = useTranslation();
	const side = useSidePanel();
	const linked = people.filter((person) => person.entries.length > 0);
	if (!linked.length) return null;
	return (
		<div className="col-span-full flex items-center gap-[var(--spacing-2)] overflow-x-auto whitespace-nowrap text-caption text-[var(--color-text-secondary)]">
			{t("meetingRecorder.relatedPeople")}
			{linked.map((person) => (
				<Button
					variant="link"
					key={person.id}
					className="shrink-0"
					onClick={() =>
						side.push({
							key: `meeting:${id}:person:${person.id}`,
							title: person.name,
							content: <RelatedEntries id={id} personId={person.id} />,
						})
					}
				>
					{person.name}
				</Button>
			))}
		</div>
	);
}

// Resolve each step against fresh owner-scoped data. The navigation stack only holds the ids.
function RelatedEntries({ id, personId }: { id: string; personId: string }) {
	const { t } = useTranslation();
	const side = useSidePanel();
	const query = useMeeting(id);
	const person = query.data?.relatedPeople?.find((item) => item.id === personId);
	if (query.isError || !query.isFetchedAfterMount || !person?.entries.length)
		return (
			<p role="status" className="p-[var(--spacing-4)]">
				{t(query.isFetching ? "app.loading" : "chat.quoteUnavailable")}
			</p>
		);
	return (
		<div className="p-[var(--spacing-4)]">
			<ListGroup title={t("meetingRecorder.relatedEntries")} appearance="plain">
				{person.entries.map((item) => (
					<ListRow
						key={item.id}
						title={item.title}
						subtitle={item.date}
						chevron
						wrapTitle
						onClick={() =>
							side.push({
								key: `meeting:${id}:person:${personId}:entry:${item.id}`,
								title: item.title,
								content: (
									<Suspense fallback={<MemoryLoading />}>
										<MeetingEntry date={item.date} id={item.id} />
									</Suspense>
								),
							})
						}
					/>
				))}
			</ListGroup>
		</div>
	);
}
