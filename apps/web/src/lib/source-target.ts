// Match the original spelling, before URL parsing could discard credentials, ports or dot segments.
const routes = [
	["codex", "codex://threads/"],
	["chatgpt", "https://chatgpt.com/c/"],
	["claude", "https://claude.ai/chat/"],
] as const;
const threadId = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function sourceTarget(href: string) {
	for (const [origin, prefix] of routes) {
		if (!href.startsWith(prefix)) continue;
		const id = href.slice(prefix.length);
		if (threadId.test(id) || (origin !== "codex" && id.endsWith("/") && threadId.test(id.slice(0, -1)))) {
			return { origin, href };
		}
	}
	return null;
}
