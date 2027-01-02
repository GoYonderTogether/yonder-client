import type { MemoryEntry } from "@yonder/protocol";
import { useEntityProfile } from "@yonder/ui-data";
import { createContext, type ReactNode, useContext } from "react";
import { useTranslation } from "react-i18next";
import { inlineSourceReferences } from "../source-reference.tsx";
import { useOpenMemoryFile, useOpenPerson } from "./memory-file-detail.tsx";
import "./memory-entity-link.css";

/** Allows modals and drawers to close cleanly before navigating to a person page. */
export const PersonLinkNavigationContext = createContext<{ onBeforeNavigate?: () => void }>({});

export function entityIdOf(target: string): string | null {
	const match = /^entity:(ent_[0-9A-HJKMNP-TV-Z]{26})$/u.exec(target.trim());
	return match?.[1] ?? null;
}

export function EntityLink({
	id,
	text,
	preferText = false,
	state,
}: {
	id: string;
	text: string;
	/** Preserve the authored wording for verbatim quotes; otherwise resolve to the entity's current canonical name. */
	preferText?: boolean | undefined;
	/** Optional visual cue: confirmed owner link vs unambiguous automatic match. */
	state?: "confirmed" | "suggested" | undefined;
}) {
	const { t } = useTranslation();
	const profile = useEntityProfile(id).data;
	const openFile = useOpenMemoryFile();
	const openPerson = useOpenPerson();
	const { onBeforeNavigate } = useContext(PersonLinkNavigationContext);
	const name = preferText ? text.trim() || profile?.name?.trim() || "" : profile?.name?.trim() || text.trim() || "";
	const handleClick = () => {
		onBeforeNavigate?.();
		if (profile?.path) openFile(profile.path, name);
		else openPerson(id);
	};
	return (
		<button
			type="button"
			className="memory-entity-link"
			data-person-state={state}
			aria-label={t("memory.openEntity", { name })}
			onClick={(event) => {
				event.stopPropagation();
				handleClick();
			}}
		>
			{name}
		</button>
	);
}

const ENTITY_TOKEN =
	/(?:\[([^\]\n]+)\]\(\s*entity:(ent_[0-9A-HJKMNP-TV-Z]{26})\s*\)|entity:(ent_[0-9A-HJKMNP-TV-Z]{26}))/gu;

interface EntityTextProps {
	text: string;
	entities?: MemoryEntry["entities"];
	sourceUrl?: string | undefined;
	/** Preserve the authored wording for verbatim quotes; otherwise render the entity's current canonical name. */
	preferText?: boolean | undefined;
}

export function EntityText(props: EntityTextProps) {
	if (!props.preferText && !props.sourceUrl) {
		const parts = inlineSourceReferences(props.text, true, (part) => <EntitySegment {...props} text={part} />);
		if (parts) return <>{parts}</>;
	}
	return <EntitySegment {...props} />;
}

// Only use names associated with this entry. Ambiguous names stay plain.
function EntitySegment({ text, entities, sourceUrl, preferText = false }: EntityTextProps) {
	// The quote source and each person are sibling links with distinct click targets.
	const plain = (start: number, end?: number) => {
		const value = text.slice(start, end);
		return sourceUrl && value ? (
			<a key={`source-${start}`} href={sourceUrl} referrerPolicy="no-referrer" rel="noreferrer">
				{value}
			</a>
		) : (
			value
		);
	};
	const names = new Map<string, string | null>();
	for (const { name, id } of entities ?? []) {
		if (!name.trim()) continue;
		names.set(name, names.has(name) && names.get(name) !== id ? null : id);
	}
	const alternatives = [...names.keys()]
		.sort((a, b) => b.length - a.length)
		.map((name) => name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
	const pattern = alternatives.length
		? new RegExp(`${ENTITY_TOKEN.source}|https?://[^\\s]+|(${alternatives.join("|")})`, "gu")
		: ENTITY_TOKEN;
	const parts: ReactNode[] = [];
	let last = 0;
	for (const match of text.matchAll(pattern)) {
		const [whole, label, labelledId, bareId, name] = match;
		const id = labelledId ?? bareId ?? (name && names.get(name));
		if (!id) continue;
		const end = match.index + whole.length;
		if (
			name &&
			((/[\w]$/u.test(text.slice(0, match.index)) && /^\w/u.test(name)) ||
				(/\w$/u.test(name) && /^\w/u.test(text.slice(end))))
		)
			continue;
		parts.push(
			plain(last, match.index),
			<EntityLink key={match.index} id={id} text={label ?? name ?? ""} preferText={preferText || Boolean(name)} />,
		);
		last = end;
	}
	return (
		<>
			{parts}
			{plain(last)}
		</>
	);
}
