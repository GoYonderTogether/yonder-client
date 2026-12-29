import { apiBaseUrl } from "./config.ts";
import { isTauri } from "./keychain.ts";

/** The origin a shared card points at: the page's own on the web, the production server in a shell. */
export function cardOrigin(): string {
	return apiBaseUrl({ shell: isTauri(), dev: import.meta.env.DEV }) || window.location.origin;
}

/** An old server may not provide a shareable reference. Never fall back to the private ID. */
export function isCardRef(value: string | undefined): value is string {
	return !!value && /^c_[a-f0-9]{32}$/.test(value);
}

export function cardLink(cardRef: string, origin: string, inviteCode?: string | null): string {
	if (!isCardRef(cardRef)) throw new Error("Invalid card reference");
	const url = new URL(`/@${cardRef}`, origin);
	if (inviteCode) url.searchParams.set("i", inviteCode);
	return url.toString();
}

/** A code from `?i=` that is worth asking the server about; the server still decides if it is valid. */
export function cardInviteCode(search: string): string | null {
	const code = new URLSearchParams(search).get("i");
	return code && /^[A-Za-z0-9_-]{1,64}$/.test(code) ? code : null;
}
