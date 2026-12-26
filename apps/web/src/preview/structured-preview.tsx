import { FileTypeIcon } from "@yonder/ui-components";
import { useEffect, useMemo, useState } from "react";
import { decodeAttachmentText } from "../lib/attachment-text.ts";
import { parseTable } from "./delimited.ts";
import type { PreviewFile } from "./file-kind.ts";
import { usePreviewTranslation } from "./preview-i18n.ts";
import type { ArchiveItem, Sheet } from "./workbook.ts";
import "./structured.css";

type Descriptor = Pick<PreviewFile, "name" | "mimeType">;
export function StructuredPreview({ file, kind }: { file: PreviewFile; kind: "spreadsheet" | "archive" }) {
	const t = usePreviewTranslation();
	const [data, setData] = useState<{
		listing?: ArchiveItem[];
		sheets?: Sheet[];
		text?: string;
		error?: "tooLarge" | "failed" | "empty";
	}>({});
	useEffect(() => {
		const controller = new AbortController();
		const { signal } = controller;
		setData({});
		void (async () => {
			if (!file.blob.size) {
				setData({ error: "empty" });
				return;
			}
			if (
				kind === "spreadsheet" &&
				!/\.xlsx$/i.test(file.name) &&
				(/\.(csv|tsv)$/i.test(file.name) || file.mimeType.startsWith("text/"))
			) {
				if (file.blob.size > 4 * 1024 * 1024) {
					setData({ error: "tooLarge" });
					return;
				}
				const text = decodeAttachmentText(new Uint8Array(await file.blob.arrayBuffer()));
				if (!signal.aborted) setData({ text });
				return;
			}
			const { readContainer, ReaderLimit } = await import("./workbook.ts");
			if (signal.aborted) return;
			try {
				const result = await readContainer(file.blob, kind === "archive", signal);
				if (!signal.aborted) setData(result);
			} catch (e) {
				if (!signal.aborted) setData({ error: e instanceof ReaderLimit ? "tooLarge" : "failed" });
			}
		})().catch(() => {
			if (!signal.aborted) setData({ error: "failed" });
		});
		return () => controller.abort();
	}, [file.blob, file.name, file.mimeType, kind]);
	if (data.text !== undefined) return <DelimitedTable file={file} text={data.text} />;
	if (data.sheets) return <Sheets sheets={data.sheets} />;
	if (data.listing) return <Archive items={data.listing} />;
	return (
		<p className="attachment-reader-notice" role="status">
			{t(data.error ?? "loading")}
		</p>
	);
}

export function DelimitedTable({ file, text }: { file: Descriptor; text: string }) {
	const t = usePreviewTranslation();
	const sheet = useMemo(
		() => parseTable(file.name, text, /\.tsv$/i.test(file.name) || file.mimeType.includes("tab-separated-values")),
		[file.name, file.mimeType, text],
	);
	if (!text) return <p className="attachment-reader-notice">{t("empty")}</p>;
	if (!sheet)
		return (
			<div className="attachment-document-scroll">
				<pre className="attachment-text-content">{text}</pre>
			</div>
		);
	return <Sheets sheets={[sheet]} />;
}

function Sheets({ sheets }: { sheets: Sheet[] }) {
	const [index, select] = useState(0);
	const current = sheets[index] ?? sheets[0];
	return (
		<div className="structured-reader">
			<div className="structured-tools">
				{sheets.map((sheet, i) => (
					<button
						type="button"
						key={sheet.name}
						className="sheet-tab"
						aria-pressed={index === i}
						onClick={() => select(i)}
					>
						{sheet.name}
					</button>
				))}
			</div>
			{current ? <Grid sheet={current} key={current.name} /> : null}
		</div>
	);
}

function Grid({ sheet }: { sheet: Sheet }) {
	const t = usePreviewTranslation();
	const [limit, setLimit] = useState(100);
	const headers = Array.from(
		{ length: sheet.columns },
		(_, i) => (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : "") + String.fromCharCode(65 + (i % 26)),
	);
	return (
		<div className="structured-scroll">
			{!sheet.columns ? (
				<p className="attachment-reader-notice">{t("empty")}</p>
			) : (
				<table aria-label={sheet.name}>
					<thead>
						<tr>
							<th scope="col">#</th>
							{headers.map((h) => (
								<th scope="col" key={h}>
									{h}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{Array.from({ length: Math.min(limit, sheet.rows.length) }, (_, i) => (
							<tr key={String(i + 1)}>
								<th scope="row">{i + 1}</th>
								{headers.map((h, c) => (
									<td key={h}>{sheet.rows[i]?.[c]}</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			)}
			{limit < sheet.rows.length ? (
				<button type="button" className="structured-more" onClick={() => setLimit(limit + 100)}>
					{t("moreRows")}
				</button>
			) : null}
		</div>
	);
}

function Archive({ items }: { items: ArchiveItem[] }) {
	const t = usePreviewTranslation();
	const [dir, setDir] = useState("");
	const [limit, setLimit] = useState(100);
	function open(path: string) {
		setDir(path);
		setLimit(100);
	}
	const list = useMemo(() => {
		const files = new Map<string, ArchiveItem>();
		for (const item of items) {
			if (!item.path.startsWith(dir) || item.path === dir) continue;
			const relative = item.path.slice(dir.length);
			const i = relative.indexOf("/");
			if (i === -1) files.set(relative, item);
			else {
				const path = relative.slice(0, i + 1);
				files.set(path, { path: dir + path, folder: true, size: 0 });
			}
		}
		return [...files.values()].sort((a, b) => Number(b.folder) - Number(a.folder) || a.path.localeCompare(b.path));
	}, [items, dir]);
	return (
		<div className="structured-reader">
			<div className="structured-tools">
				{dir ? (
					<button type="button" onClick={() => open(dir.slice(0, dir.lastIndexOf("/", dir.length - 2) + 1))}>
						{t("up")}
					</button>
				) : null}
				<span>{dir ? `/${dir}` : t("archiveRoot", { count: list.length })}</span>
			</div>
			<div key={dir} className="structured-scroll">
				{list.length === 0 ? <p className="attachment-reader-notice">{t("empty")}</p> : null}
				{list.slice(0, limit).map((item) => {
					const name = item.path.slice(dir.length).replace(/\/$/, "");
					return (
						<div className="archive-item" key={item.path}>
							<FileTypeIcon size={20} file={{ name, type: item.folder ? "directory" : "file" }} />
							{item.folder ? (
								<button type="button" onClick={() => open(item.path)}>
									{name}
								</button>
							) : (
								<>
									<span>{name}</span>
									<small>{item.size.toLocaleString()} B</small>
								</>
							)}
						</div>
					);
				})}
				{limit < list.length ? (
					<button className="structured-more" type="button" onClick={() => setLimit(limit + 100)}>
						{t("moreRows")}
					</button>
				) : null}
			</div>
		</div>
	);
}
