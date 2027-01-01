import { expect, test } from "vitest";
import { type CustomConnectorEventSpec, type CustomConnectorManifest, customRecordScope } from "./custom.ts";

const spec: CustomConnectorEventSpec = {
	recordFormat: "text",
	preset: "group",
	level: 0,
	timeline: "none",
	weight: 0,
	visibility: "private",
	reason: "Archive project discussions",
};
const manifest: CustomConnectorManifest = {
	id: "notes",
	name: "Notes",
	brand: "notes",
	description: "Team discussion notes",
	events: { note: spec },
	tools: [],
};

test("private record grants distinguish added roles and wider scopes without changing legacy keys", () => {
	expect(customRecordScope(manifest)).toEqual({ recordEvents: ["note:group"] });
	const scope = (people: NonNullable<CustomConnectorEventSpec["people"]>) =>
		customRecordScope({ ...manifest, events: { note: { ...spec, people } } }).recordEvents;
	const approved = scope({ version: 1, maxScope: "thread", roles: ["reply_to", "mention"] });
	expect(approved).toEqual(["note:group:people-v1:thread:mention,reply_to"]);
	expect(scope({ version: 1, maxScope: "thread", roles: ["mention", "reply_to"] })).toEqual(approved);
	expect(scope({ version: 1, maxScope: "account", roles: ["mention", "reply_to"] })).not.toEqual(approved);
	expect(scope({ version: 1, maxScope: "thread", roles: ["mention"] })).not.toEqual(approved);
});

test("record reconciliation binds the source key without granting additional people roles", () => {
	const records = (scope: string) =>
		customRecordScope({
			...manifest,
			events: { note: { ...spec, recordIdentity: { version: 1, scope } } },
		}).recordEvents;
	expect(records("a".repeat(64))).toEqual([`note:group:identity-v1:${"a".repeat(64)}`]);
	expect(records("b".repeat(64))).not.toEqual(records("a".repeat(64)));
});
