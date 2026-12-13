import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { BOT_AVATAR_LOOKS, botAvatarFile, botAvatarLook } from "./bot-avatar-art.ts";

afterEach(() => vi.unstubAllGlobals());

test.each(BOT_AVATAR_LOOKS)("the uploaded %s PNG maps back to its portrait by content", async (look) => {
	vi.stubGlobal("fetch", async (source: string) => {
		const name = new URL(source, "https://app.test").pathname.split("/").at(-1);
		const bytes = readFileSync(new URL(`./bot-portraits/${name}`, import.meta.url));
		return new Response(bytes);
	});
	const file = await botAvatarFile(look);
	const bytes = Buffer.from(await file.arrayBuffer());
	expect(file.type).toBe("image/png");
	expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
	const id = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
	const path = `/files/avatars/account/${id}.png`;
	expect(botAvatarLook(path)).toBe(look);
	expect(botAvatarLook(`https://cdn.example${path}?v=${id.slice(0, 12)}`)).toBe(look);
	expect(botAvatarLook(`/photos/${id}.png`)).toBeUndefined();
	expect(botAvatarLook(`/files/avatars/account/custom.png?redirect=${path}`)).toBeUndefined();
});

test("custom pictures, old URLs and empty avatars keep their normal rendering", () => {
	for (const url of [undefined, null, "", "/files/avatars/id/cat.png", "/files/avatars/id/0123456789abcdef.png"]) {
		expect(botAvatarLook(url)).toBeUndefined();
	}
});
