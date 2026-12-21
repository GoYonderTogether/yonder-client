export function isLocalPreview() {
	return Boolean(
		typeof location !== "undefined" &&
			["127.0.0.1", "localhost", "[::1]"].includes(location.hostname) &&
			document.querySelector('meta[name="yonder-inspiration"]'),
	);
}
