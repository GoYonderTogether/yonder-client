import { BRANDS, type MemoryEntry, type MemorySource } from "@yonder/protocol";
import { BrandIcon, ChatGlyph, RecordingGlyph, TaskGlyph } from "@yonder/ui-components";
import { FileText, Image, Mail, MapPin, Paperclip } from "lucide-react";
import { useTranslation } from "react-i18next";

const fallback = {
	chat: [ChatGlyph, "memory.sourceChat"],
	meeting: [RecordingGlyph, "memory.sourceMeeting"],
	task: [TaskGlyph, "memory.sourceTask"],
	source: [Paperclip, "memory.sources"],
} as const;
const origins = {
	mail: [Mail, "memory.sourceMail"],
	photo: [Image, "memory.sourcePhoto"],
	document: [FileText, "memory.sourceDocument"],
	location: [MapPin, "memory.sourceLocation"],
	recording: fallback.meeting,
} as const;

/** A source describes the evidence. Navigation is only provided by a separate, valid target. */
export function useSourceIdentity({ origin, kind, title }: MemorySource) {
	const { t, i18n } = useTranslation();
	if (origin === "qq-mail" || origin === "wechat" || origin === "wechat-moments") {
		const brand = origin === "qq-mail" ? origin : "wechat";
		const names = BRANDS.find(({ id }) => id === brand)?.name;
		const label =
			origin === "wechat-moments"
				? t("memory.sourceMoments")
				: (names?.[i18n.language.startsWith("zh") ? "zh" : "en"] ?? brand);
		// A post and a message share the same app icon. Keep the distinction visible.
		const text =
			origin === "wechat-moments" && title && !/朋友圈|Moments/iu.test(title) ? `${label} · ${title}` : title || label;
		return { label, text, icon: <BrandIcon name={brand} size={16} title={label} /> };
	}
	const [Icon, key] = origin && Object.hasOwn(origins, origin) ? origins[origin] : (fallback[kind] ?? fallback.source);
	const label = t(key);
	return { label, text: title || label, icon: <Icon size={16} aria-hidden /> };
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
			className="hover:underline"
		>
			{pin}
			{name}
		</a>
	);
}
