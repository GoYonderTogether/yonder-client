// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import { draftFile, outgoingFile } from "../app/draft-file.ts";
import { pickChatFiles } from "./chat-file-picker.ts";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

it("keeps a picked original associated with its own draft, including after image optimization", async () => {
	const picked = { token: "local-only", name: "封面.png", size: 3, mime: "image/png" };
	vi.mocked(invoke)
		.mockResolvedValueOnce([picked, { ...picked, size: 100, token: "too-large" }])
		.mockResolvedValueOnce(new Uint8Array([1, 2, 3]).buffer);
	const { files, tooLarge } = await pickChatFiles(10, 50);
	expect(tooLarge).toBe(true);
	expect(invoke).toHaveBeenCalledTimes(2);
	expect(invoke).toHaveBeenLastCalledWith("read_chat_selection", { token: picked.token });
	const file = files[0];
	if (!file) throw new Error("Missing image");
	const draft = draftFile(file);
	expect(
		outgoingFile({
			...draft,
			optimized: {
				name: "封面.webp",
				mimeType: "image/webp",
				blob: new Blob(["abc"]),
				nonce: "variant",
				width: 12,
				height: 12,
			},
		}),
	).toMatchObject({ name: "封面.webp", sourceToken: "local-only" });
	expect(outgoingFile(draftFile(new File([file], file.name))).sourceToken).toBeUndefined();
});
