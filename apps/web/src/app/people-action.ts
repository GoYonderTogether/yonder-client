import { PEOPLE_CONTACTS_PATH, PEOPLE_PATH } from "./conversation-path.ts";

export function peopleActionPath(contacts: boolean, action: "addContact" | "createGroup") {
	return `${contacts ? PEOPLE_CONTACTS_PATH : PEOPLE_PATH}/${action === "addContact" ? "add" : "group"}`;
}

/** The first action belongs to the active segment. Nested pages return to their immediate parent. */
export function peopleActionParent(detail: readonly string[], previous: string | null) {
	const contacts = detail[0] === "contacts";
	const steps = contacts ? detail.slice(1) : detail;
	if (steps[0] !== "add" && steps[0] !== "group") return null;
	const root = contacts ? PEOPLE_CONTACTS_PATH : PEOPLE_PATH;
	if (steps.length > 1) return `${root}/${steps.slice(0, -1).map(encodeURIComponent).join("/")}`;
	// In a split workspace the list can start a new action while a conversation or profile is open.
	return previous?.startsWith(`${root}/`) ? previous : root;
}
