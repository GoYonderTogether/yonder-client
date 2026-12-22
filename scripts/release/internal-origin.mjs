/** Only an origin, never a URL with credentials, a path, a query or a fragment. */
export function internalOrigin(value) {
	const invalid = new Error("Internal builds require an isolated HTTPS origin or http://127.0.0.1:port");
	if (typeof value !== "string" || !/^https?:\/\/[a-zA-Z0-9.-]+(?::[0-9]+)?\/?$/.test(value)) throw invalid;
	let url;
	try {
		url = new URL(value);
	} catch {
		throw invalid;
	}
	if (!url || url.port === "0" || url.hostname.endsWith(".") || url.hostname.includes("..")) throw invalid;
	if (/^http:\/\/127\.0\.0\.1:[0-9]+\/?$/.test(value)) return url.origin;
	if (
		url.protocol !== "https:" ||
		/(^|\.)(yonderbot\.net|zethai\.cn)$/.test(url.hostname) ||
		/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)
	)
		throw invalid;
	return url.origin;
}
