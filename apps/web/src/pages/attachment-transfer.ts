import type { Attachment } from "@yonder/protocol";
import { useSyncExternalStore } from "react";
import { useAppNotice } from "../features/shared/notice.tsx";
import { savePreviewImage } from "../lib/image-preview-download.ts";
import { downloadKey, rememberCopy } from "../preview/download-copy.ts";
import { usePreviewTranslation } from "../preview/preview-i18n.ts";
import type { useAttachmentBlob } from "../preview/use-attachment-blob.ts";

// Keep a single transfer when a row is virtualized or appears twice in the same window.
const active = new Map<string, number>();
const listeners = new Map<string, Set<() => void>>();
function update(key: string, value?: number) {
	if (value === active.get(key)) return;
	if (value === undefined) active.delete(key);
	else active.set(key, value);
	for (const listener of listeners.get(key) ?? []) listener();
}

export function useAttachmentTransfer(file: Attachment, original: ReturnType<typeof useAttachmentBlob>) {
	const key = JSON.stringify([original.owner, file.id]);
	const notify = useAppNotice();
	const t = usePreviewTranslation();
	const progress = useSyncExternalStore(
		(listener) => {
			const set = listeners.get(key) ?? new Set();
			set.add(listener);
			listeners.set(key, set);
			return () => {
				set.delete(listener);
				if (!set.size) listeners.delete(key);
			};
		},
		() => active.get(key),
		() => undefined,
	);

	async function download() {
		if (active.has(key)) return;
		update(key, 0);
		try {
			const blob = await original.loadWithProgress((bytes) => {
				if (file.size > 0) update(key, Math.min(99, Math.floor((100 * bytes) / file.size)));
			});
			if (!blob) throw new Error("missing attachment");
			const copy = await savePreviewImage(file.name, blob);
			rememberCopy(downloadKey(file.id), copy);
		} catch {
			notify({ key: "attachment-download", tone: "error", text: t("fileDownloadFailed") });
		} finally {
			update(key);
		}
	}
	return { progress, download };
}
