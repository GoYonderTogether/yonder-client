import { botBubblePath, botFacePaths, type ConversationGroupContext, ownedBotFor } from "@yonder/chat-model";
import type { Conversation } from "@yonder/protocol";
import { useEffect } from "react";
import { LEGACY_API_ORIGIN, PRODUCTION_API_ORIGIN } from "../../lib/config.ts";
import { isTauri } from "../../lib/keychain.ts";
import { invokeMeetingRecorder } from "../../lib/meeting-recorder.ts";
import { currentPlatform } from "../../lib/platform.ts";
import { botAvatarLook } from "../shared/bot-avatar-art.ts";
import type { MeetingRecording } from "./types.ts";

export type RecordingBot = { name: string; portrait?: string | undefined; color?: string | null | undefined };
type Scope = { ownerId: string; recordingId: string; conversationId: string };
const CDN = "https://cdn.yonder.zethai.cn";

function safePortrait(raw: string | null): string | undefined {
	if (!raw || botAvatarLook(raw) === "classic") return;
	try {
		const url = new URL(raw, location.href);
		if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) return;
		if (![location.origin, PRODUCTION_API_ORIGIN, LEGACY_API_ORIGIN, CDN].includes(url.origin)) return;
		if (!/^\/(?:files\/)?avatars\/[a-zA-Z0-9_-]{1,128}\/[0-9a-f]{16}\.(?:png|jpg|webp)$/.test(url.pathname)) return;
		if (url.search && !/^\?v=[0-9a-f]{12}$/.test(url.search)) return;
		return url.href;
	} catch {
		return;
	}
}

// Navigation does not change the Bot that owns a recording. Never use the visible chat as a fallback.
export function recordingBot(
	record: MeetingRecording | undefined,
	conversations: readonly Conversation[] | undefined,
	ctx: ConversationGroupContext,
): RecordingBot | undefined {
	if (record?.state !== "recording" || record.backup || record.ownerId !== ctx.personId || !record.conversationId)
		return;
	const source = conversations?.find(({ id }) => id === record.conversationId);
	if (source?.kind !== "direct" || source.visit || source.members.length !== 2) return;
	if (!source.members.some((member) => member.kind === "person" && member.memberId === record.ownerId)) return;
	const peer = source.members.find((member) => member.kind === "bot");
	if (!peer || !ownedBotFor(peer.memberId, ctx.personId, ctx.bot ?? undefined, ctx.contacts)) return;
	return {
		name: peer.displayName,
		portrait: safePortrait(peer.avatarUrl),
		color:
			botAvatarLook(peer.avatarUrl) !== "classic" && /^[1-6]$/.test(peer.avatarColor ?? "")
				? peer.avatarColor
				: undefined,
	};
}

// Legacy coloured presets still use the chat header's default face and the current theme's tint.
function preset(color: string): Blob {
	const style = getComputedStyle(document.documentElement);
	const bg = style.getPropertyValue(`--color-avatar-${color}-bg`).trim();
	const fg = style.getPropertyValue(`--color-avatar-${color}-fg`).trim();
	if (![bg, fg].every((value) => /^#[0-9a-f]{6}$/i.test(value))) throw new Error();
	const eyes = botFacePaths(1);
	return new Blob(
		[
			`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><g transform="translate(8 8) scale(.75)"><path d="${botBubblePath}" fill="${bg}"/><g transform="${eyes.transform}" fill="${fg}"><path d="${eyes.left}"/><path d="${eyes.right}"/></g></g></svg>`,
		],
		{ type: "image/svg+xml" },
	);
}

async function readPortrait(scope: Scope, portrait: string, signal: AbortSignal): Promise<Blob> {
	const url = new URL(portrait);
	// A WebView may display the CDN portrait without permission to read its pixels.
	// Only the native recorder can read that fixed host, without forwarding any credentials.
	if (url.origin === CDN) {
		const bytes = await invokeMeetingRecorder<ArrayBuffer | Uint8Array | number[]>("read_avatar", {
			...scope,
			avatarPath: url.pathname,
		});
		const type = url.pathname.endsWith(".png")
			? "image/png"
			: url.pathname.endsWith(".webp")
				? "image/webp"
				: "image/jpeg";
		return new Blob([new Uint8Array(bytes)], { type });
	}
	const response = await fetch(portrait, {
		signal,
		credentials: "omit",
		redirect: "error",
		referrerPolicy: "no-referrer",
	});
	if (
		!response.ok ||
		!/^image\/(png|jpeg|webp)\b/.test(response.headers.get("content-type") ?? "") ||
		Number(response.headers.get("content-length")) > 2 * 1024 * 1024
	)
		throw new Error();
	return response.blob();
}

async function thumbnail(
	scope: Scope,
	portrait: string | undefined,
	color: string | null | undefined,
	signal: AbortSignal,
): Promise<number[]> {
	if (!portrait && !color) return [];
	const source = portrait ? await readPortrait(scope, portrait, signal) : preset(color ?? "");
	if (!source.size || source.size > 2 * 1024 * 1024 || signal.aborted) return [];
	const image = new Image();
	image.src = URL.createObjectURL(source);
	try {
		await image.decode();
		const side = Math.min(image.naturalWidth, image.naturalHeight);
		const canvas = document.createElement("canvas");
		for (const [size, quality] of [
			[56, 0.82],
			[48, 0.6],
			[32, 0.45],
		] as const) {
			if (!side || signal.aborted) break;
			canvas.width = canvas.height = size;
			const ctx = canvas.getContext("2d");
			if (!ctx) break;
			ctx.fillStyle = "white";
			ctx.fillRect(0, 0, size, size);
			ctx.drawImage(
				image,
				(image.naturalWidth - side) / 2,
				(image.naturalHeight - side) / 2,
				side,
				side,
				0,
				0,
				size,
				size,
			);
			const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
			if (jpeg?.type === "image/jpeg" && jpeg.size <= 1900) return Array.from(new Uint8Array(await jpeg.arrayBuffer()));
		}
		return [];
	} finally {
		URL.revokeObjectURL(image.src);
	}
}

export function useRecordingBot(
	record: MeetingRecording | undefined,
	conversations: readonly Conversation[] | undefined,
	ctx: ConversationGroupContext,
) {
	const bot = recordingBot(record, conversations, ctx);
	const ownerId = ctx.personId;
	const recordingId =
		record?.state === "recording" && !record.backup && record.ownerId === ownerId ? record.id : undefined;
	const conversationId = record?.conversationId;
	const portrait = bot?.portrait;
	const color = bot?.color;
	useEffect(() => {
		if (!ownerId || !recordingId || !conversationId || !isTauri() || currentPlatform() === "desktop") return;
		const controller = new AbortController();
		const scope = { ownerId, recordingId, conversationId };
		async function send(avatar: number[]) {
			if (controller.signal.aborted) return;
			await invokeMeetingRecorder<boolean>("set_avatar", { ...scope, avatar }).catch(() => false);
		}
		void thumbnail(scope, portrait, color, controller.signal)
			.catch(() => [])
			.then(send);
		return () => controller.abort();
	}, [ownerId, recordingId, conversationId, portrait, color]);
	return bot;
}
