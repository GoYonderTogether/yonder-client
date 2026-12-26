import { botBubblePath, botFacePaths } from "../../packages/ui/chat-model/src/avatar.ts";

// Geometry copied from the selected 512 × 512 logo kit.
export const TRANSFORM = "translate(-21.431590039136083 42.94053913643775) rotate(12 256 256)";
export const MASTER_PATH =
	"M 350.05859 57.607422 L 256 151.66797 L 173.25391 68.921875 L 105.37305 136.80469 L 196.28516 227.71484 C 203.79965 235.22934 208 245.3729 208 256 L 208 384 L 248 384 L 248 256 C 248 230.54229 258.11587 206.11851 276.11719 188.11719 L 378.34375 85.892578 L 350.05859 57.607422 z M 389.65625 97.207031 L 287.43164 199.43164 C 272.42656 214.43672 264 234.77961 264 256 L 264 384 L 304 384 L 304 256 C 304 245.3729 308.20035 235.22934 315.71484 227.71484 L 417.94141 125.49023 L 389.65625 97.207031 z ";
export const REVERSE_PATH =
	"M 351.47266 59.021484 L 256 154.49609 L 171.83984 70.335938 L 106.78711 135.39062 L 197.69922 226.30078 C 205.58824 234.18981 210 244.84323 210 256 L 210 384 L 246 384 L 246 256 C 246 230.01263 256.32728 205.07897 274.70312 186.70312 L 376.92969 84.478516 L 351.47266 59.021484 z M 391.07031 98.621094 L 288.8457 200.8457 C 274.21515 215.47626 266 235.30927 266 256 L 266 384 L 302 384 L 302 256 C 302 244.84323 306.41176 234.18981 314.30078 226.30078 L 416.52734 124.07617 L 391.07031 98.621094 z ";

export function markSVG({ color = "currentColor", reverse = false } = {}) {
	const path = reverse ? REVERSE_PATH : MASTER_PATH;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><title>Product logo</title><g transform="${TRANSFORM}"><path d="${path}" fill="${color}"/></g></svg>\n`;
}

export function botSVG({ adaptive = false } = {}) {
	const eyes = botFacePaths(1);
	const style = adaptive
		? "<style>@media (prefers-color-scheme:dark){path{fill:#fff}g path{fill:#1c1f23}}</style>"
		: "";
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><title>Yonder</title>${style}<path fill="#1c1f23" d="${botBubblePath}"/><g transform="${eyes.transform}" fill="#ffffff"><path d="${eyes.left}"/><path d="${eyes.right}"/></g></svg>\n`;
}
