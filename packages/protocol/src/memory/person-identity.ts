import type { EntityContact, EntityRelation } from "./entities.ts";

/** Owner-only directory result. Matching a name never establishes identity. */
export interface PersonSummary {
	id: string;
	name: string;
	relation: EntityRelation;
	matchedAlias: string | null;
}

export interface PersonLinkDecision {
	subjectKind: "actor" | "occurrence" | "person";
	subjectId: string;
	state: "confirmed" | "rejected" | "removed";
	expectedVersion: number;
	replace?: { entityId: string; expectedVersion: number };
}

export interface PersonIdentitySource {
	subjectKind: PersonLinkDecision["subjectKind"];
	subjectId: string;
	state: PersonLinkDecision["state"] | "suggested";
	version: number;
	name: string | null;
	namespace: string | null;
	sourceLabel: string | null;
	shared: boolean;
	role: string;
	originKind: "event" | "meeting" | null;
	originId: string | null;
	locator: string | null;
	occurredAt: string | null;
}

/** Private identity details. Contacts stay masked unless the owner requests a kind explicitly. */
export interface PersonIdentity extends PersonSummary {
	aliases: string[];
	contacts: (EntityContact & { masked: boolean })[];
	sources: PersonIdentitySource[];
}
