import amber from "./portraits/amber.png";
import coral from "./portraits/coral.png";
import lilac from "./portraits/lilac.png";
import lime from "./portraits/lime.png";
import sand from "./portraits/sand.png";
import sky from "./portraits/sky.png";

// Keep this order stable. Each PNG is the 512px transparent export of its adjacent SVG.
export const PERSON_PRESETS = [coral, lilac, lime, amber, sky, sand] as const;

/** Names can change. Use the same member key on every device. */
export function personPreset(memberId: string): string {
	let hash = 0;
	for (const character of memberId) hash = (hash * 31 + (character.codePointAt(0) ?? 0)) % 997;
	return PERSON_PRESETS[hash % PERSON_PRESETS.length] as string;
}
