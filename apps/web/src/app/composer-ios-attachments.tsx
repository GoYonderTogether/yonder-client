import { IconButton, RecordingGlyph, Spinner } from "@yonder/ui-components";
import { ConfirmDialog } from "@yonder/ui-shell";
import { Camera, CornerUpRight, FileText, Images, X } from "lucide-react";
import { type RefObject, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	getIphonePhotoAccess,
	type IosAttachmentIssue,
	isIphoneAttachmentHost,
	pickIphoneAttachments,
} from "../lib/ios-chat-attachments.ts";
import { ComposerFiles } from "./composer-files.tsx";
import { IosComposerPhotoBrowser } from "./composer-ios-photo-browser.tsx";
import type { ComposerProps } from "./composer-props.ts";
import { useComposerNotice } from "./use-composer-notice.ts";
import type { VisitRelayAction } from "./visit-relay.tsx";
import { SendRetry } from "./voice-retry.tsx";

type PickerMode = "album" | "pickOnce" | "photos" | "camera" | "documents";
type PickerRequest = {
	scope: string;
	mode: PickerMode;
	photoIds?: string[];
	editedFiles?: ReadonlyMap<string, File>;
	limit: number;
	sendOriginal: boolean;
};

export function useIosComposerAttachments({
	scope,
	mobile,
	enabled,
	direct,
	limit,
	draftLimit,
	addButton,
	onFiles,
}: {
	scope: string;
	mobile: boolean;
	enabled: boolean;
	direct: boolean;
	limit: number;
	draftLimit: number;
	addButton: RefObject<HTMLDivElement | null>;
	onFiles: (files: File[], original: boolean, draft: boolean) => void;
}) {
	const iphone = mobile && isIphoneAttachmentHost();
	const [panelScope, setPanelScope] = useState<string>();
	const [albumOpen, setAlbumOpen] = useState(false);
	const [request, setRequest] = useState<PickerRequest>();
	const [importedRequest, setImportedRequest] = useState<PickerRequest>();
	const [issue, setIssue] = useState<IosAttachmentIssue>();
	const pickNotice = useComposerNotice(scope, "picker");
	const panel = useRef<HTMLFieldSetElement>(null);
	const open = enabled && iphone && panelScope === scope;
	const active = open && request?.scope === scope ? request : undefined;
	const importing = Boolean(active && (active.mode === "photos" || active === importedRequest));
	if (panelScope !== undefined && !open) {
		setIssue(undefined);
		setPanelScope(undefined);
		setAlbumOpen(false);
		setRequest(undefined);
		setImportedRequest(undefined);
	}
	function showIssue(value: IosAttachmentIssue, closed = false) {
		if (albumOpen && !closed) setIssue(value);
		else
			pickNotice(
				value === "fileTooLarge" || value === "tooManyFiles" ? `chat.${value}` : `composerAttachments.${value}`,
			);
	}
	const report = useEffectEvent(showIssue);
	const receive = useEffectEvent((files: File[], original: boolean, draft: boolean) => onFiles(files, original, draft));

	useLayoutEffect(() => {
		if (!active) return;
		const controller = new AbortController();
		const draftOnly = active.mode === "album" || active.mode === "pickOnce";
		const select = async () => {
			if (active.mode === "album") {
				// Only a pre-existing grant enables in-app browsing. PHPicker selects individual
				// items without access, and its Add button must never send a message.
				const permission = await getIphonePhotoAccess().catch(() => "undetermined");
				if (controller.signal.aborted) return;
				if (permission === "full" || permission === "limited") {
					setAlbumOpen(true);
					return;
				}
			}
			if (draftOnly && !draftLimit) {
				report("tooManyFiles");
				return;
			}
			if (active.mode === "photos" && active.photoIds?.length && active.editedFiles?.size) {
				const edited = active.editedFiles;
				const uneditedIds = active.photoIds.filter((id) => !edited.has(id));
				if (!uneditedIds.length) {
					return { files: active.photoIds.map((id) => edited.get(id) as File) };
				}
				const result = await pickIphoneAttachments({
					documents: false,
					camera: false,
					photoIds: uneditedIds,
					allowPhotoFit: direct && !active.sendOriginal,
					limit: uneditedIds.length,
					signal: controller.signal,
					onImport: () => setImportedRequest(active),
				});
				if (!result.files.length && result.issue) return result;
				let cursor = 0;
				const ordered: File[] = [];
				for (const id of active.photoIds) {
					const local = edited.get(id);
					if (local) ordered.push(local);
					else if (cursor < result.files.length) ordered.push(result.files[cursor++] as File);
				}
				return result.issue ? { files: ordered, issue: result.issue } : { files: ordered };
			}
			return pickIphoneAttachments({
				documents: active.mode === "documents",
				camera: active.mode === "camera",
				photoIds: active.photoIds,
				allowPhotoFit: direct && active.mode === "photos" && !active.sendOriginal,
				limit: draftOnly ? draftLimit : active.limit,
				signal: controller.signal,
				onImport: () => setImportedRequest(active),
			});
		};
		void select().then(
			(result) => {
				if (controller.signal.aborted) return;
				setRequest(undefined);
				setImportedRequest(undefined);
				if (!result) return;
				const received = result.files.length > 0 && (draftOnly || !direct || !result.issue);
				if (received) {
					setPanelScope(undefined);
					receive(result.files, active.sendOriginal, draftOnly);
				}
				if (result.issue) report(result.issue, received);
			},
			() => {
				if (controller.signal.aborted) return;
				setRequest(undefined);
				setImportedRequest(undefined);
				report("pickFailed");
			},
		);
		return () => controller.abort();
	}, [active, direct, draftLimit]);

	useLayoutEffect(() => {
		if (!open || active || albumOpen) return;
		const dismiss = (event: MouseEvent) => {
			const path = event.composedPath();
			if (panel.current && path.includes(panel.current)) return;
			if (addButton.current && path.includes(addButton.current)) return;
			setPanelScope(undefined);
		};
		document.addEventListener("click", dismiss, true);
		return () => document.removeEventListener("click", dismiss, true);
	}, [active, addButton, albumOpen, open]);

	function choose(
		mode: PickerMode,
		photoIds?: string[],
		sendOriginal = false,
		editedFiles?: ReadonlyMap<string, File>,
	) {
		if (active) return;
		if (!limit || (photoIds && photoIds.length > limit)) {
			showIssue("tooManyFiles");
			return;
		}
		if (mode === "photos" && !photoIds?.length) return;
		setIssue(undefined);
		pickNotice();
		setRequest({
			scope,
			mode,
			limit,
			sendOriginal: mode === "documents" || sendOriginal,
			...(photoIds?.length ? { photoIds } : {}),
			...(editedFiles?.size ? { editedFiles } : {}),
		});
	}

	return {
		iphone,
		direct,
		open,
		albumOpen,
		showAlbum: () => choose("album"),
		busy: open,
		picking: Boolean(active),
		importing,
		limit,
		panel,
		issue,
		close() {
			if (!active) {
				setAlbumOpen(false);
				setPanelScope(undefined);
			}
		},
		choose,
		toggle() {
			if (active) return;
			pickNotice();
			setIssue(undefined);
			setAlbumOpen(false);
			setPanelScope(open ? undefined : scope);
		},
	};
}

export function IosComposerAttachmentPanel({
	picker,
	onMeeting,
	relay,
}: {
	picker: ReturnType<typeof useIosComposerAttachments>;
	onMeeting?: (() => void) | undefined;
	relay?: VisitRelayAction | undefined;
}) {
	const { t } = useTranslation();
	return (
		<>
			<fieldset
				ref={picker.panel}
				className="composer-mobile-attachment-grid"
				aria-label={t("chat.attach")}
				hidden={picker.importing || picker.albumOpen}
				onKeyDown={(event) => {
					if (event.key === "Escape") picker.close();
				}}
			>
				<div className="composer-attachment-icons">
					<button type="button" disabled={picker.picking} onClick={picker.showAlbum}>
						<Images className="size-[var(--icon-lg)]" aria-hidden="true" />
						{t("composerAttachments.album")}
					</button>
					<button type="button" disabled={picker.picking} onClick={() => picker.choose("camera")}>
						<Camera className="size-[var(--icon-lg)]" aria-hidden="true" />
						{t("composerAttachments.camera")}
					</button>
					<button type="button" disabled={picker.picking} onClick={() => picker.choose("documents")}>
						<FileText className="size-[var(--icon-lg)]" aria-hidden="true" />
						{t(picker.direct ? "composerAttachments.sendFile" : "composerAttachments.files")}
					</button>
					{onMeeting ? (
						<button
							type="button"
							disabled={picker.picking}
							onClick={() => {
								picker.close();
								onMeeting();
							}}
						>
							<RecordingGlyph className="size-[var(--icon-lg)]" aria-hidden="true" />
							{t("chatActions.recordMeeting")}
						</button>
					) : null}
					{relay ? (
						<button
							type="button"
							disabled={picker.picking || relay.disabled}
							onClick={() => {
								picker.close();
								relay.run();
							}}
						>
							<CornerUpRight className="size-[var(--icon-lg)]" aria-hidden="true" />
							{t("visits.relayAsk")}
						</button>
					) : null}
				</div>
			</fieldset>
			{picker.albumOpen ? (
				<IosComposerPhotoBrowser
					direct={picker.direct}
					busy={picker.picking}
					limit={picker.limit}
					issue={picker.issue}
					onClose={picker.close}
					onSelectOnce={() => picker.choose("pickOnce")}
					onSend={(ids, original, editedFiles) => picker.choose("photos", ids, original, editedFiles)}
				/>
			) : null}
		</>
	);
}

export function IosAttachmentSendStatus({
	pickedFiles,
	importing,
	disabled,
}: {
	pickedFiles: ComposerProps["pickedFiles"];
	importing: boolean;
	disabled: boolean;
}) {
	const { t } = useTranslation();
	if (importing)
		return (
			<p role="status" className="text-caption text-[var(--color-text-secondary)]">
				{t("composerAttachments.preparingAttachments")}
			</p>
		);
	if (!pickedFiles?.failed || !pickedFiles.files?.length) return null;
	return (
		<FailedAttachments
			key={pickedFiles.files[0]?.id}
			pickedFiles={pickedFiles}
			files={pickedFiles.files}
			disabled={disabled}
		/>
	);
}

function FailedAttachments({
	pickedFiles,
	files,
	disabled,
}: {
	pickedFiles: NonNullable<ComposerProps["pickedFiles"]>;
	files: NonNullable<ComposerProps["files"]>;
	disabled: boolean;
}) {
	const { t } = useTranslation();
	const [confirming, setConfirming] = useState(false);
	const discard = t("composerAttachments.discardSend");
	return (
		<div
			className={`flex min-w-0 items-center justify-end gap-[var(--spacing-1)] ${files.length === 2 ? "[&_.composer-file]:min-w-0 [&_.composer-file]:shrink!" : ""}`}
			aria-busy={pickedFiles.busy}
		>
			{pickedFiles.busy ? (
				<span className="grid size-[var(--control-md)] shrink-0 place-items-center">
					<Spinner size="sm" label={t("app.loading")} />
				</span>
			) : (
				<SendRetry disabled={disabled} retry={pickedFiles.retry} />
			)}
			<ComposerFiles files={files} disabled sending={false} />
			<IconButton aria-label={discard} disabled={pickedFiles.busy} onClick={() => setConfirming(true)}>
				<X size={16} aria-hidden />
			</IconButton>
			{confirming ? (
				<ConfirmDialog
					open
					compact
					title={discard}
					body={files.map((file) => file.name).join(", ")}
					confirmLabel={discard}
					cancelLabel={t("app.cancel")}
					closeLabel={t("app.close")}
					onCancel={() => setConfirming(false)}
					onConfirm={() => {
						setConfirming(false);
						pickedFiles.discard();
					}}
				/>
			) : null}
		</div>
	);
}
