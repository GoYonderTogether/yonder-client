import DOMPurify from "dompurify";
import core from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import json from "highlight.js/lib/languages/json";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import ts from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { usePreviewTranslation } from "./preview-i18n.ts";
import "./structured.css";

const hljs = core.newInstance();
for (const [name, grammar] of Object.entries({
	c,
	cpp,
	java,
	go,
	swift,
	ts,
	json,
	python,
	bash,
	rust,
	css,
	xml,
	diff,
	yaml,
	sql,
}))
	hljs.registerLanguage(name, grammar);
const aliases: Record<string, string> = {
	h: "c",
	cc: "cpp",
	hpp: "cpp",
	jsonl: "json",
	ndjson: "json",
	js: "ts",
	mjs: "ts",
	cjs: "ts",
	jsx: "ts",
	tsx: "ts",
	py: "python",
	sh: "bash",
	zsh: "bash",
	rs: "rust",
	htm: "xml",
	html: "xml",
	yml: "yaml",
	patch: "diff",
	jsonc: "json",
};
const PAGE = 120;
const CodeLine = memo(function CodeLine({ language, line }: { language: string; line: string }) {
	if (!line || line.length > 1500 || !hljs.getLanguage(language)) return <code>{line}</code>;
	const html = DOMPurify.sanitize(hljs.highlight(line, { language, ignoreIllegals: true }).value, {
		ALLOWED_TAGS: ["span"],
		ALLOWED_ATTR: ["class"],
	});
	// biome-ignore lint/security/noDangerouslySetInnerHtml: DOMPurify above only permits span/class for syntax colors.
	return <code dangerouslySetInnerHTML={{ __html: html }} />;
});

export default function CodePreview({ text, name }: { text: string; name: string }) {
	const t = usePreviewTranslation();
	const ext = name.toLowerCase().split(".").at(-1) ?? "";
	const language = Object.hasOwn(aliases, ext) ? (aliases[ext] ?? ext) : ext;
	const lines = useMemo(() => text.split(/\r\n?|\n/), [text]);
	const [query, search] = useState("");
	const [hit, select] = useState(0);
	const [page, turn] = useState(0);
	const matches = useMemo(() => {
		const result: number[] = [];
		const term = query.toLowerCase();
		if (term)
			lines.forEach((line, i) => {
				if (line.toLowerCase().includes(term)) result.push(i);
			});
		return result;
	}, [query, lines]);
	const active = matches[hit];
	const current = active === undefined ? page : Math.floor(active / PAGE);
	const scroll = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (active !== undefined)
			scroll.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "center" });
	}, [active]);
	const move = (delta: number) => {
		if (matches.length) select((hit + delta + matches.length) % matches.length);
	};
	return (
		<div className="structured-reader">
			<div className="structured-tools">
				<input
					type="search"
					value={query}
					aria-label={t("find")}
					placeholder={t("find")}
					onChange={(e) => {
						search(e.target.value);
						select(0);
						turn(current);
					}}
					onKeyDown={(e) => {
						if (e.key === "Enter") move(e.shiftKey ? -1 : 1);
					}}
				/>
				{query ? (
					<>
						<span>
							{matches.length ? hit + 1 : 0}/{matches.length}
						</span>
						<button type="button" disabled={!matches.length} aria-label={t("previousHit")} onClick={() => move(-1)}>
							↑
						</button>
						<button type="button" disabled={!matches.length} aria-label={t("nextHit")} onClick={() => move(1)}>
							↓
						</button>
					</>
				) : null}
			</div>
			<div className="structured-scroll reader-source" key={current} ref={scroll}>
				{lines.slice(current * PAGE, (current + 1) * PAGE).map((line, i) => {
					const n = current * PAGE + i;
					return (
						<div className="reader-line" aria-current={n === active} key={String(n + 1)}>
							<span>{n + 1}</span>
							<CodeLine language={language} line={line} />
						</div>
					);
				})}
			</div>
			{lines.length > PAGE ? (
				<div className="structured-tools">
					<button
						type="button"
						disabled={current === 0}
						onClick={() => {
							turn(current - 1);
							search("");
						}}
					>
						{t("previous")}
					</button>
					<span>
						{current + 1}/{Math.ceil(lines.length / PAGE)}
					</span>
					<button
						type="button"
						disabled={(current + 1) * PAGE >= lines.length}
						onClick={() => {
							turn(current + 1);
							search("");
						}}
					>
						{t("next")}
					</button>
				</div>
			) : null}
		</div>
	);
}
