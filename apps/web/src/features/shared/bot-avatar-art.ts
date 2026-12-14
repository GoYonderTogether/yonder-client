import classic from "./bot-portraits/classic.9cc9461519bfa928.png?no-inline";

// The image API identifies files by the first 16 hex digits of their SHA-256.
// Previously selected portraits stay ordinary uploaded pictures.
export function botAvatarLook(url?: string | null): "classic" | undefined {
	const path = url?.split(/[?#]/, 1)[0];
	return path && /\/avatars\/[^/]+\/9cc9461519bfa928\.png$/.test(path) ? "classic" : undefined;
}

// An existing tint survives clearAvatar. Use the original artwork to override it.
export async function classicAvatarFile(): Promise<File> {
	const response = await fetch(classic);
	if (!response.ok) throw new Error("Could not load Bot portrait");
	return new File([await response.arrayBuffer()], "classic.png", { type: "image/png" });
}
