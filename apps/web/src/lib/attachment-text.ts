// MPEG transport streams and TypeScript share .ts. Require binary data as well as three packet sync bytes.
export function isTransportStream(bytes: Uint8Array): boolean {
	if (bytes[0] !== 0x47 || bytes[188] !== 0x47 || bytes[376] !== 0x47) return false;
	const header = bytes.subarray(0, 377);
	if (header.includes(0)) return true;
	try {
		new TextDecoder("utf-8", { fatal: true }).decode(header, { stream: true });
		return false;
	} catch {
		return true;
	}
}

export function decodeAttachmentText(bytes: Uint8Array, partial = false): string {
	if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes, { stream: partial });
	if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes, { stream: partial });
	if (bytes.subarray(0, 4096).includes(0) || isTransportStream(bytes)) throw new Error("binary_file");
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: partial });
	} catch {
		return new TextDecoder("gb18030").decode(bytes, { stream: partial });
	}
}

/** A card is a small view of the beginning, not a second full document in the component tree. */
export async function readTextThumbnail(blob: Blob, partial = false): Promise<string> {
	const bytes = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
	return decodeAttachmentText(bytes, partial || blob.size > 4096)
		.replace(/^\uFEFF/, "")
		.slice(0, 600);
}
