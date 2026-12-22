import { useQuery } from "@tanstack/react-query";
import { keys, meetingAccessLost, useApi, useMemoryActions, usePerson } from "@yonder/ui-data";
import { useSidePanel } from "@yonder/ui-shell";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOpenAttachmentDetail } from "../preview/attachment-detail.tsx";
import { AttachmentPreview } from "../preview/attachment-preview.tsx";
import type { PreviewFile } from "../preview/file-kind.ts";
import { EntryDrawer } from "./memory/memory-drawer.tsx";
import { useSourceNavigation } from "./memory/memory-navigation.ts";
import { MemoryError, MemoryLoading } from "./memory/memory-status.tsx";
import "./memory/memory-drawer.css";
import "./memory/memory-entry.css";

type EntryProps = { id: string; source?: { meetingId: string; personId: string } };

function Unavailable() {
	const { t } = useTranslation();
	return (
		<p role="status" className="p-[var(--spacing-4)]">
			{t("chat.quoteUnavailable")}
		</p>
	);
}

export default function MeetingEntry(props: EntryProps) {
	const owner = usePerson()?.id;
	if (!owner) return <Unavailable />;
	return <OwnerEntry key={owner} owner={owner} {...props} />;
}

function OwnerEntry({ owner, id, source }: EntryProps & { owner: string }) {
	const api = useApi();
	const page = useId();
	const { t } = useTranslation();
	const side = useSidePanel();
	const { remove } = useMemoryActions();
	const open = useOpenAttachmentDetail();
	const [preview, setPreview] = useState<PreviewFile>();
	const { target } = useSourceNavigation();
	const query = useQuery({
		queryKey: keys.memory.entry(owner, id, source),
		queryFn: ({ signal }) => api.memoryEntry(id, source, signal),
		staleTime: 0,
		gcTime: 0,
		refetchOnWindowFocus: true,
	});
	if (meetingAccessLost(query.error) || meetingAccessLost(remove.error)) return <Unavailable />;
	if (query.error) return <MemoryError error={query.error} retry={() => void query.refetch()} />;
	if (!query.isFetchedAfterMount) return <MemoryLoading />;
	if (query.data?.id !== id) return <Unavailable />;
	return (
		<>
			<h1 className="px-[var(--spacing-4)] pt-[var(--spacing-4)] text-h1 font-semibold wrap-anywhere">
				{query.data.title}
			</h1>
			<EntryDrawer
				entry={query.data}
				actions={{
					open: id,
					flash: null,
					onSource: target,
					onToggle: () => side.back(),
					onLink: (link) =>
						side.push({
							key: `meeting:entry:${link.entryId}:${page}`,
							title: t("meetingRecorder.relatedEntries"),
							content: <MeetingEntry id={link.entryId} />,
						}),
					onPreview: (file) => {
						if (!open(file)) setPreview(file);
					},
					onDelete: () => remove.mutate(id, { onSuccess: () => side.back() }),
					deleting: remove.isPending ? id : null,
					deleteError: remove.error ? { id, error: remove.error } : null,
				}}
			/>
			{preview ? <AttachmentPreview file={preview} onClose={() => setPreview(undefined)} /> : null}
		</>
	);
}
