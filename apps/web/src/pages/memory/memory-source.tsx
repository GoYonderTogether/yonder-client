import type { MemoryEntry, MemorySource } from "@yonder/protocol";
import { MapPin } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSourceTagIdentity } from "../source-tag.tsx";
import { AIMessageTag, isAIMessage } from "./memory-ai-message.tsx";
import { isWeChatMessage, WeChatMessageTag } from "./memory-wechat-message.tsx";
import { RecordTag } from "./record-source.tsx";

export function importedMessageTag(source: MemorySource, sources: MemorySource[]) {
	if (source.record) return <RecordTag record={source.record} />;
	if (isAIMessage(source)) return <AIMessageTag source={source} />;
	if (source.kind === "source" && source.origin === "wechat")
		return <WeChatMessageTag source={source} sources={sources} />;
	return null;
}

export function hasSourceAction(source: MemorySource) {
	if (source.record) return true;
	return source.kind === "source" && source.origin === "wechat" ? isWeChatMessage(source) : !!source.target;
}

export function sourceOrigin({ origin, kind, target }: MemorySource) {
	return origin ?? (kind === "chat" && target?.type === "conversation" ? "yonder" : kind);
}

export function useSourceIdentity(source: MemorySource) {
	const origin = sourceOrigin(source);
	const { label, icon } = useSourceTagIdentity(origin);
	const { title } = source;
	// A post and a message share the same app icon. Keep the distinction visible.
	const text =
		origin === "wechat-moments" && title && !/朋友圈|Moments/iu.test(title) ? `${label} · ${title}` : title || label;
	return { label, text, icon };
}

export function mapPosition(entry?: MemoryEntry) {
	const point = entry?.location;
	if (
		!point ||
		entry?.visibility === "secret" ||
		!Number.isFinite(point.lat) ||
		!Number.isFinite(point.lng) ||
		Math.abs(point.lat) > 90 ||
		Math.abs(point.lng) > 180
	) {
		return;
	}
	return `${point.lat},${point.lng}`;
}

export function MemoryPlace({ place, entry }: { place: string | null | undefined; entry?: MemoryEntry | undefined }) {
	const { t } = useTranslation();
	const pin = <MapPin aria-hidden size={13} className="inline-block align-[-0.12em] me-1" />;
	const position = mapPosition(entry);
	if (!position)
		return place ? (
			<span>
				{pin}
				{place}
			</span>
		) : null;
	const name = t("memory.nearPlace", { place: place || t("memory.sourceLocation") });
	const label = t("memory.openMap", { place: name });
	return (
		<a
			aria-label={label}
			title={label}
			href={`https://maps.apple.com/?ll=${position}&q=${position}`}
			target="_blank"
			rel="noreferrer noopener"
			className="memory-place-reference"
		>
			{pin}
			{name}
		</a>
	);
}
