import type { PersonSummary, PersonTextReference } from "@yonder/protocol";
import { usePeopleDirectory } from "@yonder/ui-data";
import { Fragment, type ReactNode, useMemo } from "react";
import { EntityLink } from "./memory/memory-entity-link.tsx";

const SKIP_LITERAL_PATTERN =
	/`+[^`]*(?:`+|$)|https?:\/\/[^\s，。！？、]+|(?<![^\s@，。！？：、])[^\s@，。！？：、]+@[^\s@，。！？：、]+/gu;

function escapeRegExp(value: string) {
	return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function isAsciiWord(char: string | undefined) {
	return Boolean(char && /[A-Za-z0-9_]/u.test(char));
}

/**
 * Splits plain text by exact Unicode code-point references and renders clickable `<EntityLink />`s.
 * Overlapping or out-of-range spans are safely ignored.
 */
export function renderPersonTextSpans(text: string, references: readonly PersonTextReference[]): ReactNode {
	if (!text || !references.length) return text;
	const chars = Array.from(text);
	const sorted = [...references].sort((a, b) => a.start - b.start || a.end - b.end);
	const parts: ReactNode[] = [];
	let cursor = 0;
	for (const ref of sorted) {
		if (ref.start < cursor || ref.end <= ref.start || ref.end > chars.length) continue;
		const slice = chars.slice(ref.start, ref.end).join("");
		if (slice !== ref.quote) continue;
		if (ref.start > cursor) parts.push(chars.slice(cursor, ref.start).join(""));
		parts.push(
			<EntityLink
				key={`${ref.start}:${ref.end}:${ref.entityId}`}
				id={ref.entityId}
				text={slice}
				state={ref.state}
				preferText
			/>,
		);
		cursor = ref.end;
	}
	if (!parts.length) return text;
	if (cursor < chars.length) parts.push(chars.slice(cursor).join(""));
	return <Fragment>{parts}</Fragment>;
}

/**
 * Pure deterministic matcher for plain text surfaces (transcripts, connector logs, excerpts).
 * Ambiguous duplicate names, 1-char names, URLs, emails, and inline code literals are skipped.
 */
export function findUnambiguousPersonSpans(
	text: string,
	people: readonly Pick<PersonSummary, "id" | "name">[],
	excludeIds?: ReadonlySet<string>,
): PersonTextReference[] {
	if (!text || !people.length) return [];
	const byName = new Map<string, string | null>();
	for (const person of people) {
		if (excludeIds?.has(person.id)) continue;
		const name = person.name.trim();
		if (Array.from(name).length < 2) continue;
		if (byName.has(name) && byName.get(name) !== person.id) byName.set(name, null);
		else if (!byName.has(name)) byName.set(name, person.id);
	}
	const names = [...byName.entries()]
		.filter((entry): entry is [string, string] => entry[1] !== null)
		.map(([name]) => name)
		.sort((a, b) => Array.from(b).length - Array.from(a).length);
	if (!names.length) return [];

	const pattern = new RegExp(`${SKIP_LITERAL_PATTERN.source}|(${names.map(escapeRegExp).join("|")})`, "gu");
	const refs: PersonTextReference[] = [];
	let index = 0;
	let offset = 0;
	for (const match of text.matchAll(pattern)) {
		const matched = match[1];
		if (!matched) continue;
		const entityId = byName.get(matched);
		if (!entityId) continue;
		const before = text[match.index - 1];
		const after = text[match.index + matched.length];
		if ((isAsciiWord(before) && isAsciiWord(matched[0])) || (isAsciiWord(after) && isAsciiWord(matched.at(-1))))
			continue;
		const start = offset + Array.from(text.slice(index, match.index)).length;
		const end = start + Array.from(matched).length;
		offset = end;
		index = match.index + matched.length;
		refs.push({ start, end, quote: matched, entityId, state: "suggested" });
	}
	return refs;
}

/** Links unambiguous known people inside any plain text surface using the owner's people directory. */
export function PersonLinkedText({
	text,
	excludeIds,
	enabled = true,
}: {
	text: string;
	excludeIds?: ReadonlySet<string> | undefined;
	enabled?: boolean | undefined;
}) {
	const directory = usePeopleDirectory("", enabled);
	const people = directory.data?.people;
	const spans = useMemo(
		() => (enabled && people?.length ? findUnambiguousPersonSpans(text, people, excludeIds) : []),
		[enabled, excludeIds, people, text],
	);
	if (!spans.length) return <>{text}</>;
	return <>{renderPersonTextSpans(text, spans)}</>;
}
