import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SaveMeetingClip } from "../../app/use-meeting-screen-capture.ts";
import { useObjectUrl } from "../../lib/use-object-url.ts";

export class CameraDraftError extends Error {}

type Draft = { meetingId: string; blob: Blob; info: Parameters<SaveMeetingClip>[1] };

// Keep one unfinished camera clip per live meeting. Never store signed URLs or auth headers.
async function journal(meetingId: string, action: "read" | "remove" | Draft) {
	const db = await new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open("yonder-camera-drafts", 1);
		request.onupgradeneeded = () => request.result.createObjectStore("clips");
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
	try {
		return await new Promise<Draft | undefined>((resolve, reject) => {
			const tx = db.transaction("clips", action === "read" ? "readonly" : "readwrite", { durability: "strict" });
			const store = tx.objectStore("clips");
			const read = action === "read" ? store.get(meetingId) : undefined;
			if (action === "remove") store.delete(meetingId);
			else if (action !== "read") store.put(action, meetingId);
			tx.oncomplete = () => resolve(read?.result);
			tx.onabort = () => reject(tx.error);
		});
	} finally {
		db.close();
	}
}

export function useCameraDraft(meetingId: string | undefined, upload: SaveMeetingClip | undefined) {
	const [failed, setFailed] = useState<Draft>();
	const [ready, setReady] = useState<string>();
	const [busy, setBusy] = useState(false);
	const pending = useRef<Promise<void> | null>(null);
	const draft = failed?.meetingId === meetingId ? failed : undefined;
	useEffect(() => {
		if (!meetingId) return;
		let current = true;
		void journal(meetingId, "read")
			.catch(() => undefined)
			.then((saved) => {
				if (current) {
					setFailed(saved);
					setReady(meetingId);
				}
			});
		return () => {
			current = false;
		};
	}, [meetingId]);

	async function save(clip: Draft) {
		if (!upload || !meetingId || meetingId !== clip.meetingId) throw new Error("missing_live_meeting");
		setBusy(true);
		const persist = () => journal(clip.meetingId, clip).catch(() => undefined);
		try {
			// Storage may be full. Still attempt the transfer and retain the original Blob in memory on failure.
			await persist();
			await upload(clip.blob, {
				...clip.info,
				onUploaded: async (receipt) => {
					clip.info.receipt = receipt;
					await persist();
				},
			});
			await journal(clip.meetingId, "remove").catch(() => {});
			setFailed(undefined);
		} catch (cause) {
			setFailed(clip);
			throw cause;
		} finally {
			pending.current = null;
			setBusy(false);
		}
	}
	function retry() {
		if (pending.current) return pending.current;
		if (!draft) return Promise.resolve();
		pending.current = save(draft);
		return pending.current;
	}
	const onClip: SaveMeetingClip | undefined =
		upload && meetingId && ready === meetingId
			? (blob, info) => {
					if (draft || pending.current) return Promise.reject(new Error("clip_pending"));
					pending.current = save({ meetingId, blob, info });
					return pending.current;
				}
			: undefined;

	return {
		onClip,
		retry,
		notice: draft ? (
			<ClipNotice
				clip={draft}
				busy={busy}
				retry={() => void retry().catch(() => {})}
				discard={async () => {
					setBusy(true);
					await journal(draft.meetingId, "remove").catch(() => {});
					setFailed(undefined);
					setBusy(false);
				}}
			/>
		) : null,
	};
}

function ClipNotice({
	clip,
	busy,
	retry,
	discard,
}: {
	clip: Draft;
	busy: boolean;
	retry: () => void;
	discard: () => Promise<void>;
}) {
	const { t } = useTranslation();
	const [confirm, setConfirm] = useState(false);
	const url = useObjectUrl(clip.blob);
	const name = `Yonder-${clip.info.startedAtMs}.${clip.info.contentType === "video/mp4" ? "mp4" : "webm"}`;
	return (
		<p role="alert" className="meeting-clip-recovery">
			<span className="block">{t(confirm ? "meetingRecorder.clipDiscardConfirm" : "meetingRecorder.clipPending")}</span>
			{confirm ? (
				<>
					<button type="button" disabled={busy} onClick={() => setConfirm(false)}>
						{t("app.cancel")}
					</button>
					<button type="button" disabled={busy} onClick={() => void discard()}>
						{t("meetingRecorder.clipDiscard")}
					</button>
				</>
			) : (
				<>
					<button type="button" disabled={busy} onClick={retry}>
						{t("app.retry")}
					</button>
					{url && (
						<a
							href={url}
							download={name}
							onClick={(event) => {
								const files = [new File([clip.blob], name, { type: clip.info.contentType })];
								if (navigator.canShare?.({ files })) {
									event.preventDefault();
									void navigator.share({ files }).catch(() => {});
								}
							}}
						>
							{t("meetingRecorder.clipExport")}
						</a>
					)}
					<button type="button" disabled={busy} onClick={() => setConfirm(true)}>
						{t("meetingRecorder.clipDiscard")}
					</button>
				</>
			)}
		</p>
	);
}
