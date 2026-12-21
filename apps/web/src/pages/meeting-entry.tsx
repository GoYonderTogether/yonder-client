import { useQuery } from "@tanstack/react-query";
import { useApi, useMemoryActions, usePerson } from "@yonder/ui-data";
import { useSidePanel } from "@yonder/ui-shell";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOpenAttachmentDetail } from "../preview/attachment-detail.tsx";
import { AttachmentPreview } from "../preview/attachment-preview.tsx";
import type { PreviewFile } from "../preview/file-kind.ts";
import { EntryDrawer } from "./memory/memory-drawer.tsx";
import { useSourceNavigation } from "./memory/memory-navigation.ts";
import { MemoryError, MemoryLoading } from "./memory/memory-status.tsx";
import "./memory/memory-drawer.css";
import "./memory/memory-entry.css";

export default function MeetingEntry({ date, id }: { date: string; id: string }) {
	const api = useApi();
	const owner = usePerson()?.id;
	const { t } = useTranslation();
	const side = useSidePanel();
	const { remove } = useMemoryActions();
	const open = useOpenAttachmentDetail();
	const [preview, setPreview] = useState<PreviewFile>();
	const { target } = useSourceNavigation();
	const query = useQuery({
		queryKey: ["meeting-entry", owner, date, id],
		enabled: Boolean(owner),
		gcTime: 0,
		queryFn: async () => {
			// memoryDays uses an exclusive date cursor. Request the page ending on this date.
			const cursor = new Date(date);
			cursor.setUTCDate(cursor.getUTCDate() + 1);
			const page = await api.memoryDays(cursor.toISOString().slice(0, 10), undefined, { spans: true });
			const day = page.items.find((day) => day.date === date);
			return (
				day?.blocks
					.flatMap((block) => (block.type === "entry" ? [block.entry] : [block.stay.entry, ...block.stay.entries]))
					.find((item) => item?.id === id) ?? null
			);
		},
	});
	if (query.error) return <MemoryError error={query.error} retry={() => void query.refetch()} />;
	if (query.isFetching && !query.isFetchedAfterMount) return <MemoryLoading />;
	if (!owner || !query.data || !query.isFetchedAfterMount) return <p role="status">{t("chat.quoteUnavailable")}</p>;
	return (
		<>
			<EntryDrawer
				entry={query.data}
				actions={{
					open: id,
					flash: null,
					onSource: target,
					onToggle: () => side.back(),
					onLink: (link) =>
						side.push({
							key: `timeline:${link.entryId}`,
							title: link.label,
							content: <MeetingEntry date={link.date} id={link.entryId} />,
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
