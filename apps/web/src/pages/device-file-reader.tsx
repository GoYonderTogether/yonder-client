import { deviceFileChild, deviceFileName } from "@yonder/chat-model";
import type { ConnectorInstance } from "@yonder/protocol";
import { Button, EmptyState, FileTypeIcon, IconButton } from "@yonder/ui-components";
import type { SidePage } from "@yonder/ui-shell";
import { SidePageActions, useOptionalSidePanel, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Download, LoaderCircle } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AccountDeviceReference } from "../features/shared/device-reference.tsx";
import { useDeviceFilePreview } from "../lib/device-file-preview-session.ts";
import { useNativeFileOpen } from "../lib/use-native-file-open.ts";
import { useVerifiedPreview } from "../lib/use-verified-preview.ts";
import { AttachmentReader, downloadAttachment } from "../preview/attachment-preview.tsx";
import { previewKind } from "../preview/file-kind.ts";
import { usePreviewTranslation } from "../preview/preview-i18n.ts";
import { readerMarkdown } from "../preview/reader-markdown.ts";
import { TextContentView, TextPreviewViewport } from "../preview/text-preview.tsx";
import { MessageContent } from "./message-content.tsx";

export function deviceFilePage(source: ConnectorInstance, path: string, type?: "file" | "directory"): SidePage {
	return {
		key: `device-file:${source.deviceId}:${source.id}:${path}`,
		title: `${deviceFileName(path)} · ${source.deviceName}`,
		heading: {
			label: deviceFileName(path),
			accessory: <AccountDeviceReference deviceId={source.deviceId} name={source.deviceName} />,
		},
		icon: <FileTypeIcon size={ICON_SIZE.sm} file={{ name: deviceFileName(path), type }} />,
		content: <DeviceFileReader source={source} path={path} directoryHint={type === "directory"} />,
	};
}

function DeviceFileReader({
	source,
	path,
	directoryHint,
}: {
	source: ConnectorInstance;
	path: string;
	directoryHint: boolean;
}) {
	const { t } = useTranslation();
	const openNative = useNativeFileOpen();
	const side = useOptionalSidePanel();
	const { desktop } = useShellChrome();
	const previewTranslation = usePreviewTranslation();
	const { readerRef, document, progress, refresh, more, download } = useDeviceFilePreview(source, path, directoryHint);
	const [openingPath, setOpeningPath] = useState<string>();
	const [openError, setOpenError] = useState<string>();
	const { checking, downloading, downloadError, error, paging, status } = progress;
	const notice = openError ?? downloadError ?? status;
	// PageLayers keeps this reader mounted while a grant refresh removes its listing.
	const scrollTop = useRef(0);
	const directoryRef = useCallback((list: HTMLDivElement | null) => {
		if (!list) return;
		list.scrollTop = scrollTop.current;
		return () => {
			scrollTop.current = list.scrollTop;
		};
	}, []);
	const directory = document && "directory" in document ? document.directory : undefined;
	const file = document && "head" in document && document.head.kind === "file" ? document.head : undefined;
	const ready = !checking && !status && !error;
	const nativePreview = useVerifiedPreview(file, ready);
	const paged = document && "pages" in document ? document : undefined;
	function showFile(child: string) {
		const page = deviceFilePage(source, child, "file");
		if (desktop) side?.open(page);
		else side?.push(page);
	}
	async function retry() {
		setOpenError(undefined);
		if (status !== "deviceFiles.requiresDirect") return refresh();
		setOpeningPath(path);
		try {
			const result = await openNative(source, path, true);
			if (!result?.handled) refresh();
		} catch {
			refresh();
		} finally {
			setOpeningPath(undefined);
		}
	}

	return (
		<section ref={readerRef} data-device-file-reader className="flex h-full min-h-0 flex-col">
			{!document && (checking || notice) ? (
				<div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-[var(--spacing-3)] p-[var(--spacing-4)] text-center text-body text-[var(--color-text-secondary)]">
					{checking ? (
						<LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" size={22} />
					) : null}
					<span role="status">{checking ? previewTranslation("loading") : notice ? t(notice) : null}</span>
					{!checking && notice ? (
						<Button variant="link" disabled={openingPath === path} onClick={() => void retry()}>
							{t("app.retry")}
						</Button>
					) : null}
				</div>
			) : checking || notice ? (
				<SidePageActions className="flex flex-wrap items-center gap-[var(--spacing-2)] border-b border-[var(--color-border-subtle)] px-[var(--spacing-4)] py-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
					<span className="me-auto flex flex-wrap items-center gap-[var(--spacing-2)]">
						{checking ? (
							<LoaderCircle
								role="status"
								aria-label={t("deviceFiles.checking")}
								className="animate-spin motion-reduce:animate-none"
								size={16}
							/>
						) : null}
						{notice ? <span role="status">{t(notice)}</span> : null}
						{notice && !checking && !downloading ? (
							<Button size="sm" variant="link" onClick={downloadError ? download : refresh}>
								{t("app.retry")}
							</Button>
						) : null}
					</span>
				</SidePageActions>
			) : null}
			{directory ? (
				<div ref={directoryRef} className="min-h-0 flex-1 overflow-y-auto p-[var(--spacing-3)]">
					{directory.entries.length ? (
						<ul>
							{[...directory.entries]
								.sort(
									(a, b) =>
										Number(b.type === "directory") - Number(a.type === "directory") || a.name.localeCompare(b.name),
								)
								.map((entry) => {
									const child = deviceFileChild(path, entry.name);
									if (!child) return null;
									return (
										<li key={entry.name}>
											<button
												type="button"
												disabled={openingPath === child}
												className="flex w-full items-center gap-[var(--spacing-2)] rounded-[var(--radius-control-sm)] p-[var(--spacing-2)] text-start hover:bg-[var(--color-bg-hover)] disabled:opacity-60"
												onClick={() => {
													if (entry.type === "directory") {
														side?.push(deviceFilePage(source, child, entry.type));
														return;
													}
													const openingNative = openNative(source, child, true);
													if (openingNative) {
														setOpenError(undefined);
														setOpeningPath(child);
														void openingNative
															.then((result) => {
																if (!result.handled) showFile(child);
															})
															.catch((err: unknown) => {
																if (err instanceof DOMException && err.name === "AbortError") return;
																const code = err instanceof Error ? err.message : String(err);
																setOpenError(
																	code === "permission_denied" || code === "not_found"
																		? "deviceFiles.unavailable"
																		: "deviceFiles.readFailed",
																);
															})
															.finally(() => setOpeningPath((cur) => (cur === child ? undefined : cur)));
														return;
													}
													showFile(child);
												}}
											>
												{openingPath === child ? (
													<LoaderCircle
														size={16}
														aria-hidden="true"
														className="shrink-0 animate-spin motion-reduce:animate-none"
													/>
												) : (
													<FileTypeIcon file={entry} size={16} />
												)}
												<span className="min-w-0 break-words">{entry.name}</span>
											</button>
										</li>
									);
								})}
						</ul>
					) : (
						<EmptyState variant="inline" title={t("deviceFiles.emptyDirectory")} />
					)}
					{directory.truncated ? (
						<p role="status" className="text-caption text-[var(--color-text-secondary)]">
							{t("deviceFiles.partialDirectory")}
						</p>
					) : null}
				</div>
			) : paged ? (
				<section
					className="attachment-reader attachment-reader-pane min-h-0 flex-1"
					data-attachment-pane-reader
					data-inline-actions={desktop ? undefined : "file"}
				>
					<SidePageActions placement="title">
						<div className={desktop ? "flex items-center gap-[var(--spacing-1)]" : "attachment-reader-inline-actions"}>
							<IconButton
								size="sm"
								onClick={download}
								disabled={checking || downloading}
								aria-label={previewTranslation("download")}
								title={previewTranslation("download")}
							>
								{downloading ? (
									<LoaderCircle className="animate-spin motion-reduce:animate-none" size={20} aria-hidden="true" />
								) : (
									<Download size={20} aria-hidden="true" />
								)}
							</IconButton>
						</div>
					</SidePageActions>
					<TextContentView
						file={paged.head}
						text={paged.head.nextOffset === null ? paged.head.content : undefined}
						key={paged.head.sha256}
					>
						<TextPreviewViewport
							onReachEnd={!checking && !paging && !error && paged.pages.at(-1)?.nextOffset != null ? more : undefined}
						>
							{paged.head.nextOffset === null && previewKind(paged.head) === "markdown" ? (
								<article className="attachment-document-content" key={paged.head.sha256}>
									<MessageContent body={readerMarkdown(paged.head.content)} />
								</article>
							) : (
								<pre className="attachment-text-content" key={paged.head.sha256}>
									{paged.pages.map((page) => page.content)}
								</pre>
							)}
							{paging ? (
								<LoaderCircle
									role="status"
									aria-label={t("deviceFiles.checking")}
									className="animate-spin motion-reduce:animate-none"
									size={16}
								/>
							) : null}
							{error ? (
								<p className="attachment-reader-notice" role="status">
									{t(error)}{" "}
									<Button size="sm" variant="link" onClick={status ? refresh : more}>
										{t("app.retry")}
									</Button>
								</p>
							) : null}
						</TextPreviewViewport>
					</TextContentView>
				</section>
			) : file && nativePreview ? (
				<div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-[var(--spacing-3)] p-[var(--spacing-4)]">
					{nativePreview.failed ? <p role="status">{previewTranslation("failed")}</p> : null}
					<Button disabled={!ready || nativePreview.opening} onClick={() => void nativePreview.open()}>
						{nativePreview.opening ? previewTranslation("loading") : previewTranslation("preview", { name: file.name })}
					</Button>
					<Button
						disabled={!ready}
						variant="link"
						onClick={() => downloadAttachment({ ...file, mimeType: file.blob.type })}
					>
						{previewTranslation("download")}
					</Button>
				</div>
			) : file ? (
				<div className="flex min-h-0 flex-1 flex-col">
					<AttachmentReader file={{ name: file.name, mimeType: file.blob.type, blob: file.blob }} />
				</div>
			) : null}
		</section>
	);
}
