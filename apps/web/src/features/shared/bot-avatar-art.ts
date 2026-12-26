import classic from "./bot-portraits/classic.83b642d9c7a14146.png?url&no-inline";

export { botAvatarLook } from "@yonder/chat-model";
export { classic as classicBotPortrait };

// An existing tint survives clearAvatar. Use the original artwork to override it.
export async function classicAvatarFile(): Promise<File> {
	const response = await fetch(classic);
	if (!response.ok) throw new Error("Could not load Bot portrait");
	return new File([await response.arrayBuffer()], "classic.png", { type: "image/png" });
}
