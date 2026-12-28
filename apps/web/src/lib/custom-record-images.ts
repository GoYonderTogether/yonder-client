import type { CustomConnectorEventInput } from "@yonder/protocol";
import type { useApi } from "@yonder/ui-data";

type Upload = ReturnType<typeof useApi>["uploadAttachment"];

/** The shell accepts inline thumbnails only in declared record presets. Never send base64 in an event. */
export async function prepareRecordImages(
	connectionId: string,
	events: CustomConnectorEventInput[],
	upload: Upload,
	signal: AbortSignal,
) {
	const ids = new Map<string, string>();
	async function resolve(value: unknown) {
		if (typeof value === "string" && /^att_[0-9A-HJKMNP-TV-Z]{26}$/u.test(value)) return value;
		if (!value || typeof value !== "object" || !("mimeType" in value) || !("base64" in value))
			throw new Error("invalid_record_image");
		const { mimeType, base64 } = value;
		if (
			(mimeType !== "image/png" && mimeType !== "image/jpeg" && mimeType !== "image/webp") ||
			typeof base64 !== "string" ||
			!base64.length ||
			base64.length > 43692
		)
			throw new Error("invalid_record_image");
		const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
		if (bytes.length > 32768) throw new Error("invalid_record_image");
		const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
		const nonce = `record:${connectionId}:${Array.from(hash, (n) => n.toString(16).padStart(2, "0")).join("")}`;
		const cached = ids.get(nonce);
		if (cached) return cached;
		signal.throwIfAborted();
		const result = await upload(new File([bytes], `record.${mimeType.slice(6)}`, { type: mimeType }), nonce, signal);
		if (result.kind !== "image" || !/^att_[0-9A-HJKMNP-TV-Z]{26}$/u.test(result.id))
			throw new Error("invalid_record_image");
		ids.set(nonce, result.id);
		return result.id;
	}
	for (const { context } of events) {
		if (!context) continue;
		for (const person of [context.sender, context.thread]) {
			if (person?.avatar !== undefined) person.avatar = await resolve(person.avatar);
		}
		if (context.link?.image !== undefined) context.link.image = await resolve(context.link.image);
	}
}
