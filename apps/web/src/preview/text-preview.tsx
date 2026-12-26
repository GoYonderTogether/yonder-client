import { fileType, splitTextAttachment } from "@yonder/chat-model";
import { lazy, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { decodeAttachmentText, isTransportStream } from "../lib/attachment-text.ts";
import { MessageContent } from "../pages/message-content.tsx";
import type { PreviewFile } from "./file-kind.ts";
import { readLegacyWord } from "./legacy-word.ts";
import { MediaPreview } from "./media-preview.tsx";
import { usePreviewTranslation } from "./preview-i18n.ts";
import { readerMarkdown } from "./reader-markdown.ts";

const Source = lazy(() => import("./code-preview.tsx"));
const Table = lazy(() => import("./structured-preview.tsx").then((m) => ({ default: m.DelimitedTable })));

export function TextContentView({
	file,
	text,
	children,
}: {
	file: Pick<PreviewFile, "name" | "mimeType">;
	text: string | undefined;
	children: ReactNode;
}) {
	const t = usePreviewTranslation();
	if (text === undefined) return children;
	if (!text)
		return (
			<p className="attachment-reader-notice" role="status">
				{t("empty")}
			</p>
		);
	const type = /\.(ts|sql)$/i.test(file.name) ? "code" : fileType(file.name, file.mimeType);
	const table = /\.(csv|tsv)$/i.test(file.name) || /^text\/(csv|tab-separated-values)/i.test(file.mimeType);
	if (text.length > 1024 * 1024 || (!table && !["code", "script", "config", "data", "diff"].includes(type)))
		return children;
	return (
		<Suspense
			fallback={
				<p className="attachment-reader-notice" role="status">
					{t("loading")}
				</p>
			}
		>
			{table ? <Table file={file} text={text} /> : <Source name={file.name} text={text} />}
		</Suspense>
	);
}

export function TextPreview({ file, kind }: { file: PreviewFile; kind: "text" | "markdown" | "doc" }) {
	const t = usePreviewTranslation();
	const [video, setVideo] = useState<Blob>();
	const [text, setText] = useState<string>();
	const [partial, setPartial] = useState(false);
	const [error, setError] = useState(false);
	const [visiblePages, setVisiblePages] = useState(1);
	useEffect(() => {
		let active = true;
		const controller = new AbortController();
		setText(undefined);
		setVideo(undefined);
		setError(false);
		setVisiblePages(1);
		setPartial(false);
		void (async () => {
			if (kind === "doc") {
				const result = await readLegacyWord(file.blob, controller.signal);
				if (active) {
					setText(result.text);
					setPartial(result.truncated);
				}
			} else {
				if (
					/\.ts$/i.test(file.name) &&
					isTransportStream(new Uint8Array(await file.blob.slice(0, 377).arrayBuffer()))
				) {
					if (active) setVideo(file.blob.slice(0, file.blob.size, "video/mp2t"));
					return;
				}
				if (!active) return;
				const bytes = new Uint8Array(await file.blob.arrayBuffer());
				const value = decodeAttachmentText(bytes);
				if (active) setText(value);
			}
		})().catch(() => {
			if (active) setError(true);
		});
		return () => {
			active = false;
			controller.abort();
		};
	}, [file.blob, file.name, kind]);
	const pages = useMemo(() => (text && kind !== "markdown" ? splitTextAttachment(text) : []), [kind, text]);
	if (video) return <MediaPreview kind="video" file={{ ...file, blob: video, mimeType: video.type }} />;
	return (
		<TextContentView file={file} text={kind === "text" || text === "" ? text : undefined}>
			<TextPreviewViewport
				onReachEnd={visiblePages < pages.length ? () => setVisiblePages((count) => count + 1) : undefined}
			>
				{partial ? <p role="status">{t("partial")}</p> : null}
				{error ? (
					<p className="attachment-reader-notice" role="status">
						{t("failed")}
					</p>
				) : text === undefined ? (
					<p role="status" className="attachment-reader-notice">
						{t("loading")}
					</p>
				) : kind === "markdown" ? (
					<article className="attachment-document-content">
						<MessageContent body={readerMarkdown(text)} />
					</article>
				) : (
					<pre className="attachment-text-content">{pages.slice(0, visiblePages)}</pre>
				)}
			</TextPreviewViewport>
		</TextContentView>
	);
}

/** The text reader requests more only when pending content nears its scroll viewport. */
export function TextPreviewViewport({
	children,
	onReachEnd,
}: {
	children: ReactNode;
	onReachEnd?: (() => void) | undefined;
}) {
	const scroll = useRef<HTMLDivElement>(null);
	const nextPage = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const root = scroll.current;
		const target = nextPage.current;
		if (!root || !target || !onReachEnd) return;
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) onReachEnd();
			},
			{ root, rootMargin: "512px 0px" },
		);
		observer.observe(target);
		return () => observer.disconnect();
	}, [onReachEnd]);
	return (
		<div className="attachment-text-reader">
			<div ref={scroll} className="attachment-document-scroll">
				{children}
				{onReachEnd ? <div ref={nextPage} aria-hidden="true" /> : null}
			</div>
		</div>
	);
}
