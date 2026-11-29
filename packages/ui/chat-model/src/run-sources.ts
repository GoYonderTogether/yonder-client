import type { Run } from "@yonder/protocol";

type Source = NonNullable<NonNullable<Run["activity"]>[number]["sources"]>[number];

/** Sources belong to this message's run; tool labels are not presentation content. */
export function runSources(run: Run | null | undefined): Source[] {
	const sources = new Map<string, Source>();
	for (const item of run?.activity ?? []) {
		for (const source of item.sources ?? []) {
			// Keep this protocol gate independent of DOM globals: mini-programs may not expose URL.
			if (!/^https?:\/\/[^\s/\\?#]+(?:[/?#][^\s\\]*)?$/i.test(source.url)) continue;
			const key = JSON.stringify([source.url, source.title, source.site]);
			if (!sources.has(key)) sources.set(key, source);
		}
	}
	return [...sources.values()];
}

/** Fetch the website's conventional icon without sending the cited page URL. */
export function sourceFaviconUrl(url: string): string | null {
	const match = /^(https?):\/\/([a-z0-9.-]+)(?::(\d+))?(?:[/?#][^\s\\]*)?$/i.exec(url);
	if (!match?.[1] || !match[2]) return null;
	const [, scheme, rawHost, port] = match;
	if (port && port !== (scheme.toLowerCase() === "https" ? "443" : "80")) return null;
	const host = rawHost.toLowerCase();
	if (
		host.length > 253 ||
		!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) ||
		/\.(?:local|localhost|internal|test|example|invalid|onion|home|lan|arpa)$/.test(host)
	) {
		return null;
	}
	return `https://${host}/favicon.ico`;
}
