import { type FileEntry, Uint8ArrayReader, ZipReader } from "@zip.js/zip.js";
import { format } from "ssf";

export type Sheet = { name: string; rows: string[][]; columns: number };
export type ArchiveItem = { path: string; folder: boolean; size: number };
export class ReaderLimit extends Error {}
const MiB = 1024 * 1024;

function elements(root: Document | Element, name: string) {
	return Array.from(root.getElementsByTagNameNS("*", name));
}

function columnIndex(name: string) {
	let i = 0;
	for (const char of name) i = i * 26 + char.charCodeAt(0) - 64;
	return i - 1;
}

export async function readContainer(blob: Blob, archive: boolean, signal: AbortSignal) {
	if (blob.size > 32 * MiB) throw new ReaderLimit();
	const zip = new ZipReader(new Uint8ArrayReader(new Uint8Array(await blob.arrayBuffer())), { useWebWorkers: false });
	const listing: ArchiveItem[] = [];
	const files = new Map<string, FileEntry>();
	let names = 0,
		count = 0,
		bytes = 0;
	async function xml(path: string) {
		const file = files.get(path);
		if (!file || file.encrypted) throw new Error();
		if (file.uncompressedSize > 4 * MiB || bytes + file.uncompressedSize > 16 * MiB) throw new ReaderLimit();
		const decoder = new TextDecoder("utf-8", { fatal: true });
		let body = "",
			size = 0;
		await file.getData(
			new WritableStream<Uint8Array>({
				write(chunk) {
					size += chunk.length;
					if (size > file.uncompressedSize) throw new ReaderLimit();
					body += decoder.decode(chunk, { stream: true });
				},
			}),
			{ signal, checkSignature: true, useWebWorkers: false },
		);
		bytes += size;
		body += decoder.decode();
		if (/<!DOCTYPE|<!ENTITY/i.test(body)) throw new Error();
		const doc = new DOMParser().parseFromString(body, "application/xml");
		if (doc.querySelector("parsererror")) throw new Error();
		return doc;
	}
	try {
		for await (const item of zip.getEntriesGenerator({ signal })) {
			const path = item.filename.replaceAll("\\", "/");
			names += path.length;
			if (++count > 5000 || names > 500000 || path.length > 1024) throw new ReaderLimit();
			if (
				!path ||
				path.startsWith("/") ||
				/^[A-Za-z]:|\p{Cc}|[\u202a-\u202e]/u.test(path) ||
				path.split("/").some((s) => s === "." || s === "..")
			)
				throw new Error();
			if (archive)
				listing.push({ path: path.replace(/\/+/g, "/"), folder: item.directory, size: item.uncompressedSize });
			else if (!item.directory && path.startsWith("xl/")) {
				if (files.has(path)) throw new Error();
				files.set(path, item);
			}
		}
		if (archive) return { listing };
		const book = await xml("xl/workbook.xml");
		const rels = await xml("xl/_rels/workbook.xml.rels");
		const targets = new Map(
			elements(rels, "Relationship")
				.filter((e) => e.getAttribute("TargetMode") !== "External")
				.map((e) => [e.getAttribute("Id"), e.getAttribute("Target")]),
		);
		const strings = files.has("xl/sharedStrings.xml")
			? elements(await xml("xl/sharedStrings.xml"), "si").map((e) =>
					elements(e, "t")
						.map((t) => t.textContent)
						.join(""),
				)
			: [];
		const date1904 = /^(1|true)$/.test(elements(book, "workbookPr")[0]?.getAttribute("date1904") ?? "");
		const styles = files.has("xl/styles.xml") ? await xml("xl/styles.xml") : undefined;
		const custom = new Map(
			styles
				? elements(styles, "numFmt").map((n) => [Number(n.getAttribute("numFmtId")), n.getAttribute("formatCode")])
				: [],
		);
		const formats = styles
			? Array.from(elements(styles, "cellXfs")[0]?.children ?? [], (e) => Number(e.getAttribute("numFmtId")))
			: [];
		function value(cell: Element) {
			const raw = elements(cell, "v")[0]?.textContent;
			const type = cell.getAttribute("t");
			if (type === "inlineStr")
				return elements(cell, "t")
					.map((t) => t.textContent)
					.join("");
			if (raw == null) {
				const formula = elements(cell, "f")[0]?.textContent;
				return formula ? `=${formula}` : "";
			}
			if (type === "s") return strings[Number(raw)] ?? "";
			if (type === "b") return raw === "1" ? "TRUE" : "FALSE";
			if (raw && (!type || type === "n") && Number.isFinite(Number(raw))) {
				const id = formats[Number(cell.getAttribute("s"))] ?? 0;
				const fmt = custom.get(id) ?? id;
				if (fmt && String(fmt).length <= 100)
					try {
						return format(fmt, Number(raw), { date1904 });
					} catch {
						return raw;
					}
			}
			return raw;
		}
		const sheets: Sheet[] = [];
		let cells = 0,
			slots = 0,
			characters = 0;
		for (const sheet of elements(book, "sheet")) {
			if (/hidden/i.test(sheet.getAttribute("state") ?? "")) continue;
			if (sheets.length >= 32) throw new ReaderLimit();
			const target = targets.get(sheet.getAttribute("r:id"));
			if (!target || !/^(\/xl\/)?worksheets\/[^/]+\.xml$/i.test(target)) throw new Error();
			const doc = await xml(target.startsWith("/") ? target.slice(1) : `xl/${target}`);
			const rows: string[][] = [];
			let columns = 0;
			for (const row of elements(doc, "row")) {
				const r = Number(row.getAttribute("r") ?? rows.length + 1);
				if (!Number.isInteger(r) || r < 1 || r > 10000) throw new ReaderLimit();
				const data: string[] = [];
				for (const cell of elements(row, "c")) {
					const key = cell.getAttribute("r")?.match(/^([A-Z]+)\d+$/)?.[1];
					const c = key ? columnIndex(key) : data.length;
					if (c >= 128 || ++cells > 60000) throw new ReaderLimit();
					const text = value(cell);
					characters += text.length;
					if (characters > 4 * MiB) throw new ReaderLimit();
					data[c] = text;
					columns = Math.max(columns, c + 1);
				}
				rows[r - 1] = data;
			}
			slots += rows.length * Math.max(columns, 1);
			if (slots > 200000) throw new ReaderLimit();
			sheets.push({ name: sheet.getAttribute("name") ?? String(sheets.length + 1), rows, columns });
		}
		if (!sheets.length) throw new Error();
		return { sheets };
	} finally {
		await zip.close();
	}
}
