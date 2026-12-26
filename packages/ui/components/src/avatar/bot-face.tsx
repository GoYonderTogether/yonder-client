import { type BotFaceId, botBubblePath, botFacePaths } from "@yonder/chat-model";

export type { BotFaceId } from "@yonder/chat-model";
export { BOT_FACE_IDS, botFaceFor } from "@yonder/chat-model";
/**
 * The default Bot face: two flat-topped eyes leaning with the logo's 12° tilt, on a shared
 * conversation bubble. Six faces, picked by the user from a sheet of variants on 2026-11-14:
 * 1 is the main Bot's, the rest give later Bots their own look without a new drawing.
 *
 * Geometry is on a 64 × 64 canvas, centred on (32, 32). Each eye is a rectangle whose bottom is a
 * half circle, so the top edge stays flat like the logo's cut ends.
 */
export function BotFace({
	id = 1,
	background = "var(--color-avatar-bot-bg)",
}: {
	id?: BotFaceId;
	background?: string;
}) {
	const paths = botFacePaths(id);
	return (
		<svg width="100%" height="100%" viewBox="0 0 64 64" aria-hidden="true" data-bot-face={id}>
			<path data-bot-shell="" d={botBubblePath} fill={background} />
			<g transform={paths.transform} fill="currentColor">
				<g data-bot-eyes="">
					<path d={paths.left} />
					<path d={paths.right} />
				</g>
			</g>
		</svg>
	);
}
