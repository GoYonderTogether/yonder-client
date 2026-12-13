import { BOT_ART_LOOKS } from "./bot-art.tsx";

export const BOT_AVATAR_LOOKS = ["classic", ...BOT_ART_LOOKS] as const;
export type BotAvatarLook = (typeof BOT_AVATAR_LOOKS)[number];

// Each bundled PNG has a stable content ID. All clients can display the uploaded file;
// newer ones can also match its public URL to an animated portrait without fetching it.
const files = import.meta.glob<string>("./bot-portraits/*.png", {
	eager: true,
	query: "?url&no-inline",
	import: "default",
});
const portraits = BOT_AVATAR_LOOKS.map((look) => {
	const path = Object.keys(files).find((key) => key.startsWith(`./bot-portraits/${look}.`));
	return { look, source: path && files[path], hash: path?.split(".").at(-2) };
});

export function botAvatarLook(url?: string | null): BotAvatarLook | undefined {
	const hash = url?.split(/[?#]/, 1)[0]?.match(/\/avatars\/[^/]+\/([a-f0-9]{16})\.png$/)?.[1];
	return hash ? portraits.find((p) => p.hash === hash)?.look : undefined;
}

export async function botAvatarFile(look: BotAvatarLook): Promise<File> {
	const source = portraits.find((p) => p.look === look)?.source;
	if (!source) throw new Error("Missing Bot portrait");
	const response = await fetch(source);
	if (!response.ok) throw new Error("Could not load Bot portrait");
	return new File([await response.arrayBuffer()], `${look}.png`, { type: "image/png" });
}
