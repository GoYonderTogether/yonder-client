const officialOrigins = ["https://yonderbot.net", "https://yonder.zethai.cn"];

/** Parse Yonder QR data without a browser URL API or opening arbitrary URLs. */
export function qrTarget(value: string, baseUrl: string): string | null {
	const text = value.trim();
	const isCardRef = (name: string) => /^c_[a-f0-9]{32}$/.test(name);
	if (/^\+?\d{6,15}$/.test(text)) return text;
	const ref = text.replace(/^@/, "");
	if (isCardRef(ref)) return `@${ref}`;
	if (text.includes("#")) return null;
	const origin = /^https?:\/\/[^/?#]+/i.exec(baseUrl)?.[0]?.toLowerCase();
	if (!origin) return null;
	let path = text;
	if (/^https?:\/\//i.test(text)) {
		const incoming = /^https?:\/\/[^/?#]+/i.exec(text)?.[0];
		if (!incoming) return null;
		const incomingOrigin = incoming.toLowerCase();
		if (incomingOrigin !== origin && !(officialOrigins.includes(origin) && officialOrigins.includes(incomingOrigin)))
			return null;
		path = text.slice(incoming.length);
	}
	if (!path.startsWith("/") || path.startsWith("//")) return null;
	path = path.split("?")[0];
	const member = /^\/@([^/]+)\/?$/.exec(path)?.[1];
	if (member && isCardRef(member)) return `@${member}`;
	if (/^\/i\/[A-Za-z0-9_-]{1,64}\/?$/.test(path)) return path.replace(/\/$/, "");
	return null;
}
