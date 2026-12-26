// @vitest-environment jsdom

import { fireEvent, render } from "@testing-library/react";
import { TextReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import CodePreview from "./code-preview.tsx";
import { parseTable } from "./delimited.ts";
import { ReaderLimit, readContainer } from "./workbook.ts";

async function zip(parts: Record<string, string>) {
	const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, level: 0 });
	for (const [key, body] of Object.entries(parts)) await writer.add(key, new TextReader(body));
	const bytes = await writer.close();
	return { size: bytes.length, arrayBuffer: async () => Uint8Array.from(bytes).buffer } as Blob;
}

const workbook = {
	"xl/workbook.xml":
		'<workbook xmlns:r="urn:r"><sheets><sheet name="A" r:id="a"/><sheet name="B" r:id="b"/></sheets></workbook>',
	"xl/_rels/workbook.xml.rels":
		'<Relationships><Relationship Id="a" Target="worksheets/a.xml"/><Relationship Id="b" Target="/xl/worksheets/b.xml"/></Relationships>',
	"xl/worksheets/a.xml":
		'<worksheet><row r="2"><c r="B2" t="s"><v>0</v></c><c r="C2" s="1"><v>0.2</v></c></row></worksheet>',
	"xl/worksheets/b.xml": '<worksheet><row><c t="inlineStr"><is><t>xyz</t></is></c><c><f>2+2</f></c></row></worksheet>',
	"xl/styles.xml": '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="9"/></cellXfs></styleSheet>',
	"xl/sharedStrings.xml": "<sst><si><r><t>abc</t></r><r><t>def</t></r></si></sst>",
};
const signal = new AbortController().signal;
describe("structured readers", () => {
	it("keeps delimiters, quoted line breaks, empty cells and literal formulas", () => {
		expect(parseTable("a.csv", '"a,b","c\nd",\r\n=1,2,3\r\n', false)?.rows).toEqual([
			["a,b", "c\nd", ""],
			["=1", "2", "3"],
		]);
		expect(parseTable("a.tsv", "a\tb\t", true)?.rows).toEqual([["a", "b", ""]]);
		expect(parseTable("a.csv", ",".repeat(130), false)).toBeUndefined();
	});
	it("lists JAR entries without reading their contents", async () => {
		const file = await zip({ "pkg/App.class": "123" });
		expect((await readContainer(file, true, signal)).listing).toEqual([
			{ path: "pkg/App.class", folder: false, size: 3 },
		]);
	});
	it("preserves sparse coordinates, rich strings, number formats and formula source", async () => {
		const result = await readContainer(await zip(workbook), false, signal);
		expect(result.sheets?.map((sheet) => sheet.name)).toEqual(["A", "B"]);
		expect(result.sheets?.[0]?.rows[1]?.slice(1)).toEqual(["abcdef", "20%"]);
		expect(result.sheets?.[1]?.rows[0]).toEqual(["xyz", "=2+2"]);
	});
	it("rejects entities, external targets and oversized sparse rows", async () => {
		for (const xml of ["<!DOCTYPE x><x/>", '<worksheet><row r="999999999"/></worksheet>']) {
			await expect(
				readContainer(await zip({ ...workbook, "xl/worksheets/a.xml": xml }), false, signal),
			).rejects.toThrow(xml.startsWith("<!") ? Error : ReaderLimit);
		}
		await expect(
			readContainer(
				await zip({
					...workbook,
					"xl/_rels/workbook.xml.rels":
						'<Relationships><Relationship Id="a" TargetMode="External" Target="worksheets/a.xml"/></Relationships>',
				}),
				false,
				signal,
			),
		).rejects.toThrow();
	});
});

vi.mock("react-i18next", () => ({ useTranslation: () => ({ i18n: { resolvedLanguage: "en" } }) }));
it("highlights code as inert text and finds matching lines across pages", () => {
	const old = Element.prototype.scrollIntoView;
	Element.prototype.scrollIntoView = vi.fn();
	const source = 'const text = "<img src=x>";';
	const view = render(
		createElement(CodePreview, { name: "a.ts", text: [source, ...Array(120).fill(""), source].join("\n") }),
	);
	try {
		expect(view.container.querySelector("img")).toBeNull();
		expect(view.container.querySelector(".hljs-keyword")?.textContent).toBe("const");
		const input = view.getByRole("searchbox");
		fireEvent.change(input, { target: { value: "img" } });
		expect(view.container.querySelector('[aria-current="true"] > span')?.textContent).toBe("1");
		fireEvent.keyDown(input, { key: "Enter" });
		expect(view.container.querySelector('[aria-current="true"] > span')?.textContent).toBe("122");
	} finally {
		view.unmount();
		Element.prototype.scrollIntoView = old;
	}
});
