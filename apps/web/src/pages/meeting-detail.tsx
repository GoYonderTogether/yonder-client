import { Button } from "@yonder/ui-components";
import { meetingAccessLost, useMeeting, useMeetingActions } from "@yonder/ui-data";
import { type SidePanelControls, useOptionalSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Mic } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PEOPLE_ENABLED } from "../app/conversation-path.ts";
import { defaultMeetingReadingMode, MeetingReading, type MeetingReadingMode } from "./item-meeting-reader.tsx";
import { MeetingExcerpt } from "./meeting-excerpt.tsx";
import { MeetingOfflineMerge } from "./meeting-offline-merge.tsx";
import { MeetingPeople } from "./meeting-people.tsx";
import { FullTaskLink } from "./task-open-link.tsx";

export type MeetingReadingLocation = {
	mode?: MeetingReadingMode;
	source?: string;
	startMs?: number;
	version?: string;
};

export function openMeetingDetail(
	side: SidePanelControls | null,
	id: string,
	title: string,
	options?: MeetingReadingLocation | undefined,
): boolean {
	if (!side) return false;
	side.open({
		key: `meeting:${id}`,
		title,
		icon: <Mic size={ICON_SIZE.sm} aria-hidden="true" />,
		content: <MeetingDetail id={id} options={options} />,
	});
	return true;
}

export function useOpenMeetingDetail() {
	const side = useOptionalSidePanel();
	const { t } = useTranslation();
	return (id: string, title?: string, options?: MeetingReadingLocation | undefined): boolean =>
		openMeetingDetail(side, id, title?.trim() || t("meetingRecorder.defaultTitle"), options);
}

function MeetingDetail({ id, options }: { id: string; options: MeetingReadingLocation | undefined }) {
	const { t } = useTranslation();
	const side = useOptionalSidePanel();
	const query = useMeeting(id, true);
	const { retry } = useMeetingActions();
	const [location, setLocation] = useState(options);
	const [requested, setRequested] = useState(options);
	// An explicit original or citation should open even if this meeting is already visible.
	if (options && options !== requested) {
		setRequested(options);
		setLocation(options);
	}
	const requestedStartMs = location?.startMs;
	const waitingForStartAuth =
		requestedStartMs !== undefined && !query.isFetchedAfterMount && query.fetchStatus !== "idle";
	if (
		!query.data ||
		meetingAccessLost(query.error) ||
		(requestedStartMs !== undefined && query.isError) ||
		waitingForStartAuth
	)
		return (
			<div role="status" className="p-[var(--spacing-4)] text-[var(--color-text-secondary)]">
				{t(query.isError ? "app.loadFailed" : "app.loading")}
				{query.isError ? (
					<Button variant="link" onClick={() => void query.refetch()}>
						{t("app.retry")}
					</Button>
				) : null}
			</div>
		);
	const mode = location?.mode ?? (query.data.summary?.trim() ? "notes" : "original");
	const fresh =
		query.isFetchedAfterMount && query.isSuccess && query.data.id === id && !meetingAccessLost(query.failureReason);
	return (
		<div className="recording-reader-pane" data-recording-reader>
			<MeetingReading
				meeting={query.data}
				merge={
					fresh ? (
						<MeetingOfflineMerge
							meeting={query.data}
							onOpen={(target, title) => {
								if (target === id) setLocation({ mode: "original" });
								else openMeetingDetail(side, target, title || t("meetingRecorder.defaultTitle"), { mode: "original" });
							}}
							onRemoved={(target) => side?.close(`meeting:${target}`)}
						/>
					) : null
				}
				people={
					query.isFetchedAfterMount && !query.isError && query.data.relatedPeople?.length ? (
						<MeetingPeople id={id} people={query.data.relatedPeople} />
					) : null
				}
				canForwardMinutes={fresh}
				mode={location?.mode ?? defaultMeetingReadingMode(query.data)}
				source={location?.source ?? null}
				anchorRequest={location}
				onRead={(mode, source) => setLocation({ mode, ...(source ? { source } : {}) })}
				onRetry={async (confirmUnknown) => {
					await retry.mutateAsync({ id: query.data.id, confirmUnknown });
				}}
				retrying={retry.isPending}
				action={
					<>
						{PEOPLE_ENABLED && fresh && mode === "original" && query.data.status === "completed" ? (
							<MeetingExcerpt key={id} meeting={query.data} />
						) : null}
						<FullTaskLink id={id} />
					</>
				}
			/>
		</div>
	);
}
