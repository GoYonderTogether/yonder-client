import type { MeetingRecord } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { useMeetingOfflineMerge } from "@yonder/ui-data";
import { ConfirmDialog } from "@yonder/ui-shell";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { recordingDuration } from "../features/meetings/index.ts";

type Props = {
	meeting: Pick<MeetingRecord, "id" | "status" | "offlineMerge">;
	onOpen: (id: string, title: string) => void;
	onRemoved?: (id: string) => void;
};

export function MeetingOfflineMerge(props: Props) {
	const { id, offlineMerge: pair } = props.meeting;
	if (pair?.originals.length !== 2) return null;
	return <MergeActions key={`${id}:${pair.pairId}:${pair.state}`} {...props} pair={pair} />;
}

function MergeActions({
	meeting,
	pair,
	onOpen,
	onRemoved,
}: Props & { pair: NonNullable<MeetingRecord["offlineMerge"]> }) {
	const { t, i18n } = useTranslation();
	const [confirm, setConfirm] = useState(false);
	const mutation = useMeetingOfflineMerge(meeting.id, pair);
	const review = pair.state === "review";
	const merged = meeting.id === pair.mergedId;
	const transcribe = !review && merged && meeting.status === "completed" && pair.canTranscribe === true;
	const busy = mutation.isPending;
	const error = mutation.isError ? t("meetingRecorder.mergeFailed") : null;
	const openMerged = (id: string) => onOpen(id, t("meetingRecorder.mergeTitle"));
	function undo() {
		mutation.mutate("undo", {
			onSuccess: (result) => {
				if (!result) return;
				setConfirm(false);
				const first = pair.originals[0];
				// On phones, closing the active detail dispatches a history pop. Replace it first.
				if (merged && first) onOpen(first.id, first.title);
				if (pair.mergedId) onRemoved?.(pair.mergedId);
			},
		});
	}
	return (
		<section
			data-recording-merge={pair.state}
			className="mb-[var(--spacing-4)] grid min-w-0 gap-[var(--spacing-1)] border-b border-[var(--color-border-subtle)] pb-[var(--spacing-3)]"
		>
			<h3 className="font-semibold">{t(review ? "meetingRecorder.mergeQuestion" : "meetingRecorder.mergeDone")}</h3>
			{review || transcribe ? (
				<p className="text-caption text-[var(--color-text-secondary)]">
					{t(review ? "meetingRecorder.mergeHint" : "meetingRecorder.mergeCost")}
				</p>
			) : null}
			{pair.originals.map((source, index) => (
				<button
					key={source.id}
					type="button"
					disabled={busy}
					aria-current={source.id === meeting.id ? "true" : undefined}
					className="recording-merge-source min-h-[var(--control-lg)] min-w-0 text-start text-caption text-[var(--color-accent)] hover:underline aria-current:text-[var(--color-text-secondary)]"
					onClick={() => onOpen(source.id, source.title)}
				>
					<span className="shrink-0">{t("meetingRecorder.mergeOriginal", { number: index + 1 })}</span>
					<span className="min-w-0 wrap-anywhere">{source.title}</span>
					<span className="tabular-nums text-[var(--color-text-secondary)]">
						{new Date(source.startedAt).toLocaleTimeString(i18n.resolvedLanguage, {
							hour: "2-digit",
							minute: "2-digit",
							second: "2-digit",
						})}{" "}
						· {recordingDuration(source.durationMs)}
					</span>
				</button>
			))}
			<div className="flex flex-wrap items-center gap-[var(--spacing-2)]">
				{review ? (
					<>
						<Button size="sm" disabled={busy} onClick={() => mutation.mutate("merge")}>
							{t(busy && mutation.variables === "merge" ? "meetingRecorder.mergeBusy" : "meetingRecorder.mergeAction")}
						</Button>
						<Button size="sm" variant="secondary" disabled={busy} onClick={() => mutation.mutate("dismiss")}>
							{t("meetingRecorder.mergeDismiss")}
						</Button>
					</>
				) : (
					<>
						{!merged && pair.mergedId ? (
							<Button size="sm" disabled={busy} onClick={() => pair.mergedId && openMerged(pair.mergedId)}>
								{t("meetingRecorder.mergeOpen")}
							</Button>
						) : null}
						{transcribe ? (
							<Button size="sm" disabled={busy} onClick={() => mutation.mutate("transcribe")}>
								{t("meetingRecorder.mergeTranscribe")}
							</Button>
						) : null}
						{!confirm && (
							<Button
								size="sm"
								variant="link"
								disabled={busy}
								onClick={() => {
									mutation.reset();
									setConfirm(true);
								}}
							>
								{t("meetingRecorder.mergeUndo")}
							</Button>
						)}
					</>
				)}
			</div>
			{confirm && onRemoved ? (
				<ConfirmDialog
					open
					title={t("meetingRecorder.mergeConfirm")}
					body={t("meetingRecorder.mergeWarning")}
					confirmLabel={t("meetingRecorder.mergeUndoAction")}
					cancelLabel={t("app.cancel")}
					closeLabel={t("app.close")}
					busy={busy}
					error={error}
					onCancel={() => setConfirm(false)}
					onConfirm={undo}
				/>
			) : (
				<>
					{/* The fallback reader is a native modal. A body portal would be inert underneath it. */}
					{confirm && (
						<div className="grid gap-[var(--spacing-2)]">
							<strong>{t("meetingRecorder.mergeConfirm")}</strong>
							<p>{t("meetingRecorder.mergeWarning")}</p>
							<div className="flex flex-wrap gap-[var(--spacing-2)]">
								<Button size="sm" variant="secondary" disabled={busy} onClick={() => setConfirm(false)}>
									{t("app.cancel")}
								</Button>
								<Button size="sm" variant="destructive" disabled={busy} onClick={undo}>
									{t("meetingRecorder.mergeUndoAction")}
								</Button>
							</div>
						</div>
					)}
					{error && <p role="alert">{error}</p>}
				</>
			)}
		</section>
	);
}
